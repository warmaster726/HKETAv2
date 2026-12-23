/**
 * The words on a special departure's label, in both languages.
 *
 * Citybus numbers its journeys, not its services: the mobile site publishes a list of stop
 * tables under one number, each with a bilingual name of its own —
 * 「經鶴咀班次」/「Departure via Cape D'Aguilar」, 「星期日及假日路線 (不經遮打道)」/
 * 「Sun & PH Routeing (omit Chater Rd)」. Those names are the operator's own, so they are the
 * only honest source for a variant row's label. They are also written for a timetable column,
 * not for a phone: "Sun & PH Routeing (omit Chater Rd)" spends three words saying nothing a
 * rider needs, and this build shipped it that way — in English only, with the Chinese slot
 * left empty, which in Chinese mode left seven identical-looking rows for CTB 9.
 *
 * Two jobs, then, and they are separate:
 *
 *   the Chinese      already exists, but arrives with timetable punctuation: a half-width
 *                    bracket, a space before it, `路線` where the operator means a journey.
 *                    Tidy the punctuation and the one word, never re-word a place name.
 *   the English      is written in the operator's timetable shorthand. Rewrite the shorthand
 *                    (`Sun & PH`, `Routeing (omit …)`, `omit`, `Terminate at`) into the words a
 *                    rider reads off a departure board. Nothing outside the wording changes:
 *                    every place name, day and direction is the operator's own.
 *
 * Nothing here invents a fact. Where a replacement would need knowledge the label does not
 * carry, the label is left alone (see `unrefined` below, which the audit prints).
 */

/** Day and period words, so both a tidy-up and an audit can agree on what was handled. */
const DAYS = [
  // "Sun & PH", "Sunday & Public Holiday", "Saturdays, Sundays & public holidays"
  [
    /\bSun(?:day)?s?\s*(?:&|and)\s*(?:P\.?\s?H\.?|Public\s+Holidays?)\b/gi,
    "Sundays & public holidays",
  ],
  [/\bSundays?\s*(?:&|and)\s*(?:Public\s+)?Holidays\b/gi, "Sundays & public holidays"],
  [/\bSun(?:day)?s\s*(?:&|and)\s*P\.?\s?H\.?\b/gi, "Sundays & public holidays"],
  [/\bMon(?:day)?\s*[-–—]\s*(?:to\s*)?Fri(?:day)?\b/gi, "Mon–Fri"],
  [/\bMon(?:day)?\s+to\s+Fri(?:day)?\b/gi, "Mon–Fri"],
  [/\bMon(?:day)?\s*[-–—]\s*(?:to\s*)?Sat(?:urday)?\b/gi, "Mon–Sat"],
  [/\bMon(?:day)?\s+to\s+Sat(?:urday)?\b/gi, "Mon–Sat"],
  [/\bSchool\s+Days?\b/gi, "School days"],
  [/\bAM\s+peak\b/gi, "morning peak"],
  [/\bMorning\s+Peak\b/g, "morning peak"],
  [/\bPM\s+peak\b/gi, "evening peak"],
  [/\bAM\b(?=\s+[Dd]eparture)/g, "morning"],
  [/\bPM\b(?=\s+[Dd]eparture)/g, "afternoon"],
  [/\bEvening\s+Peak\b/g, "evening peak"],
  [/\bLate\s+Night\b/gi, "late night"],
  [/\bNight\s+Time\b/gi, "night"],
];

