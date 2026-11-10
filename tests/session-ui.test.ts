import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {act,createElement} from 'react';
import {useStudio} from '../apps/web/src/useStudio.ts';
import {DEFAULT_SETTINGS} from '../packages/core/src/domain.ts';
test('expired sessions clear private UI data and ignore an older in-flight refresh',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'});
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
 const oldFetch=globalThis.fetch;let expired=false,videoCalls=0,release!:()=>void;let current!:ReturnType<typeof useStudio>;
 const bodies:Record<string,any>={
  '/auth/session':{user:{name:'Usuário A',email:'a@example.com'},csrfToken:'test'},
  '/videos':{videos:[{id:'private-video-a',caption:'Conteúdo privado A'}]},'/sources':{sources:[]},
  '/settings':{settings:DEFAULT_SETTINGS,accounts:[],integrations:{}},'/overview':{metrics:{}},'/events':{events:[]},'/jobs':{jobs:[]}
 };
 globalThis.fetch=async url=>{
  const p=String(url).replace('/api','');const wasExpired=expired;
  if(p==='/videos'&&++videoCalls===2)await new Promise<void>(resolve=>release=resolve);
  return {ok:!wasExpired,status:wasExpired?401:200,json:async()=>wasExpired?{error:'Sessão expirada'}:bodies[p]} as any;
 };
 const {createRoot}=await import('react-dom/client');const root=createRoot(document.getElementById('root')!);
 function Probe(){current=useStudio();return null;}
 try{
  await act(async()=>root.render(createElement(Probe)));assert.equal(current.studio?.videos[0].id,'private-video-a');
  const stale=current.refresh();expired=true;await act(async()=>current.refresh());
  assert.equal(current.needsLogin,true);assert.equal(current.studio,null);assert.equal(current.user,null);
  await act(async()=>{release();await stale;});assert.equal(current.studio,null,'older response must not restore a private workspace after expiry');
 }finally{release?.();await act(async()=>root.unmount());globalThis.fetch=oldFetch;dom.window.close();}
});
