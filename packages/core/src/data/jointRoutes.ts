/**
 * Jointly operated bus routes — GENERATED, do not edit by hand.
 *
 * Regenerate with `node_modules/.bin/tsx scripts/joint-routes.mts`. Each entry is a route
 * number that both KMB and CTB run, which is what "jointly operated" means in the two feeds:
 * neither API states it, but the two companies' stop lists agree — a run of 3 stops at the
 * same places, in the same order, or every stop of the shorter list. Terminus names are not
 * evidence: they are spelled differently on both sides of every one of the routes that used to
 * be missed here, and a number alone is no evidence at all (71 numbers are published by both
 * companies for two unrelated routes). 95 routes as of 2026-11-07.
 */
export const JOINT_ROUTES: ReadonlySet<string> = new Set([
  "101", // → KWUN TONG (YUE MAN SQUARE)
  "101R", // → KWUN TONG (YUE MAN SQUARE)
  "101X", // → KWUN TONG (YUE MAN SQUARE)
  "102", // → SHAU KEI WAN
  "102P", // → MEI FOO
  "102R", // → MEI FOO
  "103", // → CHUK YUEN ESTATE
  "104", // → KENNEDY TOWN
  "106", // → SIU SAI WAN (ISLAND RESORT)
  "106A", // → TAI KOO (KORNHILL PLAZA)
  "106P", // → SIU SAI WAN (ISLAND RESORT)
  "107", // → WAH KWAI
  "107P", // → CYBERPORT
  "109", // → HO MAN TIN
  "110", // → TSIM SHA TSUI (CIRCULAR)
  "111", // → PING SHEK / CHOI HUNG STATION
  "111P", // → CHOI FOOK
  "112", // → NORTH POINT (PAK FUK ROAD)
  "113", // → KENNEDY TOWN (BELCHER BAY)
  "115", // → KOWLOON CITY FERRY
  "115P", // → CENTRAL (MACAO FERRY)
  "116", // → TSZ WAN SHAN (CENTRAL)
  "117", // → HAPPY VALLEY (LOWER)
  "118", // → SIU SAI WAN (ISLAND RESORT)
  "118P", // → CHEUNG SHA WAN (SHAM MONG ROAD)
  "118R", // → MONG KOK
  "170", // → SHATIN STATION
  "171", // → SOUTH HORIZONS
  "171A", // → LAI CHI KOK
  "171P", // → LAI CHI KOK
  "182", // → YU CHUI COURT
  "182X", // → YU CHUI COURT
  "302", // → SHEUNG WAN
  "302A", // → NORTH POINT (HEALTHY VILLAGE)
  "307", // → CENTRAL (CENTRAL FERRY PIERS)
  "307A", // → SHEUNG WAN
  "307D", // → TAI PO (TING TAI ROAD)
  "307P", // → CAUSEWAY BAY (TIN HAU)
  "601", // → PO TAT
  "601P", // → PO TAT
  "606", // → SIU SAI WAN (ISLAND RESORT)
  "606A", // → SHAU KEI WAN (YIU TUNG ESTATE)
  "606X", // → KOWLOON BAY
  "619", // → SHUN LEE
  "619P", // → CENTRAL (MACAO FERRY)
  "619X", // → SHUN LEE
  "621", // → LAGUNA CITY
  "641", // → KAI TAK (KAI CHING ESTATE)
  "671", // → DIAMOND HILL STATION
  "671X", // → DIAMOND HILL STATION
  "678", // → CAUSEWAY BAY (EASTERN HOSPITAL ROAD)
  "680", // → LEE ON
  "680B", // → ADMIRALTY STATION (EAST)
  "680P", // → ADMIRALTY STATION (EAST)
  "680X", // → WU KAI SHA STATION
  "681", // → MA ON SHAN TOWN CENTRE
  "681P", // → YIU ON
  "690", // → HONG SING GARDEN
  "690P", // → CENTRAL (EXCHANGE SQUARE)
  "690S", // → HANG HAU
  "904", // → LAI CHI KOK
  "905", // → LAI CHI KOK
  "905A", // → LAI CHI KOK
  "905P", // → WAN CHAI (HARBOUR ROAD)
  "907C", // → WAN CHAI (CONVENTION CENTRE)
  "914", // → HOI LAI ESTATE
  "914P", // → CAUSEWAY BAY (TIN HAU)
  "914X", // → CAUSEWAY BAY (TIN HAU)
  "948", // → CAUSEWAY BAY (TIN HAU)
  "948A", // → CAUSEWAY BAY (TIN HAU)
  "948B", // → CAUSEWAY BAY (TIN HAU)
  "948E", // → TSING YI STATION
  "948P", // → CAUSEWAY BAY (TIN HAU)
  "948X", // → CAUSEWAY BAY (TIN HAU)
  "980A", // → WAN CHAI (FLEMING ROAD)
  "980X", // → WU KAI SHA STATION
  "981P", // → YIU ON
  "982X", // → WAN CHAI(FLEMING ROAD)
  "985", // → WAN CHAI
  "985A", // → WAN CHAI
  "985B", // → WAN CHAI
  "N118", // → SIU SAI WAN (ISLAND RESORT)
  "N121", // → NGAU TAU KOK
  "N122", // → MEI FOO
  "N170", // → SHATIN CENTRAL
  "N171", // → LAI CHI KOK
  "N182", // → KWONG YUEN
  "N307", // → SHEUNG WAN
  "N619", // → SHUN LEE
  "N680", // → CENTRAL (MACAO FERRY)
  "N691", // → TIU KENG LENG
  "R8", // → Lantau Link BBI (Circular)
  "S1", // → Airport (Circular)
  "SP10", // → CENTRAL (MACAO FERRY)
  "X1", // → AsiaWorld-Expo
]);

