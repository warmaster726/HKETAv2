import type { StopInfo } from './types.js';

interface Partition { groups: number[][]; sizes: number[]; cost: number }

function compareProfiles(a: readonly number[], b: readonly number[]): number {
  for (let i=0;i<Math.max(a.length,b.length);i++) {
    const order=(a[i]??0)-(b[i]??0);
    if (order) return order;
  }
  return 0;
}

/** Exact largest-clusters-first partition of one connected compatibility component.
 * Each output group is a clique: compatibility with one pole never licenses another pair.
 * Maximize descending group sizes lexicographically (largest, then next largest, and so on).
 * With equal size profiles, minimize the sum of within-group walking distances.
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
  memo.set(0n,{groups:[],sizes:[],cost:0});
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
      const result = {groups:[remaining],sizes:[remaining.length],cost:costOf(remaining)};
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
      // Even perfect packing of the rest cannot beat this profile. This is an optimistic
      // bound only: it prunes work without assuming any unverified compatibility.
      if (best) {
        const upper=[candidate.group.length];
        for (let left=remaining.length-candidate.group.length;left>0;) {
          const size=Math.min(capacity,left);upper.push(size);left-=size;
        }
        const order=compareProfiles(upper.sort((a,b)=>b-a),best.sizes);
        if (order<0 || (order===0 && candidate.cost>best.cost)) continue;
      }
      const tail = solve(mask ^ candidate.mask);
      const sizes = [candidate.group.length,...tail.sizes].sort((a,b) => b-a);
      const cost = candidate.cost + tail.cost;
      const sizeOrder = best ? compareProfiles(sizes,best.sizes) : 0;
      if (!best || sizeOrder > 0 || (sizeOrder === 0 && cost < best.cost-1e-6)) {
        best = {groups:[candidate.group,...tail.groups],sizes,cost};
      }
    }
    memo.set(mask,best!);
    return best!;
  };
  return solve((1n << BigInt(n))-1n).groups.map(group => group.map(i => stops[i]!));
}
