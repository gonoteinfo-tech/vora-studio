import path from 'node:path';
import { z } from 'zod';
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1), APP_ORIGIN: z.url(),
  MASTER_KEY: z.string().refine(v => Buffer.from(v, 'base64').length === 32, 'MASTER_KEY precisa ter 32 bytes base64.'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATA_DIR: z.string().default('./var'),
  META_API_VERSION: z.string().regex(/^v\d+\.0$/).default('v26.0'),
  META_APP_ID: z.string().optional(), META_APP_SECRET: z.string().optional(),
  MAX_DOWNLOAD_MB: z.coerce.number().min(1).max(1024).default(512),
  MAX_DURATION_SECONDS: z.coerce.number().min(4).max(900).default(900),
  FFMPEG_THREADS: z.coerce.number().int().min(1).max(16).default(2),
  FB_MAX_DURATION_SECONDS: z.coerce.number().min(4).max(900).default(60),
  WORKER_IO_CONCURRENCY: z.coerce.number().int().min(1).max(6).default(3),
  WORKER_DISCOVERY_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
  WORKER_PUBLISH_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
  YTDLP_BIN: z.string().default('yt-dlp'), FFMPEG_BIN: z.string().default('ffmpeg'), FFPROBE_BIN: z.string().default('ffprobe'),
  WORKER_LANES: z.string().default('discovery,io,cpu,publish'),
  COLLECTOR_PROVIDER: z.enum(['local','apify']).default('local'),
  GALLERYDL_BIN: z.string().default('gallery-dl'),
  R2_ENDPOINT: z.url().optional(), R2_BUCKET: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(), R2_SECRET_ACCESS_KEY: z.string().optional(), R2_PUBLIC_BASE_URL: z.url().optional(),
  APIFY_API_TOKEN: z.string().optional(), APIFY_INSTAGRAM_ACTOR: z.string().optional(), APIFY_FACEBOOK_ACTOR: z.string().optional(),
  GEMINI_API_KEY: z.string().optional()
});
export type Config = z.infer<typeof schema>;
export function loadConfig(env = process.env): Config {
  const normalized=Object.fromEntries(Object.entries(env).map(([key,value])=>[key,value===''?undefined:value]));
  const c = schema.parse(normalized);
  if (c.NODE_ENV === 'production' && !c.APP_ORIGIN.startsWith('https://')) throw new Error('APP_ORIGIN deve usar HTTPS em produção.');
  c.APP_ORIGIN = new URL(c.APP_ORIGIN).origin;
  c.DATA_DIR = path.resolve(c.DATA_DIR);
  return c;
}
