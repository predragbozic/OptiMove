import { radarReferenceComparable, isReferenceRadar } from './radarReferenceComparison.js';
import { nativeSystemReferenceInstalled, providerLabel } from './systemCatalog.js';
import { validFixedReferencePolicy } from './fixedThresholds.js';
import { createHash, randomUUID } from 'node:crypto';
import { namedReferencePolicy, namedReferenceRules } from '../../../frontend/fixed-reference-zones.js';

export async function currentReferenceMetricUnits(query, metricIds, { includeKey = false, lock = true } = {}) {
  if (!metricIds.length) return new Map();
  const { rows } = await query(
    `select d.id,d.key,v.unit from training_load.metric_definitions d
     join training_load.metric_definition_versions v on v.id=d.current_version_id
     where d.id=any($1::uuid[]) and d.state='active' and v.value_type='numeric'
     order by d.id ${lock ? "for share of d,v" : ""}`, [[...new Set(metricIds)]],
  );
  return new Map(rows.map(row => [row.id,includeKey ? row : row.unit]));
}

function compatibleUnits(structure, metricId, currentUnits) {
  const unit = currentUnits.get(metricId);
  return Boolean(unit) && structure.columns.some(column => column.definitionId === metricId && column.unit === unit);
}

export async function publishedReferenceOffer(query, widgets, series = []) {
  const bindings = widgets.flatMap(widget => Object.entries(widget.display_config?.tableCriteria ?? {}));
  if (!bindings.length) return null;
  const versionId = bindings[0][1].versionId;
  if (!bindings.every(([, binding]) => binding.versionId === versionId && binding.tableId === bindings[0][1].tableId)) return null;
  const { rows: [legacyOffer] } = await query(
    `select s.id,s.name,s.structure from training_load.dashboard_reference_system_templates s
     join training_load.dashboard_reference_versions v on v.id=s.source_version_id
     where v.id=$1 and v.table_id=$2 and to_jsonb(s)->>'withdrawn_at' is null for share of s`,
    [versionId, bindings[0][1].tableId],
  );
  let offer = legacyOffer;
  if (!offer && await nativeSystemReferenceInstalled(query)) {
    const { rows: [nativeOffer] } = await query(
      `select s.id,s.name,s.structure from training_load.system_reference_catalog c
       join training_load.dashboard_reference_system_templates s on s.id=c.published_template_id
       where c.id=$2 and s.id=$1 and not c.archived
         and s.source_version_id is null and s.withdrawn_at is null for share of c,s`,
      [versionId, bindings[0][1].tableId],
    );
    const metrics = await currentReferenceMetricUnits(query,bindings.map(([id])=>id),{includeKey:true});
    if (!nativeOffer || !widgets.every(widget => Object.keys(widget.display_config?.tableCriteria ?? {}).every(id =>
      series.some(item => item.widget_id === widget.id && item.metric_definition_id === id &&
        nativeOffer.structure.columns.some(column => column.definitionId === id &&
          radarReferenceComparable(widget,item,column,metrics.get(id)?.key,widget.display_config.tableCriteria[id].targetName)))))) return null;
    offer = nativeOffer;
  }
  if (!offer || !bindings.every(([id,binding]) => validFixedReferencePolicy(offer.structure.fixedThresholds?.[id]) && namedReferenceRules(
    offer.structure.fixedThresholds?.[id], binding.targetName,
  ).length)) return null;
  const currentUnits = await currentReferenceMetricUnits(query, bindings.map(([id]) => id));
  return bindings.every(([id]) => compatibleUnits(offer.structure,id,currentUnits)) ? offer : null;
}

