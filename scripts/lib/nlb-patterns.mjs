/** Decode the route data embedded by NLB's public Nuxt site, not its reactive UI state. */
export function nlbPageData(html) {
  const match = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error('NLB page has no embedded route data');
  const values = JSON.parse(match[1]);
  const decode = (index) => {
    if (index < 0) return null;
    const value = values[index];
    if (Array.isArray(value)) {
      if (typeof value[0] === 'string') return decode(value[1]);
      return value.map(decode);
    }
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, ref]) => [key, decode(ref)]));
    return value;
  };
  return decode(values[values[0][1]].data);
}

function textLines(html = '') {
  return html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '')
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Keep operator-written footnotes, not inferred paths or invented departure schedules. */
export function nlbPatternMetadata(detail, listing) {
  const english = textLines(detail.timetableHtml?.en);
  const chinese = textLines(detail.timetableHtml?.tc);
  const marker = line => line.match(/^([a-zA-Z]|[#$*]+)(?=\s|[A-Z\u3400-\u9fff])/)?.[1];
  const notes = english.filter(line => /\bvia\b|\bdeparture\b|specified day|suspended service|outside of the service hours/i.test(line));
  const toPattern = note => {
    const mark = marker(note);
    const index = english.indexOf(note);
    // Match a printed footnote marker first. Parallel language blocks with equal structure
    // can also pair by position; otherwise retain English rather than invent a translation.
    const tc = (mark && chinese.find(line => marker(line) === mark))
      || (english.length === chinese.length ? chinese[index] : undefined);
    return {note, ...(tc ? {noteTc:tc} : {})};
  };
  const patterns = notes.map(toPattern);
  const serviceNote = listing.serviceNote;
  const specialDeparture = /special departures/i.test(serviceNote?.en ?? '');
  if (specialDeparture) {
    // These day headings describe the independently published short-working's timetable.
    for (const note of english.filter(line => !notes.includes(line))) patterns.push(toPattern(note));
  }
  return {
    source: `https://www.nlb.com.hk/en/route/${detail.routeId}`,
    ...(serviceNote ? {serviceNote} : {}),
    specialDeparture,
    patterns,
    optionalStops: detail.stops.filter(stop => stop.partialService).map(stop => String(stop.id)),
  };
}