/** Shorthand the operator uses in a timetable column, and what a rider reads instead. */
const PHRASES = [
  // The spelling slips in the operator's own list, kept separate so the audit can count them.
  [/\bDepatures\b/g, "Departures"],
  [/\btermiate\b/gi, "terminate"],
  [/\bRouteing\b/gi, "routeing"],

  // "Routeing (omit Chater Rd)" says nothing that "not via Chater Rd" does not say better:
  // the journey is the same road except at one place. "Routeing" on its own adds nothing at
  // all — every entry in the list is a routeing.
  [/,?\s*routeing\s*\(omit\s+([^)]+)\)/gi, ", not via $1"],
  [/,?\s*routeing\s*\(via\s+([^)]+)\)/gi, ", via $1"],
  [/,?\s*routeing\b/gi, ""],
  [/\s*\(omit\s+([^)]+)\)/gi, " (not via $1)"],
  [/\bnot\s+observe\s+([^,)]+)/gi, "does not serve $1"],
  [/,?\s*\bobserve\s+([^,)]+)/gi, ", serves $1"],
  [/\bomit\s+([^,)]+)/gi, "not via $1"],
  [/\bafter\s+via\s+/gi, "after passing "],

  // Who is speaking: a stop is "also called at", a terminus is "terminated at".
  [/\bAdditional\s+stop\s+at\b/gi, "also calls at"],
  [/\bTerminated\s+at\b/gi, "terminates at"],
  [/\bTerminate\s+at\b/gi, "terminates at"],
  [/\btermiate\s+at\b/gi, "terminates at"],
  [/\bOperated\s+on\s+specified\s+day\s+only\b/gi, "operates on specified days only"],
  [/\bonly\s+applicable\s+on\s+([^,()]+?)\s+School\s+Days?\b/gi, "$1 school days only"],

  // Initials only the operator's own Chinese explains: 「啟德體育園大型活動期間」.
  [/\bKTSP\s+Major\s+Events\b/gi, "Kai Tak Sports Park major events"],

  // "Short Working" is the operator's term; keep it, but write it like a label.
  [/\bShort[\s-]Working\b/gi, "short working"],
  [/\bShortworking\b/gi, "short working"],
  [/\bHeritage\s+Route\b/gi, "heritage route"],

  // A list that opens on Saturday names both days once.
  [/\bSat(?:urday)?s?\s*,\s*(?=Sun)/gi, "Saturdays, "],
  [/\bSat\s+(?=Sun)/gi, "Saturdays, "],
  // "… & public holidays Route, via X": the word says what kind of entry this is, which the
  // row already is.
  [
    /(Sundays & public holidays|Saturdays, Sundays & public holidays|Mon–\w+|School days)\s+route\b/gi,
    "$1",
  ],

  // Initials the operator spells out elsewhere, and its own Chinese confirms: 香港摩天輪,
  // 銅鑼灣道.
  [/\bHKOW\b/g, "Hong Kong Observation Wheel"],
  [/\bTLW\s+Rd\b/g, "Tung Lo Wan Road"],
  [/\bdept\.?\s+via\b/gi, "departure via"],
  [/\bService on specified day\b/gi, "service on specified days only"],
  [/\(During\b/g, "(during"],

  // "School Days Departures from X" is one clause, not two.
  [/\bSchool\s+days?\s+[Dd]epartures?\b/gi, "school days"],

  // "Departure via Cape D'Aguilar" is a journey label, so the verb is the label's own.
  [/^[Dd]epartures?\s+(?=not via\b)/, ""],
  [/^[Dd]epartures?\s+(?=(?:from|via|to)\s+)/, ""],

  // "… departure terminates at X" is two clauses; the comma was in the timetable, not in
  // the name.
  [/(\w) terminates at /g, "$1, terminates at "],

  // A label is not a sentence, so the verb of a short working reads as a clause of its own.
  [/,?\s*[Dd]epart(?:ure)?s?\s+from\s+/g, ", from "],
  [/,?\s*[Dd]epart(?:ure)?s?\s+to\s+/g, ", to "],
  [/\b[Dd]epartures?\b/g, "departure"],
  [/\bdeparture\b/g, "departure"],
];

/** Runs `s` through a table of `[pattern, replacement]`, in order. */
function applyTable(s, table) {
  let out = s;
  for (const [pattern, replacement] of table) out = out.replace(pattern, replacement);
  return out;
}

/** Punctuation the operator's strings carry over from a timetable cell. */
function tidySpacing(s) {
  return s
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,;:])(?=[^\s])/g, "$1 ")
    .replace(/,\s*,/g, ",")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .trim();
}

