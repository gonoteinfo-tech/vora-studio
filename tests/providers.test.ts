import test from 'node:test';
import assert from 'node:assert/strict';
import { BrightData, CaptionAI, MetaPublisher, normalizeCollected } from '../packages/core/src/providers.ts';
import { ProviderError } from '../packages/core/src/domain.ts';
test('Bright Data collection requests several items and reuses a snapshot for polling', async () => {
  const calls:any[]=[];
  const http:any=async(url:string,options:any)=>{calls.push({url,options});return url.includes('/trigger')?{snapshot_id:'snapshot-one'}:{status:'running'};};
  const provider=new BrightData({apiKey:'not-a-real-key',instagramDataset:'gd_test'},http);
  assert.equal(await provider.trigger('instagram','https://instagram.com/example',10),'snapshot-one');
  assert.match(calls[0].url,/limit_per_input=10/);
  assert.equal(JSON.parse(calls[0].options.body)[0].num_of_posts,10);
  await provider.progress('snapshot-one');await provider.progress('snapshot-one');
  assert.equal(calls.filter(c=>c.url.includes('/trigger')).length,1);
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
  const list=normalizeCollected([{url:'https://instagram.com/reel/ABC123/?utm_source=x',description:'Texto',video_url:'https://cdninstagram.com/file.mp4'},{url:'https://evil.test/whatever'}],'instagram','canal');
  assert.equal(list.length,1);assert.equal(list[0].externalId,'ABC123');
});
