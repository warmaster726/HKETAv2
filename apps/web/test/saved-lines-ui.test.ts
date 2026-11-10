// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {StopsView,type PinRow} from '../src/views/StopsView.js';
import {LanguageProvider} from '../src/i18n.js';
afterEach(()=>vi.unstubAllGlobals());
it.each(['en','tc'] as const)('shows dependency waiting, failed loading and genuine no prediction distinctly in %s',lang=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);localStorage.setItem('hkbus.lang',lang);
 document.body.innerHTML='<div id="root"></div>';const root=createRoot(document.getElementById('root')!);const noop=()=>{};
 const base:PinRow={pinId:'test-pin',line:null,stopName:'Test Stop',marks:{row:[],departures:[]},fare:null,loading:true,error:false};
 const show=(row:PinRow)=>act(()=>root.render(createElement(LanguageProvider,null,createElement(StopsView,{
 clusters:[],loading:false,error:null,position:{label:'Here',source:'default'},locationStatus:'ready',onTrack:noop,onUseDefault:noop,locateError:null,
 pinRows:[row],savedCount:1,onMovePin:noop,onRemovePin:noop,onSelect:noop,onRetry:noop,onClearCache:noop,now:0,
 }))));
 try {
  show(base);act(()=>document.querySelector<HTMLButtonElement>('button[aria-controls="saved-line-test-pin"]')!.click());
  expect(document.body.textContent).toContain(lang==='en'?'Checking the feed':'正在查詢班次');
  expect(document.body.textContent).not.toContain(lang==='en'?'No prediction for this line':'此路線暫時沒有預測');
  show({...base,loading:false,error:true});
  expect(document.body.textContent).toContain(lang==='en'?'Could not update this saved line':'未能更新此已儲存路線');
  expect(document.body.textContent).not.toContain(lang==='en'?'No prediction for this line':'此路線暫時沒有預測');
  show({...base,loading:false,error:false});
  expect(document.body.textContent).toContain(lang==='en'?'No prediction for this line':'此路線暫時沒有預測');
  expect(document.body.textContent).not.toContain(lang==='en'?'Could not update this saved line':'未能更新此已儲存路線');
 } finally {act(()=>root.unmount());}
});
