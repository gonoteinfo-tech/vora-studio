import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
if(fs.existsSync('.env')){console.error('O arquivo .env já existe. Nenhum segredo foi substituído.');process.exit(1);}
const password=randomBytes(32).toString('hex'),master=randomBytes(32).toString('base64');
let env=fs.readFileSync('.env.example','utf8').replace('POSTGRES_PASSWORD=SUBSTITUA_POR_UM_SEGREDO_ALEATORIO',`POSTGRES_PASSWORD=${password}`).replace('MASTER_KEY=SUBSTITUA_POR_32_BYTES_EM_BASE64',`MASTER_KEY=${master}`).replace('DATABASE_URL=postgres://vora:SUA_SENHA@127.0.0.1:5432/vora',`DATABASE_URL=postgres://vora:${password}@127.0.0.1:5432/vora`);
fs.writeFileSync('.env',env,{mode:0o600,flag:'wx'});
console.log('.env criado com segredos aleatórios. Edite APP_ORIGIN e VORA_DOMAIN antes de iniciar em produção. Guarde uma cópia segura da MASTER_KEY; não compartilhe este arquivo.');
