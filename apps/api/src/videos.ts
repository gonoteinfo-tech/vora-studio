import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { event, getSettings, transaction, videoView, type Database, type Connection } from '../../../packages/core/src/db.ts';
import { enqueue } from '../../../packages/core/src/queue.ts';
import { parseVideoUrl, type JobKind } from '../../../packages/core/src/domain.ts';
import type { Config } from '../../../packages/core/src/config.ts';
import { getRemoteVideo } from '../../../packages/core/src/storage.ts';
import { requireAuth, httpError } from './auth.ts';
const idSchema = z.uuid();
export async function findVideo(db: Connection, tenant: string, id: string, lock=false) {
  const r = await db.query('SELECT * FROM videos WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL'+(lock?' FOR UPDATE':''), [tenant, id]);
  if (!r.rows[0]) throw httpError(404, 'Vídeo não encontrado.');
  return r.rows[0];
}
export async function schedulePublications(c: Connection, tenant: string, video: any, accountIds?: string[], when = new Date(), automatic = false) {
  if (!video.processed_url || !video.caption?.trim() || video.caption_version !== video.media_version || video.processed_version !== video.media_version) throw httpError(409, 'Aguarde o vídeo e a descrição da mesma revisão ficarem prontos.');
  const accounts = (await c.query('SELECT id,network FROM accounts WHERE tenant_id=$1 AND enabled=true', [tenant])).rows.filter(a => !accountIds || accountIds.includes(a.id));
  if (!accounts.length) throw httpError(409, 'Conecte e ative pelo menos uma conta de destino nas configurações.');
  if (accountIds?.some(id => !accounts.some(a => a.id === id))) throw httpError(400, 'Uma das contas selecionadas não está disponível.');
  const existing = (await c.query('SELECT * FROM publications WHERE video_id=$1 AND tenant_id=$2 FOR UPDATE', [video.id, tenant])).rows;
  if (existing.some(p => p.status === 'unknown' || p.status === 'publishing')) throw httpError(409, 'Verifique a publicação em andamento antes de tentar novamente.');
  await c.query(`UPDATE pipeline_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL WHERE video_id=$1 AND tenant_id=$2 AND kind IN ('publish','verify') AND state IN ('available','running')`, [video.id, tenant]);
  let dropped=0;
  for(const old of existing){
    if(!accounts.some(a=>a.id===old.account_id)&&old.status!=='published'){
      await c.query(`UPDATE publications SET status='cancelled',container_id=NULL,generation=generation+1 WHERE id=$1 AND tenant_id=$2`,[old.id,tenant]);dropped++;
    }
  }
  let queued = 0;
  for (const account of accounts) {
    const previous = existing.find(p => p.account_id === account.id);
    if (previous?.status === 'published') continue;
    const r = await c.query(`INSERT INTO publications(tenant_id,video_id,account_id,automatic) VALUES($1,$2,$3,$4)
      ON CONFLICT(video_id,account_id) DO UPDATE SET status=CASE WHEN publications.container_id IS NOT NULL THEN 'processing' ELSE 'pending' END,last_error=NULL,
      generation=publications.generation+1,publish_started_at=NULL,automatic=EXCLUDED.automatic
      WHERE publications.status NOT IN ('published','unknown','publishing') RETURNING *`, [tenant, video.id, account.id, automatic]);
    const pub = r.rows[0] || previous;
    const phase = pub.container_id ? 'resume' : 'create', kind = pub.container_id ? 'verify' : 'publish';
    await enqueue(c, { tenantId: tenant, videoId: video.id, kind, dedupeKey: `${kind}:${phase}:${pub.id}:g${pub.generation}`, payload: { publicationId: pub.id, automatic, startedAt: new Date().toISOString() }, runAfter: when });
    queued++;
  }
  if (!queued) {
    if(dropped){
      await c.query(`UPDATE videos SET stage='published',published_at=COALESCE(published_at,now()),scheduled_at=NULL,last_error=NULL WHERE id=$1 AND tenant_id=$2`,[video.id,tenant]);
      const settings=await getSettings(c,tenant);
      await enqueue(c,{tenantId:tenant,videoId:video.id,kind:'cleanup',dedupeKey:`cleanup:published:${video.id}`,runAfter:new Date(Date.now()+settings.retainDays*86400000)});return;
    }
    throw httpError(409, 'Este vídeo já foi publicado nas contas selecionadas.');
  }
  await c.query(`UPDATE videos SET stage=$3,scheduled_at=$4,last_error=NULL,updated_at=now() WHERE id=$1 AND tenant_id=$2`, [video.id, tenant, when.getTime() > Date.now() + 1000 ? 'scheduled' : 'ready', when]);
}
export async function sendLocalFile(reply: FastifyReply, config: Config, tenant: string, filename: string, type: string, range?: string) {
  const root = path.resolve(config.DATA_DIR, tenant) + path.sep;
  const absolute = path.resolve(filename);
  if (!absolute.startsWith(root)) throw httpError(404, 'Arquivo indisponível.');
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat?.isFile()) throw httpError(404, 'Arquivo indisponível.');
  reply.header('Content-Type', type).header('Accept-Ranges', 'bytes').header('X-Content-Type-Options', 'nosniff');
  if (range) {
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!m || (!m[1] && !m[2])) return reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
    let start = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= stat.size || end < start) return reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
    return reply.code(206).header('Content-Range', `bytes ${start}-${end}/${stat.size}`).header('Content-Length', end - start + 1).send(createReadStream(absolute, { start, end }));
  }
  return reply.header('Content-Length', stat.size).send(createReadStream(absolute));
}
export async function registerVideos(app: FastifyInstance, db: Database, config: Config) {
  app.get('/api/videos', async request => {
    const a = requireAuth(request);
    const q = z.object({ search: z.string().max(150).default(''), stage: z.string().max(40).optional(), platform:z.enum(['instagram','facebook','tiktok','youtube']).optional(), limit: z.coerce.number().int().min(1).max(100).default(60), before: z.string().max(180).regex(/^[a-zA-Z0-9_-]+$/).optional() }).parse(request.query);
    let cursorDate:string|null=null,cursorId:string|null=null;
    if(q.before){const parts=Buffer.from(q.before,'base64url').toString('utf8').split('|');cursorDate=z.iso.datetime().parse(parts[0]);cursorId=z.uuid().parse(parts[1]);}
    const r = await db.query(`SELECT v.*,ARRAY(SELECT DISTINCT a.network FROM publications p JOIN accounts a ON a.id=p.account_id WHERE p.video_id=v.id) AS destinations
      FROM videos v WHERE v.tenant_id=$1 AND v.deleted_at IS NULL AND ($2='' OR v.title ILIKE $3 OR v.caption ILIKE $3 OR v.author ILIKE $3)
      AND ($4::text IS NULL OR v.stage=$4 OR ($4='production' AND v.stage IN ('queued','downloading','captioning','processing','uploading','publishing')))
      AND ($5::timestamptz IS NULL OR (v.created_at,v.id)<($5::timestamptz,$6::uuid)) AND($7::text IS NULL OR v.platform=$7)
      ORDER BY v.created_at DESC,v.id DESC LIMIT $8`, [a.tenantId, q.search, `%${q.search.replace(/[\\%_]/g, '\\$&')}%`, q.stage || null, cursorDate, cursorId, q.platform||null, q.limit]);
    const last=r.rows.at(-1);
    return { videos: r.rows.map(videoView), nextCursor: r.rows.length === q.limit && last ? Buffer.from(`${new Date(last.created_at).toISOString()}|${last.id}`).toString('base64url') : null };
  });
  app.get('/api/calendar',async request=>{
    const a=requireAuth(request),settings=await getSettings(db,a.tenantId);
    const q=z.object({month:z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/)}).parse(request.query);
    const r=await db.query(`SELECT * FROM videos WHERE tenant_id=$1 AND deleted_at IS NULL AND stage='scheduled'
      AND scheduled_at>=($2::date::timestamp AT TIME ZONE $3) AND scheduled_at<(($2::date+interval '1 month') AT TIME ZONE $3)
      ORDER BY scheduled_at LIMIT 1000`,[a.tenantId,q.month+'-01',settings.timezone]);
    return {videos:r.rows.map(videoView)};
  });
  app.get('/api/videos/:id', async request => {
    const a = requireAuth(request), id = idSchema.parse((request.params as any).id);
    const v = await findVideo(db, a.tenantId, id);
    const pubs = await db.query(`SELECT p.*,a.network,a.name FROM publications p JOIN accounts a ON a.id=p.account_id AND a.tenant_id=p.tenant_id WHERE p.video_id=$1 AND p.tenant_id=$2`, [id, a.tenantId]);
    return { ...videoView(v), publications: pubs.rows.map(p => ({ id: p.id, accountId: p.account_id, network: p.network, accountName: p.name, status: p.status, externalId: p.external_id, error: p.last_error, permalink: p.permalink })) };
  });
  app.post('/api/videos', async (request, reply) => {
    const a = requireAuth(request), body = z.object({ url: z.url().max(2000), title: z.string().max(180).optional() }).parse(request.body);
    let source; try { source = parseVideoUrl(body.url); } catch (e: any) { throw httpError(400, e.message); }
    const count = await db.query(`SELECT count(*)::int n FROM videos WHERE tenant_id=$1 AND stage NOT IN ('published','cancelled') AND deleted_at IS NULL`, [a.tenantId]);
    if (count.rows[0].n >= 500) throw httpError(409, 'O estúdio chegou ao limite de 500 vídeos pendentes. Conclua ou remova itens antes de importar.');
    const v = await transaction(db, async c => {
      const r = await c.query(`INSERT INTO videos(tenant_id,platform,external_id,source_url,title) VALUES($1,$2,$3,$4,$5) RETURNING *`, [a.tenantId, source.platform, source.externalId, source.canonicalUrl, body.title || 'Novo vídeo']);
      await enqueue(c, { tenantId: a.tenantId, videoId: r.rows[0].id, kind: 'download', dedupeKey: `download:${r.rows[0].id}:v1` });
      await event(c, a.tenantId, 'import', 'Vídeo adicionado à fila.', r.rows[0].id);
      return r.rows[0];
    });
    return reply.code(201).send(videoView(v));
  });
  app.patch('/api/videos/:id', async request => {
    const a = requireAuth(request), id = idSchema.parse((request.params as any).id);
    const body = z.object({ title: z.string().trim().min(1).max(180).optional(), caption: z.string().max(2200).optional() }).parse(request.body);
    return transaction(db, async c => {
      const v = await findVideo(c, a.tenantId, id, true);
      if (!['review','ready','scheduled','failed'].includes(v.stage) || (await c.query(`SELECT id FROM publications WHERE video_id=$1 AND tenant_id=$2 AND (container_id IS NOT NULL OR status NOT IN ('pending','failed','cancelled')) FOR UPDATE`, [id, a.tenantId])).rows.length) throw httpError(409, 'A descrição só pode ser editada antes do envio às redes.');
      const r = await c.query(`UPDATE videos SET title=COALESCE($3,title),caption=COALESCE($4,caption),
        caption_version=CASE WHEN $4::text IS NOT NULL THEN media_version ELSE caption_version END,
        metadata=CASE WHEN $4::text IS NOT NULL THEN metadata||'{"captionManual":true}'::jsonb ELSE metadata END,
        stage=CASE WHEN $4::text IS NOT NULL AND length(trim($4))>0 AND stage='failed' AND processed_url IS NOT NULL AND processed_version=media_version THEN 'review' ELSE stage END,
        last_error=CASE WHEN $4::text IS NOT NULL AND length(trim($4))>0 AND processed_url IS NOT NULL AND processed_version=media_version THEN NULL ELSE last_error END,
        updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, a.tenantId, body.title ?? null, body.caption ?? null]);
      await event(c, a.tenantId, 'edit', 'Descrição revisada.', id); return videoView(r.rows[0]);
    });
  });
  app.post('/api/videos/:id/action', async request => {
    const a = requireAuth(request), id = idSchema.parse((request.params as any).id);
    const body = z.object({ action: z.enum(['approve','publish','schedule','retry','reprocess','verify','cancel']), scheduledAt: z.iso.datetime().optional(), accountIds: z.array(z.uuid()).max(20).optional() }).parse(request.body);
    await transaction(db, async c => {
      const v = await findVideo(c, a.tenantId, id, true);
      if (body.action === 'verify') {
        const pubs = (await c.query(`SELECT id,automatic FROM publications WHERE video_id=$1 AND tenant_id=$2 AND status IN ('unknown','processing','publishing')`, [id, a.tenantId])).rows;
        if (!pubs.length) throw httpError(409, 'Não há publicações aguardando verificação.');
        for (const p of pubs) {
          const active = (await c.query(`SELECT id,state FROM pipeline_jobs WHERE tenant_id=$1 AND kind='verify' AND payload->>'publicationId'=$2 AND state IN ('available','running') FOR UPDATE`,[a.tenantId,p.id])).rows;
          if (active.length) {
            await c.query(`UPDATE pipeline_jobs SET run_after=now(),payload=payload||$3::jsonb WHERE id=$1 AND tenant_id=$2 AND state='available'`,[active[0].id,a.tenantId,JSON.stringify({polls:0,startedAt:new Date().toISOString()})]);
          } else await enqueue(c, { tenantId: a.tenantId, videoId: id, kind: 'verify', dedupeKey: `verify:${p.id}:manual:${Date.now()}`, payload: { publicationId: p.id, automatic:p.automatic, manual: true, startedAt: new Date().toISOString() } });
        }
      } else if (body.action === 'publish' || body.action === 'schedule') {
        if (!v.processed_url || !['review','ready','scheduled','partial','failed'].includes(v.stage)) throw httpError(409, 'Aguarde o vídeo terminar o processamento.');
        let when = new Date();
        if (body.action === 'schedule') {
          if (!body.scheduledAt) throw httpError(400, 'Escolha uma data e um horário.');
          when = new Date(body.scheduledAt);
          if (when.getTime() < Date.now() + 60_000 || when.getTime() > Date.now() + 90 * 86400_000) throw httpError(400, 'Agende de 1 minuto até 90 dias no futuro.');
        }
        await schedulePublications(c, a.tenantId, v, body.accountIds, when);
      } else if (body.action === 'approve') {
        if (v.stage !== 'review') throw httpError(409, 'Este vídeo não está aguardando revisão.');
        await c.query(`UPDATE videos SET stage='ready',last_error=NULL,updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, a.tenantId]);
      } else if (body.action === 'reprocess') {
        if (!v.original_path || !['review','ready','failed'].includes(v.stage)) throw httpError(409, 'O original precisa estar disponível e o vídeo não pode estar em publicação.');
        if ((await c.query('SELECT id FROM publications WHERE video_id=$1 AND tenant_id=$2 AND status<>$3', [id, a.tenantId, 'cancelled'])).rows.length) throw httpError(409, 'Cancele os envios pendentes antes de reprocessar. Publicações concluídas são preservadas.');
        const version = v.media_version + 1;
        await c.query(`UPDATE pipeline_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL WHERE video_id=$1 AND tenant_id=$2 AND kind IN ('download','caption','process','upload') AND state IN ('available','running')`,[id,a.tenantId]);
        await c.query(`UPDATE videos SET media_version=$3,caption_version=0,stage='processing',processed_path=NULL,processed_url=NULL,object_key=NULL,metadata=metadata-'captionManual',last_error=NULL,updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, a.tenantId, version]);
        await enqueue(c, { tenantId: a.tenantId, videoId: id, kind: 'caption', dedupeKey: `caption:${id}:v${version}`, payload:{version} });
        await enqueue(c, { tenantId: a.tenantId, videoId: id, kind: 'process', dedupeKey: `process:${id}:v${version}`, payload:{version} });
      } else if (body.action === 'retry') {
        if (v.stage !== 'failed') throw httpError(409, 'Este vídeo não está com falha.');
        const failedPublications=(await c.query(`SELECT id FROM publications WHERE video_id=$1 AND tenant_id=$2 AND status='failed'`,[id,a.tenantId])).rows;
        if (['publish','verify'].includes(v.metadata?.failedKind) || failedPublications.length) await schedulePublications(c, a.tenantId, v, body.accountIds);
        else {
          const missing: JobKind[]=[];
          if (!v.original_path) missing.push('download');
          else {
            if (!v.caption?.trim() || v.caption_version!==v.media_version) missing.push('caption');
            if (!v.processed_url || v.processed_version!==v.media_version) missing.push(v.processed_path?'upload':'process');
          }
          const stages: Record<string,string>={download:'queued',caption:'captioning',process:'processing',upload:'uploading'};
          await c.query(`UPDATE videos SET stage=$3,last_error=NULL,metadata=metadata-'failedKind',updated_at=now() WHERE id=$1 AND tenant_id=$2`,[id,a.tenantId,missing.length?stages[missing.at(-1)!]:'review']);
          for(const kind of missing){
            const key=`${kind}:${id}:v${v.media_version}`;
            await c.query(`UPDATE pipeline_jobs SET state='cancelled' WHERE tenant_id=$1 AND dedupe_key=$2 AND state='succeeded'`,[a.tenantId,key]);
            await enqueue(c,{tenantId:a.tenantId,videoId:id,kind,dedupeKey:key,payload:{version:v.media_version,manualRetry:true,pollDeadline:new Date(Date.now()+45*60000).toISOString()}});
          }
        }
      } else {
        const pubs=(await c.query('SELECT status FROM publications WHERE video_id=$1 AND tenant_id=$2 FOR UPDATE',[id,a.tenantId])).rows;
        if (['publishing','unknown'].includes(v.stage)||pubs.some(p=>['publishing','unknown'].includes(p.status))) throw httpError(409, 'Verifique o resultado da publicação antes de cancelar.');
        await c.query(`UPDATE videos SET stage=$3,scheduled_at=NULL,updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, a.tenantId, v.processed_url&&v.caption?'ready':'cancelled']);
        await c.query(`UPDATE pipeline_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL WHERE video_id=$1 AND tenant_id=$2 AND state IN ('available','running')`, [id, a.tenantId]);
        await c.query(`UPDATE publications SET status='cancelled',container_id=NULL,generation=generation+1 WHERE video_id=$1 AND tenant_id=$2 AND status IN ('pending','ready','failed','processing','creating')`, [id, a.tenantId]);
      }
      await event(c, a.tenantId, body.action, `Ação registrada: ${body.action}.`, id);
    });
    return { ok: true };
  });
  app.delete('/api/videos/:id', async request => {
    const a = requireAuth(request), id = idSchema.parse((request.params as any).id);
    await transaction(db, async c => {
      const v = await findVideo(c, a.tenantId, id, true);
      const pubs=(await c.query('SELECT status FROM publications WHERE video_id=$1 AND tenant_id=$2 FOR UPDATE',[id,a.tenantId])).rows;
      if (['publishing','unknown'].includes(v.stage)||pubs.some(p=>['publishing','unknown'].includes(p.status))) throw httpError(409, 'Verifique a publicação antes de remover este vídeo.');
      await c.query(`UPDATE videos SET deleted_at=now(),updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, a.tenantId]);
      await c.query(`UPDATE pipeline_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL WHERE video_id=$1 AND tenant_id=$2 AND state IN ('available','running')`, [id, a.tenantId]);
      await enqueue(c, { tenantId: a.tenantId, videoId: id, kind: 'cleanup', dedupeKey: `cleanup:deleted:${id}`, payload: { deleted: true } });
      await event(c, a.tenantId, 'delete', 'Vídeo removido da biblioteca. Posts já publicados foram preservados.', id);
    }); return { ok: true };
  });
  app.get('/api/videos/:id/media', async (request, reply) => {
    const a = requireAuth(request), id = idSchema.parse((request.params as any).id);
    const query = z.object({ variant: z.enum(['original','processed']).default('processed') }).parse(request.query);
    const v = await findVideo(db, a.tenantId, id), file = query.variant === 'original' ? v.original_path : v.processed_path;
    if (!file && query.variant==='processed' && v.object_key) {
      const remote=await getRemoteVideo(db,a.tenantId,config,v.object_key,request.headers.range);
      if(!remote.result.Body){remote.close();throw httpError(404,'Vídeo indisponível.');}
      reply.header('Content-Type','video/mp4').header('Accept-Ranges','bytes');
      if(remote.result.ContentLength!==undefined)reply.header('Content-Length',remote.result.ContentLength);
      if(remote.result.ContentRange)reply.code(206).header('Content-Range',remote.result.ContentRange);
      const stream=remote.result.Body as any;stream.once('end',remote.close);stream.once('error',remote.close);stream.once('close',remote.close);
      return reply.send(stream);
    }
    if (!file) throw httpError(404, 'A prévia ainda não está disponível.');
    return sendLocalFile(reply, config, a.tenantId, file, 'video/mp4', request.headers.range);
  });
  app.get('/api/videos/:id/thumbnail', async (request, reply) => {
    const a = requireAuth(request), v = await findVideo(db, a.tenantId, idSchema.parse((request.params as any).id));
    if (!v.thumbnail_path) throw httpError(404, 'Miniatura ainda indisponível.');
    return sendLocalFile(reply, config, a.tenantId, v.thumbnail_path, 'image/jpeg');
  });
  app.get('/api/overview', async request => {
    const a = requireAuth(request);
    const r = await db.query(`SELECT count(*)::int total,count(*) FILTER(WHERE stage IN ('queued','downloading','captioning','processing','uploading','publishing'))::int processing,
      count(*) FILTER(WHERE stage='review')::int review,count(*) FILTER(WHERE published_at>=date_trunc('day',now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')::int published_today,
      COALESCE(sum(size_bytes) FILTER(WHERE object_key IS NOT NULL),0)::text storage_bytes FROM videos WHERE tenant_id=$1 AND deleted_at IS NULL`, [a.tenantId]);
    const sources = await db.query('SELECT count(*)::int n FROM sources WHERE tenant_id=$1 AND enabled=true AND archived=false', [a.tenantId]);
    const jobs = await db.query(`SELECT lane,state,count(*)::int n FROM pipeline_jobs WHERE tenant_id=$1 AND state IN ('available','running','dead') GROUP BY lane,state`, [a.tenantId]);
    const trend = await db.query(`SELECT to_char(published_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS publish_date,count(*)::int published FROM videos WHERE tenant_id=$1 AND published_at>=now()-interval '7 days' GROUP BY publish_date ORDER BY publish_date`, [a.tenantId]);
    return { metrics: { totalVideos: r.rows[0].total, processing: r.rows[0].processing, review: r.rows[0].review, publishedToday: r.rows[0].published_today, storageBytes: Number(r.rows[0].storage_bytes), activeSources: sources.rows[0].n }, jobs: jobs.rows, trend: trend.rows };
  });
  app.get('/api/events', async request => {
    const a = requireAuth(request); const r = await db.query('SELECT id,type,message,entity_id,created_at FROM events WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 40', [a.tenantId]);
    return { events: r.rows.map(e => ({ id: String(e.id), type: e.type, message: e.message, entityId: e.entity_id, createdAt: new Date(e.created_at).toISOString() })) };
  });
  app.get('/api/jobs', async request => {
    const a = requireAuth(request); const r = await db.query(`SELECT j.id,j.kind,j.lane,j.state,j.attempts,j.run_after,j.started_at,j.last_error,v.title FROM pipeline_jobs j LEFT JOIN videos v ON v.id=j.video_id AND v.tenant_id=j.tenant_id WHERE j.tenant_id=$1 ORDER BY j.created_at DESC LIMIT 100`, [a.tenantId]);
    return { jobs: r.rows };
  });
}
