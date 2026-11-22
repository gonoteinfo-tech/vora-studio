import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {ProviderError} from './domain.ts';

export interface CollectorSessions {instagramCookies?:string;facebookCookies?:string}
export function validateFacebookCookies(input:string):string {
 if(!input.trim())return '';
 if(Buffer.byteLength(input)>65536)throw new ProviderError('O arquivo de cookies deve ter até 64 KB.',400);
 const records:string[]=[];let authenticated=false;
 for(let line of input.replace(/\r\n?/g,'\n').split('\n')){
  if(line.startsWith('#HttpOnly_'))line=line.slice(10);
  else if(!line.trim()||line.startsWith('#'))continue;
  const fields=line.split('\t'),domain=fields[0]?.replace(/^\./,'').toLowerCase();
  if(fields.length!==7||!(domain==='facebook.com'||domain?.endsWith('.facebook.com'))||!['TRUE','FALSE'].includes(fields[1])||!['TRUE','FALSE'].includes(fields[3])||!/^\d+$/.test(fields[4])||!fields[2].startsWith('/')||!fields[5]||/[\u0000-\u001f\u007f]/.test(fields.join('')))throw new ProviderError('Use cookies Netscape válidos apenas do Facebook.',400);
  const expires=Number(fields[4]);
  if(expires&&expires*1000<=Date.now()){
   if(fields[5]==='c_user')throw new ProviderError('A sessão está expirada. Exporte cookies recentes do navegador.',400);
   continue;
  }
  records.push(line);
  if(fields[5]==='c_user'&&fields[6])authenticated=true;
 }
 if(!authenticated)throw new ProviderError('O arquivo não contém uma sessão do Facebook. Exporte os cookies com sua conta conectada.',400);
 return '# Netscape HTTP Cookie File\n'+records.join('\n')+'\n';
}
export async function withFacebookCookieFile<T>(cookies:string|undefined,work:(file?:string)=>Promise<T>):Promise<T>{
 if(!cookies)return work();
 const value=validateFacebookCookies(cookies),sessionDir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-session-')),filename=path.join(sessionDir,`session-${randomUUID()}.txt`);
 try{await fs.writeFile(filename,value,{mode:0o600,flag:'wx'});return await work(filename);}finally{await fs.rm(sessionDir,{recursive:true,force:true});}
}