/** Capitalise the first letter, leave the rest of the acronyms alone. */
function sentenceCase(s) {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The label a rider should see, from the operator's own English.
 *
 * Empty in, empty out: a journey the operator did not name keeps no label rather than one
 * this build made up.
 */
export function refineEnglishLabel(raw) {
  let s = String(raw ?? "").trim();
  if (!s) return "";

  // "Rapid" is a bracketed class, not part of the place it opens with.
  s = s.replace(/^\s*\[\s*([A-Za-z]+)\s*\]\s*/, "$1: ");
  // "Ocean Park - Wah Fu" is a pair of termini, not a hyphenated word.
  s = s.replace(/\s+-\s+/g, " – ");
  s = tidySpacing(s);

  // Days first: they carry the "&" and the "PH" that the phrase table would otherwise
  // rewrite inside a longer word.
  s = applyTable(s, DAYS);
  s = applyTable(s, PHRASES);
  s = tidySpacing(s);

  // "Mon–Fri Morning departure" — after a day phrase the part of day is mid-label.
  s = s.replace(/\b(Morning|Evening|Night|Peak)\b/g, (word, _m, offset) =>
    offset === 0 ? word : word.toLowerCase(),
  );

  // "morning peak departure" → "Morning peak departure", and a label whose clauses were
  // joined by commas loses the ones at either end — there is nothing on the other side.
  s = s.replace(/^[,\s]+/, "").replace(/[,\s]+$/, "");
  // "School days terminates at X" is two clauses run together: the days say *when*, the rest
  // says what the journey is.
  s = s.replace(/\bSchool days(?= (?:terminates|from|via|to)\b)/gi, "school days,");
  s = s.replace(/^./, (c) => c.toUpperCase());

  // A comma that opens a new clause after a day phrase reads better as "，"? No: this is the
  // English label, so it keeps its Latin comma; only the spacing is normalised above.
  s = s.replace(/\s*,\s*/g, ", ");
  return s;
}

/**
 * The label from the operator's own Chinese.
 *
 * The Chinese names are already good Cantonese-written Chinese; what they carry is timetable
 * punctuation — a half-width bracket and a space before it — and `路線` where the operator
 * means a journey's 班次. Both are corrected. Place names, days and directions are untouched.
 */
export function tidyChineseLabel(raw) {
  let s = String(raw ?? "").trim();
  if (!s) return "";

  // "星期一至六晨早循環班次，往華富 ( 南)" — the stray spaces are from the timetable's own
  // markup, not from the name.
  s = s.replace(/\s*\(\s*/g, "（").replace(/\s*\)\s*/g, "）");
  s = s
    .replace(/\s*,\s*/g, "，")
    .replace(/\s+/g, " ")
    .trim();

  // 「星期日及假日路線 (不經遮打道)」 is a *journey*, not a line: the operator's other entries
  // say 班次 for the same idea, so the odd one out is brought into line. 正常路線 is the
  // operator saying "this is the ordinary run" and never reaches a label.
  if (!/^正常/.test(s)) s = s.replace(/路線(?=[（，]|$)/g, "班次");

  // 「城市漫遊 -指定日子服務」: the operator's dash lost its spacing on the mobile site.
  s = s.replace(/\s*-\s*/g, " — ");

  s = s.replace(/，+/g, "，").replace(/^，|，$/g, "");
  return s;
}

/**
 * The remark on a Citybus service pattern, in Chinese.
 *
 * These twelve sentences came from the operator's (now retired) desktop route page and are the
 * only wording it ever published for "this bus runs when". They are built from a closed
 * vocabulary of days and periods, so they are translated by the same vocabulary rather than
 * one string at a time — and anything outside it is left in English rather than guessed at.
 */
/** The vocabulary a Citybus remark is built from, and nothing else. */
const REMARK_WORDS: [RegExp, string][] = [
  [/^express$/, "特快"],
  [/^circular$/, "循環"],
  [/^night departures? \(refer to timetable\)$/, "晚間開出，請參閱行車時間表"],
];
const REMARK_DAYS: [RegExp, string][] = [
  [/^mon–fri only$/, "星期一至五"],
  [/^mon–sat only$/, "星期一至六"],
  [/^saturdays, sundays & public holidays only$/, "星期六、日及公眾假期"],
  [/^school days only$/, "上課日"],
];

/**
 * One remark → `{ en, tc }`.
 *
 * `tc` is null when any part of the remark falls outside the vocabulary: half a remark in
 * Chinese ("特快，Monday to Friday only") would be worse than the operator's own English.
 */
export function citybusRemark(raw) {
  const en = refineEnglishLabel(raw);
  if (!en) return null;

  const zh = [];
  let days = "";
  let peak = "";
  for (const part of en.split(/\s*,\s*/)) {
    const key = part.toLowerCase();
    const day = REMARK_DAYS.find(([pattern]) => pattern.test(key));
    const word = REMARK_WORDS.find(([pattern]) => pattern.test(key));
    if (/^(?:morning |evening )?peak only$/.test(key)) {
      peak = key;
    } else if (day) {
      days = day[1];
    } else if (word) {
      zh.push(word[1]);
    } else {
      return { en, tc: null };
    }
  }

  if (days || peak) {
    // 「只限星期一至五早上繁忙時間」 — one sentence, because that is how it is said.
    const when = peak
      ? /^morning/.test(peak)
        ? "早上繁忙時間"
        : /^evening/.test(peak)
          ? "傍晚繁忙時間"
          : "繁忙時間"
      : "";
    zh.push(`只限${days}${when}`);
  }
  return zh.length > 0 ? { en, tc: zh.join("，") } : { en, tc: null };
}

/* ------------------------------------------------------------- minibus labels -- */

/**
 * Green minibus service descriptions, in one vocabulary.
 *
 * The minibus feed describes a variant in its own words, and it uses rather more of them than
 * there are kinds of variant: the same 短程班次 arrives as "Short Working Service",
 * "Shortworking Service", "Shortworking Trips" and "Short Working Service Route", and the same
 * 特別班次 as "Special Departure", "Special Departures", "Special Service" and "Special Service
 * Route". Read down a list of minibus numbers, that is four labels for one idea — and the two
 * language columns do not even agree with each other: eight rows are published as 特別班次 in
 * Chinese and "Supplementary Service Route" in English.
 *
 * The kind is therefore read from the operator's Chinese, which is the language the feed is
 * written in, and printed in one English word with one Chinese word beside it. Nothing merges
 * two different kinds: 特別班次 (a special departure) and 短程班次 (a short working) stay apart,
 * because they are different promises to a rider. A description that carries something of its
 * own — 樂陶苑特別班次, 早上10時前班次 — keeps its own words, in both languages.
 */
const GMB_KINDS: [RegExp, string][] = [
  [/短程|短途/, "short"],
  [/特快|快速/, "express"],
  [/通宵/, "overnight"],
  [/凌晨/, "lateNight"],
  [/循環/, "circular"],
  [/額外|輔助|附加/, "supplementary"],
  [/特別|特别/, "special"],
];

/** The part of day a description names, if it names one. */
const GMB_PERIODS: [RegExp, string][] = [
  [/日間/, "daytime"],
  [/早上|上午|早晨|晨早|早間/, "morning"],
  [/下午|中午/, "afternoon"],
  [/黃昏|傍晚/, "evening"],
  [/晚間|夜間/, "night"],
  [/繁忙/, "peak"],
];

const GMB_EN = {
  short: "Short working",
  express: "Express service",
  overnight: "Overnight service",
  lateNight: "Late night service",
  night: "Night service",
  circular: "Circular route",
  supplementary: "Supplementary service",
  special: "Special departure",
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
  daytime: "Daytime",
  peak: "Peak-hour",
};

/**
 * The generic names the feed uses for a class, and the one name this build prints for it.
 *
 * 特別路線, 特別服務路線 and 特別服務班次 are one kind of service; so are 輔助服務, 輔助班次,
 * 輔助路線 and 額外服務班次; and 通宵服務 / 通宵路線 / 通宵服務班次. Anything not in this table
 * is a description with something of its own in it, and keeps its own words.
 */
const GMB_ZH = new Map([
  ["短程班次", "短程班次"],
  ["短途班次", "短程班次"],
  ["短程服務路線", "短程班次"],
  ["特別班次", "特別班次"],
  ["特别班次", "特別班次"],
  ["特別路線", "特別班次"],
  ["特別服務路線", "特別班次"],
  ["特別服務班次", "特別班次"],
  ["輔助服務", "額外班次"],
  ["輔助班次", "額外班次"],
  ["輔助路線", "額外班次"],
  ["附加路線", "額外班次"],
  ["額外班次", "額外班次"],
  ["額外服務班次", "額外班次"],
  ["通宵班次", "通宵班次"],
  ["通宵服務", "通宵班次"],
  ["通宵路線", "通宵班次"],
  ["通宵服務班次", "通宵班次"],
]);

/** The English the feed writes for a kind, for the rows whose Chinese says something else. */
const GMB_EN_FALLBACK: [RegExp, string][] = [
  [/^(?:special|special service)(?: (?:service|departure))?(?: route)?s?$/i, "Special departure"],
  [/^special short working service$/i, "Short working"],
  [/^short[\s-]?working (?:service|services|service route|trips?)$/i, "Short working"],
  [/^short[\s-]?working$/i, "Short working"],
  [/^supplementary express service$/i, "Supplementary express service"],
  [/^supplementary (?:service|service route|route)(?: departure)?$/i, "Supplementary service"],
  [/^additional (?:departure|trips?|route)$/i, "Additional departure"],
  [/^express service$/i, "Express service"],
  [/^overnight (?:service|route)(?: departure)?$/i, "Overnight service"],
  [/^midnight service$/i, "Late night service"],
  [/^night services?$/i, "Night service"],
  [/^special (?:trips?|departures?)$/i, "Special departure"],
  [/^morning special trips? route$/i, "Daytime special departure"],
  [/^circular route$/i, "Circular route"],
  [/^overnight (?:service|route)(?: departure)?$/i, "Overnight service"],
  [/^short[\s-]?work(?:ing)? service(?: departure)?$/i, "Short working"],
  [/^morning (?:special (?:route|service)|special departure)$/i, "Morning special departure"],
  [/^special morning service$/i, "Morning special departure"],
  [/^morning departures?$/i, "Morning departure"],
  [/^evening departures?$/i, "Evening departure"],
  [/^peak hours? departures?$/i, "Peak-hour departure"],
  // A class word with a place after it is the class plus that place, not a new class.
  [
    /^(?:special|supplementary|additional) (?:service|departure|route)\s+(?=(?:to|from|via)\s)/i,
    "Special departure ",
  ],
];

/** The bracket the minibus feed hangs off a description: "(omits X)", "(To X)", "(via X)". */
function refineBracket(text) {
  return (
    text
      .replace(/\s*\(\s*/g, " (")
      .replace(/\s*\)/g, ")")
      .replace(/\bomits?\b/gi, "not via")
      // "(Terminate at Wo Yi Hop Road)" is a bracket about a terminus, said the way the
      // timetable says it.
      .replace(/\(\s*terminat(?:e|es|ed)\s+at\s+/gi, "(terminating at ")
      // "(Departure before 10:00 am)" already follows a class word: the noun is the bracket's
      // own, and repeating it makes the label stutter.
      .replace(/\(\s*departures?\s+(?=(?:before|after|not|via)\b)/gi, "(")
      .replace(/\(\s*[Tt]o /g, "(to ")
      .replace(/\(\s*[Vv]ia /g, "(via ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * One minibus description → `[en, tc, sc]`.
 *
 * The words are the operator's in both languages; what is normalised is the vocabulary and the
 * bracket. A description with nothing classifiable in it keeps the wording the feed gave it —
 * this build has never seen 早上10時前班次 before, so it does not invent a class for it.
 */
export function refineMinibusDescription(desc) {
  const [rawEn = "", rawTc = "", rawSc = ""] = Array.isArray(desc) ? desc : [];

  // A description can open with its bracket — "(Morning Special Service)(omits Fan Leng Lau
  // Road)" — so the brackets come off both ends before the head is read.
  // Two spelling slips in the feed's own strings ("Sepcial", "Hosptial"); correcting them is
  // not a rewrite of anything a rider reads.
  const head = String(rawEn ?? "")
    .replace(/\bSepcial\b/gi, "Special")
    .replace(/\bHosptial\b/gi, "Hospital")
    .trim();
  const bracketText = (head.match(/\([^)]*\)/g) ?? []).join(" ");
  const plainHead = head
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const bracket = refineBracket(bracketText);

  const zh = String(rawTc ?? "").trim();
  const zhHead = zh.split(/[（(]/)[0].trim();
  const kindKey = GMB_KINDS.find(([pattern]) => pattern.test(zhHead))?.[1];
  const periodKey = GMB_PERIODS.find(([pattern]) => pattern.test(zhHead))?.[1];

  /*
   * The English head is the operator's own words too, and it sometimes says something the
   * Chinese head does not — "Special Route via Copper Road" against 「特別班次, 經谷柏道」.
   * So the class word is only replaced when the whole English head *is* a class word
   * ("Supplementary Service Route", "Shortworking Trips"); a head with a place or a time in
   * it is kept as written, because throwing it away would lose the only copy of that detail
   * in English.
   */
  const fallbackEn = plainHead
    ? (GMB_EN_FALLBACK.find(([pattern]) => pattern.test(plainHead))?.[1] ?? "")
    : "";
  const genericHead = plainHead === "" || fallbackEn !== "";

  let en = "";
  if (kindKey === "express" && /額外|輔助/.test(zhHead)) en = "Supplementary express service";
  else if (kindKey && genericHead) {
    const kind = GMB_EN[kindKey];
    en = periodKey ? `${GMB_EN[periodKey]} ${kind.toLowerCase()}` : kind;
  } else if (fallbackEn) en = fallbackEn;
  else if (plainHead) en = plainHead;
  // 66 and 66A publish 循環線 with no English at all; other rows call the same thing a
  // "Circular route", so naming it invents nothing.
  if (!en && /循環/.test(zhHead)) en = GMB_EN.circular;

  // The operator's own words, unless the head is one of the generic names for the class.
  const canonical = GMB_ZH.get(zhHead) ?? zhHead;
  const rest = zh.slice(zhHead.length);
  // "Morning special departure (Morning)": the bracket said the same thing as the head.
  const words = new Set(en.toLowerCase().split(/\s+/));
  const bracketInner = bracket
    .replace(/^\(|\)$/g, "")
    .toLowerCase()
    .trim();
  const redundant =
    bracketInner !== "" && bracketInner.split(/\s+/).every((word) => words.has(word));
  const english = [en, redundant ? "" : bracket].filter(Boolean).join(" ").trim();

  return [
    english,
    tidyBracketChinese(`${canonical}${rest}`),
    tidyBracketChinese(replaceHead(rawSc, canonical)),
  ];
}

/**
 * Simplified slot: the same canonical head, the operator's own bracket.
 *
 * Only a head that is one of the generic class names is replaced, so 樂翠台特別班次 keeps its
 * estate while 特别服务路线 becomes 特別班次.
 */
function replaceHead(raw, canonical) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const head = text.split(/[（(]/)[0].trim();
  const generic =
    /^(短程|短途|特別|特别|輔助|额外|額外|附加|通宵)(服務|服务)?(路線|路线)?(班次)?$/.test(head);
  const sc = { 額外班次: "额外班次", 特別班次: "特别班次" }[canonical] ?? canonical;
  return generic ? `${sc}${text.slice(head.length)}` : text;
}

/** 「特別班次(不經雅緻洋房)」 → 「特別班次（不經雅緻洋房）」, and the same for simplified. */
function tidyBracketChinese(text) {
  return String(text ?? "")
    .replace(/\s*[(（]\s*/g, "（")
    .replace(/\s*[)）]\s*/g, "）")
    .replace(/\s+/g, " ")
    .trim();
}

const CJK_IDEOGRAPH = "\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff";
const TRAILING_LATIN = new RegExp(
  `^(.*[${CJK_IDEOGRAPH}])([^${CJK_IDEOGRAPH}]*[A-Za-z][^${CJK_IDEOGRAPH}]*)$`,
);

/**
 * Content words that make a trailing Latin string a timetable/label clause rather than a
 * place name. Ambiguous place/service words (The **Peak**, **Public** Square, **School**
 * Road, **Express** Rail, a **terminal**) are deliberately absent: they are legitimate
 * bilingual names. A Chinese label word (`特別班次`, `上課日`, `特快`) supplies the clause
 * meaning in those cases, and the exact/proper-name checks below preserve place names.
 */
const CLAUSE_WORD =
  /^(?:additional|alighting|am|applicable|arrivals?|boarding|calls?|days?|depart(?:s|ure|ures)?|detour|diversion|during|entrance|events?|evening|exit|fri|holidays|late|major|mins?|mon|morning|night|normal|not|observe[ds]?|omits?|operat(?:e|ed|es)|ph|platform|pm|returns?|routeing|routing|sat(?:urdays?)?|serv(?:e|es|ice|ices)|short|special|specified|sun(?:days?)?|temporary|terminat(?:e|ed|es)|thu(?:r|rs)?|tue(?:s)?|via|wed|working)$/i;

/**
 * Chinese text that is entirely a journey/label clause, with no place name in it. This is
 * deliberately anchored: `特別班次` is a label, but `特別班次，往屯門站` also contains a place
 * and must keep its Latin code/name. Place-prefix words such as 往, 經, 不停 and 不經 are not
 * in the vocabulary, so `往 The Peak`, `經 MTR Station` and `往屯門站-C1` stay bilingual.
 *
 * Every character must have exactly one way to match, or a long label backtracks exponentially:
 * hence no `+` inside the group, and 星期日 is read as 星期 followed by the separate 日.
 */
const CHINESE_LABEL_ONLY =
  /^(?:特別|特别|短程|短途|特快|通宵|正常|循環|循环|路線|路线|服務|服务|班次|班片|開出|开出|指定日子|上課日|上课日|上午|早上|中午|下午|晚上|夜間|夜间|日間|日间|繁忙|時間|时间|假日|公眾|公众|假期|星期[一二三四五六]?|週[一二三四五六]?|周[一二三四五六]?|及|與|与|至|每|日|平日|週末|周末|[\s，,、；;：:（）()\-—–])+$/;

/** Latin words, with full-width punctuation and the operator's HTML entities normalised. */
function latinKey(value) {
  return String(value ?? "")
    .replace(/~AND~/gi, " and ")
    .replace(/~SQ~/gi, "'")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** True when `phrase` is a whole-word suffix of `label`, but not the whole label. */
function properSuffix(label, phrase) {
  return Boolean(label && phrase && label !== phrase && label.endsWith(` ${phrase}`));
}

function hasClauseWord(value) {
  return latinKey(value)
    .split(" ")
    .some((word) => CLAUSE_WORD.test(word));
}

/**
 * True when the token at `index` starts a timetable clause. A few clause phrases begin with a
 * word that is also a legitimate place word (Public Square, School Road, Express Rail, The
 * Peak), so those words only start a clause when the next token makes the phrase a timetable
 * one (Public Holidays, School Days, Express Service, Peak Hours).
 */
function clauseStartsAt(tokens, index) {
  const word = tokens[index][0];
  if (CLAUSE_WORD.test(word)) return true;
  const next = tokens[index + 1]?.[0] ?? "";
  if (/^public$/i.test(word)) return /^holidays?$/i.test(next);
  if (/^school$/i.test(word)) return /^(?:days?|holidays?)$/i.test(next);
  if (/^express$/i.test(word)) return /^(?:departures?|route|service)$/i.test(next);
  if (/^circular$/i.test(word)) return /^(?:route|service)$/i.test(next);
  if (/^peak$/i.test(word)) return /^(?:hours?|only|periods?)$/i.test(next);
  return false;
}

/**
 * A Latin token that belongs to a Chinese place/route name rather than an English clause:
 * an alphanumeric stop/exit code (`C1`, `A12`), a number, or a short acronym (`MTR`, `HK`,
 * `CLP`). Timetable abbreviations such as `PH`, `AM` and `PM` are clause words, not place tokens.
 */
function embeddedLatinToken(token) {
  if (/^\d+$/.test(token)) return true;
  if (!/[A-Za-z]/.test(token)) return false;
  if (/\d/.test(token)) return true;
  return /^[A-Z]{2,5}$/.test(token) && !CLAUSE_WORD.test(token);
}

/**
 * The bilingual content before an appended clause that belongs to the Chinese label.
 *
 * When the clause starts at a timetable word, everything before it is part of the Chinese
 * place/route name: `香港 Disneyland Special Departure` keeps ` Disneyland`, `往屯門站-C1
 * Special Departure` keeps `-C1`, and `香港 MTR Station Special` keeps ` MTR Station`.
 * Opening brackets and separators that wrap the clause are dropped, while a closing bracket
 * belonging to the Chinese text is kept.
 */
function preservedLeading(leading) {
  const text = leading.trimEnd();
  if (!text) return "";

  const tokens = [...text.matchAll(/[A-Za-z0-9]+/g)];
  if (tokens.length > 0) {
    const last = tokens[tokens.length - 1];
    const through = text.slice(0, last.index + last[0].length);
    const after = text.slice(last.index + last[0].length);
    const closing = after.match(/^\s*[)\]}>）】〕〗〙〛」』》〉〞”’»›]+/);
    return `${through}${closing?.[0] ?? ""}`;
  }

  /* No Latin content: keep a Chinese closing bracket, but drop an opening bracket or
   * separator that belongs to the clause. */
  const opening = text.search(/[([{（【「『《〈〔〖]/);
  const beforeSuffixBracket = opening === -1 ? text : text.slice(0, opening);
  const closing = beforeSuffixBracket.match(/[)\]}>）】〕〗〙〛」』》〉〞”’»›]+/g);
  return closing ? closing.join("") : "";
}

/**
 * Remove an English translation appended to a Chinese journey name.
 *
 * Citybus's mobile response occasionally places the two languages in the Chinese field, for
 * example `不停中電總部（…）Omit CLP Headquarters (During KTSP Major Events)` while `nameEn`
 * carries the same sentence. The audit must keep its strict mixed-language/shorthand check, so
 * the builder normalises the field instead. An exact `nameEn` match is not required: the
 * trailing Latin-script clause is the evidence, which covers new routes, missing or differently
 * formatted English fields, and partially appended translations.
 *
 * Legitimate bilingual place/route content is preserved. `經 MTR 站` has no trailing Latin,
 * `往屯門站-C1` ends in an embedded code, and `香港 Disneyland` / "Hong Kong Disneyland" keeps
 * its proper name. Ordinary translation words and multi-word clauses are removed, leaving the
 * English label in its own field.
 */
export function stripAppendedTranslation(chinese, english) {
  const text = String(chinese ?? "").trim();
  const translation = String(english ?? "").trim();
  if (!text) return text;

  const appended = TRAILING_LATIN.exec(text);
  if (!appended) return text;
  const [, prefix, suffix] = appended;

  const tokens = [...suffix.matchAll(/[A-Za-z0-9]+/g)];
  if (tokens.length === 0) return text;
  const chineseLabel = CHINESE_LABEL_ONLY.test(prefix);

  /*
   * A clear timetable phrase starts the appended clause. Everything before it is legitimate
   * bilingual content and stays in the Chinese label: 香港 Disneyland Special Departure,
   * 香港 MTR Station Special, 往屯門站-C1 Special Departure.
   */
  const clauseIndex = tokens.findIndex((_match, index) => clauseStartsAt(tokens, index));
  if (clauseIndex !== -1) {
    const leading = suffix.slice(0, tokens[clauseIndex].index);
    return `${prefix}${preservedLeading(leading)}`.trimEnd();
  }

  /*
   * No clause word: an acronym/code after a place-like Chinese prefix is part of a legitimate
   * bilingual place or route name (香港 MTR, 往屯門站-C1, 中電總部 CLP Headquarters). After a
   * journey-label prefix it is an appended English name and the exact/proper-name checks below
   * decide whether the separate English label can carry it.
   */
  if (!chineseLabel && tokens.some((match) => embeddedLatinToken(match[0]))) return text;

  const first = tokens[0];
  const clause = suffix.slice(first.index);
  const clauseWords = clause.match(/[A-Za-z]+/g) ?? [];
  if (clauseWords.length === 0) return text;

  const suffixKey = latinKey(suffix);
  const clauseKey = latinKey(clause);
  const translationKey = latinKey(translation);
  const exact = Boolean(
    translationKey && (suffixKey === translationKey || clauseKey === translationKey),
  );
  const leading = suffix.slice(0, first.index);
  const stripped = () => `${prefix}${preservedLeading(leading)}`.trimEnd();

  /*
   * An exact proper-name English label is a complete bilingual name, not an appended
   * translation: 香港 Disneyland / Disneyland, 香港 The Peak / The Peak. Strip it when the
   * Chinese says this is a journey label (特別班次 Tsing Yi West / Tsing Yi West).
   */
  if (exact) return chineseLabel ? stripped() : text;

  /* With no English to carry the meaning, never discard a proper-name tail. */
  if (!translationKey) return text;

  /*
   * A proper-name phrase at the end of the English label is legitimate bilingual content when
   * the English leading up to it is also a place name (香港 Disneyland / Hong Kong
   * Disneyland). If that leading English is itself a timetable clause (特別班次 Tsing Yi
   * West / Special Departure to Tsing Yi West), the Latin is an appended translation.
   */
  for (const phrase of [suffixKey, clauseKey]) {
    if (!properSuffix(translationKey, phrase)) continue;
    const englishPrefix = translationKey.slice(0, -phrase.length).trim();
    if (!hasClauseWord(englishPrefix)) return text;
  }

  /*
   * The Chinese is a journey label and a separate English label is available to carry the
   * meaning. Otherwise the bilingual text has no clause signal and stays as it is.
   */
  return chineseLabel ? stripped() : text;
}

/**
 * Does this label still read like a timetable column?
 *
 * Used by the audit (`scripts/audit-routes-listing.mts`) and by the test that pins the shipped
 * catalogue: a label that still says "Sun & PH" or "omit" is a label nobody rewrote.
 */
export function unrefined(label) {
  if (!label) return false;
  const shorthand =
    /\bSun\b|\bPH\b|routeing|\b(?:not )?omit\b|\bobserve\b|\b[Tt]erminat(?:e|ed)\b|\btermiate\b|\bDepatures\b|\bKTSP\b|^\[/;
  // "AM" and "PM" are shorthand only in capitals: "10:00 am" is a time.
  const initials = /\b(?:AM|PM)\b/;
  return shorthand.test(label) || initials.test(label);
}
