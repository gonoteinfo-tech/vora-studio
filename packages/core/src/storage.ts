import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { integration, type Connection } from './db.ts';
import type { Config } from './config.ts';
import { ProviderError } from './domain.ts';
import { randomUUID } from 'node:crypto';
export interface R2Config {accountId?:string;endpoint?:string;bucket:string;accessKeyId:string;secretAccessKey:string;publicBaseUrl:string}
export function r2Endpoint(value: Pick<R2Config,'accountId'|'endpoint'>): string {
 if(!value.endpoint&&!value.accountId)throw new ProviderError('R2: falta o Account ID. Abra Configurações → Conexões → Cloudflare R2 e salve a conexão completa. Se usar o .env, preencha R2_ENDPOINT com o endereço S3 da sua conta.',400);
 const raw=value.endpoint||`https://${value.accountId}.r2.cloudflarestorage.com`;
 let url:URL;
 try{url=new URL(raw);}catch{throw new ProviderError('R2: endpoint inválido. Copie o endereço S3 API nas configurações do bucket.',400);}
 if(url.protocol!=='https:'||! /^[a-f0-9]{32}(?:\.(?:eu|us|fedramp))?\.r2\.cloudflarestorage\.com$/.test(url.hostname)||url.username||url.password||url.port||url.search||url.hash||url.pathname!=='/')throw new ProviderError('R2: endpoint inválido. Use o endereço S3 API da conta, com Account ID válido e sem o nome do bucket no endereço.',400);
 return url.origin;
}
export function r2UploadError(error: unknown): ProviderError {
 const e=error as {name?:string;code?:string;$metadata?:{httpStatusCode?:number}}|null;
 const name=e?.name, status=e?.$metadata?.httpStatusCode;
 if(name==='InvalidAccessKeyId')return new ProviderError('R2: Access Key ID inválido. Gere credenciais S3 do R2 e salve a conexão novamente.',401);
 if(name==='SignatureDoesNotMatch')return new ProviderError('R2: assinatura inválida. Confira o Secret Access Key, o Account ID e o relógio da VPS.',401);
 if(name==='NoSuchBucket')return new ProviderError('R2: bucket não encontrado. Confira o nome exato do bucket e o Account ID da mesma conta Cloudflare.',400);
 if(name==='AccessDenied'||status===403)return new ProviderError('R2: acesso negado. O token precisa de permissão de leitura e escrita de objetos no bucket configurado.',403);
 if(status===401)return new ProviderError('R2: autenticação recusada. Confira o Access Key ID e o Secret Access Key das credenciais S3 do R2.',401);
 if(['ENOTFOUND','EAI_AGAIN'].includes(e?.code||''))return new ProviderError('R2: não foi possível resolver o endpoint. Confira o Account ID e o DNS da VPS.',503);
 if(['AbortError','TimeoutError','RequestTimeout'].includes(name||''))return new ProviderError('R2: o upload excedeu o prazo ou foi interrompido. Confira a conexão da VPS e tente novamente.',503);
 return new ProviderError('O envio ao R2 não foi concluído. Confira a conexão da VPS e as configurações do armazenamento e tente novamente.',503);
}
export async function getStorage(db:Connection,tenantId:string,config:Config){
 const stored=await integration<R2Config>(db,tenantId,'r2',config.MASTER_KEY);
 const value=stored||{endpoint:config.R2_ENDPOINT,bucket:config.R2_BUCKET,accessKeyId:config.R2_ACCESS_KEY_ID,secretAccessKey:config.R2_SECRET_ACCESS_KEY,publicBaseUrl:config.R2_PUBLIC_BASE_URL};
 if(!value.bucket||!value.accessKeyId||!value.secretAccessKey||!value.publicBaseUrl)throw new ProviderError('Configure o armazenamento R2 nas conexões do estúdio.',401);
 const endpoint=r2Endpoint(value);
 const client=new S3Client({region:'auto',endpoint,credentials:{accessKeyId:value.accessKeyId,secretAccessKey:value.secretAccessKey},requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',maxAttempts:2,requestHandler:{connectionTimeout:15000,requestTimeout:600000}});
 return {client,bucket:value.bucket,publicBaseUrl:value.publicBaseUrl.replace(/\/$/,'')};
}
export async function uploadVideo(db:Connection,tenant:string,config:Config,filename:string,videoId:string,version:number,signal?:AbortSignal){
 const storage=await getStorage(db,tenant,config);const key=`${tenant}/videos/${videoId}/v${version}-${randomUUID()}.mp4`;const stat=await fs.stat(filename);
 const deadline=AbortSignal.timeout(600000),abortSignal=signal?AbortSignal.any([signal,deadline]):deadline;
 try{await storage.client.send(new PutObjectCommand({Bucket:storage.bucket,Key:key,Body:createReadStream(filename),ContentLength:stat.size,ContentType:'video/mp4',CacheControl:'public,max-age=31536000,immutable'}),{abortSignal});}
 catch(error){throw r2UploadError(error);}
 finally{storage.client.destroy();}
 return {key,url:`${storage.publicBaseUrl}/${key}`,size:stat.size};
}
export async function getRemoteVideo(db:Connection,tenant:string,config:Config,key:string,range?:string){
 if(!key.startsWith(`${tenant}/videos/`))throw new ProviderError('Arquivo não disponível.',404);
 if(range&&!/^bytes=\d*-\d*$/.test(range))throw new ProviderError('Intervalo de vídeo inválido.',416);
 const storage=await getStorage(db,tenant,config);
 try{const result=await storage.client.send(new GetObjectCommand({Bucket:storage.bucket,Key:key,Range:range}),{abortSignal:AbortSignal.timeout(60000)});return {result,close:()=>storage.client.destroy()};}
 catch{storage.client.destroy();throw new ProviderError('O vídeo não está mais disponível no armazenamento.',404);}
}
export async function deleteRemoteVideo(db:Connection,tenant:string,config:Config,key:string){
 if(!key.startsWith(`${tenant}/videos/`))throw new ProviderError('Arquivo não disponível.',404);
 const storage=await getStorage(db,tenant,config);try{await storage.client.send(new DeleteObjectCommand({Bucket:storage.bucket,Key:key}),{abortSignal:AbortSignal.timeout(60000)});}finally{storage.client.destroy();}
}
