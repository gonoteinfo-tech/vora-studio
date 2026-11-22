import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {validateFacebookCookies, withFacebookCookieFile} from '../packages/core/src/collector.ts';
import {collectInstagramReels, type InstagramGraphClient} from '../packages/core/src/instagram-discovery.ts';

const jar='# Netscape HTTP Cookie File\n.facebook.com\tTRUE\t/\tTRUE\t0\tc_user\tprivate-session\n';
test('Facebook session files reject other domains and are removed after extractor failures',async()=>{
  assert.throws(()=>validateFacebookCookies(jar.replace('.facebook.com','.instagram.com')));
  assert.throws(()=>validateFacebookCookies(jar.replace('\t0\t','\t1\t')),/expirada/);
  let filename='';
  await assert.rejects(()=>withFacebookCookieFile(jar,async file=>{
    filename=file!;
    assert.equal((await fs.stat(filename)).mode&0o777,0o600);
    assert.equal(await fs.readFile(filename,'utf8'),jar);
    throw new Error('failure');
  }),/failure/);
  await assert.rejects(()=>fs.stat(filename));
});

const options = {
  connection:{accessToken:'test-token',accounts:[{id:'123456',username:'estudio'}]},
  version:'v26.0', appSecret:'test-app-secret', handle:'canal', count:2
};
const reel={media_type:'VIDEO',media_product_type:'REELS',permalink:'https://www.instagram.com/reel/Fresh123/',media_url:'https://cdninstagram.com/video.mp4'};

test('Business Discovery uses the official token, filters out unavailable files and follows safe cursors',async()=>{
  let calls=0;
  const http:InstagramGraphClient=async <T>(url:string,opts:import('../packages/core/src/network.ts').HttpOptions)=>{
    const request=new URL(url);
    assert.equal(request.origin,'https://graph.facebook.com');
    assert.equal(request.pathname,'/v26.0/123456');
    assert.equal(opts.headers?.Authorization,'Bearer test-token');
    assert.equal(opts.redirects,0);
    assert.ok(!url.includes('test-token'));
    assert.match(request.searchParams.get('appsecret_proof')!,/^[a-f0-9]{64}$/);
    const fields=request.searchParams.get('fields')!;
    assert.match(fields,/^business_discovery\.username\(canal\)\{media\.limit\(50\)/);
    if (calls++===0) return {business_discovery:{media:{data:[{...reel,media_url:undefined},{...reel,media_product_type:'FEED'},{...reel,media_url:'https://invalid.example/video.mp4'}],paging:{cursors:{after:'QWZ0ZXI='}}}}} as T;
    assert.ok(fields.includes('.after(QWZ0ZXI=)'));
    return {business_discovery:{media:{data:[{...reel,caption:'Notícia.'},{...reel,permalink:'https://www.instagram.com/reel/Older123/'}]}}} as T;
  };
  const result=await collectInstagramReels({...options,http});
  assert.equal(calls,2);
  assert.deepEqual(result.map(r=>r.url),[reel.permalink,'https://www.instagram.com/reel/Older123/']);
  assert.equal(result[0].caption,'Notícia.');
});

test('owned account media can refresh an exact Reel and missing download permissions are surfaced',async()=>{
  const http:InstagramGraphClient=async <T>(url:string)=>{
    assert.equal(new URL(url).pathname,'/v26.0/123456/media');
    return {data:[{...reel,permalink:'https://www.instagram.com/reel/Other123/'},reel]} as T;
  };
  const [result]=await collectInstagramReels({...options,handle:'estudio',count:1,externalId:'Fresh123',http});
  assert.equal(result.video_url,reel.media_url);
  await assert.rejects(()=>collectInstagramReels({...options,http:async<T>()=>({business_discovery:{media:{data:[{...reel,media_url:undefined}]}}}) as T}),/sem arquivo disponível/);
});
