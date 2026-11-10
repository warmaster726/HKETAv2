import {describe,it,expect} from 'vitest';
import {foldOverlappingAdvertisements} from '@hkbus/core';
import type {Arrival} from '@hkbus/core';

const at = (type: number, time: string, extra: Partial<Arrival> = {}): Arrival => ({
  service:{kind:'kmb',operator:'KMB',route:'84M',direction:'O',serviceType:type},
  stop:{operator:'KMB',stopId:'36D7B643B6B5680A'},
  destination:{en:'Chevalier Garden',tc:'翠竹花園',sc:null},etaIso:time,etaSeq:1,
  remark:null,state:'live',seq:42,dataTimestamp:null,...extra,
});

describe('experimental KMB presentation fold', () => {
  it('folds a same-destination copy and keeps every unmatched time', () => {
    const circular = at(2,'2026-11-10T14:16:56+08:00');
    const prior = at(1,'2026-11-10T14:16:56+08:00');
    const rows = [
      {...at(1,'2026-11-10T14:16:56+08:00'),advertisementOverlap:true,alternatives:[prior,circular]},
      {...circular,advertisementOverlap:true,alternatives:[prior,circular]},
      at(2,'2026-11-10T14:39:48+08:00',{advertisementOverlap:true})];
    const folded = foldOverlappingAdvertisements(rows);
    expect(folded).toHaveLength(2);
    expect(folded.map(row => row.etaIso)).toContain('2026-11-10T14:39:48+08:00');
    expect(folded[0]!.overlapFolded).toBe(true);
  });

  it('is inert for a Citybus duplicate advertisement', () => {
    const row = (time: string): Arrival => ({
      service:{kind:'ctb',operator:'CTB',route:'969',direction:'I'},
      stop:{operator:'CTB',stopId:'001115'},destination:{en:'Tin Shui Wai',tc:'天水圍',sc:null},
      etaIso:time,etaSeq:1,remark:null,state:'live',seq:8,dataTimestamp:null,
      advertisementOverlap:true,
    });
    const rows = [row('2026-11-10T14:16:56+08:00'),row('2026-11-10T14:16:56+08:00')];
    expect(foldOverlappingAdvertisements(rows)).toEqual(rows);
  });
});
