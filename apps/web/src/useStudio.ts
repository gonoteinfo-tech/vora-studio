import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, DEMO, loadStudio } from './client.ts';
import { makeSeed, demoMetrics, type Studio } from './seed.ts';
import { parseSourceUrl, parseVideoUrl, STAGE_PROGRESS, type Settings, type Video } from '../../../packages/core/src/domain.ts';
const STORAGE = 'vora-studio-demo-v1';
function initial() {
  if (!DEMO) return null;
  try { const saved = localStorage.getItem(STORAGE); if (saved) { const s = JSON.parse(saved); if (Array.isArray(s.videos) && s.settings && Array.isArray(s.sources)) return demoMetrics(s); } } catch {}
  return makeSeed();
}
export function useStudio() {
  const [studio, setStudio] = useState<Studio | null>(initial);
  const [user, setUser] = useState<{name: string; email?: string} | null>(DEMO ? {name: 'Jin Snow', email: 'Modo de demonstração'} : null);
  const [loading, setLoading] = useState(!DEMO), [error, setError] = useState(''), [needsLogin, setNeedsLogin] = useState(false);
  const [toast, setToast] = useState<{message: string; kind: 'success'|'error'|'info'} | null>(null), [pending, setPending] = useState('');
  const current = useRef(studio); current.current = studio;
  const authEpoch=useRef(0);
  const notify = useCallback((message: string, kind: 'success'|'error'|'info' = 'success') => setToast({message,kind}), []);
  useEffect(() => { if (!toast) return; const t=setTimeout(()=>setToast(null),5500); return ()=>clearTimeout(t); },[toast]);
  const refresh = useCallback(async () => {
    if (DEMO) return;
    const epoch=authEpoch.current;
    try { const next=await loadStudio();if(epoch===authEpoch.current){setStudio(next);setError('');} }
    catch (e) { if(epoch!==authEpoch.current)return;if (e instanceof ApiError && e.status===401){authEpoch.current++;setStudio(null);setUser(null);setNeedsLogin(true);} else setError(e instanceof Error ? e.message : 'Falha de conexão.'); }
  }, []);
  useEffect(() => {
    if (DEMO) return;
    let cancelled=false;
    (async()=> { try { const s=await api('/auth/session'); if (!cancelled) {setUser(s.user); await refresh();} }
      catch(e) { if (!cancelled) { if (e instanceof ApiError && e.status===401) setNeedsLogin(true); else setError('Não foi possível conectar ao servidor. Verifique a instalação e tente novamente.'); } }
      finally { if (!cancelled) setLoading(false); } })();
    return ()=>{cancelled=true;};
  },[refresh]);
  useEffect(() => { if (DEMO || !studio || needsLogin) return; const t=setInterval(()=>{ if (document.visibilityState==='visible') void refresh(); },5000); return ()=>clearInterval(t); },[Boolean(studio),needsLogin,refresh]);
  const updateDemo = useCallback((fn: (s: Studio)=>Studio) => {
    setStudio(prev=>{ const next=demoMetrics(fn(prev || makeSeed())); try{localStorage.setItem(STORAGE,JSON.stringify(next));}catch{} return next; });
  },[]);
  const activity = (s: Studio, message: string, type='edit', entityId?: string) => ({...s, events:[{id:crypto.randomUUID(),type,message,entityId,createdAt:new Date().toISOString()},...s.events].slice(0,40)});
  async function mutate(key: string, work: ()=>Promise<void>, success?: string) {
    setPending(key);
    try { await work(); if (!DEMO) await refresh(); if(success) notify(success); return true; }
    catch(e) { notify(e instanceof Error ? e.message : 'Não foi possível concluir.', 'error'); return false; }
    finally {setPending('');}
  }
  const addVideo = (url: string, title?: string) => mutate('add-video', async()=>{
    if(!DEMO){ await api('/videos',{method:'POST',body:JSON.stringify({url,title:title||undefined})}); return; }
    const parsed=parseVideoUrl(url);
    if(current.current?.videos.some(v=>v.sourceUrl===parsed.canonicalUrl)) throw new Error('Este vídeo já está na sua biblioteca.');
    const v: Video={id:crypto.randomUUID(),title:title||'Novo vídeo importado',originalCaption:'Conteúdo importado por link na demonstração.',caption:'Conteúdo adicionado à biblioteca de demonstração. Revise a descrição antes de publicar.',platform:parsed.platform,sourceUrl:parsed.canonicalUrl,author:'importação manual',thumbnail:'/assets/desert.jpg',duration:30,stage:'review',createdAt:new Date().toISOString(),scheduledAt:null,publishedAt:null,destinations:[],progress:90,error:null,processedUrl:'/assets/preview-desert.mp4'};
    updateDemo(s=>activity({...s,videos:[v,...s.videos]},'Um vídeo de exemplo foi adicionado.','import',v.id));
  },DEMO?'Vídeo adicionado à demonstração.':'Vídeo adicionado. O processamento começará em segundo plano.');
  const videoAction = (id:string, action:string, extra:Record<string,any>={}) => mutate(`video-${id}`,async()=>{
    if(!DEMO){await api(`/videos/${id}/action`,{method:'POST',body:JSON.stringify({action,...extra})});return;}
    const v=current.current!.videos.find(x=>x.id===id); if(!v)throw new Error('Vídeo não encontrado.');
    if(['publish','schedule'].includes(action)&&!current.current!.accounts.some(a=>a.enabled))throw new Error('Ative pelo menos uma conta de destino nas configurações.');
    if(action==='schedule'&&(!extra.scheduledAt||Date.parse(extra.scheduledAt)<Date.now()+60000))throw new Error('Escolha um horário pelo menos um minuto no futuro.');
    const stages:Record<string,Video['stage']>={approve:'ready',publish:'published',schedule:'scheduled',retry:'review',reprocess:'review',cancel:v.processedUrl&&v.caption?'ready':'cancelled'};
    updateDemo(s=>activity({...s,videos:s.videos.map(x=>x.id===id?{...x,stage:stages[action]||x.stage,progress:STAGE_PROGRESS[stages[action]||x.stage],scheduledAt:action==='schedule'?extra.scheduledAt:x.scheduledAt,publishedAt:action==='publish'?new Date().toISOString():x.publishedAt,error:null,destinations:['instagram','facebook']}:x)},`Ação “${action==='publish'?'publicar':action==='schedule'?'agendar':action==='approve'?'aprovar':action==='reprocess'?'reprocessar':action==='cancel'?'cancelar':'verificar'}” simulada.`,action,id));
  },DEMO?'Ação simulada. Nenhum conteúdo foi enviado às redes.':'Ação registrada com sucesso.');
  const saveVideo = (id:string,caption:string,title:string)=>mutate(`save-${id}`,async()=>{
    if(!DEMO){await api(`/videos/${id}`,{method:'PATCH',body:JSON.stringify({caption,title})});return;}
    updateDemo(s=>({...s,videos:s.videos.map(v=>v.id===id?{...v,caption,title}:v)}));
  },'Descrição salva.');
  const deleteVideo = (id:string)=>mutate(`delete-${id}`,async()=>{
    if(!DEMO){await api(`/videos/${id}`,{method:'DELETE'});return;}
    updateDemo(s=>activity({...s,videos:s.videos.filter(v=>v.id!==id)},'Vídeo removido da demonstração.','delete'));
  },'Vídeo removido da biblioteca.');
  const addSource = (url:string,name:string,collectCount:number)=>mutate('add-source',async()=>{
    if(!DEMO){await api('/sources',{method:'POST',body:JSON.stringify({url,name:name||undefined,collectCount})});return;}
    const parsed=parseSourceUrl(url);
    if(current.current!.sources.some(s=>s.url===parsed.canonicalUrl))throw new Error('Esta fonte já está cadastrada.');
    updateDemo(s=>activity({...s,sources:[{id:crypto.randomUUID(),platform:parsed.platform,handle:parsed.handle,url:parsed.canonicalUrl,name:name||parsed.handle,enabled:true,lastSyncAt:null,lastError:null,collected:0},...s.sources]},`Fonte @${parsed.handle} adicionada à demonstração.`,'source'));
  },'Fonte adicionada.');
  const sourceAction = (id:string,action:'sync'|'toggle'|'delete')=>mutate(`source-${id}`,async()=>{
    const source=current.current!.sources.find(x=>x.id===id);if(!source)throw new Error('Fonte não encontrada.');
    if(!DEMO){await api(`/sources/${id}${action==='sync'?'/sync':''}`,{method:action==='sync'?'POST':action==='delete'?'DELETE':'PATCH',...(action==='toggle'?{body:JSON.stringify({enabled:!source.enabled})}:{})});return;}
    updateDemo(s=>activity({...s,sources:action==='delete'?s.sources.filter(x=>x.id!==id):s.sources.map(x=>x.id===id?{...x,...(action==='sync'?{lastSyncAt:new Date().toISOString(),lastError:null}:{enabled:!x.enabled})}:x)},action==='sync'?'Sincronização de exemplo concluída.':'Fonte atualizada.','source',id));
  },action==='sync'?(DEMO?'Sincronização simulada.':'Coleta solicitada. Uma coleta em andamento será reutilizada.'):'Fonte atualizada.');
  const saveSettings = (value:Partial<Settings>)=>mutate('settings',async()=>{
    if(!DEMO){const {logoUrl,...body}=value;await api('/settings',{method:'PATCH',body:JSON.stringify(body)});return;}
    updateDemo(s=>({...s,settings:{...s.settings,...value}}));
  },'Configurações salvas.');
  const toggleAccount = (id:string)=>mutate(`account-${id}`,async()=>{
    const a=current.current!.accounts.find(x=>x.id===id)!;
    if(!DEMO){await api(`/accounts/${id}`,{method:'PATCH',body:JSON.stringify({enabled:!a.enabled})});return;}
    updateDemo(s=>({...s,accounts:s.accounts.map(x=>x.id===id?{...x,enabled:!x.enabled}:x)}));
  },'Conta de destino atualizada.');
  const saveIntegration = (provider:string,value:Record<string,string>)=>mutate('integration',async()=>{
    if(DEMO)throw new Error('Credenciais reais são configuradas na instalação do servidor. Esta prévia usa contas de exemplo.');
    await api(`/integrations/${provider}`,{method:'POST',body:JSON.stringify(value)});
  },'Credenciais salvas com proteção no servidor.');
  const uploadLogo = (file:File)=>mutate('logo',async()=>{
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024)throw new Error('Envie uma imagem PNG, JPEG ou WebP de até 5 MB.');
    if(!DEMO){const form=new FormData();form.set('file',file);await api('/assets/logo',{method:'POST',body:form});return;}
    const data=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(new Error('Falha ao ler a imagem.'));r.readAsDataURL(file);});
    updateDemo(s=>({...s,settings:{...s.settings,logoUrl:data}}));
  },'Logo atualizada.');
  const login = (email:string,password:string)=>mutate('login',async()=>{
    authEpoch.current++;setStudio(null);setUser(null);
    const r=await api('/auth/login',{method:'POST',body:JSON.stringify({email,password})});const next=await loadStudio();setStudio(next);setUser(r.user);setNeedsLogin(false);setError('');
  });
  const logout = async()=>{if(DEMO){notify('Você está explorando a prévia interativa.','info');return;}try{await api('/auth/logout',{method:'POST'});authEpoch.current++;setStudio(null);setUser(null);setNeedsLogin(true);}catch{notify('Não foi possível encerrar a sessão. Confira a conexão e tente novamente.','error');}};
  const resetDemo=()=>{localStorage.removeItem(STORAGE);setStudio(makeSeed());notify('Demonstração reiniciada.');};
  return {studio,user,loading,error,needsLogin,toast,pending,notify,refresh,addVideo,videoAction,saveVideo,deleteVideo,addSource,sourceAction,saveSettings,toggleAccount,saveIntegration,uploadLogo,login,logout,resetDemo};
}
export type StudioStore = ReturnType<typeof useStudio>;
