import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueue} from '../packages/core/src/queue.ts';
import {collect,discover} from '../apps/worker/src/discovery.ts';
import {saveIntegration} from '../packages/core/src/db.ts';
import {redactSecrets} from '../packages/core/src/security.ts';
import {fixture} from './fixture.ts';

const instagramCookies='# Netscape HTTP Cookie File\n.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tprivate-session\n';
const facebookCookies='# Netscape HTTP Cookie File\n.facebook.com\tTRUE\t/\tTRUE\t0\tc_user\tprivate-facebook\n';
test('local source resumes a legacy unknown run, never calls Apify, and deduplicates results',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.COLLECTOR_PROVIDER='local';let calls=0;
 await saveIntegration(f.db,f.tenant,'collector',{instagramCookies},f.config.MASTER_KEY);
 const source=(await f.db.query(`INSERT INTO sources(tenant_id,platform,handle,name,url,snapshot_status,snapshot_id) VALUES($1,'instagram','canal','Canal','https://instagram.com/canal','unknown','legacy-paid-run') RETURNING id`,[f.tenant])).rows[0].id;
 f.ctx.apifyFactory=()=>{throw new Error('PAID PROVIDER MUST NOT BE CALLED');};
 f.ctx.localCollector=async(url,count,_dir,_config,cookies)=>{
  calls++;assert.equal(url,'https://instagram.com/canal');assert.equal(count,10);assert.equal(cookies,instagramCookies);
  return [{url:'https://instagram.com/reel/Native123/',description:'Uma notícia.',video_url:'https://cdninstagram.com/video.mp4'}];
 };
 for(const key of ['first','second']){
  await enqueue(f.db,{tenantId:f.tenant,sourceId:source,kind:'collect',dedupeKey:key});
  await collect(f.ctx,(await f.queue.claim('discovery'))!);
 }
 assert.equal(calls,2);
 const saved=(await f.db.query('SELECT * FROM sources WHERE id=$1',[source])).rows[0];
 assert.equal(saved.snapshot_status,'ready');assert.equal(saved.snapshot_id,null);assert.equal(saved.collected,1);
 assert.equal((await f.db.query(`SELECT * FROM pipeline_jobs WHERE source_id IS NULL AND kind='download'`)).rows.length,1);
});
test('Facebook profile limit is explicit and never triggers a paid fallback',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.COLLECTOR_PROVIDER='local';
 const source=(await f.db.query(`INSERT INTO sources(tenant_id,platform,handle,name,url) VALUES($1,'facebook','canal','Canal','https://facebook.com/canal') RETURNING id`,[f.tenant])).rows[0].id;
 f.ctx.apifyFactory=()=>{throw new Error('paid fallback');};
 await enqueue(f.db,{tenantId:f.tenant,sourceId:source,kind:'discover',dedupeKey:'fb-native'});
 const job=(await f.queue.claim('discovery'))!;
 await assert.rejects(()=>discover(f.ctx,job),/links diretos/);
});
test('session API encrypts credentials, preserves the other platform, and returns only status flags',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.COLLECTOR_PROVIDER='local';const app=await f.app();
 let response=await app.inject({method:'POST',url:'/api/integrations/collector',headers:f.headers,payload:{instagramCookies}});assert.equal(response.statusCode,200,response.body);
 response=await app.inject({method:'POST',url:'/api/integrations/collector',headers:f.headers,payload:{facebookCookies}});assert.equal(response.statusCode,200,response.body);
 response=await app.inject({method:'GET',url:'/api/settings',headers:f.headers});assert.equal(response.statusCode,200,response.body);
 assert.equal(response.json().integrations.collector,true);assert.equal(response.json().integrations.instagramSession,true);assert.equal(response.json().integrations.facebookSession,true);
 assert.ok(!response.body.includes('private-session'));assert.ok(!response.body.includes('private-facebook'));
 const row=(await f.db.query(`SELECT encrypted_secret FROM integrations WHERE tenant_id=$1 AND provider='collector'`,[f.tenant])).rows[0];assert.ok(!String(row.encrypted_secret).includes('private-session'));
 response=await app.inject({method:'POST',url:'/api/integrations/collector',headers:f.headers,payload:{instagramCookies:instagramCookies.replace('.instagram.com','.evil.test')}});assert.equal(response.statusCode,422);
 response=await app.inject({method:'POST',url:'/api/integrations/collector',headers:f.headers,payload:{instagramCookies:''}});assert.equal(response.statusCode,200,response.body);
 response=await app.inject({method:'GET',url:'/api/settings',headers:f.headers});assert.equal(response.json().integrations.instagramSession,false);assert.equal(response.json().integrations.facebookSession,true);
 assert.deepEqual(redactSecrets({instagramCookies:'private-session',facebookCookies:'private-facebook'}),{instagramCookies:'[oculto]',facebookCookies:'[oculto]'});
});
