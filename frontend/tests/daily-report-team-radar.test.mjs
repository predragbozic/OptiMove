import assert from 'node:assert/strict';
import test from 'node:test';
import { teamGameRadarModel } from '../daily-report-team-radar.js';

const metric = (label, teamAverage, gameReference, unit = 'm') =>
  ({ label, teamAverage, gameReference, unit, referenceUnit: unit });

test('compares the Borac team averages with the game reference on one percentage scale', () => {
  const model = teamGameRadarModel([
    metric('TotDist', 6850.4, 10500),
    metric('m/min', 94.9, 115, 'm/min'),
    metric('HMLD', 1147.3, 1500),
    metric('SprintDist', 180, 150),
  ]);
  assert.deepEqual(model.option.series[0].data[0].value, [100, 100, 100, 100]);
  assert.deepEqual(model.axes.map(axis => Math.round(axis.percentage)), [65, 83, 76, 120]);
  assert.ok(model.option.radar.indicator.every(axis => axis.max === 125));
});

test('keeps measured zero and omits missing, invalid or incompatible references', () => {
  const valid = [metric('Distance', 0, 100), metric('Sprint', 1, 100), metric('HMLD', 2, 100)];
  const model = teamGameRadarModel([
    ...valid,
    metric('RPE', null, 820, 'au'),
    metric('No benchmark', 1, 0),
    { ...metric('Speed', 30, 30, 'm/s'), referenceUnit: 'km/h' },
  ]);
  assert.deepEqual(model.axes.map(axis => axis.percentage), [0, 1, 2]);
  assert.equal(teamGameRadarModel(valid.slice(0, 2)), null);
});
