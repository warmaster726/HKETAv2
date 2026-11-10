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

it.each(['en','tc'] as const)('labels saved final calls without labelling boarding calls in %s',lang=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);localStorage.setItem('hkbus.lang',lang);
 document.body.innerHTML='<div id="root"></div>';const root=createRoot(document.getElementById('root')!);const noop=()=>{};
 const service={kind:'kmb',operator:'KMB',route:'TEST',direction:'O',serviceType:2} as const;
 const names={en:'Test destination',tc:'Test destination',sc:null};
 const base={service,stop:{operator:'KMB',stopId:'A'} as const,etaSeq:1,etaIso:'2026-11-01T10:01:00+08:00',seq:42,arrivalOnly:true,destination:names,remark:null,state:'live',dataTimestamp:null} as const;
 const line={service,operator:'KMB',operators:['KMB'],stop:base.stop,destination:names,description:null,state:'live',arrivals:[base,{...base,seq:1,arrivalOnly:false,etaSeq:2,etaIso:'2026-11-01T10:05:00+08:00'}]} as NonNullable<PinRow['line']>;
 const row:PinRow={pinId:'final',line,stopName:'Test stop',marks:{row:[],departures:[]},fare:{amount:7.5,kind:'boarding'},loading:false};
 try {
  act(()=>root.render(createElement(LanguageProvider,null,createElement(StopsView,{
   clusters:[],loading:false,error:null,position:{label:'Here',source:'default'},locationStatus:'ready',onTrack:noop,onUseDefault:noop,locateError:null,
   pinRows:[row],savedCount:1,onMovePin:noop,onRemovePin:noop,onSelect:noop,onRetry:noop,onClearCache:noop,now:Date.parse('2026-11-01T10:00:00+08:00'),
  }))));
  const finalLabel=lang==='en'?'Arrival Only':'只供落客';
  expect(document.body.textContent).toContain(finalLabel);
  expect(document.body.textContent).not.toContain(lang==='en'?'Fare to board here':'此站上車收費');
  act(()=>document.querySelector<HTMLButtonElement>('button[aria-controls="saved-line-final"]')!.click());
  const departures=document.querySelectorAll('#saved-line-final li');
  expect(departures).toHaveLength(2);
  expect(departures[0]!.textContent).toContain(finalLabel);
  expect(departures[1]!.textContent).not.toContain(finalLabel);
 } finally {act(()=>root.unmount());}
});
