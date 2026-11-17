import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createDb, migrate, transaction } from '../../../packages/core/src/db.ts';
import { loadConfig } from '../../../packages/core/src/config.ts';
import { Queue, enqueue, LostLease, type Job } from '../../../packages/core/src/queue.ts';
import { ProviderError, type Lane } from '../../../packages/core/src/domain.ts';
import { redactSecrets } from '../../../packages/core/src/security.ts';
import { discover, collect } from './discovery.ts';
import { download, caption, process as edit, upload, cleanup } from './assets.ts';
import { publish, verify } from './publishing.ts';
import type { Context } from './context.ts';
const config=loadConfig(),db=createDb(config.DATABASE_URL,16),queue=new Queue(db);
await migrate(db);await fs.mkdir(config.DATA_DIR,{recursive:true,mode:0o700});
const handlers={discover,collect,download,caption,process:edit,upload,publish,verify,cleanup};
const lanes=config.WORKER_LANES.split(',').filter((x):x is Lane=>['discovery','io','cpu','publish'].includes(x));
if(!lanes.length)throw new Error('Configure ao menos uma via válida em WORKER_LANES.');
const concurrency:Record<Lane,number>={discovery:config.COLLECTOR_PROVIDER==='local'?1:config.WORKER_DISCOVERY_CONCURRENCY,io:config.WORKER_IO_CONCURRENCY,cpu:1,publish:config.WORKER_PUBLISH_CONCURRENCY};
const controllers=new Set<AbortController>();let stopping=false;
const healthDir=path.join(config.DATA_DIR,'health');await fs.mkdir(healthDir,{recursive:true,mode:0o700});
const workerName=(process.env.WORKER_NAME||config.WORKER_LANES).replace(/[^a-zA-Z0-9_-]/g,'_');
const healthFile=path.join(healthDir,`${workerName}.json`);
function log(value:unknown){console.log(JSON.stringify(redactSecrets(value)));}
async function run(lane:Lane){
 while(!stopping){
  let job:Job|null=null;
  try{job=await queue.claim(lane);}catch{log({level:'error',lane,message:'Fila temporariamente indisponível.'});await delay(3000);continue;}
  if(!job){await delay(700);continue;}
  const controller=new AbortController();controllers.add(controller);
  const heartbeat=setInterval(()=>queue.heartbeat(job!).then(ok=>{if(!ok)controller.abort();}).catch(()=>controller.abort()),20000);heartbeat.unref();
  const started=Date.now();
  try{const handler=handlers[job.kind];if(!handler)throw new ProviderError('Tipo de tarefa não permitido.',400);await handler({db,queue,config,signal:controller.signal} satisfies Context,job);log({level:'info',jobId:job.id,stage:job.kind,durationMs:Date.now()-started});}
  catch(error){
   if(error instanceof LostLease){log({level:'info',jobId:job.id,message:'Tarefa abandonada após perda do lease.'});}
   else{
    const status=error instanceof ProviderError?error.status:((error as any)?.statusCode||503);
    const permanent=(status>=400&&status<500&&![408,429].includes(status));
    const message=error instanceof ProviderError?error.message:'A etapa não foi concluída. Será aplicada a política de novas tentativas.';
    try{await queue.fail(job,String(redactSecrets(message)),permanent,error instanceof ProviderError?error.retryAfter:undefined);}catch{}
    log({level:'error',jobId:job.id,stage:job.kind,status,message});
   }
  }finally{clearInterval(heartbeat);controllers.delete(controller);}
 }
}
async function scheduleSources(){
 if(stopping||!lanes.includes('discovery'))return;
 try{await transaction(db,async c=>{
  const lock=(await c.query('SELECT pg_try_advisory_xact_lock(726092) AS acquired')).rows[0];if(!lock.acquired)return;
  const sources=(await c.query(`SELECT s.* FROM sources s JOIN tenants t ON t.id=s.tenant_id WHERE s.enabled=true AND s.archived=false AND s.next_sync_at<=now()
    AND ($1='local' OR (s.snapshot_status IS DISTINCT FROM 'unknown' AND s.snapshot_status IS DISTINCT FROM 'triggering')) AND t.settings->>'pausePipeline' IS DISTINCT FROM 'true'
    ORDER BY s.next_sync_at FOR UPDATE OF s SKIP LOCKED LIMIT 50`,[config.COLLECTOR_PROVIDER])).rows;
  for(const source of sources){
   const active=await c.query(`SELECT id FROM pipeline_jobs WHERE source_id=$1 AND tenant_id=$2 AND video_id IS NULL AND state IN ('available','running')`,[source.id,source.tenant_id]);
   if(!active.rows.length)await enqueue(c,{tenantId:source.tenant_id,sourceId:source.id,kind:source.snapshot_id?'collect':'discover',dedupeKey:`source:${source.id}:${Math.floor(Date.now()/900000)}`,payload:{startedAt:new Date().toISOString()}});
   await c.query(`UPDATE sources SET next_sync_at=now()+interval '15 minutes' WHERE id=$1 AND tenant_id=$2`,[source.id,source.tenant_id]);
  }
 });}catch{log({level:'error',message:'O agendamento das fontes será tentado novamente.'});}
}
async function maintenance(){
 if(stopping)return;
 try{
  await fs.writeFile(healthFile,JSON.stringify({updatedAt:new Date().toISOString(),lanes,pid:process.pid}),{mode:0o600});
  if(!lanes.includes('discovery'))return;
  await db.query('DELETE FROM sessions WHERE expires_at<now()');await db.query('DELETE FROM oauth_states WHERE expires_at<now()');
  await db.query(`DELETE FROM events WHERE created_at<now()-interval '90 days'`);
  await db.query(`DELETE FROM pipeline_jobs WHERE state IN ('succeeded','cancelled') AND created_at<now()-interval '90 days'`);
 }catch{}
}
async function removeOrphans(){
 if(stopping||!lanes.includes('io'))return;
 try{
  const active=new Set((await db.query('SELECT original_path,processed_path,thumbnail_path FROM videos')).rows.flatMap(v=>[v.original_path,v.processed_path,v.thumbnail_path]).filter(Boolean).map(f=>path.dirname(f)));
  const tenants=await fs.readdir(config.DATA_DIR,{withFileTypes:true});
  for(const tenant of tenants){if(!tenant.isDirectory()||!/^[a-f0-9-]{36}$/.test(tenant.name))continue;
   const work=path.join(config.DATA_DIR,tenant.name,'work');const dirs=await fs.readdir(work,{withFileTypes:true}).catch(()=>[]);
   for(const item of dirs){if(!item.isDirectory())continue;const dir=path.join(work,item.name),stat=await fs.stat(dir);if(stat.mtimeMs<Date.now()-86400000&&!active.has(dir))await fs.rm(dir,{recursive:true,force:true});}
  }
 }catch{}
}
const scheduling=setInterval(()=>void scheduleSources(),15000),health=setInterval(()=>void maintenance(),20000),janitor=setInterval(()=>void removeOrphans(),600000);
await maintenance();await scheduleSources();
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{if(stopping)return;stopping=true;clearInterval(scheduling);clearInterval(health);clearInterval(janitor);for(const controller of controllers)controller.abort();});
log({level:'info',message:'Worker VORA iniciado.',lanes,concurrency});
await Promise.all(lanes.flatMap(lane=>Array.from({length:concurrency[lane]},()=>run(lane))));
await fs.rm(healthFile,{force:true});await db.end();
