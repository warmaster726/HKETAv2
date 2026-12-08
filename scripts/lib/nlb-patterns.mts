/** Decode the route data embedded by NLB's public Nuxt site, not its reactive UI state. */
export function nlbPageData(html) {
  const match = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error("NLB page has no embedded route data");
  const values = JSON.parse(match[1]);
  const decode = (index) => {
    if (index < 0) return null;
    const value = values[index];
    if (Array.isArray(value)) {
      if (typeof value[0] === "string") return decode(value[1]);
      return value.map(decode);
    }
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, ref]) => [key, decode(ref)]));
    return value;
  };
  return decode(values[values[0][1]].data);
}

function textLines(html = "") {
  return html
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, "")
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * Website stop IDs identify route-page records, not the native stops used by the API.
 * Align the complete ordered call list only when both published names and coordinates
 * agree. A changed/mismatched source fails the refresh instead of silently guessing.
 */
export function nlbOptionalStops(detail, apiStops) {
  const website = detail.stops;
  const fail = (reason) => {
    throw new Error(`NLB journey ${detail.routeId}: ${reason}`);
  };
  if (
    !Array.isArray(website) ||
    !website.length ||
    !Array.isArray(apiStops) ||
    website.length !== apiStops.length
  ) {
    fail("website/API stop counts do not match");
  }
  const nameKey = (value) =>
    String(value ?? "")
      .normalize("NFKC")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  const flags = new Map();
  website.forEach((stop, index) => {
    const native = apiStops[index];
    for (const [language, field] of [
      ["en", "stopName_e"],
      ["tc", "stopName_c"],
    ]) {
      const name = nameKey(stop.name?.[language]);
      if (!name || name !== nameKey(native[field]))
        fail(`stop ${index + 1}: ${language} names do not match`);
    }
    // About one metre; paired sources currently publish identical coordinates. Small rounding
    // differences are harmless, but an adjacent/opposing pole is not an acceptable match.
    for (const coordinate of ["latitude", "longitude"]) {
      const a = Number(stop[coordinate]),
        b = Number(native[coordinate]);
      if (
        stop[coordinate] == null ||
        native[coordinate] == null ||
        !Number.isFinite(a) ||
        !Number.isFinite(b) ||
        String(stop[coordinate]).trim() === "" ||
        String(native[coordinate]).trim() === "" ||
        Math.abs(a - b) > 0.00001
      ) {
        fail(`stop ${index + 1}: coordinates do not match`);
      }
    }
    const id = String(native.stopId ?? "").trim();
    if (!id) fail(`stop ${index + 1}: missing native stop ID`);
    if (typeof stop.partialService !== "boolean")
      fail(`stop ${index + 1}: missing partial-service flag`);
    const partial = stop.partialService;
    // The current UI flags native stop IDs. Do not smear one optional call over another
    // visit to the same pole if a future source publishes conflicting call-level flags.
    if (flags.has(id) && flags.get(id) !== partial)
      fail(`conflicting partial-service flags for repeated stop ${id}`);
    flags.set(id, partial);
  });
  return [...flags].filter(([, partial]) => partial).map(([id]) => id);
}

/** Keep operator-written footnotes, not inferred paths or invented departure schedules. */
export function nlbPatternMetadata(detail, listing, apiStops) {
  const english = textLines(detail.timetableHtml?.en);
  const chinese = textLines(detail.timetableHtml?.tc);
  const marker = (line) => line.match(/^([a-zA-Z]|[#$*]+)(?=\s|[A-Z\u3400-\u9fff])/)?.[1];
  const notes = english.filter((line) =>
    /\bvia\b|\bdeparture\b|specified day|suspended service|outside of the service hours/i.test(
      line,
    ),
  );
  const toPattern = (note) => {
    const mark = marker(note);
    const index = english.indexOf(note);
    // Match a printed footnote marker first. Parallel language blocks with equal structure
    // can also pair by position; otherwise retain English rather than invent a translation.
    const tc =
      (mark && chinese.find((line) => marker(line) === mark)) ||
      (english.length === chinese.length ? chinese[index] : undefined);
    return { note, ...(tc ? { noteTc: tc } : {}) };
  };
  const patterns = notes.map(toPattern);
  const serviceNote = listing.serviceNote;
  const specialDeparture = /special departures/i.test(serviceNote?.en ?? "");
  if (specialDeparture) {
    // These day headings describe the independently published short-working's timetable.
    for (const note of english.filter((line) => !notes.includes(line)))
      patterns.push(toPattern(note));
  }
  return {
    source: `https://www.nlb.com.hk/en/route/${detail.routeId}`,
    ...(serviceNote ? { serviceNote } : {}),
    specialDeparture,
    patterns,
    optionalStops: nlbOptionalStops(detail, apiStops),
  };
}
