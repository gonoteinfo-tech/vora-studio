import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {enqueue} from '../packages/core/src/queue.ts';
import {ProviderError} from '../packages/core/src/domain.ts';
import {runProcess} from '../packages/core/src/media.ts';
import {publish,verify} from '../apps/worker/src/publishing.ts';
import {process as edit,download} from '../apps/worker/src/assets.ts';
import {collect} from '../apps/worker/src/discovery.ts';
import {fixture} from './fixture.ts';

for(const ambiguous of [false,true])test(`a delayed verifier cannot demote a ${ambiguous?'unknown':'published'} commit`,async t=>{
 const f=await fixture();t.after(()=>f.close());let resolveOld!:(v:any)=>void,started!:()=>void,calls=0,commits=0;
 const reached=new Promise<void>(resolve=>started=resolve);
 const meta:any={instagramStatus:async()=>{calls++;if(calls===1){started();return new Promise(resolve=>resolveOld=resolve);}return {status_code:'FINISHED'};},instagramQuota:async()=>({used:0,total:100}),publishInstagram:async()=>{commits++;if(ambiguous)throw new ProviderError('Resposta perdida',503,undefined,true);return 'remote-media';},permalink:async()=>null};
 f.ctx.metaFactory=()=>meta;
 for(const key of ['verify-a','verify-b'])await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'verify',dedupeKey:key,payload:{publicationId:f.pub,startedAt:new Date().toISOString()}});
 const old=(await f.queue.claim('publish'))!;const oldRun=verify(f.ctx,old);await reached;
 await verify(f.ctx,(await f.queue.claim('publish'))!);await publish(f.ctx,(await f.queue.claim('publish'))!);
 resolveOld({status_code:'FINISHED'});await oldRun;
 assert.equal((await f.publication()).status,ambiguous?'unknown':'published');assert.equal((await f.row()).stage,ambiguous?'unknown':'published');assert.equal(commits,1);
});
test('a late asset failure from revision one cannot change revision two',async t=>{
 const f=await fixture();t.after(()=>f.close());await f.db.query('DELETE FROM publications');
 await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'caption',dedupeKey:'caption-v1',payload:{version:1}});const old=(await f.queue.claim('io'))!;
 await f.db.query(`UPDATE videos SET media_version=2,caption_version=2,processed_version=2,stage='review' WHERE id=$1`,[f.video]);
 await f.queue.fail(old,'Falha antiga',true);
 assert.equal((await f.row()).stage,'review');assert.equal((await f.row()).last_error,null);
});
test('starting the CPU lane preserves a required caption failure',async t=>{
 const f=await fixture();t.after(()=>f.close());await f.db.query('DELETE FROM publications');
 const root=path.join(f.dir,f.tenant);await fs.mkdir(root,{recursive:true});const input=path.join(root,'input.mp4');
 await runProcess('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x90:r=24','-t','4','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',input],{cwd:root,timeoutMs:15000});
 await f.db.query(`UPDATE videos SET original_path=$2,processed_url=NULL,processed_version=0,caption_version=0,caption='',stage='failed',last_error='Configure Gemini',metadata='{"failedKind":"caption"}' WHERE id=$1`,[f.video,input]);
 await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'process',dedupeKey:'process-v1',payload:{version:1}});
 await edit(f.ctx,(await f.queue.claim('cpu'))!);
 assert.equal((await f.row()).stage,'failed');assert.equal((await f.row()).metadata.failedKind,'caption');
});
test('reprocessing cancels obsolete leases and retry revives all missing parallel work',async t=>{
 const f=await fixture();t.after(()=>f.close());await f.db.query('DELETE FROM publications');
 await f.db.query(`UPDATE videos SET original_path=$2,stage='failed',metadata='{"failedKind":"process"}' WHERE id=$1`,[f.video,path.join(f.dir,f.tenant,'original.mp4')]);
 await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'caption',dedupeKey:`caption:${f.video}:v1`,payload:{version:1}});const old=(await f.queue.claim('io'))!;
 const app=await f.app();const res=await app.inject({method:'POST',url:`/api/videos/${f.video}/action`,headers:f.headers,payload:{action:'reprocess'}});
 assert.equal(res.statusCode,200,res.body);assert.equal((await f.db.query('SELECT state FROM pipeline_jobs WHERE id=$1',[old.id])).rows[0].state,'cancelled');
 await f.db.query(`UPDATE pipeline_jobs SET state='dead',lease_token=NULL,lease_until=NULL WHERE video_id=$1 AND state='available'`,[f.video]);
 await f.db.query(`UPDATE videos SET stage='failed',caption_version=1,processed_version=1,processed_path=NULL,processed_url=NULL,metadata='{"failedKind":"process"}' WHERE id=$1`,[f.video]);
 const retry=await app.inject({method:'POST',url:`/api/videos/${f.video}/action`,headers:f.headers,payload:{action:'retry'}});assert.equal(retry.statusCode,200,retry.body);
 const jobs=(await f.db.query(`SELECT kind FROM pipeline_jobs WHERE video_id=$1 AND state='available'`,[f.video])).rows.map((x:any)=>x.kind);
 assert.ok(jobs.includes('caption'));assert.ok(jobs.includes('process'));
 await f.db.query(`UPDATE pipeline_jobs SET state='succeeded' WHERE video_id=$1`,[f.video]);
 await f.db.query(`UPDATE videos SET stage='failed',caption='Texto v2',caption_version=2,processed_version=2,processed_path=$2,processed_url='https://videos.example.com/v2.mp4',metadata='{"failedKind":"caption"}' WHERE id=$1`,[f.video,path.join(f.dir,f.tenant,'v2.mp4')]);
 const done=await app.inject({method:'POST',url:`/api/videos/${f.video}/action`,headers:f.headers,payload:{action:'retry'}});assert.equal(done.statusCode,200,done.body);assert.equal((await f.row()).stage,'review');
});
test('manual publishing refuses mismatched media and caption revisions',async t=>{
 const f=await fixture();t.after(()=>f.close());await f.db.query('DELETE FROM publications');await f.db.query(`UPDATE videos SET stage='ready',media_version=2,processed_version=2,caption_version=1 WHERE id=$1`,[f.video]);
 const app=await f.app();const res=await app.inject({method:'POST',url:`/api/videos/${f.video}/action`,headers:f.headers,payload:{action:'publish'}});assert.equal(res.statusCode,409);
});
test('Facebook verification failure remains recoverable after credentials are repaired without a new finish call',async t=>{
 const f=await fixture('facebook');t.after(()=>f.close());await f.db.query(`UPDATE publications SET status='publishing',publish_started_at=now() WHERE id=$1`,[f.pub]);
 await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'verify',dedupeKey:'verify-final',payload:{publicationId:f.pub}});const job=(await f.queue.claim('publish'))!;
 await f.queue.fail(job,'Token expirado. Reconecte a conta.',true);
 assert.equal((await f.row()).stage,'unknown');assert.equal((await f.publication()).status,'unknown');
 const app=await f.app();const res=await app.inject({method:'POST',url:`/api/videos/${f.video}/action`,headers:f.headers,payload:{action:'verify'}});assert.equal(res.statusCode,200,res.body);
 let finishes=0;f.ctx.metaFactory=()=>({facebookStatus:async()=>({status:{publishing_phase:{status:'complete'}}}),publishFacebook:async()=>{finishes++;}} as any);
 await verify(f.ctx,(await f.queue.claim('publish'))!);assert.equal((await f.row()).stage,'published');assert.equal(finishes,0);
});
test('a known snapshot that becomes ready after 46 minutes can still be collected',async t=>{
 const f=await fixture();t.after(()=>f.close());const source=(await f.db.query(`INSERT INTO sources(tenant_id,platform,handle,name,url,snapshot_id,snapshot_status,snapshot_started_at) VALUES($1,'instagram','canal','Canal','https://instagram.com/canal','old-snapshot','running',now()-interval '46 minutes') RETURNING id`,[f.tenant])).rows[0].id;
 let triggers=0;f.ctx.brightDataFactory=()=>({trigger:async()=>{triggers++;return 'new-snapshot';},progress:async()=>'ready',results:async()=>[{url:'https://instagram.com/reel/Fresh123/',description:'Texto de origem',video_url:'https://cdninstagram.com/file.mp4'}]} as any);
 await enqueue(f.db,{tenantId:f.tenant,sourceId:source,kind:'collect',dedupeKey:'old-collect'});await collect(f.ctx,(await f.queue.claim('discovery'))!);
 assert.equal((await f.db.query('SELECT collected FROM sources WHERE id=$1',[source])).rows[0].collected,1);assert.equal(triggers,0);
});
test('a failed manual-import snapshot is cleared so an explicit retry can start a new collection',async t=>{
 const f=await fixture();t.after(()=>f.close());await f.db.query('DELETE FROM publications');await f.db.query(`UPDATE videos SET stage='queued',metadata=$2::jsonb WHERE id=$1`,[f.video,JSON.stringify({snapshotId:'failed-snapshot',snapshotState:'running',snapshotStartedAt:new Date().toISOString()})]);
 let triggers=0;f.ctx.brightDataFactory=()=>({progress:async()=>'failed',trigger:async()=>{triggers++;return 'fresh-snapshot';}} as any);
 const key=`download:${f.video}:v1`;await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'download',dedupeKey:key,payload:{version:1}});const first=(await f.queue.claim('io'))!;
 await assert.rejects(()=>download(f.ctx,first));assert.equal((await f.row()).metadata.snapshotId,undefined);
 await f.queue.fail(first,'Snapshot falhou',true);await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'download',dedupeKey:key,payload:{version:1,manualRetry:true,pollDeadline:new Date(Date.now()+2700000).toISOString()}});
 await download(f.ctx,(await f.queue.claim('io'))!);assert.equal((await f.row()).metadata.snapshotId,'fresh-snapshot');assert.equal(triggers,1);
});
test('a confirmed remote processing error after commit keeps manual verification accessible',async t=>{
 const f=await fixture('facebook');t.after(()=>f.close());await f.db.query(`UPDATE publications SET status='publishing',publish_started_at=now() WHERE id=$1`,[f.pub]);
 f.ctx.metaFactory=()=>({facebookStatus:async()=>({status:{publishing_phase:{status:'error'}}})} as any);
 await enqueue(f.db,{tenantId:f.tenant,videoId:f.video,kind:'verify',dedupeKey:'post-commit-error',payload:{publicationId:f.pub}});
 await verify(f.ctx,(await f.queue.claim('publish'))!);assert.equal((await f.publication()).status,'unknown');assert.equal((await f.row()).stage,'unknown');
});
test('production logout expires a valid secure Host cookie',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.NODE_ENV='production';f.config.APP_ORIGIN='https://studio.example.com';
 const app=await f.app();const res=await app.inject({method:'POST',url:'/api/auth/logout',headers:{...f.headers,origin:f.config.APP_ORIGIN,cookie:'__Host-vora_session=fixture-session'}});
 assert.equal(res.statusCode,200,res.body);const cookie=String(res.headers['set-cookie']);assert.match(cookie,/^__Host-vora_session=/);assert.match(cookie,/; Secure/);assert.match(cookie,/; Path=\//);assert.match(cookie,/Expires=Thu, 01 Jan 1970/);
});
