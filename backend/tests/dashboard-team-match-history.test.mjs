import assert from 'node:assert/strict';
import test from 'node:test';
import { teamMatchMetric } from '../src/dashboardReferences/teamMatchHistory.js';

const volume = { mode: 'volume', inputId: 'distance', inputUnit: 'm' };
const fact = (minutes, value) => ({minutes,fields:new Map([['distance',{value,unit:'m'}]])});
const roster = [
  {athleteId:'keeper',position:'keeper'},
  ...Array.from({length:9},(_,index) => ({athleteId:'starter'+index,position:'outfield'})),
  {athleteId:'starter',position:'outfield'}, {athleteId:'sub',position:'outfield'},
];
const measurements = new Map(roster.map(({athleteId}) => [athleteId,
  athleteId === 'keeper' ? fact(97,2000) : athleteId === 'starter' ? fact(25,2500)
    : athleteId === 'sub' ? fact(72,7200) : fact(97,9700),
]));

test('normalizes the combined starter and substitute workload to 97 outfield minutes', () => {
  assert.equal(teamMatchMetric(roster,measurements,volume),9700);
  assert.equal(teamMatchMetric(roster,measurements,{...volume,mode:'rate'}),100);
});

test('rejects inadequate metric coverage, unknown roles and an unverified match clock', () => {
  const incomplete = new Map(measurements);
  incomplete.delete('starter0');
  incomplete.delete('sub');
  assert.equal(teamMatchMetric(roster,incomplete,volume),null);
  assert.equal(teamMatchMetric([{...roster[0],position:null},...roster.slice(1)],measurements,volume),null);
  const noClock = new Map(measurements);
  noClock.delete('keeper');
  assert.equal(teamMatchMetric(roster,noClock,volume),null);
});
