import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {ProviderError,parseSourceUrl,parseVideoUrl} from './domain.ts';
import type {Config} from './config.ts';
import {runProcess} from './media.ts';
import {startEgressProxy} from './egress-proxy.ts';

export interface CollectorSessions {instagramCookies?:string;facebookCookies?:string}
export function validateCookies(input:string,platform:'instagram'|'facebook'):string {
 if(!input.trim())return '';
 if(Buffer.byteLength(input)>65536)throw new ProviderError('O arquivo de cookies deve ter até 64 KB.',400);
 const records:string[]=[];let authenticated=false;
 for(let line of input.replace(/\r\n?/g,'\n').split('\n')){
  if(line.startsWith('#HttpOnly_'))line=line.slice(10);
  else if(!line.trim()||line.startsWith('#'))continue;
  const fields=line.split('\t'),domain=fields[0]?.replace(/^\./,'').toLowerCase();
  if(fields.length!==7||!(domain===`${platform}.com`||domain?.endsWith(`.${platform}.com`))||!['TRUE','FALSE'].includes(fields[1])||!['TRUE','FALSE'].includes(fields[3])||!/^\d+$/.test(fields[4])||!fields[2].startsWith('/')||!fields[5]||/[\u0000-\u001f\u007f]/.test(fields.join('')))throw new ProviderError(`Use cookies Netscape válidos apenas do ${platform}.`,400);
  const expires=Number(fields[4]);
  if(expires&&expires*1000<=Date.now()){
   if(fields[5]===(platform==='instagram'?'sessionid':'c_user'))throw new ProviderError('A sessão está expirada. Exporte cookies recentes do navegador.',400);
   continue;
  }
  records.push(line);
  if(fields[5]===(platform==='instagram'?'sessionid':'c_user')&&fields[6])authenticated=true;
 }
 if(!authenticated)throw new ProviderError(`O arquivo não contém uma sessão do ${platform}. Exporte os cookies com sua conta conectada.`,400);
 return '# Netscape HTTP Cookie File\n'+records.join('\n')+'\n';
}
export async function withCookieFile<T>(cookies:string|undefined,platform:'instagram'|'facebook',directory:string,work:(file?:string)=>Promise<T>):Promise<T>{
 if(!cookies)return work();
 const value=validateCookies(cookies,platform),sessionDir=await fs.mkdtemp(path.join(os.tmpdir(),'vora-session-')),filename=path.join(sessionDir,`session-${randomUUID()}.txt`);
 try{await fs.writeFile(filename,value,{mode:0o600,flag:'wx'});return await work(filename);}finally{await fs.rm(sessionDir,{recursive:true,force:true});}
}
export function parseGalleryOutput(output:string):any[]{
 let messages:any[];
 try{const parsed=JSON.parse(output);messages=Array.isArray(parsed)&&typeof parsed[0]==='number'?[parsed]:parsed;}
 catch{try{messages=output.split('\n').filter(x=>x.trim()).map(x=>JSON.parse(x));}catch{throw new ProviderError('O coletor local retornou metadados inválidos.',502);}}
 if(!Array.isArray(messages))throw new ProviderError('O coletor local retornou metadados inválidos.',502);
 const rows:any[]=[];
 let failure:any;
 for(const item of messages){
  if(Array.isArray(item)&&item[0]===-1&&item[1]&&typeof item[1]==='object'){failure=item[1];continue;}
  if(!Array.isArray(item)||item[0]!==3||typeof item[1]!=='string'||!item[2]||typeof item[2]!=='object')continue;
  const data=item[2];
  if(!data.video_url&&!['mp4','webm','mov'].includes(data.extension))continue;
  const url=data.post_url||(data.post_shortcode||data.shortcode?`https://www.instagram.com/reel/${data.post_shortcode||data.shortcode}/`:undefined);
  if(!url)continue;
  rows.push({url,video_url:data.video_url||item[1],description:String(data.description||data.caption||''),username:data.user?.username||data.username||'',timestamp:data.post_date||data.date});
 }
 // gallery-dl DataJob can return exit code 0 while placing a failure in JSON.
 if(!rows.length&&failure){
  const status=String(failure.message||'').match(/^\s*['"]?([45]\d\d)\b|\bHTTP\s*([45]\d\d)\b/i);
  const code=Number(status?.[1]||status?.[2]);
  if(failure.error==='RateLimitError'||code===429)throw new ProviderError('O Instagram limitou a coleta local. A próxima tentativa respeitará uma espera.',429,'60');
  if(failure.error==='ChallengeError')throw new ProviderError('O Instagram pediu uma confirmação de acesso. Resolva o aviso na sua conta e importe uma sessão recente em Coleta gratuita.',401);
  if(['AuthenticationError','AuthorizationError','AuthError'].includes(failure.error)||code===401||code===403)throw new ProviderError('O Instagram recusou o acesso. Importe uma sessão recente em Coleta gratuita e confira o acesso ao perfil.',401);
  if(failure.error==='NotFoundError'||code===404)throw new ProviderError('O perfil ou Reel não foi encontrado pelo coletor local.',404);
  if(code>=500||(failure.error==='HttpError'&&(!code||code===408)))throw new ProviderError('A conexão com o Instagram está temporariamente indisponível para a coleta local.',503);
  throw new ProviderError('O coletor local não conseguiu acessar este conteúdo. Confira o perfil e renove a sessão em Coleta gratuita.',400);
 }
 return rows;
}
export async function collectInstagram(url:string,count:number,directory:string,config:Config,cookies?:string,signal?:AbortSignal,direct=false,runner:typeof runProcess=runProcess):Promise<any[]>{
 const parsed=direct?parseVideoUrl(url):parseSourceUrl(url);
 if(parsed.platform!=='instagram')throw new ProviderError('Use uma fonte ou um Reel do Instagram.',400);
 const source=direct?parsed.canonicalUrl:`https://www.instagram.com/${parseSourceUrl(url).handle}/reels/`;
 const limit=Math.max(1,Math.min(50,Math.floor(count))),proxy=await startEgressProxy();
 try{return await withCookieFile(cookies,'instagram',directory,async cookieFile=>{
  const args=['--config-ignore','--dump-json','--no-input','--no-colors','--cache-file',':memory:','--proxy',proxy.url,'--retries','1','--http-timeout','20','--post-range',`1-${limit}`,'--range',`1-${limit}`,'-o','extractor.cookies-update=false','-o','extractor.instagram.user-cache=memory','-o','extractor.instagram.previews=false',...(cookieFile?['--cookies',cookieFile]:[]),source];
  let output:string;
  // Instagram's extractor paces individual metadata requests (6–12 s each).
  // Large supported batches need more time than a single Reel, without an unbounded job.
  const timeoutMs=Math.min(1200000,120000+limit*20000);
  try{output=await runner(config.GALLERYDL_BIN,args,{cwd:directory,timeoutMs,signal,maxOutput:8*1024*1024});}
  catch(error){
   if(error instanceof ProviderError&&error.status===408)throw error;
   if(error instanceof ProviderError&&error.message.includes('não está disponível'))throw error;
   throw new ProviderError(cookieFile?'O Instagram recusou a coleta local. Confira se o perfil existe e está acessível e importe uma sessão recente em Coleta gratuita. Se houver desafio ou bloqueio temporário, resolva no Instagram e tente depois.':'O Instagram não permitiu a coleta anônima. Importe os cookies da sua sessão em Configurações → Conexões → Coleta gratuita.',cookieFile?400:401);
  }
  const rows=parseGalleryOutput(output).slice(0,limit);
  if(!rows.length)throw new ProviderError('Nenhum vídeo foi retornado pelo Instagram. Confira a fonte e atualize a sessão em Coleta gratuita.',400);
  return rows;
 });}finally{await proxy.close();}
}
