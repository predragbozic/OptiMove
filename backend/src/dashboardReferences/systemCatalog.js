import { validReferenceDraft } from './contract.js';
import { validFixedReferencePolicy } from './fixedThresholds.js';

const notPortable = () => Object.assign(new Error('referenceTemplateNotPortable'), {code:'23514'});
const idKey = value => value.toLowerCase();
export const providerKey = value => typeof value==='string' && /^[a-z][a-z0-9_]{1,30}$/.test(value);
export const providerLabel = key => key === 'gpexe' ? 'GPEXE' : key;
export async function nativeSystemReferenceInstalled(query) {
  const {rows:[row]} = await query("select to_regclass('training_load.system_reference_catalog') is not null installed");
  return row?.installed === true;
}

export async function systemReferenceOptions(query) {
  const {rows:positions} = await query("select id,name from public.sport_positions where owner_scope='system' and archived_at is null order by sort_order,name,id");
  const {rows:sports} = await query('select id,name from public.sports order by name,id');
  const {rows:providers} = await query("select distinct source_system from training_load.source_host_catalog where state='approved' order by source_system");
  const {rows:sourceReferences}=await query(
    `select v.id,t.name,c.name club from training_load.dashboard_reference_tables t
     join training_load.dashboard_reference_versions v on v.id=t.published_version_id and v.table_id=t.id and v.published
     join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true)
     where not t.archived and t.owner_team_id is null order by c.name,t.name,t.id limit 200`,
  );
  return {clubId:null,positions,teams:[],sports,sourceReferences,providers:providers.map(row=>({id:row.source_system,name:providerLabel(row.source_system)})),workspaceType:'platform',canEdit:true};
}

// Club configuration determines a recommendation, never authorization. A club
// with more than one integration is asked to choose rather than auto-matched.
export async function configuredReferenceProvider(query,clubId) {
  const {rows} = await query(
    `select source_system from (
       select c.source_system from training_load.source_credential_connections c
       join training_load.source_host_catalog h on h.source_system=c.source_system and h.host_key=c.host_key and h.state='approved'
       join training_load.source_team_bindings b on b.connection_id=c.id and b.state='active'
       join public.teams t on t.id=b.team_id and coalesce(t.is_active,true)
       where t.club_id=$1 and c.state='verified'
         and ((c.owner_scope='club' and c.owner_club_id=$1)
           or (c.owner_scope='team' and c.owner_team_id=t.id))
       union
       select c.source_system from training_load.metric_source_connections c
       left join public.teams t on c.owner_scope='team' and t.id=c.owner_team_id and coalesce(t.is_active,true)
       where coalesce(c.owner_club_id,t.club_id)=$1 and c.state='active' and c.owner_scope in ('club','team')
     ) providers
     where exists(select 1 from training_load.source_host_catalog h where h.source_system=providers.source_system and h.state='approved')
     order by source_system limit 2`,[clubId],
  );
  return rows.length === 1 ? rows[0].source_system : null;
}

export async function validateSystemDraft(query,draft,{publishing=false}={}) {
  if (!validReferenceDraft(draft)) throw notPortable();
  const policies = Object.entries(draft.fixedThresholds??{});
  const columns = new Map(draft.columns.map(col=>[idKey(col.definitionId),col]));
  if (policies.some(([id,policy])=>!columns.has(id)||!validFixedReferencePolicy(policy))) throw notPortable();
  const rules = policies.flatMap(([,policy])=>Array.isArray(policy)?policy:policy.targets);
  if (rules.some(rule=>rule.history)) throw notPortable();
  if (publishing && !draft.cells.length && !rules.some(rule=>Number.isFinite(rule.baseline))) {
    throw Object.assign(new Error('referenceEmpty'),{code:'23514'});
  }
  const {rows:metrics} = await query(
    `select d.id,v.unit,v.calculation->>'kind' calculation_kind,
       coalesce((select array_agg(s.scope_level) from training_load.metric_definition_scope_capabilities s where s.metric_definition_id=d.id),'{}') scopes
     from training_load.metric_definitions d join training_load.metric_definition_versions v on v.id=d.current_version_id
     where d.id=any($1::uuid[]) and d.owner_scope='system' and d.state='active' and v.value_type='numeric'
     order by d.id for share of d,v`,[[...columns.keys()]],
  );
  const allowed = new Map(metrics.map(metric=>[metric.id,metric]));
  for (const [id,column] of columns) {
    const metric=allowed.get(id);
    const aggregations=metric?.calculation_kind==='ratio'?['ratio','max','last','none']:['sum','avg','min','max','last','none'];
    if (!metric || column.unit!==metric.unit || !metric.scopes.includes(column.dataLevel) || !aggregations.includes(column.aggregation)) throw notPortable();
  }
  const positionIds = [...new Set([...draft.rows.map(row=>idKey(row.positionId)),...rules.flatMap(rule=>rule.when.positionId?[idKey(rule.when.positionId)]:[])])];
  const {rows:positions} = await query(
    "select id from public.sport_positions where id=any($1::uuid[]) and owner_scope='system' and archived_at is null order by id for share",[positionIds],
  );
  if (positions.length!==positionIds.length) throw notPortable();
  const sportIds=[...new Set(rules.flatMap(rule=>rule.when.sportId?[idKey(rule.when.sportId)]:[]))];
  if (sportIds.length) {
    const {rows:sports}=await query('select id from public.sports where id=any($1::uuid[]) order by id for share',[sportIds]);
    if (sports.length!==sportIds.length) throw notPortable();
  }
  return draft;
}

