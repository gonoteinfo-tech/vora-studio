import { randomUUID } from 'node:crypto';
import { transaction, event, type Database, type Connection } from './db.ts';
import { retryDelay, type JobKind, type Lane } from './domain.ts';
export const LANES: Record<JobKind, Lane> = { discover: 'discovery', collect: 'discovery', download: 'io', caption: 'io', process: 'cpu', upload: 'io', publish: 'publish', verify: 'publish', cleanup: 'io' };
export interface Job {
  id: string; tenant_id: string; video_id: string | null; source_id: string | null;
  kind: JobKind; lane: Lane; payload: Record<string, any>; lease_token: string; attempts: number; max_attempts: number;
}
export interface NewJob { tenantId: string; kind: JobKind; dedupeKey: string; videoId?: string; sourceId?: string; payload?: Record<string, any>; runAfter?: Date }
export async function enqueue(db: Connection, job: NewJob) {
  await db.query(`INSERT INTO pipeline_jobs(tenant_id,video_id,source_id,kind,lane,dedupe_key,payload,run_after)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT(tenant_id,dedupe_key) DO UPDATE SET state='available',attempts=0,run_after=EXCLUDED.run_after,payload=EXCLUDED.payload,last_error=NULL
    WHERE pipeline_jobs.state IN ('dead','cancelled')`, [job.tenantId, job.videoId || null, job.sourceId || null, job.kind, LANES[job.kind], job.dedupeKey, JSON.stringify(job.payload || {}), job.runAfter || new Date()]);
}
export class LostLease extends Error { constructor() { super('Lease da tarefa foi perdido.'); } }
export class Queue {
  constructor(public db: Database, public leaseSeconds = 120, public globalCpuConcurrency = 1) {}
  async claim(lane: Lane): Promise<Job | null> {
    return transaction(this.db, async c => {
      // A publish POST may have reached Meta. Never replay an abandoned publish request.
      await c.query(`UPDATE publications p SET status='unknown',last_error='A execução foi interrompida durante a publicação. Verifique o destino antes de tentar novamente.'
        WHERE p.status='publishing' AND EXISTS (SELECT 1 FROM pipeline_jobs j WHERE j.state='running' AND j.lease_until<now() AND j.kind='publish' AND j.payload->>'publicationId'=p.id::text)`);
      await c.query(`UPDATE videos v SET stage='unknown',last_error='Uma publicação precisa ser verificada.' WHERE EXISTS(SELECT 1 FROM publications p WHERE p.video_id=v.id AND p.status='unknown') AND v.deleted_at IS NULL`);
      await c.query(`UPDATE publications p SET status='failed',last_error='Execução interrompida antes da confirmação do envio. Solicite uma nova tentativa.'
        WHERE p.status IN ('pending','creating','processing','ready') AND EXISTS (SELECT 1 FROM pipeline_jobs j WHERE j.state='running' AND j.lease_until<now() AND j.kind='publish' AND j.payload->>'publicationId'=p.id::text)`);
      await c.query(`UPDATE videos v SET stage=CASE WHEN EXISTS(SELECT 1 FROM publications p WHERE p.video_id=v.id AND p.status='published') THEN 'partial' ELSE 'failed' END,
        last_error='O worker foi interrompido e esta etapa exige uma nova tentativa.',metadata=v.metadata||jsonb_build_object('failedKind',(SELECT j.kind FROM pipeline_jobs j WHERE j.video_id=v.id AND j.state='running' AND j.lease_until<now() LIMIT 1))
        WHERE v.stage NOT IN ('published','unknown','cancelled') AND EXISTS(SELECT 1 FROM pipeline_jobs j WHERE j.video_id=v.id AND j.state='running' AND j.lease_until<now() AND (j.payload->>'version' IS NULL OR j.payload->>'version'=v.media_version::text) AND (j.kind='publish' OR j.attempts+1>=j.max_attempts))`);
      await c.query(`UPDATE sources s SET snapshot_status=CASE WHEN s.snapshot_status='triggering' AND s.snapshot_id IS NULL THEN 'unknown' ELSE s.snapshot_status END,
        last_error='O worker foi interrompido durante a coleta. Confira o snapshot antes de reiniciar.' WHERE EXISTS(SELECT 1 FROM pipeline_jobs j WHERE j.source_id=s.id AND j.state='running' AND j.lease_until<now())`);
      await c.query(`UPDATE pipeline_jobs SET state=CASE WHEN kind='publish' OR attempts+1>=max_attempts THEN 'dead' ELSE 'available' END,
        attempts=attempts+1,lease_token=NULL,lease_until=NULL,last_error='Execução interrompida; lease expirado.' WHERE state='running' AND lease_until<now()`);
      if (lane==='cpu') {
        await c.query('SELECT pg_advisory_xact_lock(726093)');
        const active=await c.query(`SELECT count(*)::int n FROM pipeline_jobs WHERE lane='cpu' AND state='running' AND lease_until>now()`);
        if(active.rows[0].n>=this.globalCpuConcurrency)return null;
      }
      const r = await c.query(`SELECT j.* FROM pipeline_jobs j JOIN tenants t ON t.id=j.tenant_id
        WHERE j.state='available' AND j.lane=$1 AND j.run_after<=now() AND j.attempts<j.max_attempts
        AND t.settings->>'pausePipeline' IS DISTINCT FROM 'true'
        ORDER BY (SELECT max(k.started_at) FROM pipeline_jobs k WHERE k.tenant_id=j.tenant_id AND k.lane=j.lane) NULLS FIRST,j.run_after,j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1`, [lane]);
      if (!r.rows[0]) return null;
      const token = randomUUID();
      const claimed = await c.query(`UPDATE pipeline_jobs SET state='running',lease_token=$2,lease_until=now()+($3*interval '1 second'),started_at=COALESCE(started_at,now()) WHERE id=$1 RETURNING *`, [r.rows[0].id, token, this.leaseSeconds]);
      return claimed.rows[0] as Job;
    });
  }
  async heartbeat(job: Job): Promise<boolean> {
    const r = await this.db.query(`UPDATE pipeline_jobs SET lease_until=now()+($3*interval '1 second') WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_until>now()`, [job.id, job.lease_token, this.leaseSeconds]);
    return r.rowCount === 1;
  }
  async withLease<T>(job: Job, work: (c: Connection) => Promise<T>): Promise<T> {
    return transaction(this.db, async c => {
      const r = await c.query(`SELECT id FROM pipeline_jobs WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_until>now() FOR UPDATE`, [job.id, job.lease_token]);
      if (!r.rows[0]) throw new LostLease();
      return work(c);
    });
  }
  async complete(job: Job, apply?: (c: Connection) => Promise<void>) {
    return this.withLease(job, async c => { if (apply) await apply(c); await c.query(`UPDATE pipeline_jobs SET state='succeeded',finished_at=now(),lease_token=NULL,lease_until=NULL WHERE id=$1`, [job.id]); });
  }
  async defer(job: Job, delayMs: number, payload = job.payload) {
    return this.withLease(job, async c => { await c.query(`UPDATE pipeline_jobs SET state='available',run_after=now()+($2*interval '1 millisecond'),payload=$3,lease_token=NULL,lease_until=NULL WHERE id=$1`, [job.id, Math.max(1000, delayMs), JSON.stringify(payload)]); });
  }
  async fail(job: Job, message: string, permanent = false, retryAfter?: string) {
    return this.withLease(job, async c => {
      const dead = permanent || job.attempts + 1 >= job.max_attempts;
      const safe = String(message).slice(0, 700);
      await c.query(`UPDATE pipeline_jobs SET state=$2,attempts=attempts+1,last_error=$3,run_after=now()+($4*interval '1 millisecond'),lease_token=NULL,lease_until=NULL WHERE id=$1`, [job.id, dead ? 'dead' : 'available', safe, retryDelay(job.attempts, retryAfter)]);
      let reconcile=false,terminal=false;
      if((job.kind==='verify'||job.kind==='publish')&&job.payload.publicationId){
        const p=(await c.query('SELECT * FROM publications WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[job.payload.publicationId,job.tenant_id])).rows[0];
        terminal=Boolean(p&&['published','cancelled'].includes(p.status));
        if(p&&!terminal&&(['publishing','unknown'].includes(p.status)||p.publish_started_at)){
          reconcile=true;await c.query(`UPDATE publications SET status='unknown',last_error=$3 WHERE id=$1 AND tenant_id=$2`,[p.id,job.tenant_id,safe]);
          await c.query(`UPDATE videos SET stage='unknown',last_error=$3,updated_at=now() WHERE id=$1 AND tenant_id=$2 AND stage<>'published'`,[p.video_id,job.tenant_id,safe]);
        }
      }
      if (dead && job.video_id && !reconcile && !terminal) await c.query(`UPDATE videos SET stage='failed',last_error=$3,metadata=metadata||$4::jsonb,updated_at=now()
        WHERE id=$1 AND tenant_id=$2 AND stage NOT IN ('published','unknown','cancelled') AND ($5::text IS NULL OR media_version::text=$5)`, [job.video_id, job.tenant_id, safe, JSON.stringify({failedKind:job.kind}), job.payload.version===undefined?null:String(job.payload.version)]);
      if (job.source_id) await c.query('UPDATE sources SET last_error=$3 WHERE id=$1 AND tenant_id=$2', [job.source_id, job.tenant_id, safe]);
      await event(c, job.tenant_id, dead ? 'error' : 'retry', safe, job.video_id || job.source_id || undefined);
    });
  }
}