export async function inheritedSystemRadarOffers(query, widgets, series, offer = null) {
  const radars = widgets.filter(widget => isReferenceRadar(widget) &&
    !widget.display_config?.systemReferenceOffer && !Object.keys(widget.display_config?.tableCriteria ?? {}).length);
  if (!radars.length) return new Map();
  if (!offer) {
    const versionIds = new Set(widgets.filter(widget => widget.widget_type === 'table' && !isReferenceRadar(widget))
      .map(widget => widget.display_config?.systemReferenceOffer?.id).filter(Boolean));
    if (versionIds.size !== 1) return new Map();
    const versionId = [...versionIds][0];
    if (widgets.some(widget => widget.display_config?.systemReferenceOffer &&
      widget.display_config.systemReferenceOffer.id !== versionId)) return new Map();
    const { rows: [saved] } = await query(
      "select id,structure from training_load.dashboard_reference_system_templates s where id=$1 and to_jsonb(s)->>'withdrawn_at' is null",
      [versionId],
    );
    offer = saved;
  }
  if (!offer) return new Map();
  const ids = new Set(radars.map(widget=>widget.id));
  const radarSeries = series.filter(item => ids.has(item.widget_id));
  const metrics = await currentReferenceMetricUnits(query,radarSeries.map(item => item.metric_definition_id).filter(Boolean),{includeKey:true,lock:false});
  return new Map(radars.flatMap(widget => {
    const targets = {};
    for (const item of radarSeries.filter(item => item.widget_id === widget.id)) {
      const id = item.metric_definition_id;
      const metric = metrics.get(id);
      const policy = offer.structure.fixedThresholds?.[id];
      const column = offer.structure.columns.find(column => column.definitionId === id && column.unit === metric?.unit);
      if (!column || !validFixedReferencePolicy(policy) || !radarReferenceComparable(widget,item,column,metric?.key,'game_reference')) continue;
      const overall = namedReferenceRules(policy,'game_reference').filter(rule => !rule.history && !Object.keys(rule.when).length);
      if (overall.length === 1 && overall[0].baseline > 0) targets[id] = 'game_reference';
    }
    return Object.keys(targets).length ? [[widget.id,{id:offer.id,targets}]] : [];
  }));
}

export async function clubReferenceChoices(query, clubId) {
  const { rows } = await query(
    `select id,name from training_load.dashboard_reference_tables
     where club_id=$1 and owner_team_id is null and not archived and published_version_id is not null
     order by name,id`, [clubId],
  );
  return rows;
}

export async function resolveClubReference(query, { owner, actorId, selection, offerId, dashboardTemplateId, linked = false, rules }) {

  const { rows: [offer] } = await query(
    `select name,structure from training_load.dashboard_reference_system_templates s where s.id=$1 and to_jsonb(s)->>'withdrawn_at' is null for share`, [offerId],
  );
  if (!offer || !rules.every(([id,name]) => validFixedReferencePolicy(offer.structure.fixedThresholds?.[id])
    && namedReferenceRules(offer.structure.fixedThresholds[id],name).length)) return null;
  const currentUnits = await currentReferenceMetricUnits(query,rules.map(([id]) => id));
  if (!rules.every(([id]) => compatibleUnits(offer.structure,id,currentUnits))) return null;
  if (selection === 'system') {
    const mutate = async (action, table, payload) => {
      const request = randomUUID();
      const hash = createHash('sha256').update(request).digest('hex');
      const { rows: [row] } = await query(
        'select training_load.mutate_dashboard_reference($1,$2,$3,$4,$5,$6,$7,$8) receipt',
        [actorId,owner,request,hash,table?.id ?? null,table?.revision ?? null,action,payload],
      );
      return row.receipt;
    };
    const table = await mutate('create',null,{name:`${Array.from(offer.name).slice(0,34).join('')} (${linked ? "linked" : "system"} ${dashboardTemplateId})`});
    const draft = await mutate('draft',table,offer.structure);
    const published = await mutate('publish',draft,{});
    // The reference writer has locked and marked this transaction. This
    // copy is pinned by the dashboard and must not affect auto-discovery.
    await query(
      'update training_load.dashboard_reference_tables set dashboard_template_reference=true where id=$1 and club_id=$2',
      [published.id,owner],
    );
    return {tableId:published.id,versionId:published.publishedVersionId};
  }
  const { rows: [result] } = await query(
    `select t.id,v.id version_id,v.fixed_thresholds, (select jsonb_object_agg(definition_id,unit)
       from training_load.dashboard_reference_columns where version_id=v.id) units from training_load.dashboard_reference_tables t
     join training_load.dashboard_reference_versions v on v.id=t.published_version_id and v.table_id=t.id and v.published
     where t.id=$1 and t.club_id=$2 and t.owner_team_id is null and not t.archived for share of t`, [selection,owner],
  );
  const reference = result;
  const units = new Map(offer.structure.columns.map(column => [column.definitionId,column.unit]));
  if (!reference || !rules.every(([id,name]) => units.has(id) && reference.units?.[id] === units.get(id)
    && validFixedReferencePolicy(reference.fixed_thresholds?.[id])
    && namedReferenceRules(reference.fixed_thresholds[id],name).length)) return null;
  return {tableId:reference.id,versionId:reference.version_id};
}

