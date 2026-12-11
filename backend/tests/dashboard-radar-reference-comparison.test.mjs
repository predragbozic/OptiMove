import test from 'node:test';
import assert from 'node:assert/strict';
import { radarReferenceComparable } from '../src/dashboardReferences/radarReferenceComparison.js';

const widget = (group_by, style) => ({widget_type:'table',group_by,display_config:{tablePresentation:{[style]:true}}});
const teamRadar = widget('athlete','gameRadarOnly');
const componentRadar = widget('component','componentRadar');
const series = (analytical_aggregation,data_scope_level) => ({analytical_aggregation,data_scope_level});

test('the athlete radar can compare session distance to the same match total benchmark', () => {
  const comparison = (metric,w=teamRadar,target='game_reference') => radarReferenceComparable(
    w,series('avg','session'),{aggregation:'sum',dataLevel:'session'},metric,target,
  );
  assert.equal(comparison('total_distance'), true);
  assert.equal(comparison('hmld_sum'), true);
  assert.equal(comparison('duration'), false);
  assert.equal(comparison('total_distance',widget('athlete','names')), false);
  assert.equal(comparison('total_distance',teamRadar,'normal'), false);
});

test('the component radar can compare half peak speed to the match peak, but does not compare hours or distances across scopes', () => {
  assert.equal(radarReferenceComparable(componentRadar,series('max','component'),
    {aggregation:'max',dataLevel:'session'},'maximal_running_speed','game_reference'), true);
  assert.equal(radarReferenceComparable(componentRadar,series('sum','component'),
    {aggregation:'sum',dataLevel:'session'},'duration','game_reference'), false);
  assert.equal(radarReferenceComparable(componentRadar,series('avg','component'),
    {aggregation:'avg',dataLevel:'session'},'maximal_running_speed','game_reference'), false);
});
