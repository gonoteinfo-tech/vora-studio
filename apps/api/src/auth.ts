import { createHmac } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../../packages/core/src/db.ts';
import type { Config } from '../../../packages/core/src/config.ts';
import { randomToken, sessionDigest, verifyPassword } from '../../../packages/core/src/security.ts';
export interface Auth { userId: string; tenantId: string; name: string; email: string; role: string; sessionDigest: string; csrfDigest: string; rawToken: string }
declare module 'fastify' { interface FastifyRequest { auth: Auth | null } }
export function httpError(statusCode: number, message: string): Error & { statusCode: number } { return Object.assign(new Error(message), { statusCode }); }
export function requireAuth(request: FastifyRequest): Auth { if (!request.auth) throw httpError(401, 'Entre na sua conta para continuar.'); return request.auth; }
export function owner(request: FastifyRequest): Auth { const a = requireAuth(request); if (a.role !== 'owner') throw httpError(403, 'Apenas o proprietário pode alterar esta configuração.'); return a; }
function csrfFor(raw: string, config: Config) { return createHmac('sha256', Buffer.from(config.MASTER_KEY, 'base64')).update(`csrf:${raw}`).digest('base64url'); }
export async function setupAuth(app: FastifyInstance, db: Database, config: Config) {
  const cookieName = config.NODE_ENV === 'production' ? '__Host-vora_session' : 'vora_session';
  app.decorateRequest('auth', null);
  app.addHook('onRequest', async request => {
    if (!request.url.startsWith('/api/') || request.url.startsWith('/api/health')) return;
    const raw = request.cookies[cookieName];
    if (raw && raw.length < 200) {
      const r = await db.query(`SELECT s.*,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.digest=$1 AND s.expires_at>now()`, [sessionDigest(raw)]);
      const s = r.rows[0];
      if (s) request.auth = { userId: s.user_id, tenantId: s.tenant_id, name: s.name, email: s.email, role: s.role, sessionDigest: s.digest, csrfDigest: s.csrf_digest, rawToken: raw };
    }
    if (request.url === '/api/auth/login') {
      if (request.headers.origin !== config.APP_ORIGIN) throw httpError(403, 'Origem da requisição não permitida.');
      return;
    }
    const auth = requireAuth(request);
    if (!['GET','HEAD','OPTIONS'].includes(request.method)) {
      const token = request.headers['x-csrf-token'];
      if (request.headers.origin !== config.APP_ORIGIN || typeof token !== 'string' || token.length > 200 || sessionDigest(token) !== auth.csrfDigest) throw httpError(403, 'Sua sessão de segurança expirou. Atualize a página.');
    }
  });
  app.post('/api/auth/login', { config: { rateLimit: { max: 5, timeWindow: 60_000 } } }, async (request, reply) => {
    const body = z.object({ email: z.email().max(254), password: z.string().min(1).max(256) }).parse(request.body);
    const user = (await db.query('SELECT * FROM users WHERE email=$1', [body.email.toLowerCase().trim()])).rows[0];
    const dummy = `scrypt-v1$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(64).toString('base64url')}`;
    if (!(await verifyPassword(body.password, user?.password_hash || dummy)) || !user) throw httpError(401, 'E-mail ou senha incorretos.');
    const token = randomToken(), csrf = csrfFor(token, config);
    await db.query(`INSERT INTO sessions(digest,user_id,tenant_id,csrf_digest,expires_at) VALUES($1,$2,$3,$4,now()+interval '7 days')`, [sessionDigest(token), user.id, user.tenant_id, sessionDigest(csrf)]);
    reply.setCookie(cookieName, token, { path: '/', httpOnly: true, secure: config.NODE_ENV === 'production', sameSite: 'lax', maxAge: 7 * 86400 });
    return { user: { id: user.id, name: user.name, email: user.email, role: user.role }, csrfToken: csrf };
  });
  app.get('/api/auth/session', async request => {
    const a = requireAuth(request);
    return { user: { id: a.userId, name: a.name, email: a.email, role: a.role }, csrfToken: csrfFor(a.rawToken, config) };
  });
  app.post('/api/auth/logout', async (request, reply) => {
    await db.query('DELETE FROM sessions WHERE digest=$1', [requireAuth(request).sessionDigest]);
    reply.clearCookie(cookieName, { path: '/', httpOnly:true, secure:config.NODE_ENV==='production', sameSite:'lax' }); return { ok: true };
  });
}
