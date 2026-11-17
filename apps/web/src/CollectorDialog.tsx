import {useState} from 'react';
import {Save,ShieldCheck} from 'lucide-react';
import {Button,Modal} from './components.tsx';
import type {StudioStore} from './useStudio.ts';
import {DEMO} from './client.ts';

export function CollectorDialog({store,onClose}:{store:StudioStore;onClose:()=>void}){
 const [values,setValues]=useState<Record<string,string>>({}),[files,setFiles]=useState<Record<string,string>>({}),[error,setError]=useState('');
 async function choose(platform:string,file?:File){
  if(!file)return;
  if(file.size>65536){setError('O arquivo deve ter até 64 KB.');return;}
  try{const contents=await file.text();setValues(old=>({...old,[`${platform}Cookies`]:contents}));setFiles(old=>({...old,[platform]:file.name}));setError('');}
  catch{setError('Não foi possível ler o arquivo selecionado.');}
 }
 return <Modal title="Coleta gratuita na sua VPS." description="gallery-dl e yt-dlp. Sem assinatura de serviço de coleta." onClose={onClose}>
  <form onSubmit={async e=>{e.preventDefault();if(DEMO){onClose();return;}if(await store.saveIntegration('collector',values))onClose();}}>
   <div className="modal-body">
    <div className="info-box"><ShieldCheck size={20}/><p>Para perfis do Instagram, importe cookies de uma sessão conectada em formato Netscape (.txt). Eles são criptografados no servidor e não são exibidos novamente.</p></div>
    {(['instagram','facebook'] as const).map(platform=><div key={platform} style={{marginTop:20}}>
     <label className="field-label">{platform==='instagram'?'Sessão do Instagram':'Sessão do Facebook (links diretos)'}<input type="file" accept=".txt,text/plain" disabled={DEMO} onChange={e=>void choose(platform,e.target.files?.[0])}/></label>
     <p className="field-help">{files[platform]||(store.studio?.integrations[`${platform}Session`]?'Uma sessão já está salva.':'Nenhuma sessão importada. A coleta tentará acesso público.')}</p>
     {!DEMO&&<button type="button" className="text-button" onClick={()=>{setValues(old=>({...old,[`${platform}Cookies`]:''}));setFiles(old=>({...old,[platform]:'A sessão será removida ao salvar.'}));}}>Remover sessão salva</button>}
    </div>)}
    {error&&<p role="alert">{error}</p>}
    <p className="field-help" style={{marginTop:20}}>O Instagram pode exigir renovar a sessão ou confirmar o acesso na própria conta. Facebook aceita links diretos de vídeos; a coleta automática de perfis Facebook não está disponível no modo gratuito. YouTube e TikTok continuam com yt-dlp.</p>
   </div>
   <div className="modal-footer"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" icon={Save} disabled={Boolean(store.pending)||Boolean(error)}>Salvar configuração</Button></div>
  </form>
 </Modal>;
}
