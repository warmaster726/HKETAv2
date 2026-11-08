import type { StopInfo } from './types.js';

interface Partition { groups: number[][]; cost: number }

/** Exact minimum-row partition of one connected compatibility component.
 * Each output group is a clique: compatibility with one pole never licenses another pair.
 * Among equally small partitions, minimize the sum of within-group walking distances.
 * Components are spatially local and small in the published directory. Memoizing
 * remaining subsets avoids revisiting partitions; complete components finish immediately.
 */
export function optimalPoleGroups(stops: readonly StopInfo[], compatible: readonly ReadonlySet<number>[], maxPoles: number, distance: (a: StopInfo, b: StopInfo) => number): StopInfo[][] {
  const n = stops.length;
  if (!n) return [];
  const capacity = Math.max(1, Math.floor(maxPoles));
  const bits = stops.map((_,i) => 1n << BigInt(i));
  const distances = stops.map(a => stops.map(b => distance(a,b)));
  const memo = new Map<bigint, Partition>();
  memo.set(0n,{groups:[],cost:0});
  const members = (mask: bigint): number[] => bits.flatMap((bit,i) => (mask & bit) !== 0n ? [i] : []);
  const costOf = (group: readonly number[]): number => {
    let cost = 0;
    for (let i=0;i<group.length;i++) for (let j=i+1;j<group.length;j++) cost += distances[group[i]!]![group[j]!]!;
    return cost;
  };
  const solve = (mask: bigint): Partition => {
    const cached = memo.get(mask);
    if (cached) return cached;
    const remaining = members(mask);
    if (remaining.length <= capacity && remaining.every((a,i) => remaining.slice(i+1).every(b => compatible[a]!.has(b)))) {
      const result = {groups:[remaining],cost:costOf(remaining)};
      memo.set(mask,result);
      return result;
    }
    const first = remaining[0]!;
    const candidates: Array<{group:number[];mask:bigint;cost:number}> = [];
    const enumerate = (group: number[], available: number[], chosen: bigint, cost: number): void => {
      candidates.push({group,mask:chosen,cost});
      if (group.length >= capacity) return;
      for (let i=0;i<available.length;i++) {
        const next = available[i]!;
        enumerate([...group,next],available.slice(i+1).filter(other => compatible[next]!.has(other)),
          chosen | bits[next]!,cost + group.reduce((sum,member) => sum + distances[member]![next]!,0));
      }
    };
    enumerate([first],remaining.slice(1).filter(other => compatible[first]!.has(other)),bits[first]!,0);
    candidates.sort((a,b) => b.group.length-a.group.length || a.cost-b.cost || (a.mask < b.mask ? -1 : a.mask > b.mask ? 1 : 0));
    let best: Partition | undefined;
    for (const candidate of candidates) {
      const lowerBound = 1 + Math.ceil((remaining.length-candidate.group.length)/capacity);
      if (best && (lowerBound > best.groups.length || (lowerBound === best.groups.length && candidate.cost > best.cost))) continue;
      const tail = solve(mask ^ candidate.mask);
      const count = 1 + tail.groups.length, cost = candidate.cost + tail.cost;
      if (!best || count < best.groups.length || (count === best.groups.length && cost < best.cost-1e-6)) {
        best = {groups:[candidate.group,...tail.groups],cost};
      }
    }
    memo.set(mask,best!);
    return best!;
  };
  return solve((1n << BigInt(n))-1n).groups.map(group => group.map(i => stops[i]!));
}
