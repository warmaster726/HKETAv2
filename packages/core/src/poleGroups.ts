import type { StopInfo } from "./types.js";

interface Partition {
  groups: number[][];
  sizes: number[];
  cost: number;
}

function compareProfiles(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const order = (a[i] ?? 0) - (b[i] ?? 0);
    if (order) return order;
  }
  return 0;
}

/** Exact largest-clusters-first partition of a compatibility component.
 * Every selected group is pairwise compatible. Optional links support callers that also
 * require internal connectivity; canonical pole grouping no longer supplies distance links.
 * Distances must be non-negative and symmetric. Equal size profiles minimize total
 * within-group pairwise distance. Streaming candidates
 * and safe cost bounds avoid materializing exponentially many candidate arrays at once.
 */
export function optimalPoleGroups(
  stops: readonly StopInfo[],
  compatible: readonly ReadonlySet<number>[],
  maxPoles: number,
  distance: (a: StopInfo, b: StopInfo) => number,
  links: readonly ReadonlySet<number>[] = compatible,
): StopInfo[][] {
  const n = stops.length;
  if (!n) return [];
  const capacity = Math.max(1, Math.floor(maxPoles));
  const bits = stops.map((_, i) => 1n << BigInt(i));
  const distances = stops.map((a) => stops.map((b) => distance(a, b)));
  const connected = (group: readonly number[]): boolean => {
    if (links === compatible || group.length <= 1) return true;
    const allowed = new Set(group),
      seen = new Set([group[0]!]),
      queue = [group[0]!];
    for (let i = 0; i < queue.length; i++)
      for (const next of links[queue[i]!]!)
        if (allowed.has(next) && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
    return seen.size === group.length;
  };
  const members = (mask: bigint): number[] =>
    bits.flatMap((bit, i) => ((mask & bit) !== 0n ? [i] : []));
  const costOf = (group: readonly number[]): number => {
    let cost = 0;
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) cost += distances[group[i]!]![group[j]!]!;
    return cost;
  };
  const memo = new Map<bigint, Partition>();
  memo.set(0n, { groups: [], sizes: [], cost: 0 });
  const solve = (mask: bigint): Partition => {
    const cached = memo.get(mask);
    if (cached) return cached;
    const remaining = members(mask);
    if (
      remaining.length <= capacity &&
      connected(remaining) &&
      remaining.every((a, i) => remaining.slice(i + 1).every((b) => compatible[a]!.has(b)))
    ) {
      const result = { groups: [remaining], sizes: [remaining.length], cost: costOf(remaining) };
      memo.set(mask, result);
      return result;
    }
    const first = remaining[0]!;
    const available = remaining
      .slice(1)
      .filter((other) => compatible[first]!.has(other))
      .sort((a, b) => distances[first]![a]! - distances[first]![b]! || a - b);
    const rowTotals = new Map(
      remaining.map((a) => [a, remaining.reduce((sum, b) => sum + distances[a]![b]!, 0)]),
    );
    const totalCost = remaining.reduce((sum, a) => sum + rowTotals.get(a)!, 0) / 2;
    let best: Partition | undefined;
    for (let size = Math.min(capacity, available.length + 1); size >= 1; size--) {
      const upper = [size];
      for (let left = remaining.length - size; left > 0;) {
        const count = Math.min(capacity, left);
        upper.push(count);
        left -= count;
      }
      upper.sort((a, b) => b - a);
      if (best && compareProfiles(upper, best.sizes) < 0) continue;
      const group = [first];
      const enumerate = (
        choices: readonly number[],
        chosen: bigint,
        cost: number,
        rows: number,
      ): void => {
        const order = best ? compareProfiles(upper, best.sizes) : 1;
        if (order < 0 || (order === 0 && cost > best!.cost + 1e-6)) return;
        const needed = size - group.length;
        if (choices.length < needed) return;
        if (!needed) {
          if (!connected(group)) return;
          if (order === 0 && remaining.length - size <= capacity) {
            // A tail attaining this upper profile must be one group. Its pair cost is
            // totalCost - selected row sums + selected internal cost, even if incompatible.
            const lower = totalCost - rows + cost;
            if (cost + lower > best!.cost + 1e-6) return;
          }
          const tail = solve(mask ^ chosen),
            sizes = [size, ...tail.sizes].sort((a, b) => b - a),
            sum = cost + tail.cost;
          const profile = best ? compareProfiles(sizes, best.sizes) : 1;
          if (!best || profile > 0 || (profile === 0 && sum < best.cost - 1e-6))
            best = { groups: [[...group], ...tail.groups], sizes, cost: sum };
          return;
        }
        for (let i = 0; i <= choices.length - needed; i++) {
          const next = choices[i]!;
          const extra = group.reduce((sum, a) => sum + distances[a]![next]!, 0);
          group.push(next);
          enumerate(
            choices.slice(i + 1).filter((other) => compatible[next]!.has(other)),
            chosen | bits[next]!,
            cost + extra,
            rows + rowTotals.get(next)!,
          );
          group.pop();
        }
      };
      enumerate(available, bits[first]!, 0, rowTotals.get(first)!);
    }
    memo.set(mask, best!);
    return best!;
  };
  return solve((1n << BigInt(n)) - 1n).groups.map((group) => group.map((i) => stops[i]!));
}
