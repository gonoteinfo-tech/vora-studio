import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, Clock3, Facebook, Instagram, LoaderCircle, MoreHorizontal, Play, Plus, Radio, RefreshCw, Search, SlidersHorizontal, Sparkles, Trash2, X, Youtube, type LucideIcon } from 'lucide-react';
import { STAGE_LABELS, type Platform, type Video } from '../../../packages/core/src/domain.ts';
import { duration, relativeTime, shortDate } from './helpers.ts';

export function Brand({small=false}:{small?:boolean}) {return <div className={`brand ${small?'small':''}`}><svg viewBox="0 0 42 42" aria-hidden="true"><path d="M3 9h10l9 23 10-23h9L25 40h-9z" fill="currentColor"/><path d="M16 2h9l-5 11z" fill="var(--accent)"/></svg><span>vora<span className="brand-period">.</span></span>{!small&&<span className="brand-studio">STUDIO</span>}</div>;}
export function PlatformIcon({platform,size=16}:{platform:Platform|string;size?:number}) {const Icon=platform==='instagram'?Instagram:platform==='facebook'?Facebook:platform==='youtube'?Youtube:null;return Icon?<Icon size={size}/>:<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-label="TikTok"><path d="M16.5 2c.3 2.7 1.8 4.3 4.5 4.5v4a11 11 0 0 1-4.5-1.4v7.1a6.2 6.2 0 1 1-5.4-6.1v4.1a2.2 2.2 0 1 0 1.4 2V2z"/></svg>;}
export function PlatformBadge({platform}:{platform:Platform|string}){return <span className={`platform-icon ${platform}`}><PlatformIcon platform={platform}/></span>;}
export function Status({stage}:{stage:Video['stage']}){return <span className={`status status-${stage}`}><span/>{STAGE_LABELS[stage]}</span>;}
export function Button({children,icon:Icon,onClick,variant='secondary',className='',disabled=false,type='button',title}:{children:ReactNode;icon?:LucideIcon;onClick?:()=>void;variant?:string;className?:string;disabled?:boolean;type?:'button'|'submit';title?:string}){return <button type={type} className={`button ${variant} ${className}`} onClick={onClick} disabled={disabled} title={title}>{Icon&&<Icon size={16}/>}<span>{children}</span></button>;}
export function IconButton({icon:Icon,onClick,label,active=false,className='',disabled=false}:{icon:LucideIcon;onClick:()=>void;label:string;active?:boolean;className?:string;disabled?:boolean}) {return <button type="button" aria-label={label} title={label} className={`icon-button ${active?'active':''} ${className}`} onClick={onClick} disabled={disabled}><Icon size={18}/></button>;}
export function Modal({title,description,onClose,children,wide=false,className=''}:{title:string;description?:string;onClose:()=>void;children:ReactNode;wide?:boolean;className?:string}) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null; const old=document.body.style.overflow;document.body.style.overflow='hidden';
    const timer=setTimeout(()=>ref.current?.querySelector<HTMLElement>('input,textarea,button,[tabindex="0"]')?.focus(),60);
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.stopPropagation();onClose();}
      if(e.key==='Tab'){
        const items=Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),textarea,select,[tabindex="0"]')||[]).filter(x=>x.offsetParent!==null);
        const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
    };document.addEventListener('keydown',key);return()=>{clearTimeout(timer);document.body.style.overflow=old;document.removeEventListener('keydown',key);previous?.focus();};
  },[]);
  return <div className={`modal-backdrop ${className}`} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide?'wide':''}`}><div className="modal-header"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div><IconButton icon={X} label="Fechar janela" onClick={onClose}/></div>{children}</div></div>;
}
export function EmptyState({title='Seu próximo conteúdo começa aqui',text='Adicione um vídeo ou conecte suas primeiras fontes para começar.',action,onAction,icon:Icon=Play}:{title?:string;text?:string;action?:string;onAction?:()=>void;icon?:LucideIcon}){return <div className="empty-state"><div className="empty-icon"><Icon size={26}/></div><h3>{title}</h3><p>{text}</p>{action&&onAction&&<Button variant="primary" icon={Plus} onClick={onAction}>{action}</Button>}</div>;}
export function VideoCard({video,onOpen,onDelete,selected=false,onSelect}:{video:Video;onOpen:()=>void;onDelete?:()=>void;selected?:boolean;onSelect?:()=>void}) {
  const [menu,setMenu]=useState(false);
  return <article className={`video-card ${selected?'selected':''}`}>
    <div className="video-cover">
      <button className="cover-button" onClick={onOpen} aria-label={`Abrir vídeo: ${video.title}`}>
        {video.thumbnail?<img src={video.thumbnail} alt="" loading="lazy" onError={e=>{e.currentTarget.style.display='none';}}/>:<div className="cover-placeholder"><Play size={44}/></div>}
        <span className="cover-shade"/><span className="play-circle"><Play size={20} fill="currentColor"/></span>
      </button>
      <div className="cover-top"><Status stage={video.stage}/><span className={`cover-network ${video.platform}`}><PlatformIcon platform={video.platform} size={15}/></span></div>
      {onSelect&&<button className={`select-video ${selected?'checked':''}`} onClick={onSelect} aria-label={selected?'Desmarcar vídeo':'Selecionar vídeo'}>{selected&&<Check size={12}/>}</button>}
      <div className="cover-bottom"><span className="mini-source">@{video.author||'importação manual'}</span><span className="duration">{duration(video.duration)}</span></div>
      {['processing','downloading','captioning','uploading'].includes(video.stage)&&<div className="cover-progress"><i style={{width:`${video.progress}%`}}/></div>}
    </div>
    <div className="video-card-body"><h3><button onClick={onOpen}>{video.title}</button></h3><p className="video-meta"><span>{video.platform==='youtube'?'Shorts':'Reel'}</span><i/> <span>{relativeTime(video.createdAt)}</span>{video.stage==='scheduled'&&video.scheduledAt&&<><i/><span>Agenda {shortDate(video.scheduledAt,'America/Sao_Paulo')}</span></>}{video.stage==='published'&&video.publishedAt&&<><i/><span>Publicado {relativeTime(video.publishedAt)}</span></>}</p>
      <div className="card-divider"/><div className="video-card-footer"><span className="destination-icons">{(video.destinations.length?video.destinations:['instagram','facebook']).map(p=><span key={p} title={p}><PlatformIcon platform={p} size={13}/></span>)}</span>
      <button className="text-button review-button" onClick={onOpen}>{video.stage==='review'?'Revisar':video.stage==='published'?'Ver publicação':'Ver detalhes'}<ArrowUpRight size={14}/></button>
      <div className="menu-wrap"><IconButton icon={MoreHorizontal} label={`Mais ações: ${video.title}`} onClick={()=>setMenu(!menu)}/>{menu&&<><button className="menu-scrim" tabIndex={-1} aria-label="Fechar ações" onClick={()=>setMenu(false)}/><div className="dropdown card-dropdown"><button onClick={()=>{setMenu(false);onOpen();}}><Play size={14}/>Abrir vídeo</button>{onDelete&&!['publishing','unknown'].includes(video.stage)&&<button className="danger-text" onClick={()=>{setMenu(false);onDelete();}}><Trash2 size={14}/>Remover da biblioteca</button>}</div></>}</div>
      </div></div>
  </article>;
}
export function SearchField({value,onChange,placeholder='Buscar na biblioteca…'}:{value:string;onChange:(v:string)=>void;placeholder?:string}){return <div className="search-field"><Search size={17}/><input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}/>{value&&<button aria-label="Limpar busca" onClick={()=>onChange('')}><X size={14}/></button>}</div>;}
export function Loading(){return <div className="loading-screen"><Brand/><LoaderCircle className="spin" size={25}/><p>Preparando seu estúdio…</p></div>;}
