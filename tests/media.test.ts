import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProcess, probeMedia, processMedia, validateMedia, canRemux } from '../packages/core/src/media.ts';
import { loadConfig } from '../packages/core/src/config.ts';
test('FFmpeg produces a playable normalized video and thumbnail from a silent landscape input',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-media-'));
 const config=loadConfig({DATABASE_URL:'postgres://unused/test',APP_ORIGIN:'http://localhost:4000',MASTER_KEY:Buffer.alloc(32).toString('base64'),NODE_ENV:'test'});
 const input=path.join(dir,'input.mp4'),output=path.join(dir,'output.mp4'),thumb=path.join(dir,'thumbnail.jpg');
 await runProcess('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=green:s=320x180:r=24','-t','4','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',input],{cwd:dir,timeoutMs:15000});
 const source=await probeMedia(input,config);assert.equal(source.hasAudio,false);
 await processMedia(input,output,thumb,config,{watermarkPosition:'bottom-right',watermarkScale:14},undefined);
 const result=await probeMedia(output,config);
 assert.equal(result.width,1080);assert.equal(result.height,1920);assert.equal(result.videoCodec,'h264');assert.equal(result.hasAudio,true);assert.equal(result.audioCodec,'aac');assert.equal(result.sampleRate,48000);assert.equal(result.channels,2);
 assert.equal(canRemux(result),true);assert.ok((await fs.stat(thumb)).size>100);
 await fs.rm(dir,{recursive:true,force:true});
});
test('media validation rejects long or oversized files and requires a real video stream',()=>{
 const valid:any={duration:30,size:1000,width:1080,height:1920};validateMedia(valid,512*1024*1024,900);
 assert.throws(()=>validateMedia({...valid,duration:901},512*1024*1024,900));
 assert.throws(()=>validateMedia({...valid,size:999999999},512*1024*1024,900));
 assert.throws(()=>validateMedia({...valid,width:0},512*1024*1024,900));
});