export async function systemReferenceChoices(query) {
  const { rows: [schema] } = await query(
    "select to_regclass('training_load.dashboard_reference_system_templates') is not null installed",
  );
  if (!schema?.installed) return [];
  if (await nativeSystemReferenceInstalled(query)) {
    const {rows}=await query(
      `select s.id,s.name,s.source_system from training_load.dashboard_reference_system_templates s
       left join training_load.system_reference_catalog c on c.published_template_id=s.id and not c.archived
       where s.withdrawn_at is null and s.structure->'fixedThresholds'<>'{}'::jsonb
         and (s.source_version_id is not null or c.id is not null)
       order by s.source_system nulls last,s.name,s.id`,
    );
    return rows.map(row=>({...row,sourceLabel:row.source_system?providerLabel(row.source_system):null}));
  }
  const { rows } = await query(
    `select id,name from training_load.dashboard_reference_system_templates
     where structure->'fixedThresholds'<>'{}'::jsonb order by name,id`,
  );
  return rows;
}

export async function selectSystemReference(query,id,widgets,series) {
  const { rows: [offer] } = await query(
    `select id,structure from training_load.dashboard_reference_system_templates s where s.id=$1 and to_jsonb(s)->>'withdrawn_at' is null for share`,[id],
  );
  if (!offer) return null;
  const currentUnits = await currentReferenceMetricUnits(query,series.map(row => row.metric_definition_id).filter(Boolean));
  const targets = new Map();
  for (const widget of widgets.filter(widget => widget.widget_type === 'table')) {
    const matching = {};
    for (const row of series.filter(row => row.widget_id===widget.id)) {
      const metric = row.metric_definition_id;
      const policy = offer.structure.fixedThresholds?.[metric];
      if (!validFixedReferencePolicy(policy)) continue;
      if (!compatibleUnits(offer.structure,metric,currentUnits)) return null;
      const names = [...new Set(namedReferencePolicy(policy).targets.map(target => target.name))];
      const selected = !isReferenceRadar(widget) && !widget.display_config?.tablePresentation?.boracGameRadar
        && ['session','athlete'].includes(widget.group_by)
        && names.includes('athlete_history') ? 'athlete_history' : names.includes('game_reference') ? 'game_reference' : names.includes('normal') ? 'normal'
        : names.length===1 ? names[0] : null;
      if (selected) matching[metric] = selected;
    }
    if (Object.keys(matching).length) targets.set(widget.id,matching);
  }
  return targets.size ? {id:offer.id,targets} : null;
}
export async function alternativeSystemReferences(query,rules,excludeId,onlyId=null) {
  const {rows}=await query(
    `select s.id,s.name,s.source_system,s.structure from training_load.dashboard_reference_system_templates s
     join training_load.system_reference_catalog c on c.published_template_id=s.id and not c.archived
     where s.withdrawn_at is null and s.id<>$1 and ($2::uuid is null or s.id=$2)
     order by s.source_system,s.name,s.id ${onlyId?"for share of c,s":""}`,[excludeId,onlyId],
  );
  const currentUnits=await currentReferenceMetricUnits(query,rules.map(([id])=>id));
  return rows.filter(row=>rules.every(([id,name])=>compatibleUnits(row.structure,id,currentUnits)
    && validFixedReferencePolicy(row.structure.fixedThresholds?.[id])
    && namedReferenceRules(row.structure.fixedThresholds[id],name).length))
    .map(row=>({id:row.id,name:row.name,source_system:row.source_system,sourceLabel:providerLabel(row.source_system)}));
}
