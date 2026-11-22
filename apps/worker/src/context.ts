import path from 'node:path';
import fs from 'node:fs/promises';
import { event, getSettings, type Database, type Connection } from '../../../packages/core/src/db.ts';
import { enqueue, type Job, type Queue } from '../../../packages/core/src/queue.ts';
import type { Config } from '../../../packages/core/src/config.ts';
import { ProviderError, type JobKind } from '../../../packages/core/src/domain.ts';
import { schedulePublications } from '../../api/src/videos.ts';
import type { MetaPublisher } from '../../../packages/core/src/providers.ts';
import type {Apify,ApifyConfig} from '../../../packages/core/src/providers.ts';
import type {InstagramGraphClient} from '../../../packages/core/src/instagram-discovery.ts';
export interface Context {db:Database;queue:Queue;config:Config;signal:AbortSignal;metaFactory?:(token:string)=>MetaPublisher;apifyFactory?:(config:ApifyConfig)=>Apify;instagramGraph?:InstagramGraphClient}
export async function jobVideo(ctx:Context,job:Job){
 const v=(await ctx.db.query('SELECT * FROM videos WHERE id=$1 AND tenant_id=$2',[job.video_id,job.tenant_id])).rows[0];
 if(!v)throw new ProviderError('O vídeo desta tarefa não está mais disponível.',400);
 return v;
}
export async function workdir(ctx:Context,job:Job){
 const dir=path.join(ctx.config.DATA_DIR,job.tenant_id,'work',`${job.video_id||job.source_id||job.id}-${job.lease_token}`);
 await fs.mkdir(dir,{recursive:true,mode:0o700});return dir;
}
export function nextJob(job:Job,kind:JobKind,version:number){return {tenantId:job.tenant_id,videoId:job.video_id!,kind,dedupeKey:`${kind}:${job.video_id}:v${version}`,payload:{version}};}
export async function finalizeReady(c:Connection,tenant:string,id:string){
 const v=(await c.query('SELECT * FROM videos WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[id,tenant])).rows[0];
 if(!v||v.deleted_at||v.stage==='cancelled'||!v.processed_url||!v.caption||v.caption_version!==v.media_version||v.processed_version!==v.media_version)return;
 const settings=await getSettings(c,tenant);
 const alreadyDone=['review','ready','scheduled','publishing','published','partial','unknown'].includes(v.stage);
 if(alreadyDone)return;
 await c.query(`UPDATE videos SET stage='review',last_error=NULL,updated_at=now() WHERE id=$1 AND tenant_id=$2`,[id,tenant]);
 if(settings.autoPublish){
  const accounts=await c.query('SELECT id FROM accounts WHERE tenant_id=$1 AND enabled=true',[tenant]);
  if(accounts.rows.length){await schedulePublications(c,tenant,v,undefined,new Date(),true);await event(c,tenant,'ready','Vídeo pronto e encaminhado para publicação automática.',id);return;}
 }
 await event(c,tenant,'review','Vídeo e descrição prontos para revisão.',id);
}
export async function aggregatePublication(c:Connection,tenant:string,videoId:string){
 const pubs=(await c.query(`SELECT status FROM publications WHERE video_id=$1 AND tenant_id=$2 AND status<>'cancelled'`,[videoId,tenant])).rows;
 if(!pubs.length){await c.query(`UPDATE videos SET stage='review',last_error=NULL WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL`,[videoId,tenant]);return;}
 const states=pubs.map(p=>p.status);
 let stage=states.includes('unknown')?'unknown':states.every(x=>x==='published')?'published':states.includes('published')&&states.includes('failed')?'partial':states.every(x=>x==='failed')?'failed':'publishing';
 await c.query(`UPDATE videos SET stage=$3,published_at=CASE WHEN $3='published' THEN COALESCE(published_at,now()) ELSE published_at END,
   last_error=CASE WHEN $3 IN ('published','publishing') THEN NULL ELSE last_error END,metadata=CASE WHEN $3='failed' THEN metadata||'{"failedKind":"publish"}'::jsonb ELSE metadata END,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL`,[videoId,tenant,stage]);
 if(stage==='published'){
  const settings=await getSettings(c,tenant);
  await enqueue(c,{tenantId:tenant,videoId,kind:'cleanup',dedupeKey:`cleanup:published:${videoId}`,runAfter:new Date(Date.now()+settings.retainDays*86400000)});
  await event(c,tenant,'published','Vídeo publicado em todos os destinos selecionados.',videoId);
 }
}
