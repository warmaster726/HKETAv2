import {writeFile} from 'node:fs/promises';
const source='https://www.1823.gov.hk/common/ical/en.json';
const response=await fetch(source);
if(!response.ok) throw new Error(`Holiday calendar: ${response.status}`);
const data=JSON.parse((await response.text()).replace(/^\uFEFF/,''));
const days=data.vcalendar[0].vevent.map(event=>event.dtstart[0]);
if(!days.length || days.some(day=>!/^\d{8}$/.test(day))) throw new Error('Invalid holiday calendar');
await writeFile(new URL('../packages/core/src/data/hk-holidays.ts',import.meta.url),
  `/** Hong Kong general holidays, official 1823 calendar. Source: ${source} */\nexport const HK_HOLIDAYS = new Set(${JSON.stringify(days)});\n`);
console.log(`Official calendar: ${days.length} general holidays`);
