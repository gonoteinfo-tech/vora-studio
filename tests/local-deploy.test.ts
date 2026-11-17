import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
for(const failBuild of [false,true])test(`local deployment preserves secrets and ${failBuild?'stops on build failure':'requires healthy containers'}`,async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-deploy-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await fs.mkdir(path.join(dir,'scripts'));await fs.mkdir(path.join(dir,'bin'));
 for(const name of ['backup.sh','update-free-collector.sh'])await fs.copyFile(new URL(`../scripts/${name}`,import.meta.url),path.join(dir,'scripts',name));
 await fs.writeFile(path.join(dir,'.env'),'MASTER_KEY=do-not-change\nWORKER_IO_CONCURRENCY=3bad\nCOLLECTOR_PROVIDER=apify\n',{mode:0o600});
 await fs.writeFile(path.join(dir,'bin','docker'),`#!/bin/sh
printf '%s\n' "$*" >> "$VORA_DEPLOY_TRACE"
case "$*" in
  *pg_dump*) printf 'CREATE TABLE verified(id int);\n';;
  *"build --pull api"*) test "$VORA_FAIL_BUILD" != '1';;
esac
`,{mode:0o755});
 let error:any,result:any;
 try{result=await exec('sh',[path.join(dir,'scripts','update-free-collector.sh')],{cwd:dir,env:{...process.env,PATH:path.join(dir,'bin')+':'+process.env.PATH,VORA_DEPLOY_TRACE:path.join(dir,'trace'),VORA_FAIL_BUILD:failBuild?'1':'0'}});}catch(e){error=e;}
 const env=await fs.readFile(path.join(dir,'.env'),'utf8'),trace=await fs.readFile(path.join(dir,'trace'),'utf8');
 assert.ok(env.includes('MASTER_KEY=do-not-change'));assert.ok(env.includes('WORKER_IO_CONCURRENCY=3\n'));assert.ok(env.includes('COLLECTOR_PROVIDER=local\n'));
 assert.equal((await fs.stat(path.join(dir,'.env'))).mode&0o777,0o600);
 assert.equal(trace.includes('up -d'),!failBuild);assert.equal(Boolean(error),failBuild);
 assert.ok(!String(result?.stdout||error?.stdout||'').includes('do-not-change'));
 if(!failBuild)assert.ok(trace.includes('--wait --wait-timeout 180'));
 assert.equal((await fs.readdir(path.join(dir,'backups'))).filter(name=>name.endsWith('.gz')).length,1);
});
