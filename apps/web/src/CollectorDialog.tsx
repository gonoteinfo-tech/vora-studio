import {useState} from 'react';
import {Link2, Save, ShieldCheck} from 'lucide-react';
import {Button, Modal} from './components.tsx';
import type {StudioStore} from './useStudio.ts';
import {DEMO} from './client.ts';

export function CollectorDialog({store,onClose}:{store:StudioStore;onClose:()=>void}) {
  const [facebookCookies,setFacebookCookies]=useState<string>();
  const [fileName,setFileName]=useState('');
  const [error,setError]=useState('');
  const connections=store.studio!.integrations;

  async function choose(file?:File) {
    if (!file) return;
    if (file.size>65536) { setError('O arquivo deve ter até 64 KB.'); return; }
    try {
      setFacebookCookies(await file.text());
      setFileName(file.name);
      setError('');
    } catch { setError('Não foi possível ler o arquivo selecionado.'); }
  }

  return <Modal title="Coleta gratuita" description="Reels de perfis profissionais do Instagram pela API da Meta." onClose={onClose}>
    <form onSubmit={async e=>{
      e.preventDefault();
      if (DEMO) { onClose(); return; }
      const values:Record<string,string>={};
      if (facebookCookies!==undefined) values.facebookCookies=facebookCookies;
      if (await store.saveIntegration('collector',values)) onClose();
    }}>
      <div className="modal-body">
        <div className="info-box"><ShieldCheck size={20}/><p>Autorize uma conta profissional do Instagram vinculada a uma Página do Facebook. A Meta disponibiliza apenas os Reels que podem ser baixados pela API.</p></div>
        {!DEMO&&connections.metaOAuthAvailable&&<a className="button primary oauth-button" href="/api/integrations/meta/connect?purpose=discovery" style={{marginTop:16}}><Link2 size={17}/>{connections.collector?'Renovar autorização da coleta':'Autorizar coleta com a Meta'}</a>}
        {!DEMO&&!connections.metaOAuthAvailable&&<p className="field-help">O administrador precisa configurar o aplicativo Meta para habilitar a autorização.</p>}
        {connections.instagramSession&&<p className="field-help">Uma sessão antiga do Instagram ainda está armazenada. Clique em Salvar configuração para removê-la.</p>}
        <div style={{marginTop:20}}>
          <label className="field-label">Sessão do Facebook para links diretos<input type="file" accept=".txt,text/plain" disabled={DEMO} onChange={e=>void choose(e.target.files?.[0])}/></label>
          <p className="field-help">{fileName||(connections.facebookSession?'Uma sessão já está salva.':'Sessão opcional para links de vídeo do Facebook.')}</p>
          {!DEMO&&connections.facebookSession&&<button type="button" className="text-button" onClick={()=>{setFacebookCookies('');setFileName('A sessão será removida ao salvar.');setError('');}}>Remover sessão do Facebook</button>}
        </div>
        {error&&<p role="alert">{error}</p>}
      </div>
      <div className="modal-footer"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" icon={Save} disabled={Boolean(store.pending)||Boolean(error)||(!DEMO&&!connections.instagramSession&&facebookCookies===undefined)}>Salvar configuração</Button></div>
    </form>
  </Modal>;
}
