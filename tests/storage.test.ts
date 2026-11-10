import test from 'node:test';
import assert from 'node:assert/strict';
import {r2UploadError} from '../packages/core/src/storage.ts';
test('R2 authentication and bucket failures stay actionable without leaking provider bodies',()=>{
 for(const [name,status,text] of [['InvalidAccessKeyId',401,'Access Key ID'],['SignatureDoesNotMatch',401,'assinatura'],['AccessDenied',403,'acesso negado'],['NoSuchBucket',400,'bucket não encontrado']] as const){
  const e=r2UploadError({name,message:'secret-value',body:'secret-value'});
  assert.equal(e.status,status);assert.ok(e.message.includes(text));assert.ok(!e.message.includes('secret-value'));
 }
 assert.equal(r2UploadError({$metadata:{httpStatusCode:401}}).status,401);
 assert.equal(r2UploadError({$metadata:{httpStatusCode:403}}).status,403);
 assert.equal(r2UploadError({code:'ENOTFOUND'}).status,503);
 assert.ok(!r2UploadError(new Error('secret-value')).message.includes('secret-value'));
});
