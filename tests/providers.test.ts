import test from 'node:test';
import assert from 'node:assert/strict';
import { Apify, CaptionAI, MetaPublisher, normalizeCollected } from '../packages/core/src/providers.ts';
import { ProviderError } from '../packages/core/src/domain.ts';
test('Apify rejection keeps retry information and identifies the failing integration without remote secrets',async()=>{
 const provider=new Apify({apiToken:'fake-token'},async()=>{throw new ProviderError('remote-secret',429,'75');});
 await assert.rejects(()=>provider.trigger('instagram','https://instagram.com/example',10),(e:any)=>e.status===429&&e.retryAfter==='75'&&e.message.includes('Apify')&&!e.message.includes('remote-secret'));
});
test('Apify starts an actor run, polls it, and reads that run dataset', async () => {
  const calls:any[]=[];
  const http:any=async(url:string,options:any)=>{calls.push({url,options});if(url.includes('/runs'))return {data:{id:'run-one',status:'READY',defaultDatasetId:'dataset-one'}};if(url.includes('/actor-runs/'))return {data:{id:'run-one',status:'SUCCEEDED',defaultDatasetId:'dataset-one'}};return [{url:'https://instagram.com/reel/ABC123/',caption:'Texto',videoUrl:'https://cdninstagram.com/file.mp4'}];};
  const provider=new Apify({apiToken:'not-a-real-key'} as any,http);
  assert.equal(await provider.trigger('instagram','https://instagram.com/example',10),'run-one');
  assert.match(calls[0].url,/acts\/apify~instagram-reel-scraper\/runs/);
  assert.deepEqual(JSON.parse(calls[0].options.body),{username:['https://instagram.com/example'],resultsLimit:10});
  assert.equal(await provider.progress('run-one'),'ready');
  const rows=await provider.results('run-one');
  assert.equal(rows.length,1);assert.match(calls[3].url,/datasets\/dataset-one\/items/);
});
test('AI structured output is validated and quota errors do not trigger blind fallback', async () => {
  let calls=0;
  const http:any=async()=>{calls++;return {candidates:[{content:{parts:[{text:JSON.stringify({caption:'Obra anunciada em Goiânia.',hashtags:['viral','Goiânia','Obras']})}]}}]};};
  const ai=new CaptionAI('dummy-key',http);const result=await ai.generate('Descrição original.','Preserve os fatos.','gemini-3.5-flash-lite');
  assert.ok(result.text.includes('#Goiânia'));assert.ok(!result.text.includes('#viral'));
  const rateLimited=new CaptionAI('dummy-key',async()=>{calls++;throw new ProviderError('quota',429,'120');});
  const before=calls;await assert.rejects(()=>rateLimited.generate('x','x','gemini-3.5-flash-lite'));assert.equal(calls-before,1);
});
test('Meta marks commit transport failures as ambiguous to prevent duplicate publication', async () => {
  const meta=new MetaPublisher('v26.0','token',async()=>{throw new Error('connection reset');});
  await assert.rejects(()=>meta.publishInstagram('123','456'),(e:any)=>e instanceof ProviderError&&e.ambiguous===true);
});
test('Facebook hosted upload uses R2 URL rather than reading the video into memory', async () => {
  const calls:any[]=[];
  const meta=new MetaPublisher('v26.0','token',async(url,options)=>{calls.push({url,options});return {success:true} as any;});
  await meta.uploadFacebook('123','https://videos.example.com/video.mp4');
  assert.equal(calls[0].options.headers.file_url,'https://videos.example.com/video.mp4');
  assert.equal(calls[0].options.body,undefined);
});
test('collection normalizes tracking URLs into the same deduplication identity',()=>{
  const list=normalizeCollected([{url:'https://instagram.com/reel/ABC123/?utm_source=x',caption:'Texto',videoUrl:'https://cdninstagram.com/file.mp4'},{url:'https://evil.test/whatever'}],'instagram','canal');
  assert.equal(list.length,1);assert.equal(list[0].externalId,'ABC123');
});
