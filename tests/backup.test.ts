import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {gunzipSync} from 'node:zlib';
const exec=promisify(execFile),script=fileURLToPath(new URL('../scripts/backup.sh',import.meta.url));
for(const partial of [false,true])test(`backup fails safely when pg_dump fails ${partial?'midstream':'before writing'}`,async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-backup-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));await fs.mkdir(path.join(dir,'bin'));
 await fs.writeFile(path.join(dir,'bin','docker'),`#!/bin/sh\n${partial?"printf 'PARTIAL SQL\\n'\n":''}exit 1\n`,{mode:0o755});
 let result:any;try{await exec('sh',[script],{cwd:dir,env:{...process.env,PATH:path.join(dir,'bin')+':'+process.env.PATH}});}catch(e){result=e;}
 assert.ok(result?.code!==0&&result?.code!==undefined,'backup must return a failing exit status');assert.equal(String(result?.stdout||'').includes('salvo em'),false);
 const files=await fs.readdir(path.join(dir,'backups'));assert.equal(files.filter(x=>x.endsWith('.gz')||x.endsWith('.part')).length,0);
});
test('successful backup is a valid compressed SQL file',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-backup-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));await fs.mkdir(path.join(dir,'bin'));
 await fs.writeFile(path.join(dir,'bin','docker'),"#!/bin/sh\nprintf 'CREATE TABLE verified(id int);\\n'\n",{mode:0o755});
 await exec('sh',[script],{cwd:dir,env:{...process.env,PATH:path.join(dir,'bin')+':'+process.env.PATH}});
 const files=(await fs.readdir(path.join(dir,'backups'))).filter(x=>x.endsWith('.gz'));assert.equal(files.length,1);assert.match(gunzipSync(await fs.readFile(path.join(dir,'backups',files[0]))).toString(),/CREATE TABLE verified/);
});
