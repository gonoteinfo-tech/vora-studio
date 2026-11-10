import Fastify, {LogController} from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Config } from '../../../packages/core/src/config.ts';
import type { Database } from '../../../packages/core/src/db.ts';
import { setupAuth } from './auth.ts';
import { registerVideos } from './videos.ts';
import { registerSources } from './sources.ts';
import { registerSettings } from './settings.ts';
import { registerMetaOAuth } from './meta-oauth.ts';
import { ProviderError } from '../../../packages/core/src/domain.ts';

export async function buildApp(config: Config, db: Database) {
  const app = Fastify({ logger: config.NODE_ENV === 'test' ? false : { level: 'info', redact: ['req.headers.authorization','req.headers.cookie','req.body','res.headers["set-cookie"]'] },
    logController: new LogController({disableRequestLogging:true}), bodyLimit: 256 * 1024, trustProxy: config.NODE_ENV === 'production' ? (_address: string, hop: number) => hop < 1 : false });
  await app.register(cookie);
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], mediaSrc: ["'self'", 'blob:'], connectSrc: ["'self'"], frameAncestors: ["'none'"], objectSrc: ["'none'"], baseUri: ["'self'"] } } });
  await app.register(rateLimit, { max: 180, timeWindow: 60_000 });
  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2 } });
  await setupAuth(app, db, config);
  app.addHook('onSend', async (request, reply, payload) => { if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store'); return payload; });
  app.setErrorHandler((error: any, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Confira os campos informados.', details: error.issues.map(i => ({ field: i.path.join('.'), message: i.message })) });
    if (error.code === '23505') return reply.code(409).send({ error: 'Este item já está cadastrado no seu estúdio.' });
    if (error instanceof ProviderError) return reply.code(error.status===429?429:error.status===404?404:error.status>=500?502:422).send({error:error.message});
    const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    if (status === 500) app.log.error({ requestId: request.id, code: error.code || error.name }, 'A operação falhou; dados sensíveis omitidos.');
    return reply.code(status).send({ error: status === 500 ? 'Não foi possível concluir esta operação. Tente novamente.' : error.message });
  });
  app.get('/api/health', async () => { await db.query('SELECT 1'); return { status: 'ok', service: 'vora', version: '1.0.0' }; });
  await registerVideos(app, db, config);
  await registerSources(app, db);
  await registerSettings(app, db, config);
  await registerMetaOAuth(app, db, config);
  const webRoot = path.resolve('dist/web');
  if (await fs.stat(webRoot).catch(() => null)) {
    const mime:Record<string,string>={'.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.woff2':'font/woff2','.ttf':'font/ttf','.txt':'text/plain'};
    app.get('/assets/:filename',async(request,reply)=>{
      const name=(request.params as any).filename as string;
      if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,180}$/.test(name)||!mime[path.extname(name)])return reply.code(404).send({error:'Arquivo não encontrado.'});
      const filename=path.join(webRoot,'assets',name),stat=await fs.stat(filename).catch(()=>null);
      if(!stat?.isFile())return reply.code(404).send({error:'Arquivo não encontrado.'});
      return reply.header('Content-Type',mime[path.extname(name)]).header('Content-Length',stat.size).header('Cache-Control','public,max-age=3600').send(createReadStream(filename));
    });
    for(const route of ['/','/library','/pipeline','/calendar','/sources','/settings'])app.get(route,(_request,reply)=>reply.type('text/html').header('Cache-Control','no-store').send(createReadStream(path.join(webRoot,'index.html'))));
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Não encontrado.' }));
  }
  return app;
}
