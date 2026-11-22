import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { randomToken, sessionDigest, encryptSecret } from '../../../packages/core/src/security.ts';
import { safeJson } from '../../../packages/core/src/network.ts';
import { transaction, event, saveIntegration, type Database } from '../../../packages/core/src/db.ts';
import { ProviderError } from '../../../packages/core/src/domain.ts';
import type { MetaConnectionStatus } from '../../../packages/core/src/meta-connection-status.ts';
import type {InstagramDiscoveryConnection} from '../../../packages/core/src/instagram-discovery.ts';
import type { Config } from '../../../packages/core/src/config.ts';
import { owner } from './auth.ts';

const discoveryPrefix = 'discovery.';
const discoveryScopes = ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_manage_insights'];
const publishingScopes = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish'];
type GraphStep = 'code-exchange' | 'token-exchange' | 'permissions' | 'pages';
type GraphToken = {access_token?: string};
type GraphPage = {id?: string; name?: string; access_token?: string; instagram_business_account?: {id: string; username?: string}};

function settingsLocation(status: MetaConnectionStatus, discovery: boolean) {
  return `/settings?${new URLSearchParams({connection: status, purpose: discovery ? 'discovery' : 'publishing'})}`;
}

class MetaOAuthError extends Error {
  constructor(readonly step: GraphStep) { super(step); }
}

