import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import cookie from '@fastify/cookie';
import Fastify, { LogController } from 'fastify';
import { setupAuth } from '../apps/api/src/auth.ts';
import { registerMetaOAuth } from '../apps/api/src/meta-oauth.ts';
import { integration } from '../packages/core/src/db.ts';
import { ProviderError } from '../packages/core/src/domain.ts';
import type { HttpOptions, safeJson } from '../packages/core/src/network.ts';
import { fixture } from './fixture.ts';

const appSecret = 'test-app-secret';
const authCode = 'test-authorization-code';
const longToken = 'test-long-token';
const permissions = ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_manage_insights'];

async function oauthFixture(t: TestContext, http: typeof safeJson) {
  const f = await fixture();
  const config = {...f.config, META_APP_ID: '123456', META_APP_SECRET: appSecret};
  const logs: string[] = [];
  const app = Fastify({
    logger: {stream: {write: (line: string) => { logs.push(line); }}},
    logController: new LogController({disableRequestLogging: true}),
  });
  t.after(async () => { await app.close(); await f.close(); });
  await app.register(cookie);
  await setupAuth(app, f.db, config);
  await registerMetaOAuth(app, f.db, config, http);
  async function connect(discovery: boolean) {
    const response = await app.inject({url: '/api/integrations/meta/connect' + (discovery ? '?purpose=discovery' : ''), headers: f.headers});
    assert.equal(response.statusCode, 302);
    const dialog = new URL(response.headers.location!);
    assert.equal(dialog.origin, 'https://www.facebook.com');
    assert.equal(dialog.searchParams.get('redirect_uri'), config.APP_ORIGIN + '/api/integrations/meta/callback');
    const state = dialog.searchParams.get('state')!;
    assert.ok(state);
    return (params = {code: authCode}) => app.inject({
      url: '/api/integrations/meta/callback?' + new URLSearchParams({state, ...params}),
      headers: f.headers,
    });
  }
  return {f, config, connect, logs};
}

test('Meta reads granted scopes and linked accounts with a signed long-lived token', async t => {
  const calls: {url: URL; options: HttpOptions}[] = [];
  const {f, config, connect} = await oauthFixture(t, async <T>(url: string, options: HttpOptions) => {
    const request = new URL(url);
    calls.push({url: request, options});
    if (request.pathname.endsWith('/oauth/access_token')) {
      return {access_token: request.searchParams.has('code') ? 'test-short-token' : longToken} as T;
    }
    if (request.pathname.endsWith('/me/permissions')) {
      return {data: permissions.map(permission => ({permission, status: 'granted'}))} as T;
    }
    return {data: [{instagram_business_account: {id: '7654321', username: 'estudio'}}]} as T;
  });
  const callback = await connect(true);
  const response = await callback();
  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.location, '/settings?connection=success&purpose=discovery');
  assert.deepEqual(calls.map(({url}) => url.pathname.split('/').slice(2).join('/')), ['oauth/access_token', 'oauth/access_token', 'me/permissions', 'me/accounts']);
  assert.equal(calls[0].url.searchParams.get('redirect_uri'), config.APP_ORIGIN + '/api/integrations/meta/callback');
  assert.equal(calls[1].url.searchParams.get('fb_exchange_token'), 'test-short-token');
  for (const {url, options} of calls.slice(2)) {
    assert.equal(options.headers?.Authorization, 'Bearer ' + longToken);
    assert.equal(url.searchParams.get('appsecret_proof'), createHmac('sha256', appSecret).update(longToken).digest('hex'));
    assert.ok(!url.href.includes(longToken));
  }
  assert.ok(calls.every(({options}) => options.redirects === 0));
  assert.deepEqual(await integration(f.db, f.tenant, 'instagram-discovery', config.MASTER_KEY), {
    accessToken: longToken, accounts: [{id: '7654321', username: 'estudio'}],
  });
  const replay = await callback();
  assert.equal(replay.headers.location, '/settings?connection=expired&purpose=discovery');
  assert.equal(calls.length, 4);
});

test('OAuth HTTP 400 failures return the failed step and log only numeric provider details', async t => {
  const steps = ['code-exchange', 'token-exchange', 'permissions', 'pages'];
  let failAt = 0;
  let requests = 0;
  const {f, config, connect, logs} = await oauthFixture(t, async <T>(_url: string, _options: HttpOptions, inspectError?: (body: unknown) => void) => {
    const step = requests++;
    if (step === failAt) {
      inspectError?.({error: {code: 100, error_subcode: 36008, message: authCode}});
      throw new ProviderError('provider error with ' + appSecret, 400);
    }
    if (step < 2) return {access_token: longToken} as T;
    return {data: permissions.map(permission => ({permission, status: 'granted'}))} as T;
  });
  for (const [index, step] of steps.entries()) {
    failAt = index;
    requests = 0;
    const response = await (await connect(true))();
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, `/settings?connection=${step}&purpose=discovery`);
    assert.equal(requests, index + 1);
  }
  const diagnostics = logs.map(line => JSON.parse(line));
  assert.deepEqual(diagnostics.map(log => log.step), steps);
  assert.ok(diagnostics.every(log => log.status === 400 && log.metaCode === 100 && log.metaSubcode === 36008));
  assert.ok(!logs.join('').includes(authCode));
  assert.ok(!logs.join('').includes(appSecret));
  assert.equal(await integration(f.db, f.tenant, 'instagram-discovery', config.MASTER_KEY), null);
});

test('Declined discovery scopes prevent connection while publishing still saves authorized destinations', async t => {
  let requests = 0;
  const {f, config, connect} = await oauthFixture(t, async <T>(url: string, options: HttpOptions) => {
    requests++;
    const request = new URL(url);
    if (request.pathname.endsWith('/oauth/access_token')) return {access_token: longToken} as T;
    if (request.pathname.endsWith('/me/permissions')) {
      return {data: permissions.map(permission => ({permission, status: permission === 'instagram_manage_insights' ? 'declined' : 'granted'}))} as T;
    }
    assert.equal(options.headers?.Authorization, 'Bearer ' + longToken);
    assert.equal(request.searchParams.get('appsecret_proof'), createHmac('sha256', appSecret).update(longToken).digest('hex'));
    return {data: [{id: '890123', name: 'Página teste', access_token: 'test-page-token', instagram_business_account: {id: '7654321', username: 'estudio'}}]} as T;
  });
  const discovery = await (await connect(true))();
  assert.equal(discovery.headers.location, '/settings?connection=missing-permissions&purpose=discovery');
  assert.equal(requests, 3);
  const publishing = await (await connect(false))();
  assert.equal(publishing.headers.location, '/settings?connection=success&purpose=publishing');
  assert.equal(requests, 6);
  assert.equal(await integration(f.db, f.tenant, 'instagram-discovery', config.MASTER_KEY), null);
  const {rows} = await f.db.query('SELECT network,remote_id FROM accounts WHERE tenant_id=$1 AND remote_id IN ($2,$3) ORDER BY network', [f.tenant, '890123', '7654321']);
  assert.deepEqual(rows, [{network: 'facebook', remote_id: '890123'}, {network: 'instagram', remote_id: '7654321'}]);
});
