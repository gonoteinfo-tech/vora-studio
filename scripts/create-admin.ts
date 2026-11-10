import {createInterface} from 'node:readline/promises';
import {z} from 'zod';
import {createDb,migrate,transaction} from '../packages/core/src/db.ts';
import {loadConfig} from '../packages/core/src/config.ts';
import {hashPassword} from '../packages/core/src/security.ts';
import {DEFAULT_SETTINGS} from '../packages/core/src/domain.ts';
async function hiddenPassword(){
 if(!process.stdin.isTTY){let value='';for await(const chunk of process.stdin){value+=chunk.toString();if(value.length>300)throw new Error('Senha muito longa.');}return value.replace(/\r?\n$/,'');}
 return new Promise<string>((resolve,reject)=>{
  process.stdout.write('Senha (mínimo de 12 caracteres): ');let value='';process.stdin.setRawMode(true);process.stdin.resume();process.stdin.setEncoding('utf8');
  const finish=()=>{process.stdin.setRawMode(false);process.stdin.pause();process.stdin.off('data',onData);process.stdout.write('\n');};
  const onData=(data:string)=>{for(const c of data){if(c==='\u0003'){finish();reject(new Error('Cancelado.'));return;}if(c==='\r'||c==='\n'){finish();resolve(value);return;}if(c==='\u007f'||c==='\b'){if(value.length){value=value.slice(0,-1);process.stdout.write('\b \b');}}else if(c>=' '&&value.length<256){value+=c;process.stdout.write('•');}}};
  process.stdin.on('data',onData);
 });
}
const config=loadConfig(),db=createDb(config.DATABASE_URL);
try{
 await migrate(db);
 let email=process.argv[2];
 if(!email){if(!process.stdin.isTTY)throw new Error('Informe o e-mail como argumento.');const rl=createInterface({input:process.stdin,output:process.stdout});email=await rl.question('E-mail do proprietário: ');rl.close();}
 email=z.email().parse(email).trim().toLowerCase();
 const workspace=(process.argv[3]||'Meu estúdio').slice(0,80),password=await hiddenPassword(),hash=await hashPassword(password);
 await transaction(db,async c=>{
  const tenant=(await c.query('INSERT INTO tenants(name,settings) VALUES($1,$2) RETURNING id',[workspace,JSON.stringify(DEFAULT_SETTINGS)])).rows[0].id;
  await c.query('INSERT INTO users(tenant_id,email,name,password_hash) VALUES($1,$2,$3,$4)',[tenant,email,email.split('@')[0].slice(0,60),hash]);
 });console.log('Proprietário criado. Entre no painel com o e-mail e a senha informados.');
}catch(error:any){console.error(error.code==='23505'?'Este e-mail já possui uma conta.':'Não foi possível criar a conta. Confira os campos e a configuração do banco.');process.exitCode=1;}finally{await db.end();}
