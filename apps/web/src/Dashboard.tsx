import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, ArrowUpRight, CalendarClock, Check, CheckCheck, ChevronRight, Clock3, Database, Layers3, LayoutGrid, List, MoreHorizontal, Play, Plus, Radio, ShieldCheck, SlidersHorizontal, TrendingUp } from 'lucide-react';
import type { Video } from '../../../packages/core/src/domain.ts';
import type { StudioStore } from './useStudio.ts';
import { Button, EmptyState, IconButton, PlatformBadge, PlatformIcon, SearchField, Status, VideoCard } from './components.tsx';
import { filterVideos, formatBytes, relativeTime, shortDate } from './helpers.ts';
import { api, DEMO } from './client.ts';

export function PageTitle({eyebrow,title,subtitle,children}:{eyebrow?:string;title:string;subtitle:string;children?:React.ReactNode}){return <div className="page-heading"><div>{eyebrow&&<div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1><p>{subtitle}</p></div><div className="heading-actions">{children}</div></div>;}
export function VideoCollection({store,onOpen,onDelete,onAdd,compact=false,search='',onSearch}:{store:StudioStore;onOpen:(v:Video)=>void;onDelete:(v:Video)=>void;onAdd:()=>void;compact?:boolean;search?:string;onSearch?:(v:string)=>void}) {
  const s=store.studio!;const [filter,setFilter]=useState('all'),[platform,setPlatform]=useState('all'),[showFilters,setShowFilters]=useState(false),[view,setView]=useState('grid');
  const [remote,setRemote]=useState<Video[]|null>(null),[cursor,setCursor]=useState<string|null>(null),[fetching,setFetching]=useState(false);
  const query=()=>{const q=new URLSearchParams({limit:'60'});if(search)q.set('search',search);if(filter!=='all')q.set('stage',filter);if(platform!=='all')q.set('platform',platform);return q;};
  useEffect(()=>{if(DEMO||compact||store.pending)return;let cancelled=false;setFetching(true);const timer=setTimeout(()=>{api(`/videos?${query()}`).then(r=>{if(!cancelled){setRemote(r.videos);setCursor(r.nextCursor);}}).catch(e=>{if(!cancelled)store.notify(e.message,'error');}).finally(()=>{if(!cancelled)setFetching(false);});},180);return()=>{cancelled=true;clearTimeout(timer);};},[search,filter,platform,store.pending,compact]);
  async function loadMore(){if(!cursor||fetching)return;setFetching(true);try{const q=query();q.set('before',cursor);const r=await api(`/videos?${q}`);setRemote(v=>[...(v||[]),...r.videos]);setCursor(r.nextCursor);}catch(e){store.notify((e as Error).message,'error');}finally{setFetching(false);}}
  const merged=!DEMO&&!compact&&remote?[...new Map([...remote,...s.videos].map(v=>[v.id,v])).values()].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)):s.videos;
  const filtered=filterVideos(merged,search,filter,platform),videos=compact?filtered.slice(0,4):filtered;
  const tabs=[['all','Todos'],['review','Para revisar'],['production','Em produção'],['scheduled','Agendados'],['published','Publicados']];
  return <section className="collection">
    <div className="collection-toolbar"><div className="filter-tabs" role="tablist" aria-label="Etapas dos vídeos">{tabs.map(([key,label])=><button key={key} className={filter===key?'active':''} onClick={()=>setFilter(key)} role="tab" aria-selected={filter===key}>{label}{key==='review'&&s.videos.some(v=>v.stage==='review')&&<span>{s.videos.filter(v=>v.stage==='review').length}</span>}</button>)}</div><div className="collection-actions"><button className={`filter-button ${showFilters?'active':''}`} onClick={()=>setShowFilters(!showFilters)}><SlidersHorizontal size={14}/>Filtros{platform!=='all'&&<b>1</b>}</button><div className="view-toggle"><IconButton icon={LayoutGrid} label="Visualização em grade" active={view==='grid'} onClick={()=>setView('grid')}/><IconButton icon={List} label="Visualização em lista" active={view==='list'} onClick={()=>setView('list')}/></div></div></div>
    {showFilters&&<div className="expanded-filters"><label>Plataforma<select value={platform} onChange={e=>setPlatform(e.target.value)}><option value="all">Todas as plataformas</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="youtube">YouTube</option><option value="tiktok">TikTok</option></select></label>{!compact&&onSearch&&<SearchField value={search} onChange={onSearch}/>}<button className="text-button" onClick={()=>{setPlatform('all');setFilter('all');onSearch?.('');}}>Limpar filtros</button></div>}
    {videos.length===0?<EmptyState title={search||filter!=='all'||platform!=='all'?'Nenhum vídeo por aqui':'Sua biblioteca está pronta para começar'} text={search||filter!=='all'||platform!=='all'?'Tente outra busca ou altere os filtros.':'Adicione seu primeiro link e acompanhe cada etapa da produção.'} action="Adicionar vídeo" onAction={onAdd}/>:view==='grid'?<div className={`video-grid ${compact?'compact':''}`}>{videos.map(v=><VideoCard key={v.id} video={v} onOpen={()=>onOpen(v)} onDelete={()=>onDelete(v)}/>)}</div>:<div className="table-scroll"><table className="data-table video-table"><thead><tr><th>Conteúdo</th><th>Origem</th><th>Etapa</th><th>Adicionado</th><th/></tr></thead><tbody>{videos.map(v=><tr key={v.id}><td><button className="table-video" onClick={()=>onOpen(v)}>{v.thumbnail&&<img src={v.thumbnail} alt=""/>}<span><strong>{v.title}</strong><small>@{v.author||'importação manual'}</small></span></button></td><td><PlatformBadge platform={v.platform}/></td><td><Status stage={v.stage}/></td><td>{relativeTime(v.createdAt)}</td><td><IconButton icon={ArrowUpRight} label={`Abrir ${v.title}`} onClick={()=>onOpen(v)}/></td></tr>)}</tbody></table></div>}
    {!compact&&filtered.length>0&&<div className="collection-count">Exibindo {filtered.length} {filtered.length===1?'vídeo':'vídeos'} da biblioteca{fetching&&<span> · Atualizando…</span>}{cursor&&<div style={{marginTop:15}}><Button onClick={loadMore} disabled={fetching}>Carregar mais vídeos</Button></div>}</div>}
  </section>;
}

