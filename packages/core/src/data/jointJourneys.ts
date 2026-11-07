/**
 * Which of one joint number's published journeys are the same bus.
 *
 * Citybus sells 606X's "Morning, from Kai Yip Est" as a variant and KMB sells the same trip as
 * service type 2; the numbers are two, the bus is one. The line page works that out from the
 * stop lists, but that is offline work — the search list has to answer while the reader waits,
 * and it must give the same answer as the line page. So the pairs ship as a table.
 *
 * Written by `node_modules/.bin/tsx scripts/joint-audit.mts --tables` from the ledger itself,
 * by the same run that checks the invariants. Do not edit by hand. Keys are
 * `OPERATOR:DIRECTION:SERVICE_TYPE` or `OPERATOR:DIRECTION:vVARIANT`, sorted within a pair.
 */
export const JOINT_JOURNEY_PAIRS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  "101": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "101R": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "101X": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "102": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "102P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "102R": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "103": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "104": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "106": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "106A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "106P": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
    ["CTB:O:v1", "KMB:I:2"],
  ],
  "107": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
    ["CTB:O:1", "KMB:I:1"],
    ["CTB:O:v1", "KMB:I:2"],
  ],
  "107P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "109": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "110": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:5"],
    ["CTB:O:1", "KMB:O:1"],
    ["CTB:O:v1", "KMB:O:5"],
  ],
  "111": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "111P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "112": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "113": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "115": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "115P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "116": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "117": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "118": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
    ["CTB:O:v1", "KMB:I:3"],
  ],
  "118P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
    ["CTB:O:v1", "KMB:O:4"],
  ],
  "118R": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "170": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
    ["CTB:O:1", "KMB:I:1"],
    ["CTB:O:v1", "KMB:I:2"],
  ],
  "171": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
    ["CTB:I:v2", "KMB:O:7"],
    ["CTB:O:1", "KMB:I:1"],
    ["CTB:O:v1", "KMB:I:2"],
    ["CTB:O:v2", "KMB:I:9"],
  ],
  "171A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "171P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "182": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "182X": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "302": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "302A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "307": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
    ["CTB:O:v1", "KMB:O:3"],
  ],
  "307A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "307D": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "307P": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
  ],
  "601": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "601P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
    ["CTB:O:v1", "KMB:O:2"],
  ],
  "606": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:4"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "606A": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "606X": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
    ["CTB:I:v2", "KMB:O:3"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "619": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "619P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "619X": [
    ["CTB:I:1", "KMB:I:1"],
  ],
  "621": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "641": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "671": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "671X": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "678": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "680": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:3"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "680B": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "680P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "680X": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "681": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "681P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "690": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:I:v1", "KMB:O:2"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "690P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "690S": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "904": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "905": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "905A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "905P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "907C": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "914": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "914P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "914X": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "948": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "948A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "948B": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "948E": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "948P": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "948X": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "980A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "980X": [
    ["CTB:I:1", "KMB:I:2"],
    ["CTB:I:v1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
    ["CTB:O:v1", "KMB:O:2"],
  ],
  "981P": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "982X": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
    ["CTB:O:v1", "KMB:O:2"],
  ],
  "985": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "985A": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "985B": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "N118": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N121": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
  "N122": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N170": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N171": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N182": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N307": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N619": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N680": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "N691": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "R8": [
    ["CTB:O:1", "KMB:O:2"],
    ["CTB:O:v1", "KMB:O:3"],
  ],
  "S1": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "SP10": [
    ["CTB:O:1", "KMB:O:1"],
  ],
  "X1": [
    ["CTB:I:1", "KMB:I:1"],
    ["CTB:O:1", "KMB:O:1"],
  ],
};
