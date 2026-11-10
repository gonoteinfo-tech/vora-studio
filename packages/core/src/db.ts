import pg from 'pg';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS, STAGE_PROGRESS, type Video, type Source, type Settings } from './domain.ts';
import { decryptSecret, encryptSecret, redactSecrets } from './security.ts';

export interface QueryResult<T = any> { rows: T[]; rowCount: number | null }
export interface Connection { query<T = any>(text: string, values?: any[]): Promise<QueryResult<T>> }
export interface Database extends Connection { connect(): Promise<Connection & { release(): void }>; end(): Promise<void> }
export function createDb(url: string, max = 10): Database {
  return new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, statement_timeout: 30_000, application_name: 'vora' }) as unknown as Database;
}
export async function transaction<T>(db: Database, work: (c: Connection) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try { await client.query('BEGIN'); const result = await work(client); await client.query('COMMIT'); return result; }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
export async function migrate(db: Database): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  await transaction(db, async c => {
    await c.query('SELECT pg_advisory_xact_lock(726091)');
    if ((await c.query('SELECT version FROM schema_migrations WHERE version=$1', ['001'])).rows.length) return;
    const sql = await fs.readFile(fileURLToPath(new URL('../../../db/001-init.sql', import.meta.url)), 'utf8');
    await c.query(sql); await c.query('INSERT INTO schema_migrations(version) VALUES ($1)', ['001']);
  });
}
export async function getSettings(db: Connection, tenantId: string): Promise<Settings> {
  const { rows } = await db.query('SELECT name,settings FROM tenants WHERE id=$1', [tenantId]);
  if (!rows[0]) throw new Error('Estúdio não encontrado.');
  return { ...DEFAULT_SETTINGS, ...rows[0].settings, workspaceName: rows[0].name };
}
export async function integration<T = Record<string, string>>(db: Connection, tenantId: string, provider: string, masterKey: string): Promise<T | null> {
  const r = await db.query('SELECT encrypted_secret FROM integrations WHERE tenant_id=$1 AND provider=$2', [tenantId, provider]);
  return r.rows[0] ? decryptSecret<T>(r.rows[0].encrypted_secret, masterKey, tenantId) : null;
}
export async function saveIntegration(db: Connection, tenantId: string, provider: string, value: unknown, masterKey: string) {
  await db.query('INSERT INTO integrations(tenant_id,provider,encrypted_secret) VALUES($1,$2,$3) ON CONFLICT(tenant_id,provider) DO UPDATE SET encrypted_secret=EXCLUDED.encrypted_secret, updated_at=now()', [tenantId, provider, encryptSecret(value, masterKey, tenantId)]);
}
export async function event(db: Connection, tenantId: string, type: string, message: string, entityId?: string, metadata = {}) {
  await db.query('INSERT INTO events(tenant_id,type,entity_id,message,metadata) VALUES($1,$2,$3,$4,$5)', [tenantId, type, entityId || null, String(redactSecrets(message)).slice(0, 1000), JSON.stringify(redactSecrets(metadata))]);
}
export function videoView(row: any): Video {
  return {
    id: row.id, title: row.title, originalCaption: row.original_caption, caption: row.caption,
    platform: row.platform, sourceUrl: row.source_url, author: row.author,
    thumbnail: row.thumbnail_path ? `/api/videos/${row.id}/thumbnail` : '', duration: Number(row.duration), stage: row.stage,
    createdAt: new Date(row.created_at).toISOString(), scheduledAt: row.scheduled_at ? new Date(row.scheduled_at).toISOString() : null,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    destinations: row.destinations || [], progress: STAGE_PROGRESS[row.stage as keyof typeof STAGE_PROGRESS] || 0,
    error: row.last_error, processedUrl: row.processed_path || row.object_key ? `/api/videos/${row.id}/media?variant=processed` : undefined,
    mediaVersion: row.media_version
  };
}
export function sourceView(row: any): Source {
  return { id: row.id, platform: row.platform, handle: row.handle, url: row.url, name: row.name,
    enabled: row.enabled, lastSyncAt: row.last_sync_at ? new Date(row.last_sync_at).toISOString() : null,
    nextSyncAt: row.next_sync_at ? new Date(row.next_sync_at).toISOString() : null,
    lastError: row.last_error, collected: row.collected, snapshotStatus: row.snapshot_status };
}
