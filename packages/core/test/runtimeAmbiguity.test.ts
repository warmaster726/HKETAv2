import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  createRuntimeAmbiguityReport,
  normalizeRuntimeAmbiguityReport,
} from '../src/runtimeAmbiguity.js';
import type {Arrival, DepartureResolution, RouteEntry} from '../src/index.js';

const names = {en:'Central',tc:'中環',sc:null};
const first:RouteEntry = {
  operator:'CTB',code:'11',direction:'O',origin:names,destination:names,variant:1,
};
const second:RouteEntry = {
  operator:'CTB',code:'11',direction:'O',origin:names,destination:{en:'Tai Hang',tc:'大坑',sc:null},variant:2,
};

function arrival(resolution:DepartureResolution):Arrival {
  return {
    service:{kind:'ctb',operator:'CTB',route:'11',direction:'O'},
    stop:{operator:'CTB',stopId:'PRIVATE-STOP-123'},
    etaSeq:1,
    etaIso:'2026-11-01T08:30:00+08:00',
    destination:names,
    remark:null,
    state:'live',
    seq:4,
    dataTimestamp:'2026-11-01T08:25:00+08:00',
    resolution,
  };
}

const ambiguous:DepartureResolution = {
  status:'ambiguous',
  candidates:[first,second],
  siblings:[first,second],
  entry:null,
  arrivalOnly:false,
};

test('runtime signature keeps only the selected diagnostic fields',()=>{
  const report = createRuntimeAmbiguityReport(arrival(ambiguous),'appHash_123','feedHash456');
  assert.ok(report);
  assert.deepEqual(report,{
    operator:'CTB',
    route:'11',
    direction:'O',
    candidatePatternKeys:['CTB:11:O::::1','CTB:11:O::::2'],
    resolutionEvidence:{source:'native',basis:'multiple-native-patterns-fit'},
    appVersion:'appHash_123',
    feedVersion:'feedHash456',
  });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('PRIVATE-STOP-123'),false);
  assert.equal(serialized.includes('08:30:00'),false);
  assert.equal(serialized.includes('08:25:00'),false);
  assert.equal(Object.hasOwn(report,'stopId'),false);
  assert.equal(Object.hasOwn(report,'etaIso'),false);
});

test('GTFS evidence is reduced to basis and candidate sets, without timetable times',()=>{
  const resolution:DepartureResolution = {
    ...ambiguous,
    gtfsEvidence:{
      source:'td-gtfs',status:'mixed',basis:'route-envelope',
      supported:[first],outsideWindow:[second],recommended:null,
      candidateCount:2,evaluatedCount:2,
    },
  };
  const report = createRuntimeAmbiguityReport(arrival(resolution),'appHash_123','feedHash456');
  assert.deepEqual(report?.resolutionEvidence,{
    source:'td-gtfs',status:'mixed',basis:'route-envelope',
    supportedPatternKeys:['CTB:11:O::::1'],
    outsideWindowPatternKeys:['CTB:11:O::::2'],
  });
  assert.equal(JSON.stringify(report).includes('recommended'),false);
  assert.equal(JSON.stringify(report).includes('08:30:00'),false);
});

test('only a still-ambiguous resolution with bounded, exact fields is accepted',()=>{
  assert.equal(createRuntimeAmbiguityReport(arrival({...ambiguous,status:'resolved',entry:first}),
    'appHash_123','feedHash456'),null);
  assert.equal(createRuntimeAmbiguityReport(arrival(ambiguous),null,'feedHash456'),null);

  const report = createRuntimeAmbiguityReport(arrival(ambiguous),'appHash_123','feedHash456');
  assert.ok(report);
  assert.equal(normalizeRuntimeAmbiguityReport({...report,stopId:'PRIVATE-STOP-123'}),null);
  assert.equal(normalizeRuntimeAmbiguityReport({...report,candidatePatternKeys:['only-one']}),null);
  assert.equal(normalizeRuntimeAmbiguityReport({
    ...report,
    resolutionEvidence:{
      source:'td-gtfs',status:'mixed',basis:'stop-window',
      supportedPatternKeys:['not-a-candidate'],outsideWindowPatternKeys:[],
    },
  }),null);
});