export async function nativeSystemReferenceDetail(query,id) {
  const {rows:[catalog]} = await query(
    `select c.id,c.name,c.source_system,c.revision,c.published_revision,c.published_version,c.published_template_id,c.archived,c.draft,
      coalesce((select jsonb_object_agg(m.id,m.label) from training_load.metric_definitions m
        where m.owner_scope='system' and m.id=any(array(select (item->>'definitionId')::uuid
          from jsonb_array_elements(c.draft->'columns') item))),'{}') labels
      from training_load.system_reference_catalog c where c.id=$1`,[id],
  );
  if (!catalog) return null;
  const draft=catalog.draft;
  const published=catalog.published_revision===catalog.revision;
  return {
    distribution:null, canEdit:!catalog.archived,
    table:{id:catalog.id,name:catalog.name,revision:catalog.revision,archived:catalog.archived,sourceSystem:catalog.source_system},
    version:{id:published?catalog.published_template_id:catalog.id,number:catalog.published_version+(published?0:1),published},
    columns:draft.columns.map(item=>({definition_id:item.definitionId,unit:item.unit,aggregation:item.aggregation,data_level:item.dataLevel,sort_order:item.order,name:catalog.labels[item.definitionId]})),
    rows:draft.rows.map(item=>({position_id:item.positionId,sort_order:item.order})),
    valueKinds:draft.valueKinds.map(item=>({key:item.key,name:item.name,sort_order:item.order})),
    cells:draft.cells.map(item=>({position_id:item.positionId,definition_id:item.definitionId,value_key:item.valueKey,value:item.value})),
    fixedThresholds:draft.fixedThresholds??{},
  };
}

export async function copyPublishedReferenceDraft(query,versionId) {
  const {rows:[version]}=await query(
    `select v.fixed_thresholds,t.id from training_load.dashboard_reference_tables t
     join training_load.dashboard_reference_versions v on v.id=t.published_version_id and v.table_id=t.id and v.published
     join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true)
     where v.id=$1 and not t.archived and t.owner_team_id is null for share of t,v,c`,[versionId],
  );
  if(!version)return null;
  const {rows:columns}=await query('select definition_id as "definitionId",unit,aggregation,data_level as "dataLevel",sort_order as "order" from training_load.dashboard_reference_columns where version_id=$1 order by sort_order',[versionId]);
  const {rows:rows}=await query('select position_id as "positionId",sort_order as "order" from training_load.dashboard_reference_rows where version_id=$1 order by sort_order',[versionId]);
  const {rows:valueKinds}=await query('select key,name,sort_order as "order" from training_load.dashboard_reference_value_kinds where version_id=$1 order by sort_order',[versionId]);
  const {rows:cells}=await query('select position_id as "positionId",definition_id as "definitionId",value_key as "valueKey",value::double precision value from training_load.dashboard_reference_cells where version_id=$1 order by position_id,definition_id,value_key',[versionId]);
  return validateSystemDraft(query,{columns,rows,valueKinds,cells,fixedThresholds:version.fixed_thresholds},{publishing:true});
}
