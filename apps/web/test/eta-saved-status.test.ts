// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {StopsView,type PinRow} from '../src/views/StopsView.js';
import {LanguageProvider} from '../src/i18n.js';
afterEach(()=>vi.unstubAllGlobals());
it.each(['en','tc'] as const)('a failed saved line shows recovery feedback, not a false no-prediction claim in %s',lang=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);localStorage.setItem('hkbus.lang',lang);
 document.body.innerHTML='<div id="root"></div>';const root=createRoot(document.getElementById('root')!);const noop=()=>{};
 const row:PinRow={pinId:'test-pin',line:null,stopName:'Test Stop',marks:{row:[],departures:[]},fare:null,loading:false,error:true};
 try {
  act(()=>root.render(createElement(LanguageProvider,null,createElement(StopsView,{
   clusters:[],loading:false,error:null,position:{label:'Here',source:'default'},locationStatus:'ready',onTrack:noop,onUseDefault:noop,locateError:null,
   pinRows:[row],savedCount:1,onMovePin:noop,onRemovePin:noop,onSelect:noop,onRetry:noop,onClearCache:noop,now:0,
  }))));
  act(()=>document.querySelector<HTMLButtonElement>('button[aria-controls="saved-line-test-pin"]')!.click());
  expect(document.body.textContent).toContain(lang==='en'?'Some arrival data could not be loaded':'部分到站資料未能載入');
  expect(document.body.textContent).not.toContain(lang==='en'?'No prediction for this line right now':'此路線暫時沒有預測');
 } finally {act(()=>root.unmount());}
});
