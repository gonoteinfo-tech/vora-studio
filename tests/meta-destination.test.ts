import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import cookie from '@fastify/cookie';
import Fastify, { LogController } from 'fastify';
import { setupAuth } from '../apps/api/src/auth.ts';
import { registerSettings } from '../apps/api/src/settings.ts';
import { ProviderError } from '../packages/core/src/domain.ts';
import type { HttpOptions } from '../packages/core/src/network.ts';
import { MetaPublisher } from '../packages/core/src/providers.ts';
import { decryptSecret } from '../packages/core/src/security.ts';
import { fixture } from './fixture.ts';

const appSecret = 'secret-for-graph-test';
const accessToken = 'page-access-token-for-test';
const remoteId = '20101234567890123456';
const proof = createHmac('sha256', appSecret).update(accessToken).digest('hex');

test('Manual destinations sign the verification only when required and store the verified credentials', async t => {
  const f = await fixture();
  const config = {...f.config, META_APP_SECRET: appSecret};
  const logs: string[] = [];
  const app = Fastify({
    logger: {stream: {write: (line: string) => { logs.push(line); }}},
    logController: new LogController({disableRequestLogging: true}),
  });
  t.after(async () => { await app.close(); await f.close(); });
  await app.register(cookie);
  await setupAuth(app, f.db, config);
  app.setErrorHandler<ProviderError>((error, _request, reply) => {
    return reply.code(error instanceof ProviderError ? 422 : 500).send({error: error.message});
  });
  const requests: URL[] = [];
  let mode: 'proof' | 'unsigned' | 'expired' | 'different-id' = 'proof';
  await registerSettings(app, f.db, config, async <T>(url: string, options: HttpOptions, inspectError?: (body: unknown) => void) => {
    const request = new URL(url);
    requests.push(request);
    assert.equal(request.origin, 'https://graph.facebook.com');
    assert.equal(options.headers?.Authorization, 'Bearer ' + accessToken);
    assert.equal(options.redirects, 0);
    assert.ok(!request.href.includes(accessToken));
    assert.ok(!request.href.includes(appSecret));
    if (mode === 'expired') {
      inspectError?.({error: {code: 190, error_subcode: 463, message: accessToken}});
      throw new ProviderError('Provider response with ' + appSecret, 400);
    }
    if (mode === 'proof' && !request.searchParams.has('appsecret_proof')) {
      inspectError?.({error: {code: 100, message: 'API calls from the server require an appsecret_proof argument'}});
      throw new ProviderError('Provider error', 400);
    }
    return {id: mode === 'different-id' ? 'other-id' : request.pathname.split('/').at(-1)} as T;
  });
  const save = (name: string, id = remoteId) => app.inject({
    method: 'POST', url: '/api/integrations/meta', headers: f.headers,
    payload: {network: 'instagram', remoteId: id, name, accessToken},
  });
  const stored = async (id = remoteId) => (await f.db.query(
    'SELECT * FROM accounts WHERE tenant_id=$1 AND remote_id=$2', [f.tenant, id],
  )).rows[0];

  const success = await save('Instagram de teste');
  assert.equal(success.statusCode, 200);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get('appsecret_proof'), null);
  assert.equal(requests[1].searchParams.get('appsecret_proof'), proof);
  const row = await stored();
  assert.deepEqual(decryptSecret(row.encrypted_token, config.MASTER_KEY, f.tenant), {accessToken, requiresAppSecret: true});
  assert.equal(row.enabled, false);

  mode = 'expired';
  const failure = await save('Tentativa inválida');
  assert.equal(failure.statusCode, 422);
  assert.match(failure.json().error, /rejeitou o token.+Meta 190\/463/);
  assert.equal(requests.length, 3);
  assert.ok(!failure.body.includes(accessToken));
  assert.ok(!failure.body.includes(appSecret));
  assert.match(logs.join(''), /"step":"manual-meta".+"metaCode":190,"metaSubcode":463/);
  assert.ok(!logs.join('').includes(accessToken));
  assert.ok(!logs.join('').includes(appSecret));
  assert.equal((await stored()).encrypted_token, row.encrypted_token);
  assert.equal((await stored()).name, 'Instagram de teste');

  mode = 'unsigned';
  assert.equal((await save('Outra conta', '345678')).statusCode, 200);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].searchParams.get('appsecret_proof'), null);
  assert.deepEqual(decryptSecret((await stored('345678')).encrypted_token, config.MASTER_KEY, f.tenant), {accessToken});

  mode = 'different-id';
  const wrongId = await save('ID incorreto', '345679');
  assert.equal(wrongId.statusCode, 422);
  assert.match(wrongId.json().error, /instagram_business_account.id/);
  assert.equal(await stored('345679'), undefined);
});

test('Graph publishing and status calls send the proof for verified destinations', async () => {
  const requests: {url: URL; options: HttpOptions}[] = [];
  const publisher = new MetaPublisher('v26.0', accessToken, async <T>(url: string, options: HttpOptions) => {
    requests.push({url: new URL(url), options});
    return {id: 'media-id', status_code: 'FINISHED'} as T;
  }, appSecret);
  assert.equal((await publisher.instagramStatus('container-id')).status_code, 'FINISHED');
  assert.equal(await publisher.publishInstagram(remoteId, 'container-id'), 'media-id');
  assert.equal(requests[0].url.searchParams.get('appsecret_proof'), proof);
  assert.equal(requests[1].url.searchParams.get('appsecret_proof'), null);
  const params = new URLSearchParams(String(requests[1].options.body));
  assert.equal(params.get('creation_id'), 'container-id');
  assert.equal(params.get('appsecret_proof'), proof);
  assert.ok(requests.every(({options}) => options.redirects === 0));
});
