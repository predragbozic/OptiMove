import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedDashboardZoneMismatch } from '../src/dashboardTemplateMetricReview.js';

const range = value => ({ operator: '>=', unit: 'W/kg', value });
const system = {
  exact_condition: range('60'),
  sources: [['zone-field', 'gpexe', 'details', 'verified-version', '', {}, {kind:'zone'}, 1, 0, true, false]],
};
const record = (value, extra = {}) => ({
  fieldId:'zone-field', family:'details', sourceVersionId:'verified-version', ruleKind:'zone',
  teamId:'first-team', session:true, component:false, range:range(value), ...extra,
});
const club = (...matches) => [{verified_conditions:matches}];
test('only a verified range for the same GPEXE field, revision, team, and scope can warn', () => {
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75')),'session','first-team'),true);
  assert.equal(confirmedDashboardZoneMismatch(system,club(),'session','first-team'),false);
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75')),'component','first-team'),false);
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75')),'session','other-team'),false);
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75',{sourceVersionId:'older'})),'session'),false);
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75',{fieldId:'other-metric'})),'session'),false);
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75',{range:{...range('75'),unit:'m/s'}})),'session'),false);
});
test('equivalent values and a mixed set of confirmed ranges do not imply a mismatch', () => {
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('60.00')),'session'),false);
  assert.equal(confirmedDashboardZoneMismatch(system,club(record('75'),record('60')),'session'),false);
  assert.equal(confirmedDashboardZoneMismatch({ ...system, exact_condition: null },club(record('75')),'session'),false);
});
