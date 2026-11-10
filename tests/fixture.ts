import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {loadConfig} from '../packages/core/src/config.ts';
import {Queue} from '../packages/core/src/queue.ts';
import {encryptSecret,sessionDigest} from '../packages/core/src/security.ts';
import {buildApp} from '../apps/api/src/app.ts';
import type {Context} from '../apps/worker/src/context.ts';
export async function fixture(network='instagram'){
 const sql=new PGlite();await sql.exec(await fs.readFile(new URL('../db/001-init.sql',import.meta.url),'utf8'));
 const db:any={query:async(text:string,values?:any[])=>{const r=await sql.query(text,values);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length};},connect:async()=>({...db,release(){}}),end:async()=>sql.close()};
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-regression-'));
 const config=loadConfig({DATABASE_URL:'postgres://unused/test',APP_ORIGIN:'http://localhost:4000',MASTER_KEY:Buffer.alloc(32,9).toString('base64'),NODE_ENV:'test',DATA_DIR:dir,BRIGHTDATA_KEY:'dummy-key',BRIGHTDATA_IG_DATASET:'gd_test'});
 const tenant=randomUUID(),video=randomUUID(),account=randomUUID(),pub=randomUUID(),user=randomUUID();
 await db.query('INSERT INTO tenants(id,name) VALUES($1,$2)',[tenant,'Regression']);
 await db.query(`INSERT INTO users(id,tenant_id,email,name,password_hash) VALUES($1,$2,'test@example.com','Teste','unused')`,[user,tenant]);
 await db.query(`INSERT INTO sessions(digest,user_id,tenant_id,csrf_digest,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 day')`,[sessionDigest('fixture-session'),user,tenant,sessionDigest('fixture-csrf')]);
 await db.query(`INSERT INTO videos(id,tenant_id,platform,external_id,source_url,title,caption,processed_url,stage,duration,caption_version,processed_version) VALUES($1,$2,'instagram','abc123','https://instagram.com/reel/abc123/','Vídeo teste','Descrição pronta.','https://videos.example.com/test.mp4','publishing',30,1,1)`,[video,tenant]);
 await db.query(`INSERT INTO accounts(id,tenant_id,network,remote_id,name,encrypted_token,enabled) VALUES($1,$2,$3,'123456','Conta teste',$4,true)`,[account,tenant,network,encryptSecret({accessToken:'dummy-token'},config.MASTER_KEY,tenant)]);
 await db.query(`INSERT INTO publications(id,tenant_id,video_id,account_id,status,container_id) VALUES($1,$2,$3,$4,'processing','container-one')`,[pub,tenant,video,account]);
 const queue=new Queue(db),ctx:Context={db,queue,config,signal:new AbortController().signal};
 let app:Awaited<ReturnType<typeof buildApp>>|undefined;
 const headers={cookie:'vora_session=fixture-session',origin:config.APP_ORIGIN,'x-csrf-token':'fixture-csrf'};
 return {db,sql,config,tenant,video,account,pub,queue,ctx,dir,headers,app:async()=>app||(app=await buildApp(config,db)),
  row:async()=> (await db.query('SELECT * FROM videos WHERE id=$1',[video])).rows[0],
  publication:async()=> (await db.query('SELECT * FROM publications WHERE id=$1',[pub])).rows[0],
  due:()=>db.query(`UPDATE pipeline_jobs SET run_after=now()-interval '1 second' WHERE state='available' AND kind<>'cleanup'`),
  close:async()=>{await app?.close();await sql.close();await fs.rm(dir,{recursive:true,force:true});}};
}