/**
 * Which bound of one company is the same journey as which bound of the other — GENERATED.
 *
 * Each entry is `[KMB's bound, Citybus's bound]`. The two companies letter their directions
 * independently (KMB's outbound 101 is Citybus's inbound), and 110 is worse: KMB publishes one
 * circular journey where Citybus publishes two directions. Nothing in either catalogue states
 * the correspondence; the stop lists do, in order, so it is measured the same way jointness is.
 *
 * The list that shows two rows for one joint number needs this: it can pair rows by terminus
 * name only where the companies happen to spell the terminus the same, and 17 of these numbers
 * they do not — Citybus's 985 ends at "Causeway Bay", KMB's at "WAN CHAI".
 */
export const JOINT_BOUNDS: ReadonlyMap<string, ReadonlyArray<readonly ["O" | "I", "O" | "I"]>> =
  new Map([
    ["101", [["I", "O"], ["O", "I"]]],
    ["101R", [["O", "O"]]],
    ["101X", [["I", "O"], ["O", "I"]]],
    ["102", [["O", "O"], ["I", "I"]]],
    ["102P", [["O", "O"], ["I", "I"]]],
    ["102R", [["O", "O"]]],
    ["103", [["I", "O"], ["O", "I"]]],
    ["104", [["O", "O"], ["I", "I"]]],
    ["106", [["I", "O"], ["O", "I"]]],
    ["106A", [["O", "O"]]],
    ["106P", [["I", "O"], ["O", "I"]]],
    ["107", [["I", "O"], ["O", "I"]]],
    ["107P", [["O", "O"], ["I", "I"]]],
    ["109", [["I", "O"], ["O", "I"]]],
    ["110", [["O", "O"], ["O", "I"]]],
    ["111", [["I", "O"], ["O", "I"]]],
    ["111P", [["O", "O"], ["I", "I"]]],
    ["112", [["O", "O"], ["I", "I"]]],
    ["113", [["I", "O"], ["O", "I"]]],
    ["115", [["I", "O"], ["O", "I"]]],
    ["115P", [["O", "O"]]],
    ["116", [["I", "O"], ["O", "I"]]],
    ["117", [["I", "O"], ["O", "I"]]],
    ["118", [["I", "O"], ["O", "I"]]],
    ["118P", [["O", "O"], ["I", "I"]]],
    ["118R", [["O", "O"]]],
    ["170", [["I", "O"], ["O", "I"]]],
    ["171", [["I", "O"], ["O", "I"]]],
    ["171A", [["O", "O"]]],
    ["171P", [["O", "O"]]],
    ["182", [["I", "O"], ["O", "I"]]],
    ["182X", [["O", "O"]]],
    ["302", [["O", "O"]]],
    ["302A", [["O", "O"]]],
    ["307", [["O", "O"], ["I", "I"]]],
    ["307A", [["O", "O"]]],
    ["307D", [["O", "O"], ["I", "I"]]],
    ["307P", [["I", "O"], ["O", "I"]]],
    ["601", [["I", "O"], ["O", "I"]]],
    ["601P", [["O", "O"], ["I", "I"]]],
    ["606", [["I", "O"], ["O", "I"]]],
    ["606A", [["O", "O"], ["I", "I"]]],
    ["606X", [["I", "O"], ["O", "I"]]],
    ["619", [["I", "O"], ["O", "I"]]],
    ["619P", [["O", "O"]]],
    ["619X", [["O", "O"], ["I", "I"]]],
    ["621", [["O", "O"], ["I", "I"]]],
    ["641", [["I", "O"], ["O", "I"]]],
    ["671", [["I", "O"], ["O", "I"]]],
    ["671X", [["O", "O"]]],
    ["678", [["O", "O"], ["I", "I"]]],
    ["680", [["I", "O"], ["O", "I"]]],
    ["680B", [["O", "O"]]],
    ["680P", [["O", "O"]]],
    ["680X", [["I", "O"], ["O", "I"]]],
    ["681", [["O", "O"], ["I", "I"]]],
    ["681P", [["O", "O"], ["I", "I"]]],
    ["690", [["I", "O"], ["O", "I"]]],
    ["690P", [["O", "O"]]],
    ["690S", [["I", "O"], ["O", "I"]]],
    ["904", [["I", "O"], ["O", "I"]]],
    ["905", [["I", "O"], ["O", "I"]]],
    ["905A", [["O", "O"]]],
    ["905P", [["O", "O"]]],
    ["907C", [["O", "O"], ["I", "I"]]],
    ["914", [["I", "O"], ["O", "I"]]],
    ["914P", [["O", "O"]]],
    ["914X", [["O", "O"]]],
    ["948", [["O", "O"], ["I", "I"]]],
    ["948A", [["O", "O"]]],
    ["948B", [["O", "O"]]],
    ["948E", [["O", "O"], ["I", "I"]]],
    ["948P", [["O", "O"]]],
    ["948X", [["O", "O"]]],
    ["980A", [["O", "O"]]],
    ["980X", [["O", "O"], ["I", "I"]]],
    ["981P", [["O", "O"], ["I", "I"]]],
    ["982X", [["O", "O"], ["I", "I"]]],
    ["985", [["O", "O"], ["I", "I"]]],
    ["985A", [["O", "O"]]],
    ["985B", [["O", "O"]]],
    ["N118", [["I", "O"], ["O", "I"]]],
    ["N121", [["O", "O"], ["I", "I"]]],
    ["N122", [["I", "O"], ["O", "I"]]],
    ["N170", [["I", "O"], ["O", "I"]]],
    ["N171", [["I", "O"], ["O", "I"]]],
    ["N182", [["I", "O"], ["O", "I"]]],
    ["N307", [["I", "O"], ["O", "I"]]],
    ["N619", [["I", "O"], ["O", "I"]]],
    ["N680", [["I", "O"], ["O", "I"]]],
    ["N691", [["I", "O"], ["O", "I"]]],
    ["R8", [["O", "O"]]],
    ["S1", [["O", "O"]]],
    ["SP10", [["O", "O"]]],
    ["X1", [["O", "O"], ["I", "I"]]],
  ]);
