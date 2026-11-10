import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {act,createElement} from 'react';
import {VideoDetail} from '../apps/web/src/Dialogs.tsx';
import {DEFAULT_SETTINGS} from '../packages/core/src/domain.ts';
test('an untouched editor follows the completed AI caption without saving an obsolete blank draft',async()=>{
 const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost/'});
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
 const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({publications:[]})}) as any;
 const {createRoot}=await import('react-dom/client');const root=createRoot(document.getElementById('root')!);
 let saves=0,approvals=0;
 const store:any={studio:{settings:DEFAULT_SETTINGS,accounts:[]},pending:'',notify(){},saveVideo:async()=>{saves++;return true;},videoAction:async()=>{approvals++;return true;}};
 const initial:any={id:'video-one',title:'Vídeo',caption:'',originalCaption:'Texto de origem',stage:'processing',author:'canal',platform:'instagram',duration:4,sourceUrl:'https://instagram.com/reel/abc123',destinations:[]};
 const props={store,onClose(){},navigate(){}};
 try{
  await act(async()=>root.render(createElement(VideoDetail,{...props,video:initial})));
  await act(async()=>root.render(createElement(VideoDetail,{...props,video:{...initial,stage:'review',caption:'Descrição nova gerada pela IA.'}})));
  assert.equal((document.querySelector('.caption-editor') as HTMLTextAreaElement).value,'Descrição nova gerada pela IA.');
  const approve=[...document.querySelectorAll('button')].find(b=>b.textContent?.includes('Aprovar vídeo'))!;
  await act(async()=>approve.click());assert.equal(saves,0);assert.equal(approvals,1);
 }finally{await act(async()=>root.unmount());globalThis.fetch=oldFetch;dom.window.close();}
});
