import fs from 'node:fs/promises';
import { Apify, normalizeCollected, isCollectionRejection, type ApifyConfig } from '../../../packages/core/src/providers.ts';
import { integration, event, type Connection } from '../../../packages/core/src/db.ts';
import { collectYtDlp } from '../../../packages/core/src/media.ts';
import { enqueue, type Job } from '../../../packages/core/src/queue.ts';
import { ProviderError } from '../../../packages/core/src/domain.ts';
import { safeJson } from '../../../packages/core/src/network.ts';
import { workdir, type Context } from './context.ts';
import {collectInstagramReels,type InstagramDiscoveryConnection} from '../../../packages/core/src/instagram-discovery.ts';
export async function officialInstagram(ctx:Context,tenant:string,handle:string,count:number,externalId?:string){
 const connection=await integration<InstagramDiscoveryConnection>(ctx.db,tenant,'instagram-discovery',ctx.config.MASTER_KEY);
 if(!connection)throw new ProviderError('Autorize uma conta profissional em Configurações → Conexões → Coleta gratuita.',401);
 return collectInstagramReels({connection,version:ctx.config.META_API_VERSION,appSecret:ctx.config.META_APP_SECRET,handle,count,externalId,signal:ctx.signal,http:ctx.instagramGraph });
}
export async function apify(ctx:Context,tenant:string){
 const saved=await integration<ApifyConfig>(ctx.db,tenant,'apify',ctx.config.MASTER_KEY);
 const value=saved||{apiToken:ctx.config.APIFY_API_TOKEN||'',instagramActor:ctx.config.APIFY_INSTAGRAM_ACTOR,facebookActor:ctx.config.APIFY_FACEBOOK_ACTOR};
 if(!value.apiToken)throw new ProviderError('Configure o token da Apify em Configurações → Conexões para coletar Instagram e Facebook.',401);
 return ctx.apifyFactory?ctx.apifyFactory(value):new Apify(value,(url,options)=>safeJson(url,{...options,signal:ctx.signal}));
}
async function insertResults(c:Connection,job:Job,source:any,rows:any[]){
 await c.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[job.tenant_id]);
 const pending=Number((await c.query(`SELECT count(*)::int n FROM videos WHERE tenant_id=$1 AND deleted_at IS NULL AND stage NOT IN ('published','cancelled')`,[job.tenant_id])).rows[0].n);
 const normalized=normalizeCollected(rows,source.platform,source.handle).slice(0,Math.min(source.collect_count,Math.max(0,500-pending)));let added=0;
 for(const v of normalized){
  const r=await c.query(`INSERT INTO videos(tenant_id,source_id,platform,external_id,source_url,author,title,original_caption,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT(tenant_id,platform,external_id) DO NOTHING RETURNING id`,[job.tenant_id,source.id,v.platform,v.externalId,v.sourceUrl,v.author,v.title,v.caption,JSON.stringify({mediaUrl:v.mediaUrl,sourcePublishedAt:v.sourcePublishedAt})]);
  if(!r.rows[0])continue;
  await enqueue(c,{tenantId:job.tenant_id,videoId:r.rows[0].id,kind:'download',dedupeKey:`download:${r.rows[0].id}:v1`,payload:{version:1}});added++;
 }
 await c.query(`UPDATE sources SET snapshot_id=NULL,snapshot_status='ready',snapshot_started_at=NULL,last_sync_at=now(),last_error=NULL,collected=collected+$3,next_sync_at=now()+interval '15 minutes' WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id,added]);
 await event(c,job.tenant_id,'source',`${added} novos vídeos encontrados em @${source.handle}.`,source.id,{received:normalized.length,added});
}
export async function discover(ctx:Context,job:Job){
 const source=(await ctx.db.query('SELECT * FROM sources WHERE id=$1 AND tenant_id=$2',[job.source_id,job.tenant_id])).rows[0];
 if(!source||source.archived||(!source.enabled&&!job.payload.manual)){await ctx.queue.complete(job);return;}
 const pending=Number((await ctx.db.query(`SELECT count(*)::int n FROM videos WHERE tenant_id=$1 AND deleted_at IS NULL AND stage NOT IN ('published','cancelled')`,[job.tenant_id])).rows[0].n);
 if(pending>=500){await ctx.queue.defer(job,15*60000);return;}
 if(ctx.config.COLLECTOR_PROVIDER==='local'&&['instagram','facebook'].includes(source.platform)){
  if(source.platform==='facebook'){
   await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_status='failed',snapshot_started_at=NULL WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));
   throw new ProviderError('O coletor gratuito aceita links diretos de vídeos do Facebook. A coleta automática de perfis Facebook exige outro provedor; adicione o Reel por URL.',400);
  }
  try{
   await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_id=NULL,snapshot_status='running',snapshot_started_at=now(),last_error=NULL WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));
   const rows=await officialInstagram(ctx,job.tenant_id,source.handle,source.collect_count);
   await ctx.queue.complete(job,c=>insertResults(c,job,source,rows));
  }catch(error){
   await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_status='failed',snapshot_started_at=NULL WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));
   throw error;
  }
  return;
 }
 if(['instagram','facebook'].includes(source.platform)){
  if(source.snapshot_id){await ctx.queue.complete(job,c=>enqueue(c,{tenantId:job.tenant_id,sourceId:source.id,kind:'collect',dedupeKey:`collect:${source.snapshot_id}`,payload:{startedAt:source.snapshot_started_at}}));return;}
  if(['triggering','unknown'].includes(source.snapshot_status)&&!job.payload.manual)throw new ProviderError('Uma coleta anterior pode ter sido iniciada sem confirmação. Confira a execução na Apify e solicite uma nova sincronização manual.',400);
  const provider=await apify(ctx,job.tenant_id);
  await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_status='triggering',snapshot_started_at=now(),last_error=NULL WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));
  let snapshot:string;
  try{snapshot=await provider.trigger(source.platform,source.url,source.collect_count);}
  catch(error){
   if(isCollectionRejection(error)){
    await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_status='failed',snapshot_started_at=NULL,last_error=$3 WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id,error.message]));
    throw error;
   }
   await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_status='unknown',last_error='O disparo da coleta não foi confirmado. Confira as execuções na Apify antes de sincronizar manualmente.' WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));
   throw new ProviderError('A resposta do disparo da Apify não foi confirmada. Confira as execuções na Apify e sincronize manualmente para tentar novamente.',400);
  }
  await ctx.queue.complete(job,async c=>{
   await c.query(`UPDATE sources SET snapshot_id=$3,snapshot_status='running',snapshot_started_at=now() WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id,snapshot]);
   await enqueue(c,{tenantId:job.tenant_id,sourceId:source.id,kind:'collect',dedupeKey:`collect:${snapshot}`,payload:{startedAt:new Date().toISOString(),polls:0},runAfter:new Date(Date.now()+3000)});
  });
 }else{
  const dir=await workdir(ctx,job);
  try{const rows=await collectYtDlp(source.url,source.collect_count,dir,ctx.config,ctx.signal);await ctx.queue.complete(job,c=>insertResults(c,job,source,rows));}
  finally{await fs.rm(dir,{recursive:true,force:true});}
 }
}
export async function collect(ctx:Context,job:Job){
 if(ctx.config.COLLECTOR_PROVIDER==='local'){await discover(ctx,job);return;}
 const source=(await ctx.db.query('SELECT * FROM sources WHERE id=$1 AND tenant_id=$2',[job.source_id,job.tenant_id])).rows[0];
 if(!source||source.archived||!source.snapshot_id){await ctx.queue.complete(job);return;}
 const provider=await apify(ctx,job.tenant_id);
 let status:string;
 try{status=await provider.progress(source.snapshot_id);}
 catch(error){if(error instanceof ProviderError&&error.status===404)await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_id=NULL,snapshot_status='failed' WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));throw error;}
 if(status==='failed'){
  await ctx.queue.withLease(job,c=>c.query(`UPDATE sources SET snapshot_id=NULL,snapshot_status='failed' WHERE id=$1 AND tenant_id=$2`,[source.id,job.tenant_id]));
  throw new ProviderError('O provedor não conseguiu concluir a coleta desta fonte.',400);
 }
 if(status!=='ready'){
  const deadline=job.payload.pollDeadline?Date.parse(job.payload.pollDeadline):new Date(source.snapshot_started_at||job.payload.startedAt||Date.now()).getTime()+45*60000;
  if(Date.now()>deadline)throw new ProviderError('A coleta excedeu o prazo. Confira o snapshot e use Sincronizar para retomar a verificação do mesmo trabalho.',400);
  const polls=Number(job.payload.polls||0)+1;await ctx.queue.defer(job,Math.min(15000,3000*2**Math.min(polls,3)),{...job.payload,polls});return;
 }
 const rows=await provider.results(source.snapshot_id);
 await ctx.queue.complete(job,c=>insertResults(c,job,source,rows));
}
