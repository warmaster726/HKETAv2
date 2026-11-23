import {execFileSync} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import {nlbPageData, nlbPatternMetadata} from './lib/nlb-patterns.mts';
const read = url => execFileSync('curl', [
  '--fail', '--location', '--silent', '--show-error', '--retry', '2', '--max-time', '45',
  ...(process.argv.includes('--insecure') ? ['--insecure'] : []), url,
], {encoding:'utf8',maxBuffer:8*1024*1024});
const initial = nlbPageData(read('https://www.nlb.com.hk/en/route/1'));
const journeys: Record<string, ReturnType<typeof nlbPatternMetadata>> = {};
for (const listing of initial.routes.data.filter(route => route.hasDetail)) {
  const id = listing.routeId;
  const detail = id === '1' ? initial['route-detail-1'].data
    : nlbPageData(read(`https://www.nlb.com.hk/en/route/${id}`))[`route-detail-${id}`].data;
  if (!detail.stops?.length) throw new Error(`Missing stops for NLB journey ${id}`);
  const {stops} = JSON.parse(read(`https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=list&routeId=${id}`));
  journeys[id] = nlbPatternMetadata(detail, listing, stops);
}
await writeFile(new URL('../data/nlb-patterns.json',import.meta.url), JSON.stringify({
  source:'https://www.nlb.com.hk/en/route', stopIdNamespace:'nlb-api', generatedAt:new Date().toISOString(), journeys,
}));
console.log(`NLB: ${Object.keys(journeys).length} official journey pages, ${Object.values(journeys).reduce((n,j)=>n+j.patterns.length,0)} pattern notes`);
