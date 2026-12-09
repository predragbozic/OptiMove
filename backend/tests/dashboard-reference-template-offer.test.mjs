import assert from 'node:assert/strict';
import test from 'node:test';
import { GAME_LOAD_ZONES } from '../../frontend/fixed-reference-zones.js';
import { publishedReferenceOffer, resolveClubReference, selectSystemReference } from '../src/dashboardReferences/templateOffer.js';

const metric = '631da256-8495-4b89-9bd7-093b8d44d854';
const offer = {
  id: 'system-reference',
  structure: {
    columns: [{definitionId:metric,unit:'m'}],
    fixedThresholds: {[metric]: {
      sharedZones:GAME_LOAD_ZONES, targets:[{name:'game_reference',when:{},baseline:100}],
    }},
  },
};
const widgets = [{ id:'daily-report', widget_type:'table', display_config:{
  tableCriteria:{[metric]:{tableId:'club-reference',versionId:'version',targetName:'game_reference'}},
} }];
const series = [{widget_id:'daily-report',metric_definition_id:metric}];

function referenceQuery(currentUnit) {
  return async (sql, parameters) => {
    if (sql.includes('dashboard_reference_system_templates')) return {rows:[offer]};
    assert.match(sql,/for share of d,v/);
    assert.deepEqual(parameters,[[metric]]);
    return {rows:[{id:metric,unit:currentUnit}]};
  };
}

test('system dashboard publication rejects a reference whose metric unit changed', async () => {
  assert.equal(await selectSystemReference(referenceQuery('km'),offer.id,widgets,series),null);
  assert.equal(await publishedReferenceOffer(referenceQuery('km'),widgets),null);
  const matched = await selectSystemReference(referenceQuery('m'),offer.id,widgets,series);
  assert.deepEqual(matched.targets.get('daily-report'),{[metric]:'game_reference'});
  assert.equal(await publishedReferenceOffer(referenceQuery('m'),widgets),offer);
});

test('a system reference becoming stale after publication is rejected before club writes', async () => {
  for (const selection of ['system','club-reference']) {
    const reference = await resolveClubReference(referenceQuery('km'),{
      owner:'club',actorId:'admin',selection,offerId:offer.id,dashboardTemplateId:'daily-report',
      rules:[[metric,'game_reference']],
    });
    assert.equal(reference,null);
  }
});
