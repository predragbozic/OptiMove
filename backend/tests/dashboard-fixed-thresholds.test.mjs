import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageOnActivityDate, evaluateFixedReference, validFixedReferencePolicy, validFixedReferenceRules } from '../src/dashboardReferences/fixedThresholds.js';
import { GAME_LOAD_ZONES, availableReferenceNames, hiddenReferenceNameKey, namedReferenceRules, referenceNameInUse } from '../../frontend/fixed-reference-zones.js';

const zones = [
  { lower: null, upper: 80, label: 'Below target', tone: 'caution' },
  { lower: 80, upper: 110, label: 'In range', tone: 'positive' },
  { lower: 110, upper: null, label: 'Above target', tone: 'negative' },
];
const rule = (when = {}, baseline = 5000) => ({ when, baseline, zones });
const evalDistance = (rules, value, profile = {}, unit = 'm') => evaluateFixedReference({ rules, value, profile, unit, referenceUnit: 'm' });

test('age is completed on the activity date, with exact, range and older-than rules', () => {
  const birth='2012-11-06';
  const rules=[rule(),rule({age:{min:14,max:14}},6000),rule({age:{min:15,max:18}},7000),rule({age:{min:19}},8000)];
  assert.equal(validFixedReferenceRules(rules),true);
  for (const [date,baseline] of [['2026-11-05',5000],['2026-11-06',6000],['2030-11-06',7000],['2031-11-06',8000]]) {
    assert.equal(evalDistance(rules,5000,{age:ageOnActivityDate(birth,date)}).baseline,baseline);
  }
  assert.equal(evalDistance(rules,5000,{age:ageOnActivityDate(birth)}).baseline,5000);
  assert.equal(validFixedReferenceRules([rule({age:{min:14,max:16}}),rule({age:{min:16,max:18}})]),false);
});

test('Normal inherits All zones while RTP can override zones without duplicating its target', () => {
  const named = { sharedZones:zones, targets:[{name:'normal',when:{},baseline:11500,zones:null},
    {name:'rtp',when:{},baseline:5000,zones:[{...zones[0],upper:90},{...zones[1],lower:90,upper:105},{...zones[2],lower:105}]}] };
  assert.equal(validFixedReferencePolicy(named),true);
  assert.equal(evalDistance(namedReferenceRules(named),10800).zone.label,'In range');
  assert.equal(evalDistance(namedReferenceRules(named,'rtp'),5400).zone.label,'Above target');
  named.targets[1].zones=null;
  assert.equal(evalDistance(namedReferenceRules(named,'rtp'),5400).zone.label,'In range');
  assert.equal(namedReferenceRules(named,'rtp')[0].baseline,5000);
});

test('a published policy can have no target cards after removing its last target', () => {
  const empty = { sharedZones:zones, targets:[] };
  assert.equal(validFixedReferencePolicy(empty),true);
  assert.deepEqual(namedReferenceRules(empty,'rtp'),[]);
});

test('Total distance uses multiple percentage bands with exact boundary ownership', () => {
  const rules = [rule()];
  assert.equal(validFixedReferenceRules(rules), true);
  assert.equal(evalDistance(rules, 3999).zone.label, 'Below target');
  assert.equal(evalDistance(rules, 4000).zone.label, 'In range');
  const result = evalDistance(rules, 5500);
  assert.equal(result.zone.label, 'Above target');
  assert.equal(result.zone.min, 5500);
  assert.ok(Math.abs(result.percent - 110) < 1e-10);
});

test('a more specific profile wins and missing profile data can use the general fallback', () => {
  const rules = [rule(), rule({ birthYear: 2008, sex: 'female' }, 6000)];
  assert.equal(validFixedReferenceRules(rules), true);
  assert.equal(evalDistance(rules, 5500, { birthYear: 2008, sex: 'female' }).baseline, 6000);
  assert.equal(evalDistance(rules, 5500, { birthYear: 2008 }).baseline, 5000);
  assert.equal(evalDistance(rules, 5.5, {}, 'km').status, 'incompatibleMeasurement');
});

test('validation catches overlapping zones and ambiguous profiles at equal specificity', () => {
  assert.equal(validFixedReferenceRules([rule({ birthYear: 2008 }), rule({ sex: 'female' })]), false);
  assert.equal(validFixedReferenceRules([rule({ birthYear: 2008 }), rule({ birthYear: 2009 })]), true);
  assert.equal(validFixedReferenceRules([{ ...rule(), zones: [zones[0], { ...zones[1], lower: 79 }] }]), false);
  assert.equal(validFixedReferenceRules([rule({}, 0)]), false);
});

test('inclusive shared boundaries overlap, and equality owns exactly one value', () => {
  const left = { ...zones[0], upper:100, upperInclusive:true };
  const same = { ...zones[1], lower:100, upper:100, lowerInclusive:true, upperInclusive:true };
  const right = { ...zones[2], lower:100, lowerInclusive:false };
  assert.equal(validFixedReferenceRules([{ ...rule(), zones:[left,same,right] }]),false);
  const valid = [{ ...rule(), zones:[{ ...left, upperInclusive:false },same,right] }];
  assert.equal(validFixedReferenceRules(valid),true);
  assert.equal(evalDistance(valid,4999).zone.label,left.label);
  assert.equal(evalDistance(valid,5000).zone.label,same.label);
  assert.equal(evalDistance(valid,5001).zone.label,right.label);
  const decimal = [{ ...rule({},0.01), zones:[{ ...same, lower:7, upper:7, exact:true }] }];
  assert.equal(validFixedReferenceRules(decimal),true);
  assert.equal(evalDistance(decimal,0.0007).zone.label,same.label);
});

test('default reference names are version-local and protected when in use',()=>{
  const draft={valueKinds:[{key:hiddenReferenceNameKey('prep'),name:'Hidden reference name: Prep'}],
    cells:[{valueKey:'fixed__rtp'}],fixedThresholds:{metric:{targets:[{name:'normal'}]}}};
  assert.deepEqual(availableReferenceNames(draft).map(item=>item.key),['normal','rtp']);
  assert.deepEqual(availableReferenceNames({valueKinds:[]}).map(item=>item.key),['normal','rtp','prep']);
  assert.equal(referenceNameInUse(draft,'normal'),true);
  assert.equal(referenceNameInUse(draft,'rtp'),true);
  assert.equal(referenceNameInUse(draft,'prep'),false);
});

test('game load zones mirror the report thresholds and leave zero without a color', () => {
  const rules = [{ when: {}, baseline: 100, zones: GAME_LOAD_ZONES }];
  assert.equal(validFixedReferenceRules(rules), true);
  for (const [value, tone] of [[0, undefined], [1, 'recovery'], [25, 'low'], [40, 'moderate'], [57.5, 'high'], [72.5, 'very-high'], [85, 'very-high'], [85.01, 'maximal']]) {
    assert.equal(evalDistance(rules, value).zone?.tone, tone);
  }
});
