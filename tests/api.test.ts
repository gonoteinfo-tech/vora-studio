import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { buildApp } from '../apps/api/src/app.ts';
import { hashPassword, sessionDigest } from '../packages/core/src/security.ts';
import type { Database } from '../packages/core/src/db.ts';
import { loadConfig } from '../packages/core/src/config.ts';

test('API enforces tenant ownership, CSRF, validation and secure sessions', async () => {
  const sql = new PGlite();
  const db = {
    query: async (text: string, values?: any[]) => { const r = await sql.query(text, values); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; },
    connect: async () => ({ ...db, release() {} }), end: async () => sql.close()
  } as Database;
  await sql.exec(await fs.readFile(new URL('../db/001-init.sql', import.meta.url), 'utf8'));
  const tenantA = randomUUID(), tenantB = randomUUID(), user = randomUUID(), videoB = randomUUID();
  await db.query('INSERT INTO tenants(id,name) VALUES($1,$2),($3,$4)', [tenantA, 'Estúdio A', tenantB, 'Estúdio B']);
  await db.query('INSERT INTO users(id,tenant_id,email,name,password_hash) VALUES($1,$2,$3,$4,$5)', [user, tenantA, 'test@example.com', 'Teste', await hashPassword('test-password-123456')]);
  await db.query('INSERT INTO videos(id,tenant_id,platform,external_id,source_url) VALUES($1,$2,$3,$4,$5)', [videoB, tenantB, 'instagram', 'secret123', 'https://instagram.com/reel/secret123']);
  const config = loadConfig({ DATABASE_URL: 'postgres://unused/test', APP_ORIGIN: 'http://localhost:4000', MASTER_KEY: Buffer.alloc(32, 9).toString('base64'), NODE_ENV: 'test' });
  const app = await buildApp(config, db);
  const anon = await app.inject({ method: 'GET', url: '/api/videos' });
  assert.equal(anon.statusCode, 401);
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'test@example.com', password: 'test-password-123456' }, headers: { origin: config.APP_ORIGIN } });
  assert.equal(login.statusCode, 200, login.body);
  assert.match(String(login.headers['set-cookie']), /HttpOnly/i);
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const csrf = login.json().csrfToken;
  const headers = { cookie, origin: config.APP_ORIGIN, 'x-csrf-token': csrf };
  const overview = await app.inject({ method: 'GET', url: '/api/overview', headers });
  assert.equal(overview.statusCode, 200, overview.body);
  assert.deepEqual(overview.json().trend, []);
  const session = await app.inject({ method: 'GET', url: '/api/auth/session', headers: { cookie } });
  assert.equal(session.statusCode, 200);
  const crossTenant = await app.inject({ method: 'GET', url: `/api/videos/${videoB}`, headers });
  assert.equal(crossTenant.statusCode, 404);
  const crossDelete = await app.inject({ method: 'DELETE', url: `/api/videos/${videoB}`, headers });
  assert.equal(crossDelete.statusCode, 404);
  const noCsrf = await app.inject({ method: 'POST', url: '/api/videos', headers: { cookie, origin: config.APP_ORIGIN }, payload: { url: 'https://instagram.com/reel/test1234' } });
  assert.equal(noCsrf.statusCode, 403);
  const badOrigin = await app.inject({ method: 'POST', url: '/api/videos', headers: { ...headers, origin: 'https://evil.test' }, payload: { url: 'https://instagram.com/reel/test1234' } });
  assert.equal(badOrigin.statusCode, 403);
  const badUrl = await app.inject({ method: 'POST', url: '/api/videos', headers, payload: { url: 'http://127.0.0.1/private' } });
  assert.equal(badUrl.statusCode, 400);
  const created = await app.inject({ method: 'POST', url: '/api/videos', headers, payload: { url: 'https://instagram.com/reel/test1234' } });
  assert.equal(created.statusCode, 201, created.body);
  const duplicate = await app.inject({ method: 'POST', url: '/api/videos', headers, payload: { url: 'https://instagram.com/reel/test1234?utm_source=x' } });
  assert.equal(duplicate.statusCode, 409);
  const list = await app.inject({ method: 'GET', url: '/api/videos', headers });
  assert.equal(list.json().videos.length, 1);
  assert.equal(JSON.stringify(list.json()).includes('secret123'), false);
  const mine = created.json().id;
  await db.query(`UPDATE videos SET stage='failed',processed_url='https://videos.example.com/file.mp4',processed_version=media_version WHERE id=$1`, [mine]);
  const manual = await app.inject({ method: 'PATCH', url: `/api/videos/${mine}`, headers, payload: { caption: 'Descrição revisada manualmente e pronta para publicação.' } });
  assert.equal(manual.statusCode, 200, manual.body);
  assert.equal(manual.json().stage, 'review', 'manual caption must unblock a video when the media is already ready');
  const accountId = randomUUID();
  await db.query(`INSERT INTO accounts(id,tenant_id,network,remote_id,name,encrypted_token) VALUES($1,$2,'instagram','12345','Conta','encrypted')`, [accountId,tenantA]);
  await db.query(`INSERT INTO publications(tenant_id,video_id,account_id,status) VALUES($1,$2,$3,'creating')`, [tenantA,mine,accountId]);
  const changingInFlight = await app.inject({method:'PATCH',url:`/api/videos/${mine}`,headers,payload:{caption:'Não pode mudar durante a criação remota.'}});
  assert.equal(changingInFlight.statusCode,409,'caption cannot change while the remote container is being created');
  const batchA=randomUUID(),batchB=randomUUID();
  await db.query(`INSERT INTO videos(id,tenant_id,platform,external_id,source_url,created_at,stage,scheduled_at) VALUES
    ($1,$3,'instagram','batch-one','https://instagram.com/reel/batch-one','2050-11-01T12:00:00Z','scheduled','2050-11-10T12:00:00Z'),
    ($2,$3,'youtube','batch-two','https://youtube.com/shorts/batch-two','2050-11-01T12:00:00Z','scheduled','2050-11-12T12:00:00Z')`,[batchA,batchB,tenantA]);
  const firstPage=(await app.inject({method:'GET',url:'/api/videos?limit=1',headers})).json();
  const secondPage=(await app.inject({method:'GET',url:`/api/videos?limit=1&before=${encodeURIComponent(firstPage.nextCursor)}`,headers})).json();
  assert.ok([batchA,batchB].includes(secondPage.videos[0]?.id),'pagination must not skip videos sharing the same created_at');
  assert.notEqual(firstPage.videos[0].id,secondPage.videos[0].id);
  const calendar=await app.inject({method:'GET',url:'/api/calendar?month=2050-11',headers});
  assert.equal(calendar.statusCode,200);assert.equal(calendar.json().videos.length,2);
  const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers });
  assert.equal(logout.statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/videos', headers })).statusCode, 401);
  await app.close(); await db.end();
});
