import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueue} from '../packages/core/src/queue.ts';
import {collect,discover} from '../apps/worker/src/discovery.ts';
import {integration,saveIntegration} from '../packages/core/src/db.ts';
import {redactSecrets} from '../packages/core/src/security.ts';
import {fixture} from './fixture.ts';

const instagramCookies='# Netscape HTTP Cookie File\n.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tprivate-session\n';
const metaDiscovery={accessToken:'authorized-user-token',accounts:[{id:'123456',username:'estudio'}]};
const facebookCookies='# Netscape HTTP Cookie File\n.facebook.com\tTRUE\t/\tTRUE\t0\tc_user\tprivate-facebook\n';
test('local source resumes a legacy unknown run, never calls Apify, and deduplicates results',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.COLLECTOR_PROVIDER='local';let calls=0;
 await saveIntegration(f.db,f.tenant,'collector',{instagramCookies},f.config.MASTER_KEY);
 await saveIntegration(f.db,f.tenant,'instagram-discovery',metaDiscovery,f.config.MASTER_KEY);
 const source=(await f.db.query(`INSERT INTO sources(tenant_id,platform,handle,name,url,snapshot_status,snapshot_id) VALUES($1,'instagram','canal','Canal','https://instagram.com/canal','unknown','legacy-paid-run') RETURNING id`,[f.tenant])).rows[0].id;
 f.ctx.apifyFactory=()=>{throw new Error('PAID PROVIDER MUST NOT BE CALLED');};
 f.ctx.instagramGraph=async<T>(url:string,options:import('../packages/core/src/network.ts').HttpOptions)=>{
  calls++;assert.equal(new URL(url).hostname,'graph.facebook.com');assert.equal(options.headers?.Authorization,'Bearer authorized-user-token');
  assert.ok(!url.includes('private-session'));
  return {business_discovery:{media:{data:[{media_type:'VIDEO',media_product_type:'REELS',permalink:'https://instagram.com/reel/Native123/',caption:'Uma notícia.',media_url:'https://cdninstagram.com/video.mp4'}]}}} as T;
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
test('legacy Instagram session cannot be imported again and can be removed without losing Facebook access',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.COLLECTOR_PROVIDER='local';const app=await f.app();
 await saveIntegration(f.db,f.tenant,'collector',{instagramCookies,facebookCookies},f.config.MASTER_KEY);
 await saveIntegration(f.db,f.tenant,'instagram-discovery',metaDiscovery,f.config.MASTER_KEY);
 const view=await app.inject({method:'GET',url:'/api/settings',headers:f.headers});
 assert.equal(view.json().integrations.collector,true);assert.equal(view.json().integrations.instagramSession,true);
 assert.ok(!view.body.includes('private-session'));assert.ok(!view.body.includes('authorized-user-token'));
 const invalid=await app.inject({method:'POST',url:'/api/integrations/collector',headers:f.headers,payload:{instagramCookies}});
 assert.equal(invalid.statusCode,400);assert.ok(!invalid.body.includes('private-session'));
 const removed=await app.inject({method:'POST',url:'/api/integrations/collector',headers:f.headers,payload:{instagramCookies:''}});
 assert.equal(removed.statusCode,200,removed.body);
 const stored=await integration(f.db,f.tenant,'collector',f.config.MASTER_KEY);
 assert.deepEqual(stored,{facebookCookies});
 assert.deepEqual(redactSecrets({instagramCookies:'private-session',facebookCookies:'private-facebook'}),{instagramCookies:'[oculto]',facebookCookies:'[oculto]'});
});

test('collection authorization requests its own permissions without changing the publishing authorization',async t=>{
 const f=await fixture();t.after(()=>f.close());f.config.META_APP_ID='test-app';f.config.META_APP_SECRET='test-secret';
 const app=await f.app();
 for (const discovery of [true,false]) {
  const response=await app.inject({method:'GET',url:'/api/integrations/meta/connect'+(discovery?'?purpose=discovery':''),headers:f.headers});
  assert.equal(response.statusCode,302,response.body);
  const url=new URL(response.headers.location!);
  assert.equal(url.searchParams.get('scope')!.includes('instagram_manage_insights'),discovery);
  assert.equal(url.searchParams.get('scope')!.includes('instagram_content_publish'),!discovery);
  assert.equal(url.searchParams.get('state')!.startsWith('discovery.'),discovery);
 }
});
