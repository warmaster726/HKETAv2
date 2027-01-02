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
    en: "Real-time arrivals for nearby Hong Kong buses, minibuses, MTR and Light Rail.",
    tc: "查閱附近香港巴士、專線小巴、港鐵及輕鐵的實時到站時間。",
  },
  "app.home": {
    en: "Back to nearby stops and clear the search",
    tc: "返回附近車站並清除搜尋",
  },
  "app.backToTop": { en: "Back to top", tc: "返回頁頂" },
  "app.newVersion": { en: "A newer version of the app is ready.", tc: "有新版本可以使用。" },
  "app.reload": { en: "Reload", tc: "重新載入" },
  "app.dismiss": { en: "Dismiss", tc: "關閉" },
  "app.footer": {
    en: "Data from DATA.GOV.HK and MTR Open Data (KMB, LWB, Citybus, New Lantao Bus, Green Minibus, MTR and Light Rail). This is an unofficial app; arrival times are estimates, so check the operator's display when needed.",
    tc: "資料來自 DATA.GOV.HK 及港鐵開放數據（九巴、龍運、城巴、新大嶼山巴士、綠色專線小巴、港鐵及輕鐵）。非官方應用程式 — 到站時間僅供參考，請以營運商本身的顯示為準。",
  },
  "app.build": { en: "Build {version}", tc: "版本 {version}" },
  "app.source": { en: "Source code", tc: "原始碼" },
  "app.loading": { en: "Loading…", tc: "載入中…" },
  /* ------------------------------------------------------------- navigation -- */
  "sidebar.navigation": { en: "Navigation", tc: "導覽" },
  "sidebar.pages": { en: "App pages", tc: "應用程式頁面" },
  "sidebar.expand": { en: "Expand sidebar", tc: "展開側邊欄" },
  "sidebar.collapse": { en: "Collapse sidebar", tc: "收起側邊欄" },
  "sidebar.open": { en: "Open navigation", tc: "開啟導覽" },
  "sidebar.close": { en: "Close navigation", tc: "關閉導覽" },
  "sidebar.explore": { en: "Explore", tc: "瀏覽" },
  "sidebar.sections": { en: "Jump to", tc: "跳至" },
  "sidebar.location": { en: "Location", tc: "位置" },
  "sidebar.nearby": { en: "Nearby stops", tc: "附近車站" },
  "sidebar.search": { en: "Search routes or stops", tc: "搜尋路線或車站" },
  "sidebar.planner": { en: "Plan a trip", tc: "路線規劃" },

  /* ------------------------------------------------------------ trip planner -- */
  "planner.title": { en: "Plan a trip", tc: "路線規劃" },
  "planner.intro": {
    en: "Bus, minibus and MTR journeys between two places, ranked the way you choose.",
    tc: "列出兩地之間的巴士、小巴及港鐵行程，按你選擇的方式排序。",
  },
  "planner.stepPlaces": { en: "1 Where", tc: "1 地點" },
  "planner.stepOptions": { en: "2 Preferences", tc: "2 偏好" },
  "planner.results": { en: "Journeys", tc: "行程建議" },
  "planner.resultsCount": { en: "{n} option(s)", tc: "{n} 個選擇" },
  "planner.from": { en: "From", tc: "出發地" },
  "planner.to": { en: "To", tc: "目的地" },
  "planner.placeholder": { en: "Stop, station or place name", tc: "輸入車站、港鐵站或地點名稱" },
  "planner.myLocation": { en: "Current location", tc: "目前位置" },
  "planner.station": { en: "MTR station", tc: "港鐵站" },
  "planner.selected": { en: "Selected", tc: "已選" },
  "planner.clear": { en: "Clear", tc: "清除" },
  "planner.swap": { en: "Swap", tc: "對調" },
  "planner.recommended": { en: "Suggested", tc: "建議" },
  "planner.about": { en: "About these results", tc: "結果說明" },
  "planner.rank": { en: "Rank by", tc: "排序方式" },
  "planner.rank.balanced": { en: "Best overall", tc: "綜合最佳" },
  "planner.rank.fastest": { en: "Fastest", tc: "最快" },
  "planner.rank.cheapest": { en: "Cheapest", tc: "最平" },
  "planner.rank.transfers": { en: "Fewest changes", tc: "最少轉乘" },
  "planner.rank.walk": { en: "Least walking", tc: "最少步行" },
  "planner.pickBoth": {
    en: "Choose a destination to see journeys.",
    tc: "選擇目的地後會顯示行程。",
  },
  "planner.searching": { en: "Looking up routes near both ends…", tc: "正在查找兩端附近的路線…" },
  "planner.progress": { en: "({done} of {total} routes)", tc: "（已查看 {done}／{total} 條路線）" },
  "planner.error": {
    en: "Route lookup failed. Check your connection and try again.",
    tc: "查找路線失敗，請檢查網絡後再試。",
  },
  "planner.retry": { en: "Search again", tc: "重新搜尋" },
  "planner.none": {
    en: "No journey found in range. Try a stop or station nearer to either end.",
    tc: "範圍內找不到行程，可嘗試離兩端較近的車站。",
  },
  "planner.minutes": { en: "{n} min", tc: "{n} 分鐘" },
  "planner.walkMin": { en: "{n} min walking", tc: "步行 {n} 分鐘" },
  "planner.direct": { en: "Direct", tc: "直達" },
  "planner.changes": { en: "{n} change(s)", tc: "轉乘 {n} 次" },
  "planner.fareTotal": { en: "Fare", tc: "車費" },
  "planner.fareUnknown": { en: "Fare not published", tc: "未有公布票價" },
  "planner.walkOnly": { en: "Walk the whole way, about {n} min", tc: "全程步行，約 {n} 分鐘" },
  "planner.legWalk": { en: "Walk about {n} min to {place}", tc: "步行約 {n} 分鐘至 {place}" },
  "planner.legWalkEgress": {
    en: "Walk about {n} min to your destination",
    tc: "步行約 {n} 分鐘至目的地",
  },
  "planner.legChange": {
    en: "Walk about {n} min to {place} to change",
    tc: "步行約 {n} 分鐘至 {place} 轉乘",
  },
  "planner.legWalkTo": {
    en: "Walk about {n} min to {place}",
    tc: "步行約 {n} 分鐘至 {place}",
  },
  "planner.legChangeHere": { en: "Change here", tc: "在此轉乘" },
  "planner.legRide": {
    en: "from {from} to {to} ({stops} stops)",
    tc: "由 {from} 至 {to}（{stops} 個站）",
  },
  "planner.wait": { en: "Wait about {n} min", tc: "候車約 {n} 分鐘" },
  "planner.rideTime": { en: "ride about {n} min", tc: "車程約 {n} 分鐘" },
  "planner.live": { en: "live wait", tc: "實時班次" },
  "planner.notice": {
    en: "Times are estimates from the published stop order, not timetables or running times. Fares are adult full fares: bus and minibus fares as published, MTR fares from an indicative matrix. The MTR–minibus interchange discount is applied; other interchange discounts are listed as caveats.",
    tc: "時間為估算，依據已公布的車站次序，並非班次時刻表或實際車程。票價為成人全費：巴士及小巴按公布票價，港鐵票價來自參考表。已計算港鐵與小巴之間的轉乘優惠；其他轉乘優惠列為注意事項。",
  },
  "planner.limits": {
    en: "Minibuses are found only from routes that start, end or stop near you. Transfers can include a walk between stops up to 500 m apart; when nothing connects at 500 m the walk is widened step by step, up to 3.2 km, and any widened walk is flagged. Live waits are checked at bus stops; MTR waits are estimates.",
    tc: "小巴只列出在你附近起點、終點或沿途有站的路線。轉乘可包括相距最多 500 米的車站之間步行；若 500 米內無法銜接，會逐步放寬至最多 3.2 公里，並標示已放寬的步行。實時候車時間只在巴士站查核；港鐵候車為估算。",
  },
  "planner.transferWidened": {
    en: "No route connected within {base} m of walking, so walking changes up to {m} m were included.",
    tc: "{base} 米步行內找不到銜接路線，已包括最多 {m} 米的轉乘步行。",
  },
  "planner.fareDiscount": { en: "interchange discount −{amount}", tc: "轉乘優惠 −{amount}" },
  "planner.towards": { en: "towards {place}", tc: "開往{place}" },
  "planner.times": { en: "Depart {depart} · Arrive {arrive}", tc: "{depart} 出發 · {arrive} 抵達" },
  "planner.timetable": {
    en: "A set time changes the clock, including a time earlier than now (the next occurrence of that time). Buses with published timetables are checked against that day's timetable; other waits are estimates. MTR service hours are not checked.",
    tc: "指定時間會更改時鐘，早於目前時間會按下一次同一時間計算。有公布時刻表的巴士會按當日時刻表核對；其他候車時間為估算。港鐵服務時間未有核對。",
  },
  "planner.serviceUnchecked": {
    en: "No published service hours for {modes}, so those waits are estimates.",
    tc: "{modes}未有公布服務時間，因此候車時間為估算。",
  },
  "planner.transport.bus": { en: "Bus", tc: "巴士" },
  "planner.time.label": { en: "When", tc: "時間" },
  "planner.time.now": { en: "Leave now", tc: "即刻出發" },
  "planner.time.depart": { en: "Depart at", tc: "指定出發時間" },
  "planner.time.arrive": { en: "Arrive by", tc: "指定抵達時間" },
  "planner.time.picker": { en: "Hong Kong time", tc: "香港時間" },
  "planner.time.tomorrow": {
    en: "Earlier than now — planned for the next occurrence (tomorrow).",
    tc: "早於目前時間 — 按下一次（明日）同一時間規劃。",
  },
  "planner.time.invalid": { en: "Enter a time as HH:MM.", tc: "請以 HH:MM 格式輸入時間。" },
  "planner.transport.label": { en: "Means of transport", tc: "交通工具" },
  "planner.transport.mtr": { en: "MTR", tc: "港鐵" },
  "planner.transport.minibus": { en: "Minibus", tc: "小巴" },
  "planner.transport.kmb": { en: "KMB & LWB", tc: "九巴及龍運" },
  "planner.transport.ctb": { en: "Citybus", tc: "城巴" },
  "planner.transport.nlb": { en: "NLB", tc: "新大嶼" },
  "planner.transport.keepOne": {
    en: "Keep at least one means of transport on.",
    tc: "請至少保留一種交通工具。",
  },
  "planner.caveat.adultFullFare": {
    en: "Adult full fares are shown; concessions and child fares are not applied.",
    tc: "顯示成人全費票價；未計優惠及小童票價。",
  },
  "planner.caveat.minibusSectionFares": {
    en: "Minibus fares are full fares to the terminus; a shorter section fare may be payable.",
    tc: "小巴票價為往終點的全費；或須支付較短的分段票價。",
  },
  "planner.caveat.franchisedInterchange": {
    en: "Franchised bus and MTR interchange discounts apply only on designated routes and stations; none is applied here.",
    tc: "專營巴士與港鐵的轉乘優惠只適用於指定路線及車站；此處未有計算。",
  },
  "planner.caveat.busTransfer": {
    en: "No bus-to-bus interchange discount is applied.",
    tc: "未計巴士與巴士之間的轉乘優惠。",
  },
  "planner.liveNone": {
    en: "No bus stop on these journeys was checked for live arrivals, so every bus wait is an estimate.",
    tc: "這些行程未有巴士站查核實時班次，所以所有巴士候車時間均為估算。",
  },
  "planner.liveCoverage": {
    en: "Live arrivals checked at {checked} bus stops; {failed} could not be reached, so those waits are estimates.",
    tc: "已查核 {checked} 個巴士站的實時班次；{failed} 個未能連線，該等候時間為估算。",
  },
  "planner.coverage": {
    en: "Checked {checked} routes; {failed} could not be loaded.",
    tc: "已查看 {checked} 條路線，{failed} 條未能載入。",
  },

  /* ------------------------------------------------------- planned features -- */
  /*
   * Wording for a planned second feature. Nothing shows it: `Sidebar` deliberately omits the
   * planned row, and the vocabulary test only requires keys the app asks for, so these live
   * outside `MESSAGES` until the screen exists. Moving an entry back into the table above (in
   * both languages) is what ships it — there is no other switch, and no production UI reads it.
   */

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
  "fareNotice.title": { en: "Fare adjustment from {date}", tc: "{date} 起車資調整" },
  "fareNotice.body": {
    en: "Fares on KMB, Citybus (urban and New Territories) and NLB routes will be adjusted from {date}, by an average of 7.3% to 9%. HKETA shows the published fare for the stop you are standing at — on stop boards, route pages and saved lines — and those figures will change with the adjustment. Long Win and minibus fares are unchanged. Please check the fare shown for your stop before you board.",
    tc: "九巴、城巴（市區及新界網絡）及嶼巴路線的車資將於 {date} 起調整，平均加幅為 7.3% 至 9%。HKETA 顯示你所在車站的已公布車資 — 包括車站頁面、路線頁面及已儲存路線 — 有關數字將隨調整而改變。龍運及小巴車資維持不變。請於上車前核對你所在車站的車資。",
  },
  "fareNotice.acknowledge": { en: "Got it", tc: "知道了" },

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
  "saved.checking": { en: "Refreshing…", tc: "正在更新…" },
  "saved.loadError": {
    en: "Could not update this saved line. Retrying automatically.",
    tc: "未能更新此已儲存路線，系統會自動重試。",
  },
  "saved.noPrediction": {
    en: "No prediction for this line right now.",
    tc: "此路線暫時沒有預測。",
  },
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

  /* ----------------------------------------------------------- rail arrivals -- */
  "rail.title": { en: "Nearby rail arrivals", tc: "附近鐵路到站時間" },
  "rail.within": { en: "within 1 km", tc: "1 公里內" },
  "rail.mtr": { en: "MTR", tc: "港鐵" },
  "rail.lightRail": { en: "Light Rail", tc: "輕鐵" },
  "rail.loadingLocations": {
    en: "Loading official rail locations…",
    tc: "正在載入官方鐵路車站位置…",
  },
  "rail.loading": { en: "Loading arrivals…", tc: "正在載入到站時間…" },
  "rail.dataError": {
    en: "Official rail locations could not be loaded.",
    tc: "無法載入官方鐵路車站位置資料。",
  },
  "rail.scheduleError": {
    en: "Arrival information is temporarily unavailable.",
    tc: "到站資料暫時無法使用。",
  },
  "rail.partial": {
    en: "Some arrival feeds could not be refreshed.",
    tc: "部分到站資料未能更新。",
  },
  "rail.noNearby": {
    en: "No MTR station or Light Rail stop is within 1 km.",
    tc: "1 公里內沒有港鐵站或輕鐵站。",
  },
  "rail.noArrivals": {
    en: "No upcoming trains are listed right now.",
    tc: "暫時沒有即將到站的列車。",
  },
  "rail.direction.up": { en: "Up direction", tc: "上行方向" },
  "rail.direction.down": { en: "Down direction", tc: "下行方向" },
  "rail.routesAtStop": { en: "Routes at this stop", tc: "本站路線" },
  "rail.platform": { en: "Platform {number}", tc: "{number} 號月台" },
  "rail.to": { en: "to {destination}", tc: "往 {destination}" },
  "rail.special": { en: "Special", tc: "特別班次" },
  "rail.arriving": { en: "Arriving", tc: "即將到站" },
  "rail.departing": { en: "Departing", tc: "即將開出" },
  "rail.destinationUnknown": { en: "Destination not provided", tc: "未有提供目的地" },
  "rail.departures.show": {
    en: "Show train ETAs to {destination}",
    tc: "顯示往{destination}的列車到站時間",
  },
  "rail.departures.hide": {
    en: "Hide train ETAs to {destination}",
    tc: "收起往{destination}的列車到站時間",
  },
  "rail.timeUnavailable": { en: "Time unavailable", tc: "暫無時間預測" },
  "rail.retry": { en: "Try again", tc: "再試一次" },
  "rail.lineUnknown": { en: "MTR line {code}", tc: "港鐵路線 {code}" },
  "rail.line.ael": { en: "Airport Express", tc: "機場快綫" },
  "rail.line.drl": { en: "Disneyland Resort Line", tc: "迪士尼綫" },
  "rail.line.eal": { en: "East Rail Line", tc: "東鐵綫" },
  "rail.line.isl": { en: "Island Line", tc: "港島綫" },
  "rail.line.ktl": { en: "Kwun Tong Line", tc: "觀塘綫" },
  "rail.line.sil": { en: "South Island Line", tc: "南港島綫" },
  "rail.line.tcl": { en: "Tung Chung Line", tc: "東涌綫" },
  "rail.line.tkl": { en: "Tseung Kwan O Line", tc: "將軍澳綫" },
  "rail.line.tml": { en: "Tuen Ma Line", tc: "屯馬綫" },
  "rail.line.twl": { en: "Tsuen Wan Line", tc: "荃灣綫" },
  "rail.attribution": {
    en: "Coordinates © Lands Department, HKSAR Government, via DATA.GOV.HK. Station, route and arrival data © MTR Corporation Limited.",
    tc: "座標資料 © 香港特別行政區政府地政總署，經 DATA.GOV.HK 提供；車站、路線及到站資料 © 港鐵公司。",
  },
  "rail.coordinateSource": {
    en: "LandsD iGeoCom · DATA.GOV.HK",
    tc: "地政總署 iGeoCom · DATA.GOV.HK",
  },
  "rail.mtrSource": { en: "MTR Open Data", tc: "港鐵開放數據" },

  /* --------------------------------------------------------------- location -- */
  "location.title": { en: "Default location", tc: "預設位置" },
  "location.central": { en: "Central Ferry Piers", tc: "中環碼頭" },
  "location.mine": { en: "My location (±{metres} m)", tc: "我的位置（±{metres} 米）" },
  "location.follow": { en: "Follow me", tc: "定位" },
  "location.insecure": {
    en: "A secure connection is needed to use your location — showing the default stop for now.",
    tc: "定位需要安全連線 — 現暫以預設車站為中心。",
  },
  "location.keepDefault": {
    en: "Keep the default stop and browse from there",
    tc: "以預設車站繼續瀏覽",
  },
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
  "stop.loadError": {
    en: "Could not load arrivals for this stop.",
    tc: "無法載入本站的到站時間。",
  },
  "stop.noLines": { en: "No lines are listed for this stop.", tc: "本站沒有列出任何路線。" },
  "stop.noPrediction": { en: "No prediction for this line right now.", tc: "此路線暫時沒有預測。" },
  "stop.showDepartures": { en: "Show departures for {route}", tc: "顯示 {route} 的班次" },
  "stop.hideDepartures": { en: "Hide departures for {route}", tc: "收起 {route} 的班次" },
  "stop.save": { en: "Save this line", tc: "儲存此路線" },
  "stop.unsave": { en: "Remove saved line", tc: "移除已儲存路線" },
  "stop.variant": { en: "Service option", tc: "班次選項" },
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
  "stop.poles": { en: "{done}/{total} stops", tc: "{done}/{total} 個車站" },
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
  "route.patternBlock": { en: "Service details", tc: "班次資料" },
  "route.followingDeparture": {
    en: "Following the {time} departure{from}",
    tc: "正追蹤 {time} 的班次{from}",
  },
  "route.followingFrom": { en: " from {stop}", tc: "（{stop} 開出）" },
  "route.inferredPrediction": {
    en: "Matched from arrival times — not live bus tracking",
    tc: "根據到站時間配對 — 並非巴士實時定位",
  },
  "route.followingEstimateNotice": {
    en: "Times ahead follow this departure’s current predictions.",
    tc: "前方各站的時間跟隨此班次的即時預報。",
  },
  "route.followingScheduledNotice": {
    en: "This is a scheduled departure, not a tracked bus. A time marked yellow is a scheduled time, not a live prediction.",
    tc: "這是預定班次，並非實時追蹤的巴士。黃色時間為預定時間，並非實時預報。",
  },
  "route.scheduledPrediction": {
    en: "Scheduled time — not a live prediction",
    tc: "預定時間 — 並非實時預報",
  },
  "route.unmatchedPrediction": {
    en: "This stop has arrival times, but none can be matched to this departure",
    tc: "此站有到站時間，但全部無法配對到這個班次",
  },
  "route.etaLookupFailed": { en: "Update failed", tc: "更新失敗" },
  "route.selectedPrediction": {
    en: "Arrival prediction — not live bus tracking",
    tc: "到站預測 — 並非巴士實時定位",
  },
  "route.noFollowPrediction": {
    en: "No current prediction for this departure",
    tc: "此班次暫無即時預報",
  },
  "route.followingUnavailable": {
    en: "There are not enough current arrival times to follow this bus reliably. Open a stop to see the latest arrivals.",
    tc: "目前到站時間不足，未能可靠追蹤這班車。可開啟車站查看最新班次。",
  },
  "route.stopTracing": { en: "Stop", tc: "停止" },
  "route.tracing": { en: "Tracing…", tc: "追蹤中…" },
  "route.stopsCount": { en: "{n} stops", tc: "{n} 個車站" },
  "route.stopsError": {
    en: "Could not load this route’s stops. Check your connection and try again.",
    tc: "無法載入此路線的車站。請檢查網絡連線後再試。",
  },
  "route.noPublished": {
    en: "{operator} has not provided stop details for this route. You can still check arrivals by opening a stop.",
    tc: "{operator} 暫時沒有提供此路線的車站資料。你仍可開啟車站查看到站時間。",
  },
  "route.stopsMissing": {
    en: "Stop information for this route is not available right now. Try again later.",
    tc: "此路線的車站資料暫時無法顯示，請稍後再試。",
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
  "route.variant.journey": { en: "Journey", tc: "走線" },
  "route.variant.journeyN": { en: "Journey {n}", tc: "走線 {n}" },
  "stop.nonStandardPattern": { en: "Alternative service", tc: "替代班次" },
  "stop.noneJourney": { en: "No prediction for this journey", tc: "此走線暫無預報" },
  "route.variant.special": { en: "Special trip", tc: "特別班次" },
  "route.variant.specialN": { en: "Special trip {n}", tc: "特別班次 {n}" },
  "route.pattern.number": { en: "Pattern {n}", tc: "走線 {n}" },
  "route.pattern.selected": { en: "Selected pattern", tc: "已選走線" },

  /* ----------------------------------------------------------------- search -- */
  "search.placeholder": {
    en: "Search a stop or route — Central Ferry, 5C, KMB 5C",
    tc: "搜尋車站或路線 — 中環碼頭、5C、九巴 5C",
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
  // A company or a minibus region narrows the route list, but it is not a term of its own:
  // "KMB" alone is a filter waiting for a number or a place, and the panel says so instead of
  // printing "nothing matches" at a rider who has not finished typing.
  "search.filteredTo": { en: "Showing {filters} only", tc: "只顯示{filters}" },
  "search.needTerm": {
    en: "Add a route number or a destination — “KMB 5C”, “Citybus 23 Wan Chai”, “NT GMB 69”.",
    tc: "再輸入路線號碼或目的地 — 例如「九巴 5C」、「城巴 23 灣仔」、「新界小巴 69」。",
  },

  /* ----------------------------------------------------------------- errors -- */
  "error.offline": { en: "You appear to be offline.", tc: "似乎沒有網絡連線。" },
  "error.data": { en: "Stop information could not be loaded.", tc: "無法載入車站資料。" },
  "error.http": {
    en: "Stop information is temporarily unavailable.",
    tc: "車站資料暫時無法使用。",
  },
  "error.html": { en: "Stop information could not be loaded.", tc: "無法載入車站資料。" },
  "error.json": { en: "Stop information could not be read.", tc: "無法讀取車站資料。" },
  "error.upstream": {
    en: "Arrival information is temporarily unavailable.",
    tc: "到站資料暫時無法使用。",
  },
  "error.offlineDetail": {
    en: "Check your internet connection and try again.",
    tc: "請檢查網絡連線後再試。",
  },
  "error.httpDetail": {
    en: "Please try again in a moment. If the problem continues, check back later.",
    tc: "請稍後再試。如問題持續，請晚些時候再查看。",
  },
  "error.htmlDetail": {
    en: "Please try again in a moment. If the problem continues, check back later.",
    tc: "請稍後再試。如問題持續，請晚些時候再查看。",
  },
  "error.jsonDetail": {
    en: "Please try again in a moment. If the problem continues, check back later.",
    tc: "請稍後再試。如問題持續，請晚些時候再查看。",
  },
  "error.directoryDamaged": {
    en: "Saved stop information could not be loaded.",
    tc: "無法載入已儲存的車站資料。",
  },
  "error.directoryDamagedDetail": {
    en: "Reload the stop information to try again. Your saved lines will stay saved.",
    tc: "重新載入車站資料再試一次，已儲存的路線不會受影響。",
  },
  "error.directoryVersion": {
    en: "A newer version of stop information is needed.",
    tc: "需要較新的車站資料。",
  },
  "error.directoryVersionDetail": {
    en: "Reload the app and try again.",
    tc: "請重新載入應用程式再試。",
  },
  "error.catalogue": {
    en: "Route search is temporarily unavailable.",
    tc: "路線搜尋暫時無法使用。",
  },
  "error.catalogueDetail": {
    en: "You can still search by stop.",
    tc: "你仍可搜尋車站。",
  },
  "error.noDetail": { en: "Please try again shortly.", tc: "請稍後再試。" },
  "error.retry": { en: "Try again", tc: "再試一次" },
  "error.clearCache": { en: "Reload stop information", tc: "重新載入車站資料" },
  "error.boundary.title": { en: "Something went wrong", tc: "發生錯誤" },
  "error.boundary.detail": {
    en: "The app hit an unexpected problem. Reloading usually fixes it — your saved lines are kept.",
    tc: "應用程式遇到未預期的問題。重新載入通常可以解決——已儲存的路線不會受影響。",
  },
  "error.boundary.reload": { en: "Reload the app", tc: "重新載入應用程式" },
  "error.boundary.newVersion": {
    en: "A newer version of the app is available. Reloading onto it…",
    tc: "應用程式有新版本，正在重新載入…",
  },
  "error.boundary.details": { en: "Technical details", tc: "技術詳情" },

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

/**
 * Wording kept for a feature that is still a plan.
 *
 * Nothing in the app reads this object — it is not part of `MESSAGES`, so it cannot be reached
 * by `t(...)` and no screen renders it. It is the reviewed text for the planned second feature,
 * preserved so the plan keeps its wording without shipping it. When the screen exists, move the
 * entries into `MESSAGES` (English and Traditional Chinese together) and have the sidebar ask
 * for them again.
 */
export const PLANNED_MESSAGES = {
  "sidebar.upNext": { en: "Coming up", tc: "即將推出" },
} as const;

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** The text of one key, in one language. The only place the table is read. */
export function translate(
  lang: Lang,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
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
