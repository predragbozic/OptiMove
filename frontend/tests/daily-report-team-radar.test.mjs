import assert from 'node:assert/strict';
import test from 'node:test';
import { radarTooltipHtml } from '../dashboard-radar-presentation.js';
import { tableTeamGameRadar, teamGameRadarModel } from '../daily-report-team-radar.js';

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
  const [reference,measured]=model.option.series[0].data;
  assert.equal(reference.lineStyle.type,"dashed");
  assert.equal(measured.lineStyle.type,"solid");
  assert.notEqual(reference.lineStyle.color,measured.lineStyle.color);
  assert.equal(measured.lineStyle.color,measured.itemStyle.color);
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

test('totals use additive series and scale each reference by its measured athlete count', () => {
  const columns = ['Distance', 'Sprint', 'Explosive', 'Speed'].map((label, index) => ({
    label, index, unit: index === 3 ? 'km/h' : 'm', aggregation: index === 3 ? 'max' : 'sum', status: 'ready',
  }));
  const cell = (value, unit) => ({value, status:'value',
    raw:{fixedReference:{gameBaseline:{value:100, unit, version:2, tableId:'reference'}}}});
  const rows = [
    {athleteId:'one', cells:[cell(50,'m'),cell(50,'m'),cell(50,'m'),cell(30,'km/h')]},
    {athleteId:'two', cells:[cell(100,'m'),undefined,cell(100,'m'),cell(28,'km/h')]},
  ];
  const total = tableTeamGameRadar(columns, rows, 'total');
  assert.equal(total.option.series[0].data[1].name,'Team total');
  assert.deepEqual(total.axes.map(axis => axis.name), ['Distance','Sprint','Explosive']);
  assert.deepEqual(total.axes.map(axis => [axis.teamAverage, axis.gameReference]), [[150,200],[50,100],[150,200]]);
  assert.equal(tableTeamGameRadar(columns, rows).axes.length,4);
});

test('radar tooltip keeps plotted label order, shows percentages and escapes text', () => {
  const html=radarTooltipHtml(['High Metabolic Load Distance','<img src=x>','Sprint'],{
    name:'<Half II>',data:{value:[87.56,100,null]},
  },1);
  assert.match(html,/&lt;Half II&gt;/);
  assert.match(html,/High Metabolic Load Distance<\/span><b>87\.6%/);
  assert.match(html,/&lt;img src=x&gt;<\/span><b>100%/);
  assert.match(html,/Sprint<\/span><b>—/);
  assert.doesNotMatch(html,/<img|\{metric/);
});
