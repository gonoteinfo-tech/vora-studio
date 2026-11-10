import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../packages/core/src/config.ts';
test('optional blank environment values from the generated env file do not prevent startup',()=>{
 const config=loadConfig({DATABASE_URL:'postgres://unused/test',APP_ORIGIN:'https://studio.example.com',MASTER_KEY:Buffer.alloc(32).toString('base64'),NODE_ENV:'production',R2_ENDPOINT:'',R2_PUBLIC_BASE_URL:'',META_APP_ID:'',GEMINI_API_KEY:''});
 assert.equal(config.R2_ENDPOINT,undefined);assert.equal(config.R2_PUBLIC_BASE_URL,undefined);assert.equal(config.META_APP_ID,undefined);
});
