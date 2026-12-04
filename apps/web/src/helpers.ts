import type { Video, VideoStage } from '../../../packages/core/src/domain.ts';
export {localInput,localDateTimeToISO} from '../../../packages/core/src/time.ts';
export function allowedActions(stage: VideoStage): string[] {
  if (stage === 'unknown') return ['verify'];
  if (stage === 'published') return ['delete'];
  if (stage === 'publishing') return ['verify'];
  if (stage === 'review') return ['approve','publish','schedule','reprocess','delete'];
  if (stage === 'ready') return ['publish','schedule','reprocess','delete'];
  if (stage === 'scheduled') return ['cancel','delete'];
  if (stage === 'failed') return ['retry','cancel','delete'];
  if (stage === 'partial') return ['publish','verify'];
  return ['cancel','delete'];
}
export function filterVideos(videos: Video[], search: string, filter = 'all', platform = 'all') {
  const q = search.toLocaleLowerCase('pt-BR').trim();
  return videos.filter(v => (!q || `${v.title} ${v.caption} ${v.author}`.toLocaleLowerCase('pt-BR').includes(q))
    && (platform === 'all' || v.platform === platform)
    && (filter === 'all' || (filter === 'production' ? ['queued','downloading','captioning','processing','uploading','publishing'].includes(v.stage) : filter === 'ready' ? ['ready','review'].includes(v.stage) : v.stage === filter)));
}
export function duration(seconds: number) { return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`; }
export function relativeTime(iso: string) { const mins = Math.max(0, Math.floor((Date.now()-new Date(iso).getTime())/60000)); return mins < 1 ? 'agora' : mins < 60 ? `há ${mins} min` : mins < 1440 ? `há ${Math.floor(mins/60)} h` : `há ${Math.floor(mins/1440)} dias`; }
export function shortDate(iso: string, timezone = 'America/Sao_Paulo') { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(iso)).replace('.', ''); }
export function initials(name: string) { return name.split(/\s/).filter(Boolean).slice(0,2).map(x => x[0]).join('').toUpperCase(); }

export function formatBytes(bytes: number) {
  if (!bytes || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes, i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  const shown = value >= 100 ? String(Math.round(value)) : value.toFixed(value >= 10 ? 0 : 1);
  return `${shown} ${units[i]}`;
}