export async function registerMetaOAuth(app: FastifyInstance, db: Database, config: Config, http = safeJson) {
  const redirectUri = `${config.APP_ORIGIN}/api/integrations/meta/callback`;
  const graphBase = `https://graph.facebook.com/${config.META_API_VERSION}`;

  async function graph<T>(step: GraphStep, path: string, params: URLSearchParams, accessToken?: string) {
    if (accessToken) {
      params.set('appsecret_proof', createHmac('sha256', config.META_APP_SECRET!).update(accessToken).digest('hex'));
    }
    let code: number | undefined;
    let subcode: number | undefined;
    try {
      return await http<T>(`${graphBase}${path}?${params}`, {
        allowedHosts: ['graph.facebook.com'],
        redirects: 0,
        timeoutMs: 20_000,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      }, body => {
        const error = (body as {error?: {code?: unknown; error_subcode?: unknown}} | null)?.error;
        if (typeof error?.code === 'number' && Number.isSafeInteger(error.code)) code = error.code;
        if (typeof error?.error_subcode === 'number' && Number.isSafeInteger(error.error_subcode)) subcode = error.error_subcode;
      });
    } catch (error) {
      app.log.warn({ step, status: error instanceof ProviderError ? error.status : undefined, metaCode: code, metaSubcode: subcode }, 'Falha na conexão OAuth com a Meta.');
      throw new MetaOAuthError(step);
    }
  }

  app.get('/api/integrations/meta/connect', async (request, reply) => {
    const a = owner(request);
    const discovery = (request.query as {purpose?: string}).purpose === 'discovery';
    if (!config.META_APP_ID || !config.META_APP_SECRET) return reply.redirect(settingsLocation('unavailable', discovery));
    const state = `${discovery ? discoveryPrefix : ''}${randomToken()}`;
    await db.query(`INSERT INTO oauth_states(digest,tenant_id,session_digest,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')`, [sessionDigest(state), a.tenantId, a.sessionDigest]);
    const params = new URLSearchParams({ client_id: config.META_APP_ID, redirect_uri: redirectUri, state,
      scope: (discovery ? discoveryScopes : publishingScopes).join(','), response_type: 'code' });
    if (discovery) params.set('auth_type', 'rerequest');
    return reply.redirect(`https://www.facebook.com/${config.META_API_VERSION}/dialog/oauth?${params}`);
  });
  app.get('/api/integrations/meta/callback', async (request, reply) => {
    const a = owner(request), q = request.query as {state?: unknown; code?: unknown; error?: unknown};
    const discovery = typeof q.state === 'string' && q.state.startsWith(discoveryPrefix);
    const finish = (status: MetaConnectionStatus) => reply.redirect(settingsLocation(status, discovery));
    if (typeof q.state !== 'string' || !q.state || q.state.length > 200) return finish('expired');
    const state = await db.query('DELETE FROM oauth_states WHERE digest=$1 AND tenant_id=$2 AND session_digest=$3 AND expires_at>now() RETURNING digest', [sessionDigest(q.state), a.tenantId, a.sessionDigest]);
    if (!state.rows[0]) return finish('expired');
    if (q.error || typeof q.code !== 'string' || !q.code || q.code.length > 4000) return finish('cancelled');
    if (!config.META_APP_ID || !config.META_APP_SECRET) return finish('unavailable');

    let accessToken: string;
    let pages: GraphPage[];
    try {
      const credentials = {client_id: config.META_APP_ID, client_secret: config.META_APP_SECRET};
      const exchange = new URLSearchParams({...credentials, redirect_uri: redirectUri, code: q.code});
      const short = await graph<GraphToken>('code-exchange', '/oauth/access_token', exchange);
      if (typeof short?.access_token !== 'string' || !short.access_token) return finish('code-exchange');
      const longParams = new URLSearchParams({...credentials, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token});
      const long = await graph<GraphToken>('token-exchange', '/oauth/access_token', longParams);
      if (typeof long?.access_token !== 'string' || !long.access_token) return finish('token-exchange');
      accessToken = long.access_token;
      if (discovery) {
        const permissions = await graph<{data: {permission: string; status: string}[]}>('permissions', '/me/permissions', new URLSearchParams({limit: '100'}), accessToken);
        if (!Array.isArray(permissions?.data)) return finish('permissions');
        const granted = new Set(permissions.data.filter(entry => entry?.status === 'granted').map(entry => entry.permission));
        if (discoveryScopes.some(scope => !granted.has(scope))) return finish('missing-permissions');
      }
      const fields = discovery ? 'instagram_business_account{id,username}' : 'id,name,access_token,instagram_business_account{id,username}';
      const result = await graph<{data: GraphPage[]}>('pages', '/me/accounts', new URLSearchParams({fields, limit: '100'}), accessToken);
      if (!Array.isArray(result?.data)) return finish('pages');
      pages = result.data.slice(0, 100);
    } catch (error) {
      if (error instanceof MetaOAuthError) return finish(error.step);
      throw error;
    }

    if (discovery) {
      const accounts: InstagramDiscoveryConnection['accounts'] = pages.flatMap(page => {
        const account = page?.instagram_business_account;
        return typeof account?.id === 'string' && /^\d{5,30}$/.test(account.id) && typeof account.username === 'string' && /^[\w.]{1,30}$/.test(account.username)
          ? [{id: account.id, username: account.username}] : [];
      });
      if (!accounts.length) return finish('no-instagram');
      await transaction(db, async c => {
        const value: InstagramDiscoveryConnection = {accessToken, accounts};
        await saveIntegration(c, a.tenantId, 'instagram-discovery', value, config.MASTER_KEY);
        await c.query(`UPDATE sources SET next_sync_at=now() WHERE tenant_id=$1 AND enabled=true AND archived=false AND platform='instagram'`, [a.tenantId]);
        await event(c, a.tenantId, 'integration', 'Coleta do Instagram autorizada pela Meta.');
      });
      return finish('success');
    }
    const publishingPages = pages.filter(page => page?.access_token && page?.id);
    if (!publishingPages.length) return finish('no-pages');
    await transaction(db, async c => {
      for (const page of publishingPages) {
        const enc = encryptSecret({ accessToken: page.access_token }, config.MASTER_KEY, a.tenantId);
        await c.query(`INSERT INTO accounts(tenant_id,network,remote_id,name,encrypted_token) VALUES($1,'facebook',$2,$3,$4) ON CONFLICT(tenant_id,network,remote_id) DO UPDATE SET name=EXCLUDED.name,encrypted_token=EXCLUDED.encrypted_token`, [a.tenantId, page.id, page.name, enc]);
        if (page.instagram_business_account) await c.query(`INSERT INTO accounts(tenant_id,network,remote_id,name,encrypted_token) VALUES($1,'instagram',$2,$3,$4) ON CONFLICT(tenant_id,network,remote_id) DO UPDATE SET name=EXCLUDED.name,encrypted_token=EXCLUDED.encrypted_token`, [a.tenantId, page.instagram_business_account.id, page.instagram_business_account.username || page.name, enc]);
      }
      await event(c, a.tenantId, 'integration', 'Contas da Meta conectadas. Escolha os destinos que deseja ativar.');
    });
    return finish('success');
  });
}
