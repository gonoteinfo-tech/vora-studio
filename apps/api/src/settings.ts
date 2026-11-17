import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { DEFAULT_SETTINGS } from '../../../packages/core/src/domain.ts';
import { event, getSettings, saveIntegration, integration, transaction, type Database } from '../../../packages/core/src/db.ts';
import {validateCookies,type CollectorSessions} from '../../../packages/core/src/collector.ts';
import { encryptSecret } from '../../../packages/core/src/security.ts';
import { safeJson } from '../../../packages/core/src/network.ts';
import type { Config } from '../../../packages/core/src/config.ts';
import { requireAuth, owner, httpError } from './auth.ts';
import { sendLocalFile } from './videos.ts';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settingsSchema = z.object({
  workspaceName: z.string().trim().min(2).max(80).optional(), autoPublish: z.boolean().optional(),
  publishInterval: z.number().int().min(5).max(1440).optional(),
  timezone: z.string().max(80).refine(v => { try { new Intl.DateTimeFormat('pt-BR', { timeZone: v }); return true; } catch { return false; } }).optional(),
  scheduleStart: time.optional(), scheduleEnd: time.optional(), geminiModel: z.string().regex(/^gemini-[a-z0-9.\-]+$/).max(80).optional(),
  captionPrompt: z.string().min(20).max(4000).optional(), watermarkPosition: z.enum(['bottom-right','bottom-left','top-right','top-left']).optional(),
  watermarkScale: z.number().int().min(5).max(35).optional(), retainDays: z.number().int().min(1).max(30).optional(), pausePipeline: z.boolean().optional()
}).strict();
export async function registerSettings(app: FastifyInstance, db: Database, config: Config) {
  app.get('/api/settings', async request => {
    const a = requireAuth(request), all = await getSettings(db, a.tenantId);
    const safe = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map(k => [k, (all as any)[k]]));
    const integrations = (await db.query('SELECT provider,updated_at FROM integrations WHERE tenant_id=$1', [a.tenantId])).rows;
    const accounts = (await db.query('SELECT id,network,remote_id,name,enabled,last_published_at FROM accounts WHERE tenant_id=$1 ORDER BY network,name', [a.tenantId])).rows;
    const raw = (await db.query('SELECT settings FROM tenants WHERE id=$1', [a.tenantId])).rows[0].settings;
    const collector=await integration<CollectorSessions>(db,a.tenantId,'collector',config.MASTER_KEY);
    return { settings: { ...safe, logoUrl: raw.logoPath ? `/api/assets/logo?v=${encodeURIComponent(path.basename(raw.logoPath))}` : undefined }, integrations: {
      meta: accounts.length > 0, gemini: integrations.some(i => i.provider === 'gemini') || Boolean(config.GEMINI_API_KEY),
      apify: integrations.some(i => i.provider === 'apify') || Boolean(config.APIFY_API_TOKEN),
      collector: config.COLLECTOR_PROVIDER==='local', instagramSession:Boolean(collector?.instagramCookies), facebookSession:Boolean(collector?.facebookCookies),
      r2: integrations.some(i => i.provider === 'r2') || Boolean(config.R2_BUCKET && config.R2_ACCESS_KEY_ID && config.R2_PUBLIC_BASE_URL),
      metaOAuthAvailable: Boolean(config.META_APP_ID && config.META_APP_SECRET)
    }, accounts: accounts.map(a => ({ id: a.id, network: a.network, remoteId: a.remote_id, name: a.name, enabled: a.enabled })) };
  });
  app.patch('/api/settings', async request => {
    const a = owner(request), body = settingsSchema.parse(request.body);
    const { workspaceName, ...rest } = body;
    await db.query('UPDATE tenants SET name=COALESCE($2,name),settings=settings||$3::jsonb WHERE id=$1', [a.tenantId, workspaceName || null, JSON.stringify(rest)]);
    await event(db, a.tenantId, 'settings', 'Configurações do estúdio atualizadas.'); return { ok: true };
  });
  app.patch('/api/accounts/:id', async request => {
    const a = owner(request), id = z.uuid().parse((request.params as any).id), body = z.object({ enabled: z.boolean() }).parse(request.body);
    const r = await db.query('UPDATE accounts SET enabled=$3 WHERE id=$1 AND tenant_id=$2 RETURNING id', [id, a.tenantId, body.enabled]);
    if (!r.rows[0]) throw httpError(404, 'Conta não encontrada.'); return { ok: true };
  });
  app.post('/api/integrations/:provider', async request => {
    const a = owner(request), provider = z.enum(['gemini','apify','collector','r2','meta']).parse((request.params as any).provider);
    if(provider==='collector'){
      const body=z.object({instagramCookies:z.string().max(65536).optional(),facebookCookies:z.string().max(65536).optional()}).strict().parse(request.body);
      await transaction(db,async c=>{
        await c.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[a.tenantId]);
        const value=await integration<CollectorSessions>(c,a.tenantId,'collector',config.MASTER_KEY)||{};
        if(body.instagramCookies!==undefined)value.instagramCookies=validateCookies(body.instagramCookies,'instagram');
        if(body.facebookCookies!==undefined)value.facebookCookies=validateCookies(body.facebookCookies,'facebook');
        await saveIntegration(c,a.tenantId,'collector',value,config.MASTER_KEY);
        await c.query(`UPDATE sources SET next_sync_at=now() WHERE tenant_id=$1 AND enabled=true AND archived=false AND platform='instagram'`,[a.tenantId]);
      });
    } else if (provider === 'gemini') {
      const value = z.object({ apiKey: z.string().min(10).max(500) }).strict().parse(request.body);
      await saveIntegration(db, a.tenantId, provider, value, config.MASTER_KEY);
    } else if (provider === 'apify') {
      const actor=z.string().regex(/^[a-zA-Z0-9_-]+[~/][a-zA-Z0-9_-]+$/).max(120);
      const value = z.object({ apiToken: z.string().min(10).max(500), instagramActor: actor.optional(), facebookActor: actor.optional() }).strict().parse(request.body);
      await saveIntegration(db, a.tenantId, provider, value, config.MASTER_KEY);
      await db.query('DELETE FROM integrations WHERE tenant_id=$1 AND provider=$2',[a.tenantId,'brightdata']);
    } else if (provider === 'r2') {
      const value = z.object({ accountId: z.string().regex(/^[a-f0-9]{32}$/), bucket: z.string().regex(/^[a-z0-9][a-z0-9.\-]{1,61}[a-z0-9]$/), accessKeyId: z.string().min(10).max(300), secretAccessKey: z.string().min(10).max(500), publicBaseUrl: z.url().max(500).refine(v => { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && !u.port; }, 'Use uma URL HTTPS pública.') }).strict().parse(request.body);
      await saveIntegration(db, a.tenantId, provider, value, config.MASTER_KEY);
    } else {
      const value = z.object({ network: z.enum(['instagram','facebook']), remoteId: z.string().regex(/^\d{5,30}$/), name: z.string().trim().min(1).max(100), accessToken: z.string().min(20).max(2000) }).strict().parse(request.body);
      // Validate that this token can actually access the specified account before storing it.
      await safeJson(`https://graph.facebook.com/${config.META_API_VERSION}/${value.remoteId}?fields=id&access_token=${encodeURIComponent(value.accessToken)}`, { allowedHosts: ['graph.facebook.com'] });
      await db.query(`INSERT INTO accounts(tenant_id,network,remote_id,name,encrypted_token,enabled) VALUES($1,$2,$3,$4,$5,false)
        ON CONFLICT(tenant_id,network,remote_id) DO UPDATE SET encrypted_token=EXCLUDED.encrypted_token,name=EXCLUDED.name`, [a.tenantId, value.network, value.remoteId, value.name, encryptSecret({ accessToken: value.accessToken }, config.MASTER_KEY, a.tenantId)]);
    }
    await event(db, a.tenantId, 'integration', `Configuração de ${provider} salva com proteção de credenciais.`); return { ok: true };
  });
  app.delete('/api/integrations/:provider', async request => {
    const a = owner(request), provider = z.enum(['gemini','apify','collector','r2','meta']).parse((request.params as any).provider);
    if (provider === 'meta') await db.query('UPDATE accounts SET enabled=false,encrypted_token=$2 WHERE tenant_id=$1', [a.tenantId, encryptSecret({}, config.MASTER_KEY, a.tenantId)]);
    else await db.query('DELETE FROM integrations WHERE tenant_id=$1 AND provider=$2', [a.tenantId, provider]);
    return { ok: true };
  });
  app.post('/api/assets/logo', async request => {
    const a = owner(request), file = await request.file();
    if (!file) throw httpError(400, 'Selecione uma imagem PNG, JPEG ou WebP.');
    const buffer = await file.toBuffer();
    const png = buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
    const webp = buffer.toString('ascii',0,4) === 'RIFF' && buffer.toString('ascii',8,12) === 'WEBP';
    if (!png && !jpeg && !webp) throw httpError(400, 'A imagem precisa ser PNG, JPEG ou WebP. SVG não é aceito.');
    const dir = path.join(config.DATA_DIR, a.tenantId, 'assets'); await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    let normalized:Buffer;
    try{normalized=await sharp(buffer,{limitInputPixels:16_777_216,animated:false}).rotate().resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer();}
    catch{throw httpError(400,'A imagem não pôde ser validada. Use uma imagem de até 16 megapixels.');}
    const filename = path.join(dir, `logo-${randomUUID()}.png`);
    await fs.writeFile(filename, normalized, { mode: 0o600, flag: 'wx' });
    await db.query(`UPDATE tenants SET settings=settings||$2::jsonb WHERE id=$1`, [a.tenantId, JSON.stringify({ logoPath: filename })]);
    return { ok: true, logoUrl: '/api/assets/logo' };
  });
  app.get('/api/assets/logo', async (request, reply) => {
    const a = requireAuth(request), r = await db.query('SELECT settings FROM tenants WHERE id=$1', [a.tenantId]);
    const filename = r.rows[0].settings.logoPath;
    if (!filename) throw httpError(404, 'Logo não cadastrada.');
    return sendLocalFile(reply, config, a.tenantId, filename, filename.endsWith('.png') ? 'image/png' : filename.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  });
}
