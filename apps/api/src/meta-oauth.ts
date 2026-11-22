import type { FastifyInstance } from 'fastify';
import { randomToken, sessionDigest, encryptSecret } from '../../../packages/core/src/security.ts';
import { safeJson } from '../../../packages/core/src/network.ts';
import { transaction, event, saveIntegration, type Database } from '../../../packages/core/src/db.ts';
import type {InstagramDiscoveryConnection} from '../../../packages/core/src/instagram-discovery.ts';
import type { Config } from '../../../packages/core/src/config.ts';
import { owner, httpError } from './auth.ts';
const discoveryPrefix = 'discovery.';
export async function registerMetaOAuth(app: FastifyInstance, db: Database, config: Config) {
  app.get('/api/integrations/meta/connect', async (request, reply) => {
    const a = owner(request);
    if (!config.META_APP_ID || !config.META_APP_SECRET) throw httpError(503, 'O administrador precisa configurar META_APP_ID e META_APP_SECRET para habilitar a conexão OAuth.');
    const discovery = (request.query as {purpose?: string}).purpose === 'discovery';
    const state = `${discovery ? discoveryPrefix : ''}${randomToken()}`;
    await db.query(`INSERT INTO oauth_states(digest,tenant_id,session_digest,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')`, [sessionDigest(state), a.tenantId, a.sessionDigest]);
    const params = new URLSearchParams({ client_id: config.META_APP_ID, redirect_uri: `${config.APP_ORIGIN}/api/integrations/meta/callback`, state,
      scope: discovery ? 'pages_show_list,pages_read_engagement,instagram_basic,instagram_manage_insights' : 'pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish', response_type: 'code' });
    if (discovery) params.set('auth_type', 'rerequest');
    return reply.redirect(`https://www.facebook.com/${config.META_API_VERSION}/dialog/oauth?${params}`);
  });
  app.get('/api/integrations/meta/callback', async (request, reply) => {
    const a = owner(request), q = request.query as Record<string,string>;
    if (!q.state || q.state.length > 200 || !q.code || q.code.length > 4000 || !config.META_APP_ID || !config.META_APP_SECRET) return reply.redirect('/settings?connection=cancelled');
    const state = await db.query('DELETE FROM oauth_states WHERE digest=$1 AND tenant_id=$2 AND session_digest=$3 AND expires_at>now() RETURNING digest', [sessionDigest(q.state), a.tenantId, a.sessionDigest]);
    if (!state.rows[0]) throw httpError(400, 'A autorização expirou ou já foi utilizada. Inicie a conexão novamente.');
    const exchange = new URLSearchParams({ client_id: config.META_APP_ID, client_secret: config.META_APP_SECRET, redirect_uri: `${config.APP_ORIGIN}/api/integrations/meta/callback`, code: q.code });
    const short = await safeJson<{access_token: string}>(`https://graph.facebook.com/${config.META_API_VERSION}/oauth/access_token?${exchange}`, { allowedHosts: ['graph.facebook.com'] });
    const longParams = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: config.META_APP_ID, client_secret: config.META_APP_SECRET, fb_exchange_token: short.access_token });
    const long = await safeJson<{access_token: string}>(`https://graph.facebook.com/${config.META_API_VERSION}/oauth/access_token?${longParams}`, { allowedHosts: ['graph.facebook.com'] });
    const discovery = q.state.startsWith(discoveryPrefix);
    const fields = discovery ? 'instagram_business_account{id,username}' : 'id,name,access_token,instagram_business_account{id,username}';
    const pages = await safeJson<any>(`https://graph.facebook.com/${config.META_API_VERSION}/me/accounts?${new URLSearchParams({fields, limit: '100'})}`, { allowedHosts: ['graph.facebook.com'], headers: {Authorization: `Bearer ${long.access_token}`}, redirects: 0 });
    if (discovery) {
      const accounts: InstagramDiscoveryConnection['accounts'] = (pages.data || []).slice(0,100).flatMap((page: any) => {
        const account = page?.instagram_business_account;
        return typeof account?.id === 'string' && /^\d{5,30}$/.test(account.id) && typeof account.username === 'string' && /^[\w.]{1,30}$/.test(account.username)
          ? [{id: account.id, username: account.username}] : [];
      });
      if (!accounts.length) throw httpError(400, 'Selecione uma Página vinculada a uma conta profissional do Instagram e autorize a coleta novamente.');
      await transaction(db, async c => {
        const value: InstagramDiscoveryConnection = {accessToken: long.access_token, accounts};
        await saveIntegration(c, a.tenantId, 'instagram-discovery', value, config.MASTER_KEY);
        await c.query(`UPDATE sources SET next_sync_at=now() WHERE tenant_id=$1 AND enabled=true AND archived=false AND platform='instagram'`, [a.tenantId]);
        await event(c, a.tenantId, 'integration', 'Coleta do Instagram autorizada pela Meta.');
      });
      return reply.redirect('/settings?connection=success');
    }
    await transaction(db, async c => {
      for (const page of (pages.data || []).slice(0,100)) {
        if (!page.access_token || !page.id) continue;
        const enc = encryptSecret({ accessToken: page.access_token }, config.MASTER_KEY, a.tenantId);
        await c.query(`INSERT INTO accounts(tenant_id,network,remote_id,name,encrypted_token) VALUES($1,'facebook',$2,$3,$4) ON CONFLICT(tenant_id,network,remote_id) DO UPDATE SET name=EXCLUDED.name,encrypted_token=EXCLUDED.encrypted_token`, [a.tenantId, page.id, page.name, enc]);
        if (page.instagram_business_account) await c.query(`INSERT INTO accounts(tenant_id,network,remote_id,name,encrypted_token) VALUES($1,'instagram',$2,$3,$4) ON CONFLICT(tenant_id,network,remote_id) DO UPDATE SET name=EXCLUDED.name,encrypted_token=EXCLUDED.encrypted_token`, [a.tenantId, page.instagram_business_account.id, page.instagram_business_account.username || page.name, enc]);
      }
      await event(c, a.tenantId, 'integration', 'Contas da Meta conectadas. Escolha os destinos que deseja ativar.');
    });
    return reply.redirect('/settings?connection=success');
  });
}
