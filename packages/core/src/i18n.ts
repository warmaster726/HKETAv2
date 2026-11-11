/**
 * The words, in both languages.
 *
 * The table lives in core rather than in the app for one reason: a missing translation is a
 * bug, and this package is the one with a test runner. `apps/web` keeps only what needs a
 * browser — the stored preference, `<html lang>`, and the React context.
 *
 * Every entry is a pair. `{name}` marks a hole the caller fills, and both languages must have
 * the same holes; `test/i18n.test.ts` walks the whole table looking for either fault.
 */

/**
 * The two languages the app speaks.
 *
 * English and Traditional Chinese, because that is what the data speaks: every stop, terminus
 * and operator remark arrives with `en`, `tc` and `sc`, and a screen that shows the Chinese
 * name and the English buttons is neither language.
 */
export type Lang = "en" | "tc";

export const LANGUAGES: ReadonlyArray<{ id: Lang; label: string; title: string }> = [
  { id: "en", label: "EN", title: "English" },
  { id: "tc", label: "繁", title: "繁體中文" },
];

/** Every key, with its English and Traditional Chinese text. Exported so a test can walk it. */
export const MESSAGES = {
  /* ------------------------------------------------------------------ shell -- */
  "app.title": { en: "HKETA", tc: "HKETA" },
  "app.subtitle": {
    en: "Real-time arrivals at nearby stops",
    tc: "附近車站的實時到站時間",
  },
  "app.description": {
    en: "Real-time arrivals for Hong Kong buses and green minibuses at the stops near you.",
    tc: "查閱附近車站的香港巴士及綠色專線小巴實時到站時間。",
  },
  "app.home": {
    en: "Back to nearby stops and clear the search",
    tc: "返回附近車站並清除搜尋",
  },
  "app.newVersion": { en: "A newer version of the app is ready.", tc: "有新版本可以使用。" },
  "app.reload": { en: "Reload", tc: "重新載入" },
  "app.dismiss": { en: "Dismiss", tc: "關閉" },
  "app.loadingDirectory": {
    en: "Loading the stop directory — cached for 12 hours after this",
    tc: "正在載入車站目錄 — 之後快取 12 小時",
  },
  "app.footer": {
    en: "Data from DATA.GOV.HK (KMB, LWB, Citybus, New Lantao Bus, Green Minibus). Unofficial client — arrivals are indicative; always check the operator's own display.",
    tc: "資料來自 DATA.GOV.HK（九巴、龍運、城巴、新大嶼山巴士、綠色專線小巴）。非官方應用程式 — 到站時間僅供參考，請以營運商本身的顯示為準。",
  },
  "app.build": { en: "Build {version}", tc: "版本 {version}" },
  "app.loading": { en: "Loading…", tc: "載入中…" },

  /* --------------------------------------------------------------- settings -- */
  "settings.appearance": { en: "Appearance", tc: "外觀" },
  "settings.language": { en: "Language", tc: "語言" },
  "theme.system": { en: "Auto", tc: "自動" },
  "theme.system.title": { en: "Follow system appearance", tc: "跟隨系統外觀" },
  "theme.light": { en: "Light", tc: "淺色" },
  "theme.light.title": { en: "Light appearance", tc: "淺色外觀" },
  "theme.dark": { en: "Dark", tc: "深色" },
  "theme.dark.title": { en: "Dark appearance", tc: "深色外觀" },

  /* -------------------------------------------------------------- operators -- */
  "operator.KMB": { en: "KMB", tc: "九巴" },
  "operator.LWB": { en: "LWB", tc: "龍運" },
  "operator.CTB": { en: "Citybus", tc: "城巴" },
  "operator.NLB": { en: "NLB", tc: "嶼巴" },
  "operator.GMB": { en: "Minibus", tc: "小巴" },
  /** A joint row has one line for both names, so each is shortened where it can be. */
  "operator.KMB.short": { en: "KMB", tc: "九巴" },
  "operator.LWB.short": { en: "LWB", tc: "龍運" },
  "operator.CTB.short": { en: "CTB", tc: "城巴" },
  "operator.NLB.short": { en: "NLB", tc: "嶼巴" },
  "operator.GMB.short": { en: "Minibus", tc: "小巴" },

  /* -------------------------------------------------------------------- eta -- */
  "eta.due": { en: "Due", tc: "即將到站" },
  "eta.minutes": { en: "{n} min", tc: "{n} 分鐘" },
  "eta.noPrediction": { en: "No prediction", tc: "暫無預測" },
  "eta.suspended": { en: "Suspended", tc: "暫停服務" },
  "eta.next": { en: "Next", tc: "下一班" },
  "eta.then": { en: "Then", tc: "再下一班" },
  "eta.live": { en: "live prediction", tc: "實時預測" },
  "eta.scheduled": { en: "scheduled timetable time", tc: "時間表預定時間" },
  "eta.ordinal": { en: "{ordinal} departure", tc: "第 {ordinal} 班" },

  /* ------------------------------------------------------------------- fare -- */
  "fare.boardHere": { en: "Fare to board here", tc: "本程上車收費" },
  "fare.full": { en: "Full fare", tc: "全程收費" },
  "stop.arrivalOnly": { en: "Arrival Only", tc: "只供落客" },
  "fare.noBoarding": { en: "No fare when boarding here", tc: "此站不設上車" },
  "fare.noPublished": { en: "No published fare for this stop", tc: "此站沒有公布收費" },

  /* ------------------------------------------------------------- saved lines -- */
  "saved.title": { en: "Saved lines", tc: "已儲存路線" },
  "saved.reorder": { en: "Reorder", tc: "重新排序" },
  "saved.done": { en: "Done", tc: "完成" },
  "saved.drag": { en: "Drag to reorder", tc: "拖動以重新排序" },
  "saved.moveUp": { en: "Move up", tc: "上移" },
  "saved.moveDown": { en: "Move down", tc: "下移" },
  "saved.moveUpAria": { en: "Move {name} up", tc: "將 {name} 上移" },
  "saved.moveDownAria": { en: "Move {name} down", tc: "將 {name} 下移" },
  "saved.remove": { en: "Remove saved line", tc: "移除已儲存路線" },
  "saved.removeAria": { en: "Remove {name} from saved lines", tc: "從已儲存路線移除 {name}" },
  "saved.showAria": { en: "Show details for {name} at {stop}", tc: "顯示 {name} 於 {stop} 的詳情" },
  "saved.hideAria": { en: "Hide details for {name} at {stop}", tc: "收起 {name} 於 {stop} 的詳情" },
  "saved.checking": { en: "Checking the feed…", tc: "正在查詢班次…" },
  "saved.loadError": { en: "Could not update this saved line. Retrying automatically.", tc: "未能更新此已儲存路線，系統會自動重試。" },
  "saved.noPrediction": { en: "No prediction for this line right now.", tc: "此路線暫時沒有預測。" },
  "saved.more": { en: "+{n} more later", tc: "其後還有 {n} 班" },
  "saved.stopFallback": { en: "Saved stop", tc: "已儲存車站" },
  "saved.arrangeHint": {
    en: "Drag a row by its handle, or use the arrows, to set the order.",
    tc: "拖動左方的把手，或使用箭咀，設定排列次序。",
  },

  /* ----------------------------------------------------------------- nearby -- */
  "board.busStops": { en: "Bus stops", tc: "巴士站" },
  "board.busStopsSub": { en: "KMB · LWB · Citybus", tc: "九巴 · 龍運 · 城巴" },
  "board.minibusStops": { en: "Minibus stops", tc: "小巴站" },
  "board.minibusSub": { en: "Green minibus", tc: "綠色專線小巴" },
  "board.savedCount": { en: "Saved lines", tc: "已儲存路線" },
  "board.nearby": { en: "Nearby stops", tc: "附近車站" },
  "board.none": { en: "No stops within 500 m.", tc: "500 米內沒有車站。" },

  /* --------------------------------------------------------------- location -- */
  "location.title": { en: "Default location", tc: "預設位置" },
  "location.central": { en: "Central Ferry Piers", tc: "中環碼頭" },
  "location.mine": { en: "My location (±{metres} m)", tc: "我的位置（±{metres} 米）" },
  "location.follow": { en: "Follow me", tc: "定位" },
  "location.insecure": {
    en: "Location needs a secure (https) connection — the board is centred on the default stop.",
    tc: "定位需要安全（https）連線 — 現以預設車站為中心。",
  },
  "location.keepDefault": { en: "Keep the default stop and browse from there", tc: "以預設車站繼續瀏覽" },
  "location.noService": {
    en: "This browser has no location service, so the board is centred on the default stop.",
    tc: "此瀏覽器沒有定位服務，現以預設車站為中心。",
  },
  "location.blocked": {
    en: "Location is blocked for this site, so the board is centred on the default stop. Allow location for this site in your browser, then reload.",
    tc: "此網站已被封鎖定位，現以預設車站為中心。請在瀏覽器允許此網站使用定位，然後重新載入。",
  },
  "location.timeout": {
    en: "Location timed out — indoors on a laptop this is common. It keeps trying while the tab is open.",
    tc: "定位逾時 — 在室內使用電腦時很常見。此分頁開啟期間會繼續嘗試。",
  },
  "location.unavailable": {
    en: "Your device could not get a location right now — the board is centred on the default stop.",
    tc: "此裝置暫時無法取得位置 — 現以預設車站為中心。",
  },
  "location.cachedHeading": { en: "Last known location", tc: "上次位置" },
  "location.mineHeading": { en: "My location", tc: "我的位置" },
  "location.finding": { en: "Finding your location", tc: "正在定位" },
  "location.asking": { en: "Asking your device…", tc: "正在向裝置查詢…" },
  "location.following": { en: "Following", tc: "定位中" },

  /* ------------------------------------------------------------------ stops -- */
  "stop.back": { en: "Stops", tc: "車站" },
  "stop.one": { en: "Stop", tc: "車站" },
  "stop.line": { en: "Line", tc: "路線" },
  "stop.lines": { en: "Lines at this stop", tc: "本站路線" },
  "stop.tapLine": { en: "Tap a line for later departures", tc: "點按路線查看稍後班次" },
  "stop.loadError": { en: "Could not load arrivals for this stop.", tc: "無法載入本站的到站時間。" },
  "stop.noLines": { en: "No lines are listed for this stop.", tc: "本站沒有列出任何路線。" },
  "stop.noPrediction": { en: "No prediction for this line right now.", tc: "此路線暫時沒有預測。" },
  "stop.showDepartures": { en: "Show departures for {route}", tc: "顯示 {route} 的班次" },
  "stop.hideDepartures": { en: "Hide departures for {route}", tc: "收起 {route} 的班次" },
  "stop.save": { en: "Save this line", tc: "儲存此路線" },
  "stop.unsave": { en: "Remove saved line", tc: "移除已儲存路線" },
  "stop.variant": { en: "Service variant", tc: "服務類型" },
  "stop.standard": { en: "Standard", tc: "正常班次" },
  "stop.follow": {
    en: "Follow this departure down the route — {when}",
    tc: "沿路線追蹤此班次 — {when}",
  },
  "stop.away": { en: "{distance} away", tc: "相距 {distance}" },
  "stop.updated": { en: "updated {time}", tc: "更新於 {time}" },
  "stop.updatedStale": {
    en: "updated {time} · not refreshing",
    tc: "更新於 {time} · 未能更新",
  },
  "stop.linesCount": { en: "{n} lines", tc: "{n} 條路線" },
  "stop.unnamed": { en: "Unnamed stop", tc: "未命名車站" },
  "stop.poles": { en: "{done}/{total} poles", tc: "{done}/{total} 個站牌" },
  "stop.all": { en: "All", tc: "全部" },
  "stop.more": { en: "+{n} more later", tc: "其後還有 {n} 班" },
  "stop.boardingHere": { en: " · {fare} boarding here", tc: " · 此站上車 {fare}" },
  "stop.then": { en: " · then ", tc: " · 之後 " },

  /* ------------------------------------------------------------------ route -- */
  "route.stops": { en: "Stops on this route", tc: "沿途車站" },
  "route.showFullName": { en: "Show full name", tc: "顯示全名" },
  "route.hideFullName": { en: "Show less", tc: "收起名稱" },
  "route.direction": { en: "Direction", tc: "方向" },
  "route.outbound": { en: "Outbound", tc: "去程" },
  "route.inbound": { en: "Inbound", tc: "回程" },
  "route.circular": { en: "Circular", tc: "循環線" },
  "route.from": { en: "from {origin}", tc: "由 {origin} 開出" },
  "route.fullFare": { en: "· Full fare {fare}", tc: "· 全程 {fare}" },
  "route.fromFare": { en: " · from {fare}", tc: " · 由 {fare} 起" },
  "route.someDeparturesOnly": { en: "Some departures only", tc: "只限部分班次" },
  "route.patternBlock": { en: "Service patterns", tc: "服務走線" },
  "route.followingDeparture": {
    en: "Following the {time} departure{from}",
    tc: "正追蹤 {time} 的班次{from}",
  },
  "route.followingFrom": { en: " from {stop}", tc: "（{stop} 開出）" },
  "route.inferredPrediction": {en:"Inferred operator prediction — not a confirmed vehicle match",tc:"推定的營運商預測 — 並非已確認的車輛配對"},
  "route.earlierPredictionShort": {en:"earlier",tc:"先前預測"},
  "route.selectedPrediction": {en:"Selected operator prediction — not vehicle tracking",tc:"所選的營運商預測 — 並非車輛定位"},
  "route.earlierPrediction": {en:"Earlier prediction — not an actual arrival record",tc:"先前預測 — 並非實際到站紀錄"},
  "route.followingUnavailable": {
    en: "There is not enough current data to follow this departure confidently. Earlier matched predictions remain visible; open a stop to select another departure.",
    tc: "目前資料不足，無法可靠追蹤這班車。先前配對的預測仍會顯示；可開啟車站選取另一班次。",
  },
  "route.stopTracing": { en: "Stop", tc: "停止" },
  "route.tracing": { en: "Tracing…", tc: "追蹤中…" },
  "route.stopsCount": { en: "{n} stops", tc: "{n} 個車站" },
  "route.stopsError": {
    en: "Could not load this route’s stops. Check your connection and try again.",
    tc: "無法載入此路線的車站。請檢查網絡連線後再試。",
  },
  "route.noPublished": {
    en: "{operator} returned no stop list for this route just now, so there is nothing to show. You can still see arrivals by opening the stop itself.",
    tc: "{operator} 剛剛沒有回覆此路線的車站列表，因此沒有可顯示的內容。你仍可開啟車站查看到站時間。",
  },
  "route.stopsMissing": {
    en: "This route's stops are missing from the local stop directory. Reload the app to fetch a newer directory.",
    tc: "此路線的車站不在本機車站目錄內。請重新載入應用程式以取得更新的目錄。",
  },
  "route.noEarlier": {
    en: "Not enough {operator} data to match this departure confidently before here — open a stop to see current arrivals.",
    tc: "之前各站的 {operator} 資料不足，無法可靠配對這班車 — 可開啟車站查看最新班次。",
  },
  "route.noLater": {
    en: "Not enough {operator} data to match this departure confidently after here — open a stop to see current arrivals.",
    tc: "之後各站的 {operator} 資料不足，無法可靠配對這班車 — 可開啟車站查看最新班次。",
  },
  "route.youTapped": { en: "You tapped this stop", tc: "你點按的車站" },
  "route.distanceUnknown": { en: "distance unavailable", tc: "無法顯示距離" },
  "route.fareHere": { en: "Fare when boarding here", tc: "此站上車收費" },
  /*
   * One wording for the operator's sentence about a pattern, wherever the row stands: the kerb
   * that only this pattern calls at, and the mid-way stops it shares with the ordinary service.
   * Both are the same statement — this pattern calls here — and the app does not word them
   * differently just because one kerb can also name the individual bus.
   */
  "route.variant.alternate": { en: "Alternate route", tc: "替代走線" },
  "route.variant.alternateN": { en: "Alternate {n}", tc: "替代走線 {n}" },
  "route.variant.journey": {en:"Journey", tc:"走線"},
  "route.variant.journeyN": {en:"Journey {n}", tc:"走線 {n}"},
  "route.possiblePattern": {en:"Following your selected possible pattern; the feed does not confirm this departure’s pattern.",tc:"正按你選擇的可能走線追蹤；資料未能確認此班次的走線。"},
  "stop.choosePattern": {en:"Choose a possible pattern to follow",tc:"選擇可能走線以追蹤"},
  "stop.nonStandardPattern": {en:"Non-standard pattern",tc:"非標準走線"},
  "stop.patternUnconfirmed": {en:"Journey pattern unconfirmed", tc:"未能確認走線"},
  "stop.gtfsSupportsPattern": {en:"TD timetable supports one pattern", tc:"運輸署時刻表支持其中一種走線"},
  "stop.gtfsEnvelopeFit": {en:"TD timetable fits one pattern's travel-time range", tc:"運輸署時刻表的行程時間範圍符合其中一種走線"},
  "stop.gtfsOutsideWindow": {en:"Outside published timetable window", tc:"不在已公布班次時段內"},
  "stop.gtfsOutsideEnvelope": {en:"Outside the TD feasible travel-time range", tc:"不在運輸署可行行程時間範圍內"},
  "stop.gtfsRecommended": {en:"Schedule fit", tc:"符合時刻表"},
  "stop.gtfsCaveat": {en:"Advisory GTFS evidence only. Intermediate stop times are not published, so their broad travel-time range cannot prove an ETA wrong or show whether a bus operated.", tc:"此為 GTFS 參考資料。運輸署未公布中途站時間，因此其較寬的行程時間範圍不能證明預報錯誤或巴士實際有沒有行駛。"},

  "stop.noneJourney": {en:"No prediction for this journey", tc:"此走線暫無預報"},
  "route.variant.special": { en: "Special trip", tc: "特別班次" },
  "route.variant.specialN": { en: "Special trip {n}", tc: "特別班次 {n}" },

  /* ----------------------------------------------------------------- search -- */
  "search.placeholder": {
    en: "Search a stop or route — Central Ferry, HKUST, 5C",
    tc: "搜尋車站或路線 — 中環碼頭、香港科技大學、5C",
  },
  "search.label": { en: "Search stops or route numbers", tc: "搜尋車站或路線號碼" },
  "search.clear": { en: "Clear search", tc: "清除搜尋" },
  "search.results": { en: "Search results", tc: "搜尋結果" },
  "search.routes": { en: "Routes", tc: "路線" },
  "search.busStops": { en: "Bus stops", tc: "巴士站" },
  "search.minibusStops": { en: "Minibus stops", tc: "小巴站" },
  "search.viaStops": { en: "Routes going there", tc: "途經此站的路線" },
  "search.none": {
    en: "Nothing matches “{query}”. Try fewer letters or mix words and initials — “cen fp” finds “Central Ferry Piers”.",
    tc: "沒有符合「{query}」的結果。可試試少打幾個字，或混合英文單字開頭與首字母搜尋，例如「cen fp」可找到「中環碼頭」。",
  },
  "search.keys": {
    en: "↑ ↓ to choose · Enter to open · Esc to close",
    tc: "↑ ↓ 選擇 · Enter 開啟 · Esc 關閉",
  },
  "search.minibus": { en: "Minibus", tc: "小巴" },
  "search.from": { en: "from {origin}", tc: "由 {origin} 開出" },

  /* ----------------------------------------------------------------- errors -- */
  "error.offline": { en: "You appear to be offline.", tc: "似乎沒有網絡連線。" },
  "error.data": { en: "The app could not read its data files.", tc: "應用程式無法讀取其資料檔案。" },
  "error.http": {
    en: "The stop directory returned HTTP {status}.",
    tc: "車站目錄回傳 HTTP {status}。",
  },
  "error.html": {
    en: "The server sent an HTML page instead of the stop directory.",
    tc: "伺服器回傳網頁，而非車站目錄。",
  },
  "error.json": { en: "The stop directory is not valid JSON.", tc: "車站目錄不是有效的 JSON。" },
  "error.upstream": {
    en: "The data source returned HTTP {status}.",
    tc: "資料來源回傳 HTTP {status}。",
  },
  "error.offlineDetail": {
    en: "The request for {url} failed: {reason}. The browser may be offline, or a sandboxed frame may be blocking network access.",
    tc: "無法連接 {url}：{reason}。瀏覽器可能未連接網絡，或沙盒框架阻擋了網絡存取。",
  },
  "error.httpDetail": {
    en: "{url} returned HTTP {status}. A 404 may mean the data file is missing from the deployment; rebuild the app before deploying.",
    tc: "{url} 回傳 HTTP {status}。404 可能表示部署中缺少資料檔案；請先重新建置應用程式再部署。",
  },
  "error.htmlDetail": {
    en: "{url} returned a web page instead of JSON. The data file may be missing and the server may have fallen back to the app page.",
    tc: "{url} 回傳網頁，而非 JSON。資料檔案可能缺失，伺服器因而回傳了應用程式網頁。",
  },
  "error.jsonDetail": {
    en: "Could not parse {url}: {reason}",
    tc: "無法解析 {url}：{reason}",
  },
  "error.directoryDamaged": {
    en: "The stop directory is damaged and could not be replaced.",
    tc: "車站目錄已損壞，且無法重新下載。",
  },
  "error.directoryDamagedDetail": {
    en: "Storage may be full or blocked. Clear cached data and retry, or close other tabs of this app and reload.",
    tc: "儲存空間可能已滿或遭封鎖。請清除快取資料後重試，或關閉此應用程式的其他分頁後重新載入。",
  },
  "error.directoryVersion": {
    en: "The stop directory is version {actual}, but this app needs version {expected}.",
    tc: "車站目錄的版本為 {actual}，但此應用程式需要版本 {expected}。",
  },
  "error.directoryVersionDetail": {
    en: "A fresh download still contains an incompatible stop directory. Rebuild and redeploy the app's data files.",
    tc: "重新下載後的車站目錄版本仍不相容。請重新建置及部署應用程式的資料檔案。",
  },
  "error.catalogue": { en: "The route catalogue could not be loaded.", tc: "無法載入路線目錄。" },
  "error.catalogueDetail": {
    en: "Searching by route number is unavailable; searching by stop still works.",
    tc: "暫時無法按路線號碼搜尋；仍可搜尋車站。",
  },
  "error.noDetail": { en: "No further detail available.", tc: "沒有更多詳情。" },
  "error.retry": { en: "Try again", tc: "再試一次" },
  "error.clearCache": { en: "Clear the cache and retry", tc: "清除快取後重試" },

  /* --------------------------------------------------------------- specials -- */
  /*
   * Which attribute a violet label is speaking about.
   *
   * The pill says the attribute first and the operator's words second — 「走線 · 中環交易廣場開出」
   * — because a violet mark on its own leaves the rider guessing: is the *bus* an extra one, is
   * the *route* different today, or is the operator just telling them something about the
   * journey? Three attributes, three words, and the same three for every company.
   */

  /*
   * A green minibus route belongs to one of the three regions the department publishes it
   * under, and the region is part of the number's name: 新界區專線小巴 69 is not 港島區專線小巴 69.
   * "Minibus" alone was the one operator label that named no place.
   */
  "region.HKI": { en: "HK Island Minibus", tc: "港島區專線小巴" },
  "region.KLN": { en: "Kowloon Minibus", tc: "九龍區專線小巴" },
  "region.NT": { en: "NT Minibus", tc: "新界區專線小巴" },
} as const;

export type MessageKey = keyof typeof MESSAGES;

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** The text of one key, in one language. The only place the table is read. */
export function translate(lang: Lang, key: MessageKey, vars?: Record<string, string | number>): string {
  const entry = MESSAGES[key];
  const text = entry[lang] || entry.en;
  return fill(text, vars);
}

/**
 * A name from the feed, in the language on screen.
 *
 * Falling back to the other language is deliberate: an operator that published only one is
 * still publishing something, and an empty row is worse than a row in the wrong language. It
 * never invents a name, which is what a translation would be.
 */
export function pickName(
  names: { en?: string | null; tc?: string | null; sc?: string | null } | null | undefined,
  lang: Lang,
): string {
  if (!names) return "";
  const wanted = lang === "tc" ? names.tc || names.sc : names.en;
  return (wanted || names.en || names.tc || names.sc || "").trim();
}
