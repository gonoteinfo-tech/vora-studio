import { MetaPublisher } from '../../../packages/core/src/providers.ts';
import { decryptSecret } from '../../../packages/core/src/security.ts';
import { event, getSettings, type Connection } from '../../../packages/core/src/db.ts';
import { enqueue, type Job } from '../../../packages/core/src/queue.ts';
import { ProviderError, retryDelay } from '../../../packages/core/src/domain.ts';
import { nextAutomaticSlot } from '../../../packages/core/src/scheduling.ts';
import { safeJson } from '../../../packages/core/src/network.ts';
import type { MetaDestinationSecret } from '../../../packages/core/src/meta-security.ts';
import { aggregatePublication, type Context } from './context.ts';
async function publication(ctx:Context,job:Job){
 const r=await ctx.db.query(`SELECT p.*,a.network,a.remote_id,a.name AS account_name,a.encrypted_token,a.enabled,
   v.title,v.caption,v.processed_url,v.duration,v.deleted_at,v.scheduled_at
   FROM publications p JOIN accounts a ON a.id=p.account_id AND a.tenant_id=p.tenant_id
   JOIN videos v ON v.id=p.video_id AND v.tenant_id=p.tenant_id WHERE p.id=$1 AND p.tenant_id=$2`,[job.payload.publicationId,job.tenant_id]);
 if(!r.rows[0])throw new ProviderError('Publicação não encontrada.',400);return r.rows[0];
}
function publisher(ctx:Context,p:any) {
 const secret = decryptSecret<MetaDestinationSecret>(p.encrypted_token,ctx.config.MASTER_KEY,p.tenant_id);
 if (!secret.accessToken) throw new ProviderError('Reconecte esta conta nas configurações da Meta.',401);
 if (ctx.metaFactory) return ctx.metaFactory(secret.accessToken);
 const appSecret = secret.requiresAppSecret ? ctx.config.META_APP_SECRET : undefined;
 if (secret.requiresAppSecret && !appSecret) throw new ProviderError('Configure META_APP_SECRET no servidor para publicar neste destino.',401);
 return new MetaPublisher(ctx.config.META_API_VERSION,secret.accessToken,(url,options)=>safeJson(url,{...options,signal:ctx.signal}),appSecret);
}
function verification(job:Job,p:any,phase='container'){return {tenantId:job.tenant_id,videoId:p.video_id,kind:'verify' as const,dedupeKey:`verify:${phase}:${p.id}:g${p.generation}`,payload:{publicationId:p.id,automatic:Boolean(p.automatic),startedAt:new Date().toISOString(),polls:0},runAfter:new Date(Date.now()+5000)};}
async function failed(ctx:Context,job:Job,p:any,message:string,clearContainer=false){
 await ctx.queue.complete(job,async c=>{const changed=await c.query(`UPDATE publications SET status='failed',last_error=$3,container_id=CASE WHEN $4 THEN NULL ELSE container_id END
   WHERE id=$1 AND tenant_id=$2 AND generation=$5 AND container_id IS NOT DISTINCT FROM $6 AND status IN ('pending','creating','processing','ready') RETURNING id`,[p.id,job.tenant_id,message,clearContainer,p.generation,p.container_id]);
   if(!changed.rows.length){
    const uncertain=await c.query(`UPDATE publications SET status='unknown',last_error=$3 WHERE id=$1 AND tenant_id=$2 AND generation=$4 AND container_id IS NOT DISTINCT FROM $5 AND status IN ('publishing','unknown') RETURNING id`,[p.id,job.tenant_id,message,p.generation,p.container_id]);
    if(uncertain.rows.length){await c.query('UPDATE videos SET last_error=$3 WHERE id=$1 AND tenant_id=$2',[p.video_id,job.tenant_id,message]);await aggregatePublication(c,job.tenant_id,p.video_id);}
    return;
   }
   await c.query('UPDATE videos SET last_error=$3 WHERE id=$1 AND tenant_id=$2',[p.video_id,job.tenant_id,message]);await aggregatePublication(c,job.tenant_id,p.video_id);await event(c,job.tenant_id,'error',message,p.video_id);});
}
async function confirmed(c:Connection,tenant:string,p:any,externalId?:string){
 const changed=await c.query(`UPDATE publications SET status='published',external_id=COALESCE($3,external_id),published_at=COALESCE(published_at,now()),last_error=NULL
   WHERE id=$1 AND tenant_id=$2 AND generation=$4 AND container_id IS NOT DISTINCT FROM $5 AND status NOT IN ('published','cancelled') RETURNING id`,[p.id,tenant,externalId||null,p.generation,p.container_id]);
 if(!changed.rows.length)return;
 await c.query('UPDATE accounts SET last_published_at=now() WHERE id=$1 AND tenant_id=$2',[p.account_id,tenant]);
 await aggregatePublication(c,tenant,p.video_id);
}
async function readyToCommit(ctx:Context,job:Job,p:any){
 await ctx.queue.complete(job,async c=>{
  const changed=await c.query(`UPDATE publications SET status='ready' WHERE id=$1 AND tenant_id=$2 AND generation=$3 AND container_id=$4
    AND status IN ('pending','creating','processing','ready') AND publish_started_at IS NULL RETURNING id`,[p.id,job.tenant_id,p.generation,p.container_id]);
  if(!changed.rows.length)return;
  await enqueue(c,{tenantId:job.tenant_id,videoId:p.video_id,kind:'publish',dedupeKey:`publish:commit:${p.id}:g${p.generation}`,payload:{publicationId:p.id,automatic:Boolean(p.automatic)}});
 });
}
export async function publish(ctx:Context,job:Job){
 const p=await publication(ctx,job);
 if(p.status==='published'||p.status==='cancelled'){await ctx.queue.complete(job);return;}
 if(p.deleted_at||!p.enabled){await ctx.queue.complete(job,async c=>{await c.query(`UPDATE publications SET status='cancelled',last_error='Conta desativada ou vídeo removido.' WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id]);await aggregatePublication(c,job.tenant_id,p.video_id);});return;}
 if(['unknown','publishing'].includes(p.status)){await ctx.queue.complete(job,c=>enqueue(c,verification(job,p,'reconcile')));return;}
 if(p.scheduled_at&&new Date(p.scheduled_at).getTime()>Date.now()+1000){await ctx.queue.defer(job,new Date(p.scheduled_at).getTime()-Date.now());return;}
 const settings=await getSettings(ctx.db,job.tenant_id);
 if(p.automatic){const slot=nextAutomaticSlot(new Date(),settings);if(slot.getTime()>Date.now()+1000){await ctx.queue.defer(job,slot.getTime()-Date.now());return;}}
 if(!p.processed_url||!p.caption){await failed(ctx,job,p,'O vídeo e a descrição precisam estar prontos antes da publicação.');return;}
 if(p.network==='facebook'&&(p.duration<4||p.duration>ctx.config.FB_MAX_DURATION_SECONDS)){await failed(ctx,job,p,`Este destino Facebook está configurado para vídeos de 4 a ${ctx.config.FB_MAX_DURATION_SECONDS} segundos. Selecione outro destino ou revise o limite da API.`);return;}
 const meta=publisher(ctx,p);
 if(p.status!=='ready'){
  let container=p.container_id;
  if(!container){
   await ctx.queue.withLease(job,c=>c.query(`UPDATE publications SET status='creating',last_error=NULL WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id]));
   container=p.network==='instagram'?await meta.createInstagram(p.remote_id,p.processed_url,p.caption):await meta.createFacebook(p.remote_id);
   await ctx.queue.withLease(job,c=>c.query(`UPDATE publications SET container_id=$3,status='processing' WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id,container]));
  }
  p.container_id=container;
  if(p.network==='facebook'){
   try{await meta.uploadFacebook(container,p.processed_url);}
   catch(error){
    // Upload is not publication. Preserve its video_id and check the upload state before sending bytes again.
    if(error instanceof ProviderError&&error.status>=400&&error.status<500)throw error;
   }
  }
  await ctx.queue.complete(job,async c=>{await c.query(`UPDATE publications SET status='processing' WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id]);await c.query(`UPDATE videos SET stage='publishing',updated_at=now() WHERE id=$1 AND tenant_id=$2`,[p.video_id,job.tenant_id]);await enqueue(c,verification(job,p));});return;
 }
 if(!p.container_id){await failed(ctx,job,p,'A publicação não possui um container válido.');return;}
 if(p.network==='instagram'){const quota=await meta.instagramQuota(p.remote_id);if(quota.used>=quota.total){await ctx.queue.defer(job,15*60000);return;}}
 const reservation=await ctx.queue.withLease(job,async c=>{
  const a=(await c.query('SELECT * FROM accounts WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[p.account_id,job.tenant_id])).rows[0];
  if(!a.enabled)return -1;
  if(a.next_publish_at&&new Date(a.next_publish_at).getTime()>Date.now())return new Date(a.next_publish_at).getTime()-Date.now();
  const current=(await c.query('SELECT status FROM publications WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[p.id,job.tenant_id])).rows[0];
  if(current.status!=='ready')return -1;
  await c.query(`UPDATE accounts SET next_publish_at=now()+($3*interval '1 minute'),slot_owner=$4 WHERE id=$1 AND tenant_id=$2`,[p.account_id,job.tenant_id,settings.publishInterval,p.id]);
  await c.query(`UPDATE publications SET status='publishing',publish_started_at=now(),last_error=NULL WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id]);return 0;
 });
 if(reservation>0){await ctx.queue.defer(job,reservation+1000);return;}if(reservation<0){await ctx.queue.complete(job);return;}
 try{
  if(p.network==='instagram'){
   const external=await meta.publishInstagram(p.remote_id,p.container_id);
   await ctx.queue.complete(job,c=>confirmed(c,job.tenant_id,p,external));
   try{const permalink=await meta.permalink(external);if(permalink)await ctx.db.query(`UPDATE publications SET permalink=$3 WHERE id=$1 AND tenant_id=$2 AND status='published'`,[p.id,job.tenant_id,permalink]);}catch{}
  }else{
   await meta.publishFacebook(p.remote_id,p.container_id,p.caption,p.title);
   await ctx.queue.complete(job,c=>enqueue(c,verification(job,p,'final')));
  }
 }catch(error){
  if(!(error instanceof ProviderError)||error.ambiguous){
   await ctx.queue.complete(job,async c=>{await c.query(`UPDATE publications SET status='unknown',last_error='A resposta do envio não foi confirmada. O sistema verificará o destino sem reenviar.' WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id]);await aggregatePublication(c,job.tenant_id,p.video_id);await enqueue(c,verification(job,p,'reconcile'));await event(c,job.tenant_id,'attention','Uma publicação precisa de confirmação. Nenhum reenvio automático será feito.',p.video_id);});return;
  }
  // A definite rejection can be retried; release only this publication's slot.
  await ctx.queue.withLease(job,async c=>{await c.query(`UPDATE publications SET status='ready',publish_started_at=NULL WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id]);await c.query(`UPDATE accounts SET next_publish_at=now(),slot_owner=NULL WHERE id=$1 AND tenant_id=$2 AND slot_owner=$3`,[p.account_id,job.tenant_id,p.id]);});
  throw error;
 }
}
export async function verify(ctx:Context,job:Job){
 const p=await publication(ctx,job);
 if(['published','cancelled','failed'].includes(p.status)){await ctx.queue.complete(job);return;}
 if(!p.container_id){await failed(ctx,job,p,'O envio foi interrompido antes de obter um identificador. Você pode solicitar uma nova tentativa.');return;}
 const meta=publisher(ctx,p),polls=Number(job.payload.polls||0);
 if(p.network==='instagram'){
  const state=await meta.instagramStatus(p.container_id);
  if(state.status_code==='PUBLISHED'){await ctx.queue.complete(job,c=>confirmed(c,job.tenant_id,p));return;}
  if(['ERROR','EXPIRED'].includes(state.status_code)){await failed(ctx,job,p,`O container do Instagram terminou como ${state.status_code}. Revise o conteúdo antes de tentar novamente.`,true);return;}
  if(state.status_code==='FINISHED'&&!['unknown','publishing'].includes(p.status)){
   await readyToCommit(ctx,job,p);return;
  }
 }else{
  const response=await meta.facebookStatus(p.container_id),state=response.status||{};
  if(state.publishing_phase?.status==='complete'||state.video_status==='published'){
   await ctx.queue.complete(job,async c=>{await confirmed(c,job.tenant_id,p,p.container_id);await c.query('UPDATE publications SET permalink=$3 WHERE id=$1 AND tenant_id=$2',[p.id,job.tenant_id,`https://www.facebook.com/reel/${p.container_id}`]);});return;
  }
  if([state.uploading_phase?.status,state.processing_phase?.status,state.publishing_phase?.status].some(x=>x==='error')){await failed(ctx,job,p,'A Meta informou uma falha no processamento do Reel do Facebook.',true);return;}
  if(state.uploading_phase?.status==='complete'&&!['unknown','publishing'].includes(p.status)){
   await readyToCommit(ctx,job,p);return;
  }
  if(['not_started','error'].includes(state.uploading_phase?.status)&&!['unknown','publishing'].includes(p.status)&&polls>=3){await failed(ctx,job,p,'O upload do Facebook não foi confirmado. Você pode tentar o envio novamente.',true);return;}
 }
 const elapsed=Date.now()-Date.parse(job.payload.startedAt||new Date().toISOString());
 if(elapsed>45*60000||polls>=180){await ctx.queue.complete(job,async c=>{const changed=await c.query(`UPDATE publications SET status='unknown',last_error='O prazo de confirmação terminou. Confira a rede e solicite uma verificação manual.'
   WHERE id=$1 AND tenant_id=$2 AND generation=$3 AND container_id=$4 AND status NOT IN ('published','failed','cancelled') RETURNING id`,[p.id,job.tenant_id,p.generation,p.container_id]);if(changed.rows.length)await aggregatePublication(c,job.tenant_id,p.video_id);});return;}
 await ctx.queue.defer(job,Math.min(30000,5000+polls*1000),{...job.payload,polls:polls+1,startedAt:job.payload.startedAt||new Date().toISOString()});
}
