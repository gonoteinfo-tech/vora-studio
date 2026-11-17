import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {validateCookies,withCookieFile,parseGalleryOutput,collectInstagram} from '../packages/core/src/collector.ts';
import {loadConfig} from '../packages/core/src/config.ts';

const jar='# Netscape HTTP Cookie File\n.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tprivate-session\n';
test('sessions accept only valid Netscape cookies for their platform and reject expired login',()=>{
 assert.ok(validateCookies(jar,'instagram').includes('sessionid'));
 assert.throws(()=>validateCookies(jar.replace('.instagram.com','.evil.test'),'instagram'));
 assert.throws(()=>validateCookies(jar.replace('\t0\t','\t1\t'),'instagram'),/expirada/);
 assert.throws(()=>validateCookies('sessionid=secret','instagram'));
 assert.throws(()=>validateCookies(jar,'facebook'));
});
test('cookie files are private, separated, and removed even after extractor failure',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-cookie-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));let filename='';
 await assert.rejects(()=>withCookieFile(jar,'instagram',dir,async file=>{
  filename=file!;assert.equal((await fs.stat(filename)).mode&0o777,0o600);
  assert.equal(await fs.readFile(filename,'utf8'),jar);throw new Error('failure');
 }));
 await assert.rejects(()=>fs.stat(filename));
});
test('gallery metadata keeps video caption and canonical source and ignores image records',()=>{
 const records=[[2,{user:{username:'canal'}}],[3,'https://cdninstagram.com/photo.jpg',{post_url:'https://instagram.com/p/Other1/',extension:'jpg'}],[3,'https://cdninstagram.com/file.mp4',{post_shortcode:'Fresh123',description:'Texto de origem',user:{username:'canal'},post_date:'2026-11-17T12:00:00',extension:'mp4'}]];
 const rows=parseGalleryOutput(JSON.stringify(records));assert.equal(rows.length,1);assert.equal(rows[0].url,'https://www.instagram.com/reel/Fresh123/');assert.equal(rows[0].description,'Texto de origem');assert.equal(rows[0].video_url,'https://cdninstagram.com/file.mp4');
 assert.equal(parseGalleryOutput(records.map(x=>JSON.stringify(x)).join('\n')).length,1);
 assert.throws(()=>parseGalleryOutput('not-json'));
});
test('gallery JSON failures are handled even when its process exits successfully',()=>{
 for(const [failure,status] of [[{error:'HttpError',message:"'429 Too Many Requests' for 'https://www.instagram.com/api/?token=private-session'"},429],[{error:'HttpError',message:"'503 Service Unavailable' for 'https://www.instagram.com/api/'"},503],[{error:'HttpError',message:'Connection timed out private-session'},503],[{error:'ChallengeError',message:'challenge_required (403 Forbidden) for private-session'},401],[{error:'AuthorizationError',message:'private-session'},401],[{error:'NotFoundError',message:'private-session'},404]] as const){
  assert.throws(()=>parseGalleryOutput(JSON.stringify([[-1,failure]])),(e:any)=>e.status===status&&!e.message.includes('private-session'));
 }
});
test('local collection uses a guarded proxy, fixed arguments and deletes the session file',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-gallery-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const config=loadConfig({DATABASE_URL:'postgres://unused/test',APP_ORIGIN:'http://localhost:4000',MASTER_KEY:Buffer.alloc(32).toString('base64')});
 let file='';
 const rows=await collectInstagram('https://instagram.com/canal/',10,dir,config,jar,undefined,false,async(_bin,args)=>{
  assert.ok(args.includes('--config-ignore'));assert.match(args[args.indexOf('--proxy')+1],/^http:\/\/127\.0\.0\.1:/);
  assert.equal(args.at(-1),'https://www.instagram.com/canal/reels/');assert.equal(args[args.indexOf('--post-range')+1],'1-10');
  file=args[args.indexOf('--cookies')+1];assert.ok((await fs.readFile(file,'utf8')).includes('private-session'));
  return JSON.stringify([[3,'https://cdninstagram.com/file.mp4',{post_shortcode:'abc123',extension:'mp4'}]]);
 });
 assert.equal(rows.length,1);await assert.rejects(()=>fs.stat(file));
});
test('the largest supported batch allows Instagram pacing while remaining bounded',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-large-batch-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const config=loadConfig({DATABASE_URL:'postgres://unused/test',APP_ORIGIN:'http://localhost:4000',MASTER_KEY:Buffer.alloc(32).toString('base64')});
 await collectInstagram('https://instagram.com/canal/',50,dir,config,undefined,undefined,false,async(_bin,_args,options)=>{
  assert.ok(options.timeoutMs>=720000);assert.ok(options.timeoutMs<=1200000);
  return JSON.stringify([[3,'https://cdninstagram.com/video.mp4',{post_shortcode:'abc123',extension:'mp4'}]]);
 });
});
