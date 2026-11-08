import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {useQuery} from '@tanstack/react-query';
import {beforeEach, expect, it, vi} from 'vitest';
import type {RouteEntry} from '@hkbus/core';
import type {StopIndex} from '../src/data/stopIndex.js';
import {LanguageProvider} from '../src/i18n.js';
import {RouteView} from '../src/views/RouteView.js';

vi.mock('@tanstack/react-query', () => ({useQuery:vi.fn()}));
beforeEach(() => {
  vi.mocked(useQuery).mockReset();
  vi.mocked(useQuery).mockImplementation(((options: {queryKey: unknown[]}) =>
    options.queryKey[0] === 'route-running'
      ? {data:{standard:true,specials:[]},isLoading:false,isError:false}
      : {data:undefined,isLoading:false,isError:false}) as typeof useQuery);
});

it.each(['KMB','CTB'] as const)('omits the running-now sentence and its polling for %s without removing variant switches', operator => {
  const entry: RouteEntry = {
    operator,code:'5C',direction:'O',serviceType:1,
    origin:{en:'Origin',tc:'Origin',sc:null},destination:{en:'Destination',tc:'Destination',sc:null},
  };
  const alternate: RouteEntry = {...entry,serviceType:2,variant:2,description:{en:'Test alternate',tc:'Test alternate',sc:null}};
  const index = {gmbByKey:new Map(),ctbByRoute:new Map(),nlbByRouteId:new Map(),stops:[],byKey:new Map()} as unknown as StopIndex;
  const html = renderToStaticMarkup(createElement(LanguageProvider,null,createElement(RouteView, {
    entry,index,origin:{lat:22.3,lng:114.17},variants:[entry,alternate],operators:[operator],
    directions:{O:entry,I:null},anchor:null,backLabel:'Stops',onBack:() => {},onSwitchDirection:() => {},
    onSwitchVariant:() => {},onOpenStop:() => {},onClearAnchor:() => {},
  })));
  expect(html).not.toContain('Running now:');
  expect(html).toContain('aria-label="Service variant"');
  expect(html).toContain('Standard');
  expect(vi.mocked(useQuery).mock.calls.some(([options]) => options.queryKey[0] === 'route-running')).toBe(false);
});
