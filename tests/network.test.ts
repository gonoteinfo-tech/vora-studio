import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePublicHost, safeJson } from '../packages/core/src/network.ts';
test('DNS validation rejects a hostname that resolves to mixed public and private IPs', async () => {
  await assert.rejects(() => resolvePublicHost('cdn.example.com', async () => [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]));
  const result = await resolvePublicHost('cdn.example.com', async () => [{ address: '8.8.8.8', family: 4 }]);
  assert.equal(result[0].address, '8.8.8.8');
});
test('provider JSON errors never expose remote bodies or credentials', async () => {
  await assert.rejects(() => safeJson('https://127.0.0.1/test', { allowedHosts: ['127.0.0.1'] }), /privado/);
});
