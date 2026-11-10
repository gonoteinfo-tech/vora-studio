export type Platform = 'instagram' | 'facebook' | 'tiktok' | 'youtube';
export type VideoStage = 'queued' | 'downloading' | 'captioning' | 'processing' | 'uploading' | 'review' | 'ready' | 'scheduled' | 'publishing' | 'published' | 'partial' | 'failed' | 'unknown' | 'cancelled';
export type JobKind = 'discover' | 'collect' | 'download' | 'caption' | 'process' | 'upload' | 'publish' | 'verify' | 'cleanup';
export type Lane = 'discovery' | 'io' | 'cpu' | 'publish';
export interface Video {
  id: string; title: string; originalCaption: string; caption: string; platform: Platform;
  sourceUrl: string; author: string; thumbnail: string; duration: number; stage: VideoStage;
  createdAt: string; scheduledAt: string | null; publishedAt: string | null;
  destinations: string[]; progress: number; error: string | null; processedUrl?: string;
  mediaVersion?: number; publications?: Publication[];
}
export interface Publication { id: string; accountId: string; network: string; accountName: string; status: string; externalId: string | null; error: string | null; permalink?: string | null }
export interface Source {
  id: string; platform: Platform; handle: string; url: string; name: string; enabled: boolean;
  lastSyncAt: string | null; nextSyncAt?: string | null; lastError: string | null;
  collected: number; avatar?: string; snapshotStatus?: string | null;
}
export interface Settings {
  workspaceName: string; autoPublish: boolean; publishInterval: number; timezone: string;
  scheduleStart: string; scheduleEnd: string; geminiModel: string; captionPrompt: string;
  watermarkPosition: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'; watermarkScale: number;
  retainDays: number; logoUrl?: string; pausePipeline: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  workspaceName: 'Meu estúdio', autoPublish: false, publishInterval: 30, timezone: 'America/Sao_Paulo',
  scheduleStart: '08:00', scheduleEnd: '22:00', geminiModel: 'gemini-3.5-flash-lite',
  captionPrompt: 'Reescreva em português do Brasil com tom jornalístico, objetivo e informativo. Preserve nomes, datas, locais e atribuições. Não acrescente fatos. Preserve incertezas. Não transforme fatos antigos em notícia atual. Inclua apenas hashtags factuais relevantes.',
  watermarkPosition: 'bottom-right', watermarkScale: 14, retainDays: 7, pausePipeline: false
};
export const STAGE_LABELS: Record<VideoStage, string> = {
  queued: 'Na fila', downloading: 'Baixando', captioning: 'Gerando descrição', processing: 'Processando',
  uploading: 'Enviando', review: 'Para revisar', ready: 'Pronto', scheduled: 'Agendado',
  publishing: 'Publicando', published: 'Publicado', partial: 'Publicação parcial', failed: 'Precisa de atenção', unknown: 'Verificar publicação', cancelled: 'Cancelado'
};
export const STAGE_PROGRESS: Record<VideoStage, number> = { queued: 5, downloading: 15, captioning: 30, processing: 50, uploading: 75, review: 90, ready: 95, scheduled: 95, publishing: 98, published: 100, partial: 98, failed: 0, unknown: 98, cancelled: 0 };
function publicPlatformUrl(input: string): URL {
  const url = new URL(input.trim());
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Use um link HTTPS público.');
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (!['instagram.com', 'facebook.com', 'fb.watch', 'tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com', 'youtube.com', 'youtu.be'].includes(host)) throw new Error('Plataforma não compatível.');
  return url;
}
export function parseVideoUrl(input: string): { platform: Platform; externalId: string; canonicalUrl: string } {
  const url = publicPlatformUrl(input);
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  let platform: Platform; let externalId: string | undefined;
  if (host === 'instagram.com') { platform = 'instagram'; externalId = url.pathname.match(/^\/(?:reel|reels|p)\/([\w-]+)/)?.[1]; }
  else if (host.includes('facebook') || host === 'fb.watch') { platform = 'facebook'; externalId = url.pathname.match(/\/(?:reel|videos)\/(\d+)/)?.[1] || url.searchParams.get('v') || (host === 'fb.watch' ? url.pathname.split('/').filter(Boolean)[0] : undefined); }
  else if (host.includes('tiktok')) { platform = 'tiktok'; externalId = url.pathname.match(/\/video\/(\d+)/)?.[1] || ((host === 'vm.tiktok.com' || host === 'vt.tiktok.com') ? url.pathname.split('/').filter(Boolean)[0] : undefined); }
  else { platform = 'youtube'; externalId = host === 'youtu.be' ? url.pathname.split('/')[1] : url.pathname.match(/^\/(?:shorts|embed)\/([\w-]+)/)?.[1] || url.searchParams.get('v') || undefined; }
  if (!externalId || !/^[\w-]{3,100}$/.test(externalId)) throw new Error('Cole o link de um vídeo específico.');
  let canonicalUrl = url.origin + url.pathname;
  if (platform === 'youtube') canonicalUrl = `https://www.youtube.com/watch?v=${externalId}`;
  if (platform === 'instagram') canonicalUrl = `https://www.instagram.com/reel/${externalId}/`;
  if (platform === 'facebook' && url.searchParams.has('v')) canonicalUrl = `https://www.facebook.com/watch/?v=${externalId}`;
  return { platform, externalId, canonicalUrl };
}
export function parseSourceUrl(input: string): { platform: Platform; handle: string; canonicalUrl: string } {
  const url = publicPlatformUrl(input);
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let platform: Platform;
  if (host === 'instagram.com') platform = 'instagram';
  else if (host === 'facebook.com') platform = 'facebook';
  else if (host === 'tiktok.com') platform = 'tiktok';
  else if (host === 'youtube.com') platform = 'youtube';
  else throw new Error('Use a URL completa do perfil.');
  const handle = platform === 'youtube' && parts[0] === 'channel' ? parts[1] : parts[0]?.replace(/^@/, '');
  if (!handle || ['reel', 'reels', 'p', 'watch', 'shorts', 'videos', 'share', 'video', 'embed'].includes(parts[0]) || (parts.length > 1 && !(platform === 'youtube' && (parts[0] === 'channel' || (parts[0].startsWith('@') && parts[1] === 'shorts'))))) throw new Error('Cole o endereço de um perfil público.');
  if (!/^[\w.\-]{2,100}$/.test(handle)) throw new Error('Perfil inválido.');
  return { platform, handle, canonicalUrl: `${url.origin}${url.pathname.replace(/\/$/, '')}` };
}
export function retryDelay(attempt: number, retryAfter?: string, jitter = Math.random()): number {
  const exponential = Math.min(3_600_000, 2_000 * 2 ** Math.min(Math.max(attempt, 0), 12) + jitter * 1_000);
  const header = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
  return Math.max(exponential, Number.isFinite(header) ? Math.min(header, 172_800_000) : 0);
}
export function classifyError(status: number): 'credentials' | 'retry' | 'permanent' {
  return status === 401 || status === 403 ? 'credentials' : status === 408 || status === 429 || status >= 500 ? 'retry' : 'permanent';
}
const BANNED_TAGS = new Set(['viral', 'reels', 'reelsbrasil', 'fyp', 'foryou', 'explore', 'explorar', 'trending', 'fy', 'foryoupage', 'instagood', 'follow', 'like', 'love']);
export function validateCaption(input: { caption: string; hashtags: string[] }): { caption: string; hashtags: string[]; text: string } {
  if (typeof input.caption !== 'string' || !Array.isArray(input.hashtags)) throw new Error('A IA retornou uma descrição inválida.');
  const caption = input.caption.replace(/https?:\/\/\S+/gi, '').replace(/#[\p{L}\p{N}_]+/gu, '').replace(/[ \t]+/g, ' ').trim();
  const hashtags = [...new Map(input.hashtags.slice(0, 30).filter(x => typeof x === 'string').map(x => x.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')).filter(x => x && x.length <= 50 && !BANNED_TAGS.has(x.toLowerCase())).map(x => [x.toLowerCase(), `#${x}`])).values()].slice(0, 8);
  const text = caption + (hashtags.length ? `\n\n${hashtags.join(' ')}` : '');
  if (!caption || text.length > 2200) throw new Error('A descrição deve ter entre 1 e 2200 caracteres.');
  return { caption, hashtags, text };
}
export function nextVideoStage(stage: string, autoPublish: boolean): VideoStage | null {
  if (stage === 'uploaded') return autoPublish ? 'ready' : 'review';
  return null;
}
export class ProviderError extends Error {
  constructor(message: string, public status = 500, public retryAfter?: string, public ambiguous = false) { super(message); this.name = 'ProviderError'; }
}
