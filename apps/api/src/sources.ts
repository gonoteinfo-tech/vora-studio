import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseSourceUrl } from '../../../packages/core/src/domain.ts';
import { event, sourceView, transaction, type Database } from '../../../packages/core/src/db.ts';
import { enqueue } from '../../../packages/core/src/queue.ts';
import { requireAuth, httpError } from './auth.ts';
export async function registerSources(app: FastifyInstance, db: Database) {
  app.get('/api/sources', async request => ({ sources: (await db.query('SELECT * FROM sources WHERE tenant_id=$1 AND archived=false ORDER BY created_at DESC', [requireAuth(request).tenantId])).rows.map(sourceView) }));
  app.post('/api/sources', async (request, reply) => {
    const a = requireAuth(request), body = z.object({ url: z.url().max(2000), name: z.string().trim().max(100).optional(), collectCount: z.number().int().min(1).max(50).default(10) }).parse(request.body);
    let source; try { source = parseSourceUrl(body.url); } catch (e: any) { throw httpError(400, e.message); }
    const r = await transaction(db, async c => {
      const count = await c.query('SELECT count(*)::int n FROM sources WHERE tenant_id=$1 AND archived=false', [a.tenantId]);
      if (count.rows[0].n >= 50) throw httpError(409, 'Limite de 50 fontes por estúdio atingido.');
      const r = await c.query('INSERT INTO sources(tenant_id,platform,handle,name,url,collect_count) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [a.tenantId, source.platform, source.handle, body.name || source.handle, source.canonicalUrl, body.collectCount]);
      await event(c, a.tenantId, 'source', `Fonte @${source.handle} cadastrada.`, r.rows[0].id); return r;
    }); return reply.code(201).send(sourceView(r.rows[0]));
  });
  app.patch('/api/sources/:id', async request => {
    const a = requireAuth(request), id = z.uuid().parse((request.params as any).id);
    const body = z.object({ enabled: z.boolean().optional(), name: z.string().trim().min(1).max(100).optional(), collectCount: z.number().int().min(1).max(50).optional() }).parse(request.body);
    const r = await db.query('UPDATE sources SET enabled=COALESCE($3,enabled),name=COALESCE($4,name),collect_count=COALESCE($5,collect_count) WHERE id=$1 AND tenant_id=$2 AND archived=false RETURNING *', [id, a.tenantId, body.enabled ?? null, body.name ?? null, body.collectCount ?? null]);
    if (!r.rows[0]) throw httpError(404, 'Fonte não encontrada.'); return sourceView(r.rows[0]);
  });
  app.post('/api/sources/:id/sync', async request => {
    const a = requireAuth(request), id = z.uuid().parse((request.params as any).id);
    return transaction(db, async c => {
      const r = await c.query('SELECT * FROM sources WHERE id=$1 AND tenant_id=$2 AND archived=false FOR UPDATE', [id, a.tenantId]);
      if (!r.rows[0]) throw httpError(404, 'Fonte não encontrada.');
      const active = await c.query(`SELECT id FROM pipeline_jobs WHERE source_id=$1 AND tenant_id=$2 AND state IN ('available','running') AND kind IN ('discover','collect')`, [id, a.tenantId]);
      if (active.rows.length) return { ok: true, alreadyQueued: true };
      await enqueue(c, { tenantId: a.tenantId, sourceId: id, kind: r.rows[0].snapshot_id ? 'collect' : 'discover', dedupeKey: `source:${id}:manual:${Date.now()}`, payload: { manual: true, pollDeadline:new Date(Date.now()+45*60000).toISOString() } });
      return { ok: true, alreadyQueued: false };
    });
  });
  app.delete('/api/sources/:id', async request => {
    const a = requireAuth(request), id = z.uuid().parse((request.params as any).id);
    const r = await db.query('UPDATE sources SET archived=true,enabled=false WHERE id=$1 AND tenant_id=$2 RETURNING id', [id, a.tenantId]);
    if (!r.rows[0]) throw httpError(404, 'Fonte não encontrada.');
    await db.query(`UPDATE pipeline_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL WHERE source_id=$1 AND tenant_id=$2 AND video_id IS NULL AND state IN ('available','running')`, [id, a.tenantId]);
    return { ok: true };
  });
}
