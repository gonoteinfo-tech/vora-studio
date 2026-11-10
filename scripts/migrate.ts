import {createDb,migrate} from '../packages/core/src/db.ts';
import {loadConfig} from '../packages/core/src/config.ts';
const config=loadConfig(),db=createDb(config.DATABASE_URL);
try{await migrate(db);console.log('Banco atualizado.');}finally{await db.end();}
