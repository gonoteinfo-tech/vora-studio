import fs from 'node:fs/promises';
import path from 'node:path';
import { CaptionAI, normalizeCollected, isCollectionRejection } from '../../../packages/core/src/providers.ts';
import { integration, event, getSettings } from '../../../packages/core/src/db.ts';
import { downloadDirect, downloadYtDlp, ensureDisk, probeMedia, processMedia, validateMedia } from '../../../packages/core/src/media.ts';
import { enqueue, type Job } from '../../../packages/core/src/queue.ts';
import { uploadVideo, deleteRemoteVideo } from '../../../packages/core/src/storage.ts';
import { ProviderError } from '../../../packages/core/src/domain.ts';
import { safeJson } from '../../../packages/core/src/network.ts';
import { apify,localInstagram } from './discovery.ts';
import {withCookieFile,type CollectorSessions} from '../../../packages/core/src/collector.ts';
import { finalizeReady, jobVideo, nextJob, workdir, type Context } from './context.ts';
async function activeVideo(ctx:Context,job:Job){const v=await jobVideo(ctx,job);if(v.deleted_at||v.stage==='cancelled'||(job.payload.version&&job.payload.version!==v.media_version)){await ctx.queue.complete(job);return null;}return v;}
export async function download(ctx:Context,job:Job){
 const v=await activeVideo(ctx,job);if(!v)return;
 let mediaUrl=v.metadata.mediaUrl as string|undefined;
 if(!mediaUrl&&v.platform==='instagram'&&ctx.config.COLLECTOR_PROVIDER==='local'){
  const dir=await workdir(ctx,job);
  try{
   await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET stage='downloading',updated_at=now() WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id]));
   const rows=await localInstagram(ctx,job.tenant_id,v.source_url,1,dir,true);
   const result=normalizeCollected(rows,v.platform,v.author).find(row=>row.externalId===v.external_id);
   if(!result?.mediaUrl)throw new ProviderError('O coletor local não retornou um vídeo correspondente ao link.',400);
   mediaUrl=result.mediaUrl;v.original_caption=result.caption;v.title=result.title;v.author=result.author;
   await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET original_caption=$3,title=$4,author=$5,metadata=(metadata-'snapshotId'-'snapshotState')||$6::jsonb WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id,result.caption,result.title,result.author,JSON.stringify({mediaUrl,sourcePublishedAt:result.sourcePublishedAt})]));
  }catch(error){await fs.rm(dir,{recursive:true,force:true});throw error;}
 }
 // Manual Instagram/Facebook links use the configured scraper before falling back to yt-dlp.
 const hasApify=Boolean(ctx.config.APIFY_API_TOKEN||(await ctx.db.query(`SELECT provider FROM integrations WHERE tenant_id=$1 AND provider='apify'`,[job.tenant_id])).rows.length);
 if(ctx.config.COLLECTOR_PROVIDER==='apify'&&!mediaUrl&&['instagram','facebook'].includes(v.platform)&&hasApify){
  const provider=await apify(ctx,job.tenant_id);let snapshot=v.metadata.snapshotId;
  if(!snapshot){
   if(v.metadata.snapshotState==='triggering'&&!job.payload.manualRetry)throw new ProviderError('O disparo da coleta deste vídeo não foi confirmado. Confira o provedor antes de tentar novamente.',400);
   await ctx.queue.withLease(job,async c=>{await c.query(`UPDATE videos SET stage='downloading',metadata=metadata||$3::jsonb WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id,JSON.stringify({snapshotState:'triggering'})]);await c.query(`UPDATE pipeline_jobs SET payload=payload-'manualRetry' WHERE id=$1`,[job.id]);});
   try{snapshot=await provider.trigger(v.platform,v.source_url,1,true);}
   catch(error){
    if(isCollectionRejection(error)){
     await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET metadata=(metadata-'snapshotId')||'{"snapshotState":"failed"}'::jsonb WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id]));
     throw error;
    }
    throw new ProviderError('A coleta deste vídeo pode ter sido iniciada sem confirmação. Confira as execuções na Apify e use Tentar novamente se necessário.',400);
   }
   await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET metadata=metadata||$3::jsonb WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id,JSON.stringify({snapshotId:snapshot,snapshotState:'running',snapshotStartedAt:new Date().toISOString()})]));
   const {manualRetry,...pollPayload}=job.payload;
   await ctx.queue.defer(job,3000,pollPayload);return;
  }
  let status:string;
  const clearSnapshot=()=>ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET metadata=(metadata-'snapshotId')||'{"snapshotState":"failed"}'::jsonb WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id]));
  try{status=await provider.progress(snapshot);}catch(error){if(error instanceof ProviderError&&error.status===404)await clearSnapshot();throw error;}
  if(status==='failed'){await clearSnapshot();throw new ProviderError('O provedor não conseguiu coletar este vídeo. Use Tentar novamente para iniciar outra coleta.',400);}
  if(status!=='ready'){
   const deadline=job.payload.pollDeadline?Date.parse(job.payload.pollDeadline):Date.parse(v.metadata.snapshotStartedAt||new Date().toISOString())+45*60000;
   if(Date.now()>deadline)throw new ProviderError('A coleta deste vídeo excedeu o prazo. Use Tentar novamente para retomar a verificação do mesmo snapshot.',400);
   await ctx.queue.defer(job,10000);return;
  }
  const result=normalizeCollected(await provider.results(snapshot),v.platform,v.author)[0];
  if(!result?.mediaUrl)throw new ProviderError('A coleta não forneceu uma URL de vídeo válida.',400);
  mediaUrl=result.mediaUrl;v.original_caption=result.caption;v.title=result.title;v.author=result.author;
  await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET original_caption=$3,title=$4,author=$5,metadata=metadata||$6::jsonb WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id,result.caption,result.title,result.author,JSON.stringify({mediaUrl,sourcePublishedAt:result.sourcePublishedAt})]));
 }
 const dir=await workdir(ctx,job);await ensureDisk(dir,ctx.config.MAX_DOWNLOAD_MB*1024*1024*3+256*1024*1024);
 await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET stage='downloading',updated_at=now() WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id]));
 let filename:string,info:any={};
 try{
  if(mediaUrl)filename=await downloadDirect(mediaUrl,path.join(dir,'original.mp4'),ctx.config.MAX_DOWNLOAD_MB*1024*1024,ctx.signal);
  else{
   const session=await integration<CollectorSessions>(ctx.db,job.tenant_id,'collector',ctx.config.MASTER_KEY);
   const result=v.platform==='facebook'?await withCookieFile(session?.facebookCookies,'facebook',dir,file=>downloadYtDlp(v.source_url,dir,ctx.config,ctx.signal,file)):await downloadYtDlp(v.source_url,dir,ctx.config,ctx.signal);
   filename=result.filename;info=result.info;
  }
  const probe=await probeMedia(filename,ctx.config);validateMedia(probe,ctx.config.MAX_DOWNLOAD_MB*1024*1024,ctx.config.MAX_DURATION_SECONDS);
  const caption=String(v.original_caption||info.description||info.title||'').slice(0,12000);
  const title=String(v.title==='Novo vídeo'?(info.title||caption.split('\n')[0]||'Vídeo importado'):v.title).slice(0,180);
  await ctx.queue.complete(job,async c=>{
   await c.query(`UPDATE videos SET original_path=$3,original_caption=$4,title=$5,author=$6,duration=$7,stage='processing',last_error=NULL,updated_at=now() WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id,filename,caption,title,String(v.author||info.uploader||'').slice(0,100),probe.duration]);
   await enqueue(c,nextJob(job,'caption',v.media_version));await enqueue(c,nextJob(job,'process',v.media_version));
   await event(c,job.tenant_id,'download','Original disponível. Edição e descrição seguem em paralelo.',v.id);
  });
 }catch(error){
  if(error instanceof ProviderError&&[401,403,404].includes(error.status)&&mediaUrl){await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET metadata=metadata-'mediaUrl'-'snapshotId'-'snapshotState' WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id]));throw new ProviderError('A URL de origem expirou. Uma nova coleta será tentada.',503);}
  throw error;
 }
}
export async function caption(ctx:Context,job:Job){
 const v=await activeVideo(ctx,job);if(!v)return;
 if(v.metadata.captionManual&&v.caption){await ctx.queue.complete(job,async c=>{await c.query('UPDATE videos SET caption_version=media_version WHERE id=$1 AND tenant_id=$2',[v.id,job.tenant_id]);await finalizeReady(c,job.tenant_id,v.id);});return;}
 const settings=await getSettings(ctx.db,job.tenant_id),secret=await integration<{apiKey:string}>(ctx.db,job.tenant_id,'gemini',ctx.config.MASTER_KEY);
 const key=secret?.apiKey||ctx.config.GEMINI_API_KEY;if(!key)throw new ProviderError('Configure a conexão Google Gemini ou escreva uma descrição manual para continuar.',401);
 const result=await new CaptionAI(key,(url,options)=>safeJson(url,{...options,signal:ctx.signal})).generate(v.original_caption,settings.captionPrompt,settings.geminiModel,{author:v.author,sourceUrl:v.source_url,sourcePublishedAt:v.metadata.sourcePublishedAt||null});
 await ctx.queue.complete(job,async c=>{await c.query(`UPDATE videos SET caption=$3,caption_version=media_version,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND media_version=$4`,[v.id,job.tenant_id,result.text,v.media_version]);await finalizeReady(c,job.tenant_id,v.id);});
}
export async function process(ctx:Context,job:Job){
 const v=await activeVideo(ctx,job);if(!v)return;if(!v.original_path)throw new ProviderError('O original precisa ser baixado antes da edição.',400);
 const settings=await getSettings(ctx.db,job.tenant_id),raw=(await ctx.db.query('SELECT settings FROM tenants WHERE id=$1',[job.tenant_id])).rows[0].settings;
 const dir=await workdir(ctx,job),out=path.join(dir,`processed-v${v.media_version}.mp4`),thumb=path.join(ctx.config.DATA_DIR,job.tenant_id,`thumbnail-${v.id}-v${v.media_version}-${job.lease_token}.jpg`);
 const logo=raw.logoPath&&String(raw.logoPath).startsWith(path.join(ctx.config.DATA_DIR,job.tenant_id)+path.sep)?raw.logoPath:undefined;
 await ctx.queue.withLease(job,c=>c.query(`UPDATE videos SET stage=CASE WHEN stage='failed' THEN stage ELSE 'processing' END,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND media_version=$3`,[v.id,job.tenant_id,v.media_version]));
 const result=await processMedia(v.original_path,out,thumb,ctx.config,settings,logo,ctx.signal);
 await ctx.queue.complete(job,async c=>{
  await c.query(`UPDATE videos SET processed_path=$3,thumbnail_path=$4,duration=$5,size_bytes=$6,stage=CASE WHEN stage='failed' THEN stage ELSE 'uploading' END,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND media_version=$7`,[v.id,job.tenant_id,out,thumb,result.info.duration,result.info.size,v.media_version]);
  await enqueue(c,nextJob(job,'upload',v.media_version));await event(c,job.tenant_id,'process',result.remuxed?'Vídeo compatível preparado sem recodificação.':'Vídeo editado com identidade e formato padronizados.',v.id);
 });
}
export async function upload(ctx:Context,job:Job){
 const v=await activeVideo(ctx,job);if(!v)return;if(!v.processed_path)throw new ProviderError('O arquivo processado ainda não está disponível.',400);
 const remote=await uploadVideo(ctx.db,job.tenant_id,ctx.config,v.processed_path,v.id,v.media_version,ctx.signal);
 await ctx.queue.complete(job,async c=>{
  await c.query(`UPDATE videos SET processed_url=$3,object_key=$4,size_bytes=$5,processed_version=media_version,stage=CASE WHEN stage='failed' THEN stage ELSE 'captioning' END,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND media_version=$6`,[v.id,job.tenant_id,remote.url,remote.key,remote.size,v.media_version]);
  await finalizeReady(c,job.tenant_id,v.id);
 });
}
export async function cleanup(ctx:Context,job:Job){
 const v=await jobVideo(ctx,job);
 if(!v.deleted_at){const remaining=(await ctx.db.query(`SELECT id FROM publications WHERE video_id=$1 AND tenant_id=$2 AND status NOT IN ('published','cancelled')`,[v.id,job.tenant_id])).rows;if(remaining.length||v.stage!=='published'){await ctx.queue.complete(job);return;}}
 const root=path.join(ctx.config.DATA_DIR,job.tenant_id)+path.sep;
 for(const filename of [v.original_path,v.processed_path,...(v.deleted_at?[v.thumbnail_path]:[])])if(typeof filename==='string'&&path.resolve(filename).startsWith(root))await fs.rm(filename,{force:true});
 if(v.deleted_at&&v.object_key)await deleteRemoteVideo(ctx.db,job.tenant_id,ctx.config,v.object_key);
 await ctx.queue.complete(job,async c=>{await c.query(`UPDATE videos SET original_path=NULL,processed_path=NULL,thumbnail_path=CASE WHEN deleted_at IS NOT NULL THEN NULL ELSE thumbnail_path END,object_key=CASE WHEN deleted_at IS NOT NULL THEN NULL ELSE object_key END,processed_url=CASE WHEN deleted_at IS NOT NULL THEN NULL ELSE processed_url END WHERE id=$1 AND tenant_id=$2`,[v.id,job.tenant_id]);await event(c,job.tenant_id,'cleanup','Arquivos temporários liberados conforme a política de retenção.',v.id);});
}
