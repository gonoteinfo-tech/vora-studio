import { DEFAULT_SETTINGS, STAGE_PROGRESS, type Video, type Source, type Settings } from '../../../packages/core/src/domain.ts';
export interface Account { id: string; name: string; network: 'instagram' | 'facebook'; enabled: boolean; remoteId?: string }
export interface Activity { id: string; type: string; message: string; createdAt: string; entityId?: string }
export interface Studio {
  videos: Video[]; sources: Source[]; settings: Settings; accounts: Account[];
  integrations: Record<string, boolean>; events: Activity[]; jobs: any[];
  metrics: { totalVideos: number; processing: number; review: number; publishedToday: number; storageBytes: number; activeSources: number };
  trend: { day: string; published: number }[];
}
export function makeSeed(): Studio {
  const now = Date.now();
  const videos = [
    ['aurora','O céu que parece de outro planeta','olharpelomundo','instagram','review',38],
    ['city','A cidade vista de um novo ângulo','arquitetura.viva','instagram','ready',54],
    ['ocean','Existe um mundo inteiro lá fora','rotas.incriveis','youtube','processing',42],
    ['forest','Uma pausa para o que realmente importa','natureza.em.foco','tiktok','scheduled',29],
    ['desert','Cada caminho conta uma nova história','olharpelomundo','instagram','review',46],
    ['ocean','O ritmo do oceano em 30 segundos','rotas.incriveis','facebook','published',30],
    ['forest','Verde por todos os lados','natureza.em.foco','instagram','published',24],
    ['city','Novas perspectivas, novas possibilidades','arquitetura.viva','tiktok','captioning',33]
  ].map(([photo,title,author,platform,stage,seconds], i) => ({
    id: `demo-video-${i+1}`, title: String(title), originalCaption: `${title}. Um registro especial de @${author}. Conheça novas perspectivas e inspire-se.`,
    caption: `${title}. As imagens mostram detalhes que transformam a maneira de observar o mundo.\n\n#Paisagens #Fotografia #Natureza`,
    platform: platform as Video['platform'], sourceUrl: 'https://www.instagram.com/', author: String(author),
    thumbnail: `/assets/${photo}.jpg`, duration: Number(seconds), stage: stage as Video['stage'],
    createdAt: new Date(now-(i*32+8)*60000).toISOString(), scheduledAt: stage === 'scheduled' ? new Date(now+4*3600000).toISOString() : null,
    publishedAt: stage === 'published' ? new Date(now-(i-4)*3600000).toISOString() : null,
    destinations: ['instagram','facebook'], progress: STAGE_PROGRESS[stage as Video['stage']], error: null,
    processedUrl: `/assets/preview-${['aurora','city','ocean','forest','desert'].includes(String(photo)) ? photo : 'aurora'}.mp4`, mediaVersion: 1
  }));
  const sources: Source[] = [
    { id: 'demo-source-1', platform: 'instagram', handle: 'olharpelomundo', name: 'Olhar pelo mundo', url: 'https://instagram.com/olharpelomundo', enabled: true, collected: 18, lastSyncAt: new Date(now-5*60000).toISOString(), lastError: null },
    { id: 'demo-source-2', platform: 'instagram', handle: 'arquitetura.viva', name: 'Arquitetura viva', url: 'https://instagram.com/arquitetura.viva', enabled: true, collected: 12, lastSyncAt: new Date(now-12*60000).toISOString(), lastError: null },
    { id: 'demo-source-3', platform: 'youtube', handle: 'rotas.incriveis', name: 'Rotas incríveis', url: 'https://youtube.com/@rotas.incriveis', enabled: true, collected: 24, lastSyncAt: new Date(now-8*60000).toISOString(), lastError: null },
    { id: 'demo-source-4', platform: 'tiktok', handle: 'natureza.em.foco', name: 'Natureza em foco', url: 'https://tiktok.com/@natureza.em.foco', enabled: true, collected: 9, lastSyncAt: new Date(now-3*60000).toISOString(), lastError: null }
  ];
  return demoMetrics({ videos, sources, settings: { ...DEFAULT_SETTINGS, workspaceName: 'Estúdio principal' },
    accounts: [{ id: 'demo-ig', name: '@seu.estudio', network: 'instagram', enabled: true }, { id: 'demo-fb', name: 'Seu estúdio', network: 'facebook', enabled: true }],
    integrations: { meta: true, collector: true, instagramSession: false, facebookSession: false, gemini: true, r2: true, metaOAuthAvailable: false },
    events: [
      { id: 'event-1', type: 'review', message: 'Um novo vídeo está pronto para sua revisão.', createdAt: new Date(now-8*60000).toISOString(), entityId: videos[0].id },
      { id: 'event-2', type: 'published', message: '“O ritmo do oceano” foi publicado na demonstração.', createdAt: new Date(now-28*60000).toISOString(), entityId: videos[5].id },
      { id: 'event-3', type: 'source', message: 'Novos conteúdos encontrados nas fontes de exemplo.', createdAt: new Date(now-41*60000).toISOString() },
      { id: 'event-4', type: 'scheduled', message: 'Uma publicação foi adicionada ao calendário.', createdAt: new Date(now-55*60000).toISOString(), entityId: videos[3].id }
    ], jobs: [], metrics: { totalVideos: 0, processing: 0, review: 0, publishedToday: 0, storageBytes: 0, activeSources: 0 }, trend: []
  });
}
export function demoMetrics(s: Studio): Studio {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  return { ...s, metrics: { totalVideos: s.videos.length, processing: s.videos.filter(v => ['queued','downloading','captioning','processing','uploading','publishing'].includes(v.stage)).length,
    review: s.videos.filter(v => v.stage === 'review').length, publishedToday: s.videos.filter(v => v.publishedAt && new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(v.publishedAt)) === today).length,
    storageBytes: s.videos.length*19*1024*1024, activeSources: s.sources.filter(x => x.enabled).length } };
}
