/**
 * Jointly operated routes: one number, two companies, one row.
 *
 * Cross-harbour numbers — 102, 104, 106, 112, 118, 171 and about a hundred more — are run by
 * KMB and Citybus together, and each company publishes its own arrivals at the same kerb. To a
 * rider that is one line: a 104 is a 104 whoever's bus it is. Two rows reading "104" at the same
 * minute is the bug this file exists to prevent.
 *
 * Three rules, and each one is a mistake the old app made or nearly made:
 *
 *   the pair needs the same number **and** the same bound. A 104 outbound and a 104 inbound are
 *   two lines, and merging them would put a bus going the other way on the rider's row.
 *
 *   only franchised buses pair. A green minibus that happens to carry the same number is a
 *   different service run by a different company; pairing it with KMB's 104 would invent a
 *   through service.
 *
 *   the row belongs to whoever runs the next bus. The badge, the saved pin and the "departs in"
 *   all follow the bus a rider can actually catch, not the company that happens to sort first.
 */

import { isFranchised, numberOf, type Bound, type OperatorId, type ServiceLike } from "./identity.js";

/**
 * "Is this number run by more than one company?" — a lookup the caller owns.
 *
 * A `Set` satisfies it, and so does a function over a generated table, which is how the app
 * supplies it: this package ships no data of its own.
 */
export interface JointTable {
  has(code: string): boolean;
  /**
   * Which of the other company's bounds is the same journey as this one.
   *
   * Two companies letter their directions independently: KMB's outbound 101 is Citybus's
   * inbound, and 40 of the joint numbers are lettered that way round. A caller that has measured
   * the correspondence from the stop lists can answer this, and then a stop screen joins the two
   * rows without a rider having to notice that the letters disagree. `null` means "not known",
   * and the letters are compared instead.
   */
  bound?(code: string, operator: OperatorId, direction: Bound): Bound | null;
}

export interface JointLike<D> {
  service: ServiceLike;
  operator: OperatorId;
  arrivals: D[];
}

/**
 * The companies that run a number jointly, from a table the caller owns.
 *
 * The table is passed in rather than imported so this package has no data of its own: the app
 * ships the generated list, a test can hand over three lines, and neither changes the other.
 */
export function jointOperatorsFor(
  code: string | null | undefined,
  table: JointTable,
): OperatorId[] {
  const number = (code ?? "").trim().toUpperCase();
  return number && table.has(number) ? ["KMB", "CTB"] : [];
}

/** Can these two rows be one row? */
export function pairsJointly(
  a: { service: ServiceLike },
  b: { service: ServiceLike },
  table: JointTable,
): boolean {
  if (!isFranchised(a.service) || !isFranchised(b.service)) return false;
  if (a.service.operator === b.service.operator) return false;
  const number = numberOf(a.service);
  if (!number || number !== numberOf(b.service)) return false;
  if (jointOperatorsFor(number, table).length === 0) return false;
  return sameBound(a.service, b.service, number, table);
}

/**
 * Are these two rows going the same way?
 *
 * Where the table has measured a correspondence, that decides it — the letters cannot be
 * compared across companies, and comparing them filed one joint line as two rows at every kerb
 * two companies share (KMB's outbound 101 is Citybus's inbound; 40 of the numbers are lettered
 * that way round). Where it has not measured one, the letters are all there is, and they have to
 * agree.
 */
function sameBound(a: ServiceLike, b: ServiceLike, number: string, table: JointTable): boolean {
  const one = a.direction;
  const other = b.direction;
  if (one === undefined || other === undefined) return one === other;
  const measured = table.bound?.bind(table);
  if (measured) {
    // Both sides have to agree, which is what keeps a many-to-one number honest. 110 is the case:
    // KMB publishes one circular journey where Citybus publishes two directions, so the
    // measurement says KMB's outbound answers both of them. Asked from one side alone that would
    // fold Citybus's two rows — one bus going each way — into one row here; asked from both, only
    // the pair the companies actually share survives.
    const forward = measured(number, a.operator, one);
    const backward = measured(number, b.operator, other);
    if (forward != null && backward != null) return forward === other && backward === one;
  }
  return one === other;
}

/** Rows that belong on one line, in the order they arrived. */
export function jointGroups<T extends { service: ServiceLike }>(
  rows: readonly T[],
  table: JointTable,
): T[][] {
  const groups: T[][] = [];
  for (const row of rows) {
    const group = groups.find((candidate) => candidate.some((other) => pairsJointly(other, row, table)));
    if (group) group.push(row);
    else groups.push([row]);
  }
  return groups;
}

/** More than one company on this row. */
export function isJointGroup(rows: readonly { service: ServiceLike }[]): boolean {
  return new Set(rows.map((row) => row.service.operator)).size > 1;
}
