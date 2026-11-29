/**
 * Native joint-journey pairings — GENERATED, do not edit by hand.
 *
 * Each pair joins one KMB-family pattern and one Citybus pattern only when both have a
 * unique ordered-stop crosswalk to the same official combined-agency GTFS route_id and
 * direction_id. Non-unique, dominant-candidate, or unmatched patterns remain unpaired.
 * GTFS schedule identity is not live vehicle identity.
 *
 * Regenerate with `npm run joint:journeys`. Keys are
 * `OPERATOR:DIRECTION:SERVICE_TYPE` or `OPERATOR:DIRECTION:vVARIANT`.
 */
export const JOINT_JOURNEY_PAIRS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  "101": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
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
    ["CTB:O:1", "KMB:O:1"],
  ],
  "109": [
    ["CTB:I:1", "KMB:O:1"],
    ["CTB:O:1", "KMB:I:1"],
  ],
  "110": [
    ["CTB:O:1", "KMB:O:2"],
    ["CTB:O:v1", "KMB:O:6"],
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
    ["CTB:O:1", "KMB:I:2"],
    ["CTB:O:v1", "KMB:I:1"],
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
    ["CTB:O:1", "KMB:O:1"],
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
  ],
  "948E": [
    ["CTB:I:1", "KMB:I:1"],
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
  ],
  "R8": [
    ["CTB:O:1", "KMB:O:2"],
  ],
  "S1": [
    ["CTB:O:1", "KMB:O:1"],
  ],
};