const PLATFORMS=[{key:'instagram',label:'Instagram'},{key:'facebook',label:'Facebook'},{key:'youtube',label:'YouTube'},{key:'tiktok',label:'TikTok'}] as const;

function dayKeyInTimezone(date: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function last7Days(timezone: string) {
  const days: { key: string; label: string; date: Date }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    days.push({ key: dayKeyInTimezone(d, timezone), label: new Intl.DateTimeFormat('pt-BR', { timeZone: timezone, weekday: 'short' }).format(d).replace('.', ''), date: d });
  }
  return days;
}

export function Dashboard({store,onOpen,onDelete,onAdd,navigate}:{store:StudioStore;onOpen:(v:Video)=>void;onDelete:(v:Video)=>void;onAdd:()=>void;navigate:(p:string)=>void}) {
  const s=store.studio!,m=s.metrics;
  const reviewList=s.videos.filter(v=>v.stage==='review');
  const failedList=s.videos.filter(v=>['failed','unknown','partial'].includes(v.stage));
  const processingList=s.videos.filter(v=>['queued','downloading','captioning','processing','uploading','publishing'].includes(v.stage));
  const scheduledList=s.videos.filter(v=>v.stage==='scheduled'&&v.scheduledAt).sort((a,b)=>Date.parse(a.scheduledAt!)-Date.parse(b.scheduledAt!));
  const publishedList=s.videos.filter(v=>v.stage==='published'&&v.publishedAt).sort((a,b)=>Date.parse(b.publishedAt!)-Date.parse(a.publishedAt!));
  const totalPublished=s.videos.filter(v=>v.stage==='published').length;
  const sourceErrors=s.sources.filter(x=>x.lastError);
  const enabledAccounts=s.accounts.filter(a=>a.enabled);
  const configuredIntegrations=['meta','collector','gemini','r2'].filter(id=>s.integrations[id]).length;
  const totalCollected=s.sources.reduce((acc,x)=>acc+(x.collected||0),0);
  const jobsAgg=Array.isArray(s.jobs)?s.jobs:[];
  const jobCount=(state:string)=>jobsAgg.reduce((acc:any,j:any)=>acc+((j.state===state)?(Number(j.n)||0):0),0);
  const deadJobs=jobCount('dead'),runningJobs=jobCount('running'),queuedJobs=jobCount('available');
  const hasJobData=jobsAgg.length>0;
  const paused=s.settings.pausePipeline;
  const todayLabel=new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'long',timeZone:s.settings.timezone}).format(new Date());
  const oldestReview=reviewList.length?reviewList.slice().sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]:null;
  const nextScheduled=scheduledList[0];
  const trendDays=last7Days(s.settings.timezone);
  const trendByDay=new Map<string,number>();
  (Array.isArray(s.trend)?s.trend:[]).forEach((t:any)=>{const key=t.publish_date||t.day;if(key)trendByDay.set(String(key).slice(0,10),Number(t.published)||0);});
  const trend=trendDays.map(d=>({...d,value:trendByDay.get(d.key)||0}));
  const trendTotal=trend.reduce((acc,d)=>acc+d.value,0);
  const trendMax=Math.max(1,...trend.map(d=>d.value));
  const attention:{tone:string;title:string;detail:string;action:string;target:string}[]=[];
  if(failedList.length)attention.push({tone:'danger',title:`${failedList.length} ${failedList.length===1?'vídeo precisa':'vídeos precisam'} de atenção`,detail:'Falha, publicação parcial ou verificação pendente.',action:'Ver na biblioteca',target:'library'});
  if(reviewList.length)attention.push({tone:'warn',title:`${reviewList.length} ${reviewList.length===1?'vídeo aguardando':'vídeos aguardando'} revisão`,detail:oldestReview?`O mais antigo está esperando ${relativeTime(oldestReview.createdAt)}.`:'Revise a descrição antes de publicar.',action:'Revisar agora',target:'library'});
  if(deadJobs>0)attention.push({tone:'danger',title:`${deadJobs} ${deadJobs===1?'tarefa travada':'tarefas travadas'} na fila`,detail:'Jobs em estado morto no pipeline. Verifique o pipeline.',action:'Ver pipeline',target:'pipeline'});
  if(sourceErrors.length)attention.push({tone:'warn',title:`${sourceErrors.length} ${sourceErrors.length===1?'fonte com erro':'fontes com erro'} na última coleta`,detail:sourceErrors.slice(0,2).map(x=>`@${x.handle}`).join(' · '),action:'Ver fontes',target:'sources'});
  if(!enabledAccounts.length)attention.push({tone:'warn',title:'Nenhum destino ativo',detail:'Ative uma conta da Meta para publicar ou agendar.',action:'Ir para configurações',target:'settings'});
  if(paused)attention.push({tone:'info',title:'Pipeline pausado',detail:'Novas tarefas aguardam até você retomar. Operações já iniciadas podem terminar.',action:'Ver pipeline',target:'pipeline'});
  const cards=[
    {label:'Para revisar',value:m.review,detail:oldestReview?`Mais antigo há ${relativeTime(oldestReview.createdAt).replace('há ','')}`:'Nada pendente',icon:CheckCheck,color:'orange',target:'library'},
    {label:'Em produção',value:m.processing,detail:processingList.length?`${processingList.length} ${processingList.length===1?'vídeo':'vídeos'} no fluxo`:'Nenhum vídeo processando',icon:Layers3,color:'purple',target:'pipeline'},
    {label:'Agendados',value:scheduledList.length,detail:nextScheduled?`Próximo: ${shortDate(nextScheduled.scheduledAt!,s.settings.timezone)}`:'Nenhum agendamento',icon:CalendarClock,color:'blue',target:'calendar'},
    {label:'Publicados hoje',value:m.publishedToday,detail:`${totalPublished} publicados no total`,icon:ArrowUpRight,color:'green',target:'library'},
    {label:'Fontes ativas',value:m.activeSources,detail:`${totalCollected} conteúdos coletados`,icon:Radio,color:'green',target:'sources'},
    {label:'Armazenamento',value:formatBytes(m.storageBytes||0),detail:`${m.totalVideos} ${m.totalVideos===1?'vídeo':'vídeos'} na biblioteca`,icon:Database,color:'blue',target:'library'},
  ];
  return <>
    <PageTitle eyebrow="VISÃO GERAL" title="Seu estúdio em um olhar." subtitle={`${todayLabel} · Fuso ${s.settings.timezone} · ${m.totalVideos} ${m.totalVideos===1?'vídeo':'vídeos'} na biblioteca`}><Button variant="primary" icon={Plus} onClick={onAdd}>Adicionar vídeo</Button></PageTitle>
    {attention.length>0?<section className="attention-strip" aria-label="Itens que precisam de atenção">{attention.map((a,i)=><div key={i} className={`attention-item ${a.tone}`}><span className="attention-icon"><AlertTriangle size={17}/></span><div><strong>{a.title}</strong><p>{a.detail}</p></div><button className="text-button" onClick={()=>navigate(a.target)}>{a.action}<ArrowRight size={14}/></button></div>)}</section>:<section className="attention-strip attention-ok" aria-label="Nada pendente"><span className="attention-icon"><Check size={17}/></span><div><strong>Tudo em dia.</strong><p>Nenhum vídeo aguardando revisão, falha ou tarefa travada na fila.</p></div></section>}
    <div className="stats-grid">{cards.map(c=><button className="stat-card" key={c.label} onClick={()=>navigate(c.target)}><div className="stat-top"><span>{c.label}</span><span className={`stat-icon ${c.color}`}><c.icon size={16}/></span></div><div className="stat-number">{typeof c.value==='number'?String(c.value).padStart(2,'0'):c.value}</div><p><span className={`tiny-dot ${c.color}`}/>{c.detail}</p></button>)}</div>
    <div className="insight-grid">
      <div className="insight-column">
        <section className="panel"><div className="panel-heading"><div><h3>Próximas publicações</h3><p>{scheduledList.length?`${scheduledList.length} agendadas · a próxima sai ${nextScheduled?shortDate(nextScheduled.scheduledAt!,s.settings.timezone):''}`:'Nada agendado por enquanto.'}</p></div><button className="text-button" onClick={()=>navigate('calendar')}>Calendário<ArrowUpRight size={13}/></button></div><div className="upcoming-list">{scheduledList.slice(0,4).map(v=><button key={v.id} className="upcoming-row" onClick={()=>onOpen(v)}>{v.thumbnail&&<img src={v.thumbnail} alt=""/>}<span className="upcoming-row-info"><strong>{v.title}</strong><small><Clock3 size={12}/>{shortDate(v.scheduledAt!,s.settings.timezone)} · @{v.author||'importação manual'}</small><small><PlatformIcon platform={v.platform} size={12}/>{v.destinations.length?v.destinations.join(' · '):'Destinos a definir'}</small></span><ChevronRight size={15}/></button>)}{!scheduledList.length&&<p className="panel-empty muted">Escolha um vídeo pronto e agende o melhor horário. <button className="text-button" onClick={()=>navigate('calendar')}>Abrir calendário<ArrowRight size={13}/></button></p>}</div></section>
        <section className="panel"><div className="panel-heading"><div><h3>Publicados recentemente</h3><p>{publishedList.length?`${publishedList.length} publicações · ${m.publishedToday} hoje`:'Nenhuma publicação ainda.'}</p></div><button className="text-button" onClick={()=>navigate('library')}>Ver biblioteca<ArrowUpRight size={13}/></button></div><div className="upcoming-list">{publishedList.slice(0,4).map(v=><button key={v.id} className="upcoming-row" onClick={()=>onOpen(v)}>{v.thumbnail&&<img src={v.thumbnail} alt=""/>}<span className="upcoming-row-info"><strong>{v.title}</strong><small><Check size={12}/>{v.publishedAt?`Publicado ${relativeTime(v.publishedAt)}`:'Publicado'}</small><small><PlatformIcon platform={v.platform} size={12}/>{v.destinations.length?v.destinations.join(' · '):'Instagram · Facebook'}</small></span><ChevronRight size={15}/></button>)}{!publishedList.length&&<p className="panel-empty muted">Suas publicações concluídas aparecerão aqui.</p>}</div></section>
      </div>
      <div className="insight-column">
        <section className="panel"><div className="panel-heading"><div><h3>Publicações nos últimos 7 dias</h3><p>{trendTotal} {trendTotal===1?'publicação':'publicações'} no período</p></div><span className="panel-kpi"><TrendingUp size={15}/>{trendTotal}</span></div><div className="trend-chart" role="img" aria-label={`Publicações nos últimos 7 dias: ${trendTotal} no total`}>{trend.map(d=><div key={d.key} className="trend-bar-wrap"><span className="trend-value">{d.value||''}</span><div className="trend-bar" style={{height:`${Math.max(d.value>0?12:4,(d.value/trendMax)*100)}%`}} title={`${d.value} publicações`}/><span className="trend-label">{d.label}</span></div>)}</div><p className="trend-note">Contagem real de vídeos com data de publicação, por dia, no fuso {s.settings.timezone}.</p></section>
        <section className="panel"><div className="panel-heading"><div><h3>Saúde do sistema</h3><p>{paused?'Pipeline pausado':'Pipeline em funcionamento'}</p></div><span className={`health-pill ${paused?'paused':''}`}><span className={`live-dot ${paused?'paused':''}`}/>{paused?'Pausado':'Ativo'}</span></div><dl className="health-list">
          <div><dt>Fila de tarefas</dt><dd>{hasJobData?`${runningJobs} em execução · ${queuedJobs} aguardando · ${deadJobs} travadas`:'Sem dados de fila nesta prévia'}</dd></div>
          <div><dt>Publicação automática</dt><dd>{s.settings.autoPublish?`Ativa · janela ${s.settings.scheduleStart}–${s.settings.scheduleEnd}`:`Desativada · revisão manual · janela ${s.settings.scheduleStart}–${s.settings.scheduleEnd}`}</dd></div>
          <div><dt>Intervalo entre posts</dt><dd>{s.settings.publishInterval} min por conta</dd></div>
          <div><dt>Contas de destino</dt><dd>{enabledAccounts.length} de {s.accounts.length} ativas{enabledAccounts.length?` · ${enabledAccounts.map(a=>a.name).join(', ')}`:''}</dd></div>
          <div><dt>Integrações</dt><dd>{configuredIntegrations} de 4 configuradas (Meta, coleta, Gemini e R2)</dd></div>
          <div><dt>Armazenamento</dt><dd>{formatBytes(m.storageBytes||0)} · originais guardados por {s.settings.retainDays} {s.settings.retainDays===1?'dia':'dias'}</dd></div>
        </dl></section>
      </div>
    </div>
    <section className="panel performance-panel"><div className="panel-heading"><div><h3>Desempenho por fonte e destino</h3><p>De onde vem o conteúdo e para onde ele vai.</p></div><button className="text-button" onClick={()=>navigate('sources')}>Ver fontes<ArrowUpRight size={13}/></button></div><div className="performance-grid">
      <div><h4>Por plataforma</h4>{PLATFORMS.map(p=>{const pub=s.videos.filter(v=>v.platform===p.key&&v.stage==='published').length;const sch=s.videos.filter(v=>v.platform===p.key&&v.stage==='scheduled').length;const rev=s.videos.filter(v=>v.platform===p.key&&v.stage==='review').length;return <div key={p.key} className="performance-row"><PlatformBadge platform={p.key}/><strong>{p.label}</strong><span>{pub} publicados</span><span>{sch} agendados</span><span>{rev} para revisar</span></div>;})}</div>
      <div><h4>Fontes que mais entregam</h4>{[...s.sources].sort((a,b)=>(b.collected||0)-(a.collected||0)).slice(0,4).map(x=><div key={x.id} className="performance-row"><span className="source-avatar avatar-0">{x.name.slice(0,2).toUpperCase()}</span><strong>{x.name}</strong><span>@{x.handle}</span><span>{x.collected} coletados</span><span>{x.lastSyncAt?`Última coleta ${relativeTime(x.lastSyncAt)}`:'Sem coleta ainda'}</span></div>)}{!s.sources.length&&<p className="panel-empty muted">Nenhuma fonte cadastrada.</p>}</div>
    </div></section>
    <div className="section-heading"><div><h2>Na biblioteca agora<span className="count-pill">{s.videos.length}</span></h2><p>Os conteúdos mais recentes, prontos para o próximo passo.</p></div><button className="text-button" onClick={()=>navigate('library')}>Ver biblioteca<ArrowRight size={15}/></button></div>
    <VideoCollection store={store} onOpen={onOpen} onDelete={onDelete} onAdd={onAdd} compact/>
    <div className="dashboard-bottom"><section className="panel activity-panel"><div className="panel-heading"><h3>Atividade recente<span className="subtle-dot"/></h3><button className="text-button" onClick={()=>navigate('pipeline')}>Atividade<ArrowUpRight size={13}/></button></div><div className="activity-list">{s.events.slice(0,6).map(e=><button key={e.id} className="activity-item" onClick={()=>{const v=s.videos.find(x=>x.id===e.entityId);v?onOpen(v):navigate('pipeline');}}><span className={`activity-icon ${e.type==='published'?'green':e.type==='scheduled'?'purple':'orange'}`}>{e.type==='published'?<Check size={14}/>:e.type==='scheduled'?<Clock3 size={14}/>:<Play size={14}/>}</span><span><strong>{e.message}</strong><small>{relativeTime(e.createdAt)}</small></span><ChevronRight size={14}/></button>)}{s.events.length===0&&<p className="muted panel-empty">As atividades do seu estúdio aparecerão aqui.</p>}</div></section><section className="panel"><div className="panel-heading"><h3>Seu estúdio, em números</h3><span className="count-pill">{s.settings.workspaceName}</span></div><dl className="health-list">
      <div><dt>Estúdio</dt><dd>{s.settings.workspaceName}</dd></div>
      <div><dt>Fuso horário</dt><dd>{s.settings.timezone}</dd></div>
      <div><dt>Janela automática</dt><dd>{s.settings.scheduleStart}–{s.settings.scheduleEnd}</dd></div>
      <div><dt>Intervalo entre posts</dt><dd>{s.settings.publishInterval} min por conta</dd></div>
      <div><dt>Guardar originais</dt><dd>{s.settings.retainDays} {s.settings.retainDays===1?'dia':'dias'}</dd></div>
      <div><dt>Modelo de descrição</dt><dd>{s.settings.geminiModel}</dd></div>
    </dl><div className="panel-bottom-note"><ShieldCheck size={14}/>Revisão manual {s.settings.autoPublish?'desativada — publicação automática ativa':'ativada por padrão'} · {enabledAccounts.length} {enabledAccounts.length===1?'destino ativo':'destinos ativos'}</div></section></div>
    {DEMO&&<p className="demo-footer">Prévia interativa · Conteúdos e contas ilustrativos · Nenhuma publicação externa</p>}
  </>;
}
