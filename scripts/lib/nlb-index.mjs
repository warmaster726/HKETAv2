/** Build every NLB journey separately: routeId is a pattern, not just a number. */
export async function buildNlbIndex(fetchJson) {
  const base = 'https://rt.data.gov.hk/v2/transport/nlb';
  const { routes } = await fetchJson(`${base}/route.php?action=list`);
  const ends = new Map(routes.map(r => [r.routeId, String(r.routeName_e).split(' > ').map(s => s.trim())]));
  const first = new Map();
  for (const r of [...routes].sort((a,b) => a.routeId-b.routeId)) if (!first.has(r.routeNo)) first.set(r.routeNo, r);
  const stops = new Map(), stopRoutes = {}, stopFares = {}, journeys = [];
  // Sequential requests keep the public endpoint's load modest.
  for (const r of routes) {
    const { stops: rows } = await fetchJson(`${base}/stop.php?action=list&routeId=${r.routeId}`);
    if (!rows?.length) throw new Error(`NLB routeId ${r.routeId}: empty stop list`);
    const [orig, dest] = ends.get(r.routeId), [a,b] = ends.get(first.get(r.routeNo).routeId);
    const dir = dest === b ? 'O' : dest === a || orig === b ? 'I' : 'O';
    const split = key => String(r[key] ?? '').split(' > ').map(s => s.trim());
    const en = split('routeName_e'), tc = split('routeName_c'), sc = split('routeName_s');
    const ids = rows.map(s => String(s.stopId));
    journeys.push({ routeId:r.routeId, code:r.routeNo, dir,
      first:ids[0], last:ids.at(-1), orig:[en[0]??'',tc[0]??'',sc[0]??''], dest:[en[1]??'',tc[1]??'',sc[1]??''], stops:ids,
      ...(r.overnightRoute ? {night:1}:{}), ...(r.specialRoute ? {special:1}:{}) });
    const cheap = {}, holiday = {}, noboard = [];
    rows.forEach((s,i) => {
      const id = String(s.stopId);
      stops.set(id, {o:'NLB',id,n:[s.stopName_e.trim(),s.stopName_c.trim(),s.stopName_s.trim()],lat:Number(s.latitude),lng:Number(s.longitude)});
      (stopRoutes[id] ??= []).push(r.routeId);
      // Arrival-only is structural, even if the API repeats a positive fare at the terminus.
      if (i === rows.length-1 && !ids.slice(0,i).includes(id)) { noboard.push(id); return; }
      if (Number(s.fare)>0) cheap[id] = Number(s.fare);
      if (Number(s.fareHoliday)>0) holiday[id] = Number(s.fareHoliday);
    });
    const full = Math.max(0,...Object.values(cheap)) || Math.max(0,...Object.values(holiday));
    stopFares[`NLB:${r.routeNo}:${dir}:${r.routeId}`] = {
      full, priced: Object.keys(cheap),
      cheap: Object.fromEntries(Object.entries(cheap).filter(([,fare])=>fare<full)), holiday,noboard,
    };
  }
  // The longest published journey is the baseline. Other journeys remain independently
  // addressable alternates; the operator's own endpoint wording describes their difference.
  const groups = new Map();
  for (const j of journeys) { const key=`${j.code}:${j.dir}`; (groups.get(key) ?? (groups.set(key,[]),groups.get(key))).push(j); }
  for (const group of groups.values()) {
    group.sort((a,b) => b.stops.length-a.stops.length || a.routeId-b.routeId);
    group.slice(1).forEach((j,i) => {j.variant=i+1;});
    for (const j of group) j.onlyStops=j.stops.filter(id => !group.some(other => other!==j && other.stops.includes(id)));
  }
  const routeRows = journeys.map(j => ({o:'NLB',code:j.code,dir:j.dir,rid:j.routeId,orig:j.orig,dest:j.dest,
    stops:j.stops,onlyStops:j.onlyStops,...(j.special ? {special:true}:{}),...(j.variant ? {v:j.variant,desc:j.orig.map((s,i)=>`${s} > ${j.dest[i]}`)}:{})}));
  return {stops:[...stops.values()],journeys,nlbStopRoutes:stopRoutes,nlbStopFares:stopFares,routeRows};
}
