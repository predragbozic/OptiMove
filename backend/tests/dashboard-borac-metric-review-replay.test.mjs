import {randomUUID} from 'node:crypto';
import {stageVariablesManageForTest,reviseFixtureRole,takeFixtureCeilings} from './support/variables-manage-grants.mjs';
import assert from 'node:assert/strict';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createPagesDatabase } from './support/dashboard-pages-db.mjs';
import { writeCalculatedValues } from '../src/calculatedValues.js';
import { fixtures, startServer } from './support/permission-roles-world.mjs';
import { GAME_LOAD_ZONES } from '../../frontend/fixed-reference-zones.js';


import { performance } from 'node:perf_hooks';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
const dashboardApi = '/api/training-load/dashboards';
const matchDate = '2026-12-06';
const factDate = '2026-12-06T14:59:00Z';
const matchName = 'GPEXE OFFICIAL MATCH 2026-12-06 15:59';
const fixtureDirectory = process.env.BORAC_REPLAY_DIR;
const one = async (client, sql, params) => (await client.query(sql, params)).rows[0];

async function seedMetricDefinitions(client, snapshot, club, actor) {
  const installed = new Map();
  const levels = new Map();
  for (const column of snapshot.reference.columns) {
    const list = levels.get(column.definition_id) ?? new Set();
    list.add(column.data_level);
    levels.set(column.definition_id, list);
  }
  for (const series of snapshot.series) {
    if (!series.id) continue;
    const list = levels.get(series.id) ?? new Set();
    list.add(series.data_scope_level);
    levels.set(series.id, list);
  }
  const pending = [...snapshot.definitions];
  while (pending.length) {
    const index = pending.findIndex(item => (item.calculation?.inputs ?? []).every(input => installed.has(input)));
    if (index < 0) throw new Error('Missing calculated-metric dependencies in the snapshot.');
    const [definition] = pending.splice(index, 1);
    const { id,key:metricKey,label,owner_scope:owner,unit,value_type:valueType,daily_aggregation_method:daily,calculation }=definition;
    const existing = await one(client,
      'select id,current_version_id from training_load.metric_definitions where id=$1', [id]);
    if (existing) {
      installed.set(id, existing.current_version_id);
      continue;
    }
    await client.query(`insert into training_load.metric_definitions(id,key,label,owner_scope,owner_club_id,state,created_by_user_id)
      values($1,$2,$3,$4,$5,'active',$6)`, [id, metricKey, label, owner, owner === 'club' ? club : null, actor]);
    for (const level of levels.get(id) ?? ['session']) {
      const scope = level === 'component' ? 'drill' : level;
      await client.query('insert into training_load.metric_definition_scope_capabilities values($1,$2) on conflict do nothing',[id,scope]);
    }
    const version = await one(client,`insert into training_load.metric_definition_versions
      (metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id,calculation)
      values($1,1,$2,$3,$4,$5,$6) returning id`,[id,unit,valueType,daily,actor,calculation]);
    await client.query('update training_load.metric_definitions set current_version_id=$2 where id=$1',[id,version.id]);
    installed.set(id, version.id);
  }
  return installed;
}

async function seedReport(client, snapshot, {actor, club, ownerScope='user', team=null, template=false, platform=false}) {
  const dashboard = await one(client,`select * from training_load.create_dashboard(
    'Daily Report – Borac',null,$1,$2,$3,$4,$5,$6,$7,$8,null)`,[
    ownerScope, ownerScope === 'user' ? actor : null, ownerScope === 'club' ? club : null,
    ownerScope === 'team' ? team : null, platform ? 'platform' : team ? 'team' : 'club', platform ? null : team ?? club, template, actor,
  ]);
  const w=snapshot.widget;
  const widget=await one(client,`insert into training_load.dashboard_widgets
    (dashboard_id,widget_type,title,widget_order,x,y,width,height,mobile_order,group_by,display_config)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,[
    dashboard.id,w.widget_type,w.title,w.widget_order,w.x,w.y,w.width,w.height,w.mobile_order,w.group_by,w.display_config,
  ]);
  for(const s of snapshot.series) {
    assert.equal(s.pinned,false,'Pinned production source is outside the isolated snapshot');
    await client.query(`insert into training_load.dashboard_widget_series
      (widget_id,series_order,metric_definition_id,built_in_series_key,template_metric_key_hints,resolution_status,axis,
       color,display_label,source_policy,data_scope_level,analytical_aggregation,aggregation_role_policy,coverage_policy,
       comparison_period,created_by_user_id)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,[
      widget.id,s.series_order,s.id,s.built_in_series_key,
      s.template_metric_key_hints == null ? null : JSON.stringify(s.template_metric_key_hints),
      s.resolution_status,s.axis,s.color,s.display_label,s.source_policy,s.data_scope_level,s.analytical_aggregation,
      s.aggregation_role_policy,s.coverage_policy,s.comparison_period,actor,
    ]);
  }
  if(w.presentation_config) await client.query(
    'update training_load.dashboard_widgets set presentation_config=$2 where id=$1',[widget.id,w.presentation_config]);
  return {dashboard,widget};
}

async function seedMatch(client, {club, team, actor, facts, versions, source='gpexe', method='api_import', derivedOnly=false,existingConnection=null}) {
  const connection=existingConnection??await one(client,`insert into training_load.metric_source_connections
    (source_system,owner_scope,owner_team_id) values($2,'team',$1) returning id`,[team,source]);
  const activity=await one(client,`insert into training.activities
    (activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,owner_scope,owner_team_id,origin,lifecycle_state,created_by_user_id)
    values($6,$1,$2,$3,'Europe/Sarajevo','team',$4,'manual','confirmed',$5) returning id,activity_type_key`,
    [matchName,matchDate,factDate,team,actor,(process.env.TRAINING_LOAD_CALENDAR_BROWSER_ARTIFACTS||process.env.CLUB_HOME_CALENDAR_BROWSER_ARTIFACTS||process.env.BORAC_SYSTEM_PREVIEW)?'match':'training_session']);
  const event=await one(client,`insert into training_load.metric_events
    (event_name,occurred_date,occurred_instant,scope_level,owner_scope,owner_team_id,source_connection_id,created_by_user_id)
    values($1,$2,$3,'session','team',$4,$5,$6) returning id`,[
    matchName,matchDate,factDate,team,connection.id,actor,
  ]);
  await client.query("insert into training.activity_metric_event_links(activity_id,metric_event_id,link_method,link_status) values($1,$2,'manual','confirmed')",[activity.id,event.id]);
  const people=new Map();
  for(const fact of facts) {
    if (!people.has(fact.p)) {
      const name=`Borac Replay ${fact.p}`;
      const athlete=await one(client,`insert into public.athletes
        (athlete_id,first_name,last_name,full_name,display_name)
        values(nextval('public.athlete_generated_id_seq')::text,$1,'Replay',$1,$1) returning id`,[name]);
      await client.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status,starts_at)
        values($1,$2,null,'club','active','2026-01-01'),($1,$2,$3,'team','active','2026-01-01')`,[athlete.id,club,team]);
      const participant=await one(client,`insert into training.activity_participants
        (activity_id,athlete_id,local_date,timezone_snapshot,participation_status)
        values($1,$2,$3,'Europe/Sarajevo','participated') returning id`,[activity.id,athlete.id,matchDate]);
      const eventParticipant=await one(client,`insert into training_load.metric_event_participants
        (event_id,athlete_id,athlete_timezone_snapshot) values($1,$2,'Europe/Sarajevo') returning id`,[event.id,athlete.id]);
      await client.query(`insert into training.activity_participant_metric_participant_links
        (activity_participant_id,metric_event_participant_id,link_method,link_status) values($1,$2,'manual','confirmed')`,
        [participant.id,eventParticipant.id]);
      const occasion=await one(client,`insert into training_load.metric_measurement_occasions(event_participant_id,entry_method)
        values($1,$2) returning id`,[eventParticipant.id,method]);
      people.set(fact.p,{athleteId:athlete.id,occasionId:occasion.id});
    }
    const person=people.get(fact.p);
    await client.query(`insert into training_load.metric_values
      (occasion_id,metric_definition_id,metric_definition_version_id,value_numeric,unit_at_capture,aggregation_role,coverage,is_derived,computed_by_ref)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[
      person.occasionId,fact.metric,versions.get(fact.metric),fact.value,fact.unit,
      derivedOnly?'derived_rollup':fact.role,'complete',derivedOnly,derivedOnly?{note:'Imported rollup for an ordinary metric'}:null,
    ]);
  }
  for(const {occasionId} of people.values()) {
    await writeCalculatedValues(client,{occasionId,level:'full',ownerTeamId:team});
  }
  return { activity, people, connection };
}


test('existing Borac report confirms the nine selected-activity GPS series for all 14 replay athletes', { skip: !fixtureDirectory }, async () => {
  const load = async name => JSON.parse((await readFile(new URL(name, pathToFileURL(resolve(fixtureDirectory) + sep)), 'utf8')).replace(/^\uFEFF/, ''));
  const snapshot = await load('borac-replay.json');
  snapshot.definitions.push(...await load('borac-input-definitions.json'), ...await load('borac-nested-definitions.json'));
  snapshot.facts.push(...await load('borac-input-facts.json'), ...await load('borac-nested-facts.json'));
  snapshot.series = await load('borac-all-series.json');
  const database = await createPagesDatabase({ through: process.env.BORAC_ATHLETE_REPORT || process.env.BORAC_SYSTEM_PREVIEW_ARTIFACTS ? '202701151250'
    : process.env.BORAC_LINKED_APPROVAL_ARTIFACTS || process.env.BORAC_SYSTEM_PREVIEW ? '202701151240' : '202701151238', label: 'borac_metric_review' });
  const client = database.client;
  let server;
  try {
    process.env.DASHBOARD_PAGES_ENABLED = 'true';
    process.env.DASHBOARD_REFERENCES_ENABLED = 'true';
    const migration = await one(client,"select checksum from public.schema_migrations where migration_name like '%202701151236%'");
    assert.match(migration.checksum,/^[a-f0-9]{64}$/);
    const functionAcl = await one(client,`select count(*)::integer as extra_grants
      from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid='training_load.publish_reference_system_values(uuid,uuid,uuid,uuid)'::regprocedure
        and a.grantee<>p.proowner`);
    assert.equal(functionAcl.extra_grants,0);
    const f = fixtures(client);
    const club = await f.club('Borac replay');
    const team = await f.team(club, 'First team');
    const actor = await f.user('boracMetricOwner');
    await f.grantClub(actor, club);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)", [actor, club]);
    const versions = await seedMetricDefinitions(client, snapshot, club, actor);
    const { dashboard, widget } = await seedReport(client, snapshot, { actor, club });
    const match = await seedMatch(client, { club, team, actor, facts: snapshot.facts.filter(fact => !fact.derived && versions.has(fact.metric)), versions });
    assert.equal(match.people.size, 14);
    await client.query('update training_load.dashboard_pages_activation set enabled=true where singleton');
    server = await startServer(database.url);
    const cookie = await server.cookieFor(actor);
    const path = dashboardApi + '/' + dashboard.id;
    const call = (path, method = 'GET', body) => server.api(cookie, path, { method, body });
    const must = async (status, ...args) => {
      const response = await call(...args);
      assert.equal(response.status, status, response.text);
      return response.body;
    };
    const filter = { dateFrom: matchDate, dateTo: matchDate, activityId: match.activity.id };
    async function measured(read) {
      const execute = pg.Client.prototype.query;
      let queries = 0;
      let proofQueries = 0;
      pg.Client.prototype.query = function (...args) {
        queries++;
        if (String(args[0]?.text ?? args[0]).includes('as sources,')) proofQueries++;
        return execute.apply(this, args);
      };
      try {
        const start = performance.now();
        const result = await read();
        return { result, queries, proofQueries, duration: performance.now() - start };
      } finally {
        pg.Client.prototype.query = execute;
      }
    }
    const beforeRun = await measured(() => must(200, path + '/query', 'POST', filter));
    assert.equal(beforeRun.proofQueries, 0);
    const before = beforeRun.result;
    const count = (answer, seriesId) => answer.widgets.find(result => result.widgetId === widget.id)
      .series.find(result => result.seriesId === seriesId)?.data?.current?.length ?? 0;
    const stored = (await client.query('select id,series_order,metric_definition_id from training_load.dashboard_widget_series where widget_id=$1 order by series_order', [widget.id])).rows;
    const distance = stored.find(row => snapshot.series.find(s => s.series_order === row.series_order)?.key === 'total_distance');
    const hmld = stored.find(row => snapshot.series.find(s => s.series_order === row.series_order)?.key === 'high_metabolic_load_distance');
    const duration = stored.find(row => snapshot.series.find(s => s.series_order === row.series_order)?.key === 'duration');
    const definition = key => snapshot.definitions.find(d => d.owner_scope === 'system' && d.key === key);
    const expected = new Map([
      [distance.id, definition('total_distance')],
      [hmld.id, definition('hmld_sum')],
      [duration.id, definition('duration')],
      ...['distance_per_minute', 'total_accelerations_decelerations', 'sprint_distance',
        'exp_distance', 'total_burst_brakes', 'maximal_running_speed'].map(key => [
        stored.find(row => row.metric_definition_id === definition(key).id).id, definition(key),
      ]),
    ]);
    assert.equal(count(before, duration.id), 14);
    assert.equal(count(before, distance.id), 0);
    assert.equal(count(before, hmld.id), 0);
    const read = await must(200, path + '/metric-review', 'POST', { previewMetrics: true });
    const review = read.metricReview;
    for (const [seriesId, metric] of expected) {
      const column = review.columns.find(item => item.seriesId === seriesId);
      assert.ok(column?.options.some(option => option.id === metric.id), JSON.stringify({ key: metric.key, column }));
    }
    const selections = review.columns.map(column => ({
      seriesId: column.seriesId,
      metricDefinitionId: expected.get(column.seriesId)?.id ?? null,
    }));
    await must(200, path + '/metric-review', 'POST', { metricConfirmation: { revision: review.revision, selections } });
    const samples = [];
    const queryCounts = [];
    const proofCounts = [];
    let after;
    for (let index = 0; index < 8; index++) {
      const sample = await measured(() => must(200, path + '/query', 'POST', filter));
      after = sample.result;
      samples.push(sample.duration);
      queryCounts.push(sample.queries);
      proofCounts.push(sample.proofQueries);
    }
    assert.ok(queryCounts.every(value => value === beforeRun.queries + 1));
    assert.ok(proofCounts.every(value => value === 1));
    for (const [seriesId, d] of expected) {
      assert.equal(count(after, seriesId), 14, d.key);
      const rows = after.widgets[0].series.find(s => s.seriesId === seriesId).data.current;
      const values = snapshot.facts.filter(fact => fact.metric === d.id);
      for (const [person, { athleteId }] of match.people) {
        assert.ok(Math.abs(rows.find(row => row.athleteId === athleteId).value - values.find(fact => fact.p === person).value) < 1e-6, d.key);
        assert.equal(rows.filter(row => row.athleteId === athleteId).length, 1, d.key);
      }
    }
    const platformActor=await f.user('boracPlatformSummary');
    await f.grantPlatform(platformActor);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')",[platformActor]);
    const platformReport=await seedReport(client,{
      ...snapshot,
      series:snapshot.series.map(s => {
        const bound=expected.get(stored.find(row=>row.series_order===s.series_order)?.id);
        return bound ? {...s,id:bound.id,aggregation_role_policy:bound.key==='hmld_sum'?'all_including_derived':s.aggregation_role_policy} : s;
      }),
    },{actor:platformActor,club,platform:true});
    await client.query("update training_load.dashboards set name='Daily report' where id=$1",[platformReport.dashboard.id]);
    const columns = [{ key: 'athlete', position: 0 }, { key: 'position', position: 1 }];
    const platformCookie = await server.cookieFor(platformActor);
    const platformWidgetPath = dashboardApi + '/' + platformReport.dashboard.id + '/widgets/' + platformReport.widget.id;
    const initialPlatformWidget = await one(client, 'select revision, display_config from training_load.dashboard_widgets where id=$1', [platformReport.widget.id]);
    const positionEnabled = await server.api(platformCookie, platformWidgetPath, { method: 'PATCH', body: {
      expectedWidgetRevision: initialPlatformWidget.revision,
      displayConfig: { ...initialPlatformWidget.display_config, tableColumns: columns, tablePresentation:{boracGameRadar:true,radarStyles:{team:{color:"#8b0514",lineStyle:"dotted"}}} },
    } });
    assert.equal(positionEnabled.status, 200, positionEnabled.text);
    const namedAthlete = [...match.people.values()][0].athleteId;
    const position = await one(client, "select id, name from public.sport_positions where owner_scope='system' and archived_at is null order by sort_order limit 1");
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.position_actor',$1||':'||pg_current_xact_id()::text,true)",[actor]);
      await client.query(`insert into public.athlete_positions
        (athlete_id,club_id,position_id,set_by_user_id,basis,request_key,request_hash)
        values($1,$2,$3,$4,'club_admin',gen_random_uuid(),repeat('a',64))`,[namedAthlete,club,position.id,actor]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    const platformPath=dashboardApi+'/'+platformReport.dashboard.id+'/query';
    const platformResult=await server.api(await server.cookieFor(platformActor),platformPath,{method:'POST',body:filter});
    assert.equal(platformResult.status,200,platformResult.text);
    assert.deepEqual(platformResult.body.athletePositions, { [namedAthlete]: position.name });
    const platformPage = await one(client, 'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home', [platformReport.dashboard.id]);
    const {revision:legacyRevision,display_config:legacyConfig}=await one(client,
      'select revision,display_config from training_load.dashboard_widgets where id=$1',[platformReport.widget.id]);
    assert.deepEqual(legacyConfig.tablePresentation.radarStyles,{team:{color:"#8b0514",lineStyle:"dotted"}});
    const pageWidgetPath=platformPath.replace('/query','/pages/'+platformPage.id+'/widgets/'+platformReport.widget.id);
    const styles={reference:{color:"#005079",lineStyle:"dashed"},team:{color:"#08766d",lineStyle:"solid"}};
    const pageDisplay={...legacyConfig,tablePresentation:{...legacyConfig.tablePresentation,radarStyles:styles}};
    const writeStyle=(displayConfig,expectedWidgetRevision=legacyRevision)=>server.api(platformCookie,pageWidgetPath,
      {method:'PATCH',body:{expectedWidgetRevision,displayConfig}});
    const invalidStyle=await writeStyle({...pageDisplay,tablePresentation:{...pageDisplay.tablePresentation,
      radarStyles:{...styles,otherClubId:{color:"#08766d",lineStyle:"solid"}}}});
    assert.equal(invalidStyle.status,400,invalidStyle.text);
    const savedStyle=await writeStyle(pageDisplay);
    assert.equal(savedStyle.status,200,savedStyle.text);
    const acceptedRevision=savedStyle.body.widgetRevision ?? savedStyle.body.widget?.widget_revision ?? savedStyle.body.widget;
    assert.equal(acceptedRevision,legacyRevision+1);
    const staleStyle=await writeStyle(legacyConfig);
    assert.equal(staleStyle.status,409,staleStyle.text);
    const storedStyle=await one(client,'select display_config from training_load.dashboard_widgets where id=$1',[platformReport.widget.id]);
    assert.deepEqual(storedStyle.display_config,pageDisplay);
    const axes=['total_distance','hmld_sum','total_accelerations_decelerations','sprint_distance',
      'exp_distance','total_burst_brakes','maximal_running_speed'];
    const radarMetrics = process.env.BORAC_ATHLETE_AXES ? [...expected.values()].filter(item=>item.key!=='distance_per_minute') : [...expected.values()].slice(0,3);
    let radarTableId;
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
      const {id: tableId} = await one(client, `insert into training_load.dashboard_reference_tables(club_id,name,created_by)
        values($1,'Game Reference – Borac',$2) returning id`, [club,actor]);
      radarTableId = tableId;
      const policy = Object.fromEntries(radarMetrics.map((metric,index) => [metric.id, {
        sharedZones: GAME_LOAD_ZONES, targets: [{name:'game_reference',when:{},baseline:100+index},
          {name:'game_reference',when:{positionId:position.id},baseline:150+index}],
      }]));
      const {id: versionId} = await one(client, `insert into training_load.dashboard_reference_versions(table_id,version,fixed_thresholds,created_by)
        values($1,1,$2,$3) returning id`, [tableId,policy,actor]);
      for (const [index,metric] of radarMetrics.entries()) {
        await client.query(`insert into training_load.dashboard_reference_columns(version_id,definition_id,unit,aggregation,data_level,sort_order)
          values($1,$2,$3,'sum','session',$4)`, [versionId,metric.id,metric.unit,index]);
      }
      const numericPosition=await one(client,"select id from public.sport_positions where owner_scope='system' and archived_at is null and id<>$1 order by sort_order limit 1",[position.id]);
      await client.query('insert into training_load.dashboard_reference_rows values($1,$2,0)',[versionId,numericPosition.id]);
      await client.query("insert into training_load.dashboard_reference_value_kinds values($1,'target','Target',0)",[versionId]);
      await client.query("insert into training_load.dashboard_reference_cells values($1,$2,$3,'target',99)",[versionId,numericPosition.id,radarMetrics[0].id]);
      await client.query('update training_load.dashboard_reference_versions set published=true,published_at=now() where id=$1',[versionId]);
      await client.query('update training_load.dashboard_reference_tables set published_version_id=$2 where id=$1',[tableId,versionId]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    const platformPageResult = await server.api(await server.cookieFor(platformActor),
      platformPath.replace('/query', '/pages/' + platformPage.id + '/query'), { method: 'POST', body: filter });
    assert.equal(platformPageResult.status, 200, platformPageResult.text);
    assert.deepEqual(platformPageResult.body.athletePositions, { [namedAthlete]: position.name });
    const plotted = platformPageResult.body.widgets[0].series.flatMap(series =>
      series.data?.current?.[0]?.fixedReference?.gameBaseline?.value ?? []);
    assert.deepEqual(plotted.sort((a,b)=>a-b), radarMetrics.map((_,i)=>100+i));
    const referenceApi='/api/training-load/reference-tables';
    const platformReference=(route,method='GET',body)=>server.api(platformCookie,referenceApi+route,{method,body});
    const sourceVersion=await one(client,'select published_version_id id from training_load.dashboard_reference_tables where id=$1',[radarTableId]);
    const legacy={id:'e2b0b01f-0b09-4c8c-bb8f-7db0d28c2a3c'};
    const anotherEmpty=randomUUID();
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.reference_assignment_writer',txid_current()::text,true)");
      await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
      const otherVersion=await one(client,`insert into training_load.dashboard_reference_versions(table_id,version,created_by,published,published_at)
        values($1,2,$2,true,now()) returning id`,[radarTableId,actor]);
      await client.query(`insert into training_load.dashboard_reference_system_templates(id,source_version_id,name,structure)
        values ($1,$2,'Original empty template','{}'),($3,$4,'Other empty template','{}')`,
        [legacy.id,sourceVersion.id,anotherEmpty,otherVersion.id]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    const options=await platformReference('/options');
    assert.equal(options.status,200,options.text);
    assert.ok(options.body.providers.some(provider=>provider.id==='gpexe'));
    assert.ok(options.body.sourceReferences.some(reference=>reference.id===sourceVersion.id));
    const emptyTemplates=await platformReference('/system-templates');
    assert.deepEqual(emptyTemplates.body.withdrawable.map(item=>item.id),[legacy.id]);
    assert.equal((await platformReference('/system-templates/'+anotherEmpty+'/withdraw-empty','POST',{requestId:randomUUID()})).status,404);
    await assert.rejects(client.query(
      "select training_load.mutate_system_reference_catalog($1,$2,$3,$4,null,'withdrawEmpty','{}'::jsonb)",
      [platformActor,randomUUID(),'a'.repeat(64),anotherEmpty]),error=>error.code==='42501');
    assert.equal((await one(client,'select withdrawn_at from training_load.dashboard_reference_system_templates where id=$1',[anotherEmpty])).withdrawn_at,null);
    const withdrawBody={requestId:randomUUID()};
    const withdrawal=await platformReference('/system-templates/'+legacy.id+'/withdraw-empty','POST',withdrawBody);
    assert.equal(withdrawal.status,200,withdrawal.text);
    assert.deepEqual((await platformReference('/system-templates/'+legacy.id+'/withdraw-empty','POST',withdrawBody)).body,withdrawal.body);
    assert.ok((await one(client,'select withdrawn_at from training_load.dashboard_reference_system_templates where id=$1',[legacy.id])).withdrawn_at);
    assert.equal((await one(client,'select published_version_id from training_load.dashboard_reference_tables where id=$1',[radarTableId])).published_version_id,sourceVersion.id);
    const createBody={requestId:randomUUID(),name:'Football match reference',sourceSystem:'gpexe',seedVersionId:sourceVersion.id};
    assert.equal((await call(referenceApi,'POST',createBody)).status,400,'club cannot access platform create contract');
    assert.equal((await call(referenceApi+'/system-templates/'+legacy.id+'/withdraw-empty','POST',{requestId:randomUUID()})).status,404);
    const native=await platformReference('','POST',createBody);
    assert.equal(native.status,201,native.text);
    assert.deepEqual((await platformReference('','POST',createBody)).body,native.body);
    assert.equal((await call(referenceApi+'/'+native.body.id)).status,404);
    const nativeDetail=await platformReference('/'+native.body.id);
    assert.equal(nativeDetail.status,200,nativeDetail.text);
    assert.equal(nativeDetail.body.table.sourceSystem,'gpexe');
    assert.equal(nativeDetail.body.rows.some(row=>row.position_id===position.id),false);
    assert.equal(nativeDetail.body.fixedThresholds[radarMetrics[0].id].targets.find(rule=>rule.when.positionId===position.id).baseline,150);
    assert.equal(nativeDetail.body.cells[0].value,99);
    const publishBody={requestId:randomUUID(),expectedRevision:native.body.revision};
    const publishedReference=await platformReference('/'+native.body.id+'/publish','POST',publishBody);
    assert.equal(publishedReference.status,200,publishedReference.text);
    assert.deepEqual((await platformReference('/'+native.body.id+'/publish','POST',publishBody)).body,publishedReference.body);
    const systemReference={id:publishedReference.body.publishedVersionId};
    if(process.env.BORAC_ATHLETE_REPORT) {
      const base='/api/training-load/athlete-reports';
      const athleteId=[...match.people.values()][0].athleteId;
      const account=await f.user('Report athlete');
      await client.query('update public.athletes set user_id=$1 where id=$2',[account,athleteId]);
      const athleteCookie=await server.cookieFor(account);
      const self=async()=>await server.api(athleteCookie,base+'/self');
      const today=new Date().toISOString().slice(0,10);
      const weekPath=base+'/self/gps?'+new URLSearchParams({from:'2026-11-30',to:matchDate,today});
      const gps=()=>server.api(athleteCookie,weekPath);
      const recording={day:matchDate,activityId:match.activity.id,reportId:null,activityTypeKey:match.activity.activity_type_key};
      assert.deepEqual((await gps()).body,{activities:[recording]});
      assert.deepEqual((await server.api(platformCookie,weekPath)).body,{activities:[]});
      assert.equal((await server.api(athleteCookie,weekPath.replace('2026-11-30','2026-11-29'))).status,400);
      assert.equal((await server.api(athleteCookie,weekPath.replace(matchDate,'2026-11-28'))).status,400);
      assert.equal((await server.api(athleteCookie,weekPath.replace(matchDate,'2026-11-31'))).status,400);
      const systemPath=base+'/system-template';
      const system=async(action,revision,hiddenMetricIds)=>server.api(platformCookie,systemPath,{method:'PUT',
        body:{action,revision,referenceId:systemReference.id,hiddenMetricIds}});
      const previewPath=base+'/club-preview?'+new URLSearchParams({teamId:team,athleteId,
        referenceId:systemReference.id,referenceKind:'system',day:matchDate,today,activityId:match.activity.id});
      assert.equal((await call(systemPath)).status,404);
      const draft=await system('save',0);
      assert.equal(draft.status,200,draft.text);
      assert.equal(draft.body.settings.publishedReferenceId,null);
      assert.equal((await call(previewPath)).status,404);
      const published=await system('publish',draft.body.settings.revision);
      assert.equal(published.status,200,published.text);
      assert.equal(published.body.settings.publishedReferenceId,systemReference.id);
      assert.equal((await system('save',0)).status,409);
      const clubPreview=await call(previewPath);
      assert.equal(clubPreview.status,200,clubPreview.text);
      assert.ok(clubPreview.body.matches[0].metrics.total_distance.value>0);
      assert.ok(clubPreview.body.matches[0].metrics.total_distance.comparison?.zone?.tone,clubPreview.text);
      assert.ok(clubPreview.body.columns.some(column=>column.key==='total_distance'));
      assert.deepEqual(clubPreview.body.columns.map(c=>c.key).sort(),['duration','maximal_running_speed','sprint_distance','total_distance']);
      const distance=(await server.api(platformCookie,systemPath)).body.metricColumns.find(column=>column.key==='total_distance');
      assert.equal((await system('save',published.body.settings.revision,[randomUUID()])).status,400);
      const hideDraft=await system('save',published.body.settings.revision,[distance.metricId.toUpperCase()]);
      assert.equal(hideDraft.status,200,hideDraft.text);
      assert.deepEqual(hideDraft.body.settings.draftHiddenMetricIds,[distance.metricId]);
      assert.deepEqual(hideDraft.body.settings.publishedHiddenMetricIds,[]);
      assert.ok((await call(previewPath)).body.columns.some(column=>column.key==='total_distance'));
      const hidePublished=await system('publish',hideDraft.body.settings.revision,[distance.metricId]);
      assert.equal(hidePublished.status,200,hidePublished.text);
      const hidden=await call(previewPath);
      assert.ok(!hidden.body.columns.some(column=>column.key==='total_distance'));
      assert.equal(hidden.body.matches[0].metrics.total_distance,undefined);
      const restored=await system('publish',hidePublished.body.settings.revision,[]);
      assert.equal(restored.status,200,restored.text);
      assert.equal((await server.api(athleteCookie,previewPath)).status,404);
      assert.deepEqual((await self()).body.reports,[]);
      await client.query("delete from public.athlete_memberships where athlete_id=$1 and team_id=$2",[athleteId,team]);
      const assignment=await call(base+'/assignments?teamId='+team);
      assert.equal(assignment.status,200,assignment.text);
      assert.equal(assignment.body.canPreview,true);
      assert.equal(assignment.body.canIncludeTeamAverage,true);
      assert.equal(assignment.body.publishedReferenceId,systemReference.id);
      assert.ok(assignment.body.references.some(item=>item.id===systemReference.id));
      const currentAssignments=async()=> (await call(base+'/assignments?teamId='+team)).body;
      const write=async(body)=>call(base+'/assignments','PUT',{
        teamId:team,version:body.version??(await currentAssignments()).version,...body});
      const set=await write({action:'assign',reference:{id:systemReference.id,kind:'system'}});
      assert.equal(set.status,200,set.text);
      assert.deepEqual((await self()).body.reports,[]);
      await client.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status,starts_at)
        values($1,$2,$3,'team','active','2026-01-01')`,[athleteId,club,team]);
      const inherited=(await self()).body.reports[0];
      assert.equal(inherited.direct,false);
      assert.deepEqual((await gps()).body,{activities:[{...recording,reportId:inherited.id}]});
      const otherAthlete=[...match.people.values()][1];
      const withPart=async (people,name,order)=>{
        const component=await one(client,`insert into training.activity_components
          (activity_id,component_type_key,name_snapshot,sort_order,origin)
          select $1,key,$2,$3,'manual' from training.component_types order by key limit 1 returning id`,[match.activity.id,name,order]);
        const segment=await one(client,`insert into training_load.metric_event_segments(event_id,label,segment_order)
          select metric_event_id,$2,$3 from training.activity_metric_event_links where activity_id=$1 returning id`,
        [match.activity.id,name,order]);
        await client.query(`insert into training.activity_component_metric_segment_links
          (activity_component_id,metric_event_segment_id,link_method,link_status) values($1,$2,'manual','confirmed')`,[component.id,segment.id]);
        const {rows:inputs}=await client.query(`select distinct metric_definition_id id from training_load.metric_values
          where occasion_id=any($1::uuid[]) and value_numeric is not null and not is_derived`,[[...match.people.values()].map(row=>row.occasionId)]);
        const metricIds=inputs.map(metric=>metric.id);
        await client.query("insert into training_load.metric_definition_scope_capabilities select id,'component' from unnest($1::uuid[]) id on conflict do nothing",[metricIds]);
        await client.query(`with target as (
          insert into training_load.metric_measurement_occasions(event_participant_id,segment_id,entry_method)
          select event_participant_id,$2,entry_method from training_load.metric_measurement_occasions where id=any($1::uuid[]) returning id,event_participant_id
        )
        insert into training_load.metric_values(occasion_id,metric_definition_id,metric_definition_version_id,value_numeric,unit_at_capture,aggregation_role,coverage)
        select target.id,v.metric_definition_id,v.metric_definition_version_id,v.value_numeric/2,v.unit_at_capture,v.aggregation_role,v.coverage
        from target join training_load.metric_measurement_occasions original on original.event_participant_id=target.event_participant_id
          and original.id=any($1::uuid[])
        join training_load.metric_values v on v.occasion_id=original.id and v.metric_definition_id=any($3::uuid[])`,
        [people.map(person=>person.occasionId),segment.id,metricIds]);
        const sumIds=snapshot.definitions.filter(metric=>metric.owner_scope==='system'&&metric.calculation?.kind==='sum').map(metric=>metric.id);
        await client.query("insert into training_load.metric_definition_scope_capabilities select id,'component' from unnest($1::uuid[]) id on conflict do nothing",[sumIds]);
        const {rows:occasions}=await client.query("select id from training_load.metric_measurement_occasions where segment_id=$1",[segment.id]);
        for(const {id} of occasions)await writeCalculatedValues(client,{occasionId:id,level:'drill',ownerTeamId:team,kinds:['sum']});
      };
      await withPart([...match.people.values()].slice(0,5),'I pol',10);
      await withPart([otherAthlete],'Teammate only',11);
      await withPart([...match.people.values()].slice(0,2),'Small group',12);
      await withPart([...match.people.values()].slice(0,6),'II pol',13);
      const reportPath=base+'/self/'+inherited.id+'?'+new URLSearchParams({day:matchDate,today,activityId:match.activity.id});
      const report=await server.api(athleteCookie,reportPath);
      assert.equal(report.status,200,report.text);
      assert.equal(report.body.matches.length,1);
      assert.equal(report.body.daily.length,7);
      assert.equal(report.body.matches[0].id,match.activity.id);
      assert.ok(report.body.matches[0].metrics.total_distance?.value>0);
      assert.equal(report.body.matches[0].metrics.total_distance.comparison?.source,'fixed');
      const distanceIndex=radarMetrics.findIndex(item=>item.key==='total_distance');
      assert.ok(distanceIndex>=0);
      const checkPosition=body=>{
        const target=body.matches[0].metrics.total_distance.comparison;
        assert.equal(target.baseline,150+distanceIndex);
        assert.equal(target.byPosition,true);
        assert.ok(target.zone?.tone);
        assert.equal(JSON.stringify(body).includes(position.id),false);
        const onMatchDay=body.daily.find(row=>row.date===matchDate);
        if(onMatchDay)assert.deepEqual(onMatchDay.metrics.total_distance.comparison,target);
      };
      checkPosition(report.body);
      assert.equal(report.body.daily[0].date,matchDate);
      assert.equal(report.body.daily[0].id,match.activity.id);
      assert.equal(report.body.daily.at(-1).date,new Date(Date.parse(matchDate)-6*86400000).toISOString().slice(0,10));
      assert.equal(clubPreview.body.daily[0].date,today);
      checkPosition(clubPreview.body);
      const clubVersion=await call(previewPath.replace(systemReference.id,sourceVersion.id).replace('referenceKind=system','referenceKind=club'));
      assert.equal(clubVersion.status,200,clubVersion.text);
      checkPosition(clubVersion.body);
      assert.deepEqual(report.body.parts.map(part=>part.name),['I pol','Small group','II pol']);
      assert.equal(report.body.parts[0].metrics.total_distance.unit,'m/min');
      assert.equal(report.body.parts[0].metrics.accelerations,undefined);
      assert.equal(report.body.matches[0].metrics.total_accelerations_decelerations,undefined);
      assert.equal(report.body.parts[0].metrics.total_distance.teamAverage,undefined);
      const shareAverage=await write({action:'assign',includeTeamAverage:true,reference:{id:systemReference.id,kind:'system'}});
      assert.equal(shareAverage.status,200,shareAverage.text);
      const shared=await server.api(athleteCookie,reportPath);
      assert.equal(shared.status,200,shared.text);
      assert.equal(shared.body.teamAverageEnabled,true);
      assert.deepEqual(shared.body.parts.map(part=>part.name),['I pol','Small group','II pol']);
      assert.ok(shared.body.parts[0].metrics.total_distance.teamAverage?.baseline>0,shared.text);
      assert.equal(shared.body.parts[0].metrics.accelerations,undefined);
      assert.deepEqual(Object.keys(shared.body.parts[0].metrics.total_distance.teamAverage).sort(),['baseline','percent']);
      assert.equal(shared.body.parts[1].metrics.total_distance.teamAverage,undefined);
      assert.equal(Object.hasOwn(report.body.matches[0],'athleteId'),false);
      const sampleWidget={id:'daily',kind:'daily',page:'overview',width:12,height:420,title:'By day',
        metricIds:[distance.metricId],labels:{[distance.metricId]:'Distance'},summaries:['avg'],
        comparison:'reference',radarStyles:{},tablePresentation:{names:true,units:true,icons:true,info:true,
          zones:true,freezeColumns:1,freezeHeader:true,widgetHidden:false}};
      // A named platform draft is private even from other platform accounts. Saving
      // the draft never changes the legacy club offer or its active assignments.
      const draftsPath=base+'/system-drafts';
      const beforeSystem=(await server.api(platformCookie,systemPath)).body.settings;
      const secondAdmin=await f.user('Other platform draft author');
      await f.grantPlatform(secondAdmin);
      await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')",[secondAdmin]);
      const secondCookie=await server.cookieFor(secondAdmin);
      const createBody={name:'My week',description:'Personal view',revision:0,referenceId:systemReference.id,widgets:[sampleWidget]};
      const createDraft=(body,actor=platformCookie)=>server.api(actor,draftsPath,{method:'POST',body});
      assert.equal((await createDraft({...createBody,action:'publish'})).status,400);
      assert.equal((await createDraft({...createBody,ownerId:secondAdmin})).status,400);
      assert.equal((await createDraft({...createBody,referenceId:randomUUID()})).status,404);
      assert.equal((await createDraft({...createBody,widgets:[{...sampleWidget,teamId:team}]})).status,400);
      const created=await createDraft(createBody);
      assert.equal(created.status,201,created.text);
      const draftUrl=draftsPath+'/'+created.body.settings.id;
      assert.equal((await createDraft({...createBody,name:'  MY WEEK '})).status,409);
      const blank=await createDraft({...createBody,name:'Blank',widgets:[]});
      assert.equal(blank.status,201,blank.text);
      assert.deepEqual(blank.body.settings.draftWidgets,[]);
      const myList=(await server.api(platformCookie,draftsPath)).body.drafts;
      assert.equal(myList.length,2);
      assert.ok(myList.every(row=>!row.widgets&&!row.owner_id));
      assert.deepEqual((await server.api(secondCookie,draftsPath)).body.drafts,[]);
      for(const actor of [athleteCookie,secondCookie]){
        assert.equal((await server.api(actor,draftUrl)).status,404);
        assert.equal((await server.api(actor,draftUrl,{method:'PUT',body:{...createBody,revision:1}})).status,404);
      }
      assert.equal((await call(draftsPath)).status,404);
      assert.equal((await call(draftUrl)).status,404);
      assert.equal((await call(draftsPath,'POST',createBody)).status,404);
      assert.equal((await createDraft(createBody,athleteCookie)).status,404);
      const updateDraft=body=>server.api(platformCookie,draftUrl,{method:'PUT',body:{...createBody,revision:1,...body}});
      assert.equal((await updateDraft({action:'publish'})).status,400);
      assert.equal((await updateDraft({widgets:[{...sampleWidget,metricIds:[randomUUID()]}]})).status,400);
      const concurrent=await Promise.all([updateDraft({name:'Week A'}),updateDraft({name:'Week B'})]);
      assert.deepEqual(concurrent.map(row=>row.status).sort(),[200,409]);
      const reopenedDraft=(await server.api(platformCookie,draftUrl)).body.settings;
      assert.equal(reopenedDraft.revision,2);
      assert.deepEqual(reopenedDraft.draftWidgets,[sampleWidget]);
      assert.equal(reopenedDraft.name,concurrent.find(row=>row.status===200).body.settings.name);
      assert.deepEqual((await server.api(platformCookie,draftsPath+'/'+blank.body.settings.id)).body.settings,blank.body.settings);
      assert.deepEqual((await server.api(platformCookie,systemPath)).body.settings,beforeSystem);
      assert.deepEqual((await self()).body.reports[0],inherited);
      const acl=await one(client,`select relrowsecurity as rls,not exists (
        select 1 from pg_roles r where r.rolname in ('anon','authenticated','authenticator','service_role')
        and has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) as private
        from pg_class c where c.oid='training_load.athlete_dashboard_drafts'::regclass`);
      assert.ok(acl.rls&&acl.private);

      const edit=(revision,widgets,action='save',actor=platformCookie)=>server.api(actor,systemPath,{method:'PUT',
        body:{action,revision,referenceId:systemReference.id,widgets}});
      const rev=restored.body.settings.revision;
      for (const change of [{width:2},{width:13},{width:4.5},{height:'6'},{height:13},{height:2},{height:500}]) {
        assert.equal((await edit(rev,[{...sampleWidget,...change}])).status,400);
      }
      assert.equal((await edit(rev,[sampleWidget],'save',athleteCookie)).status,404);
      assert.equal((await edit(rev,[{...sampleWidget,teamId:team}])).status,400);
      assert.equal((await edit(rev,[{...sampleWidget,metricIds:[randomUUID()]}])).status,400);
      assert.equal((await edit(rev,[{...sampleWidget,kind:'radar'}])).status,400);
      const savedEditor=await edit(rev,[sampleWidget]);
      assert.equal(savedEditor.status,200,savedEditor.text);
      assert.equal((await edit(rev,[sampleWidget])).status,409);
      const reopened=(await server.api(platformCookie,systemPath)).body;
      assert.deepEqual(reopened.settings.draftWidgets,[sampleWidget]);
      assert.equal(reopened.settings.publishedWidgets,null);
      assert.ok(reopened.targets[systemReference.id][distance.metricId].baseline>0);
      assert.equal((await server.api(athleteCookie,reportPath)).body.widgets,undefined);
      assert.equal((await call(previewPath)).body.widgets,undefined);
      const publishLayout=await edit(rev+1,[sampleWidget],'publish');
      assert.equal(publishLayout.status,200,publishLayout.text);
      assert.deepEqual((await call(previewPath)).body.widgets,[sampleWidget]);
      const afterLayout=(await server.api(athleteCookie,reportPath)).body;
      assert.deepEqual(afterLayout.widgets,[sampleWidget]);
      assert.deepEqual(afterLayout.columns.map(col=>col.metricId),[distance.metricId]);
      assert.deepEqual(Object.keys(afterLayout.parts[0].metrics),[]);
      assert.equal((await edit(rev+2,[{...sampleWidget,title:'Draft only'}])).status,200);
      assert.deepEqual((await server.api(athleteCookie,reportPath)).body.widgets,[sampleWidget]);
      const allMetrics={...sampleWidget,width:7,height:9,metricIds:null,labels:{},tablePresentation:{...sampleWidget.tablePresentation,zoneChips:false}};
      assert.equal((await edit(rev+3,[{...allMetrics,tablePresentation:{...allMetrics.tablePresentation,zoneChips:1}}])).status,400);
      const allWidgets=[allMetrics,{...allMetrics,id:'matches',page:'matches',kind:'matches'},
        {...allMetrics,width:5,height:8,id:'component',kind:'radar',metricIds:axes.map(key=>definition(key).id),comparison:'team'}];
      assert.equal((await edit(rev+3,allWidgets,'publish')).status,200);
      const expanded=await server.api(athleteCookie,reportPath);
      assert.equal(expanded.status,200,expanded.text);
      // The player's first visit uses only the day. A calendar shortcut also
      // specifies the recording, but must load the same private report.
      const onDay=day=>server.api(athleteCookie,base+'/self/'+inherited.id+'?'+new URLSearchParams({day,today}));
      const automatic=await onDay(matchDate);
      assert.equal(automatic.status,200,automatic.text);
      assert.deepEqual(automatic.body,expanded.body);
      const restDay=await onDay('2026-12-05');
      assert.equal(restDay.status,200,restDay.text);
      assert.deepEqual(restDay.body.parts,[]);
      assert.deepEqual(restDay.body.matches,expanded.body.matches);
      assert.equal(restDay.body.selectedActivityId,null);
      assert.ok(restDay.body.daily.every(row=>row.date<matchDate));
      const ago=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
      const boundary=await onDay(ago(180));
      assert.equal(boundary.status,200,boundary.text);
      assert.deepEqual(boundary.body.daily.map(row=>row.date),[ago(180)]);
      assert.equal((await onDay(ago(181))).status,400);
      assert.equal((await onDay(today)).body.daily[0].date,today);
      assert.equal(expanded.body.widgets[0].tablePresentation.zoneChips,false);
      assert.ok(expanded.body.parts[0].metrics.total_distance.teamAverage?.baseline>0);
      for(const part of expanded.body.parts.filter(item=>item.name.endsWith(' pol'))){
        assert.deepEqual(Object.keys(part.metrics).sort(),[...axes].sort());
        for(const key of axes){
          const metric=part.metrics[key];
          assert.equal(metric.metricId,definition(key).id);
          if(process.env.BORAC_ATHLETE_AXES)assert.ok(metric.gameComparison?.baseline>0,key+' game reference');
          assert.ok(metric.teamAverage?.baseline>0,key+' team average');
          assert.ok(Number.isFinite(metric.teamAverage.percent));
          assert.equal(metric.unit,key==='maximal_running_speed'?'km/h':definition(key).unit+'/min');
        }
      }
      const measured=expanded.body.matches[0].metrics;
      checkPosition(expanded.body);
      for(const part of expanded.body.parts) {
        const axis=part.metrics.total_distance.gameComparison;
        assert.equal(axis.byPosition,undefined);
        assert.equal(axis.baseline,(100+distanceIndex)/(radarMetrics.some(x=>x.key==='duration')?
          100+radarMetrics.findIndex(x=>x.key==='duration'):97));
      }
      assert.ok(measured.total_accelerations_decelerations?.value>0,Object.keys(measured).join(', '));
      assert.ok(measured.distance_per_minute?.value>0,Object.keys(measured).join(', '));
      const speedColumn=expanded.body.columns.find(col=>col.key==='distance_per_minute');
      assert.ok(Math.abs(speedColumn.rateMeans.daily-measured.total_distance.value/measured.duration.value)<0.00001);
      assert.equal(restDay.body.columns.find(col=>col.key==='distance_per_minute').rateMeans.daily,null);
      assert.ok(Math.abs(speedColumn.rateMeans.matches-measured.total_distance.value/measured.duration.value)<0.00001);
      let nextRevision=rev+4;
      for(const metricIds of [allWidgets[2].metricIds,null]){
        const restricted=await server.api(platformCookie,systemPath,{method:'PUT',body:{action:'publish',
          revision:nextRevision++,referenceId:systemReference.id,widgets:[allMetrics,{...allWidgets[2],metricIds}],hiddenMetricIds:[distance.metricId]}});
        assert.equal(restricted.status,200,restricted.text);
        for(const response of [await server.api(athleteCookie,reportPath),await call(previewPath+'&teamAverage=true')]){
          assert.equal(response.status,200,response.text);
          assert.ok(response.body.parts[0].metrics.sprint_distance);
          assert.equal(response.body.parts[0].metrics.total_distance,undefined);
          assert.ok(!JSON.stringify(response.body).includes(distance.metricId));
        }
      }
      const wrong=await server.api(athleteCookie,reportPath.replace(match.activity.id,randomUUID()));
      assert.equal(wrong.status,404,wrong.text);
      const revoked=await write({action:'exclude',athleteIds:[athleteId]});
      assert.equal(revoked.status,200,revoked.text);
      assert.deepEqual((await self()).body.reports,[]);
      assert.deepEqual((await gps()).body,{activities:[recording]});
      assert.equal((await server.api(athleteCookie,reportPath)).status,404);
      assert.equal((await write({action:'restore',athleteIds:[athleteId]})).status,200);
      assert.equal((await self()).body.reports[0].id,inherited.id);
      const explicit=await write({action:'assign',athleteIds:[athleteId],reference:{id:systemReference.id,kind:'system'}});
      assert.equal(explicit.status,200,explicit.text);
      // Existing GPS links retain the team's comparison. New links prefer
      // the direct assignment without silently overriding a different one.
      const legacyReports=(await self()).body.reports;
      assert.equal(legacyReports.length,2);
      const [personal,teamReport]=legacyReports;
      assert.equal(personal.direct,true);
      assert.deepEqual(teamReport,inherited);
      const gpsId=(await gps()).body.activities[0].reportId;
      assert.equal(gpsId,personal.id);
      for(const [id,average] of [[inherited.id,true],[gpsId,false]]){
        const detail=await server.api(athleteCookie,reportPath.replace(inherited.id,id));
        assert.equal(detail.status,200,detail.text);
        assert.equal(detail.body.selectedActivityId,match.activity.id);
        assert.equal(detail.body.teamAverageEnabled,average);
      }
      assert.equal((await write({action:'assign',athleteIds:[athleteId],includeTeamAverage:true,
        reference:{id:systemReference.id,kind:'system'}})).status,200);
      assert.deepEqual((await self()).body.reports,[personal]);
      assert.equal((await write({action:'assign',athleteIds:[athleteId],includeTeamAverage:true,
        reference:{id:sourceVersion.id,kind:'club'}})).status,200);
      assert.deepEqual((await self()).body.reports,[personal,inherited]);
      assert.equal((await write({action:'remove'})).status,200);
      assert.equal((await self()).body.reports[0].direct,true);
      assert.equal((await write({action:'remove',athleteIds:[athleteId]})).status,200);
      // Each dashboard has independent grants. Exercise the same real routes
      // as the editor, calendar and player, including publication boundaries.
      {
        const guard=await one(client,`select count(*)::int as protected from pg_class c
          where c.oid in ('training_load.athlete_report_layouts'::regclass,'training_load.athlete_layout_assignments'::regclass,
            'training_load.athlete_dashboard_access'::regclass)
          and (c.relrowsecurity or (c.relkind='v' and 'security_invoker=true'=any(c.reloptions)))
          and not exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','authenticator','service_role')
            and has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))`);
        assert.equal(guard.protected,3);
        const get=currentAssignments;
        const reference={kind:'system',id:systemReference.id};
        const access=async(action,reportKey,extra={})=>write({action,reportKey,
          ...(['add','assign','replace'].includes(action)?{reference}:{}),...extra});
        const publish=(actor,revision)=>server.api(actor,draftUrl+'/publish',{method:'POST',body:{revision}});
        assert.equal((await publish(secondCookie,2)).status,404);
        assert.equal((await publish(platformCookie,1)).status,409);
        const libraryPublished=await publish(platformCookie,2);
        assert.equal(libraryPublished.status,200,libraryPublished.text);
        const second=libraryPublished.body.publication.id;
        const main='my_training_load';
        assert.equal((await get()).dashboards.length,2);
        assert.deepEqual((await self()).body.reports,[]);
        const clubApi=base+'/club-layouts';
        const seed=await call(clubApi+'?teamId='+team+'&copy='+second);
        assert.equal(seed.status,200,seed.text);
        assert.deepEqual(seed.body.settings.draftWidgets,[sampleWidget]);
        const clubInput={...createBody,teamId:team,name:'Independent club report',action:'save'};
        assert.equal((await server.api(athleteCookie,clubApi,{method:'PUT',body:clubInput})).status,404);
        assert.equal((await call(clubApi,'PUT',{...clubInput,teamId:randomUUID()})).status,404);
        const createdClub=await call(clubApi,'PUT',clubInput);
        assert.equal(createdClub.status,200,createdClub.text);
        const third=createdClub.body.settings.id;
        assert.equal((await access('add',third)).status,404);
        assert.equal((await call(previewPath+'&reportKey='+third)).status,404);
        const edited={...clubInput,id:third,revision:1,action:'publish',widgets:[{...sampleWidget,title:'Club only'}]};
        assert.equal((await call(clubApi,'PUT',edited)).status,200);
        assert.equal((await call(clubApi,'PUT',edited)).status,409);
        assert.equal((await call(clubApi+'?teamId='+team+'&id='+second)).status,404);
        const outsideClub=await f.club('Outside the report club');
        const outsideTeam=await f.team(outsideClub,'First team');
        const outsideActor=await f.user('Other dashboard manager');
        await f.grantClub(outsideActor,outsideClub);
        await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)",[outsideActor,outsideClub]);
        const outsideCookie=await server.cookieFor(outsideActor);
        const outside=(path,body)=>server.api(outsideCookie,path,body?{method:'PUT',body}:{method:'GET'});
        const otherLibrary=await outside(base+'/assignments?teamId='+outsideTeam);
        assert.equal(otherLibrary.status,200);
        assert.ok(otherLibrary.body.dashboards.some(d=>d.key===second));
        assert.ok(!otherLibrary.body.dashboards.some(d=>d.key===third));
        for(const key of [third,randomUUID()]){
          assert.equal((await outside(clubApi+'?teamId='+outsideTeam+'&id='+key)).status,404);
          assert.equal((await outside(clubApi+'?teamId='+outsideTeam+'&copy='+key)).status,404);
          assert.equal((await outside(clubApi,{...edited,id:key,teamId:outsideTeam})).status,404);
          assert.equal((await outside(base+'/assignments',{action:'add',teamId:outsideTeam,reference,
            reportKey:key,version:otherLibrary.body.version})).status,404);
        }
        assert.equal((await call(previewPath+'&reportKey='+third)).body.widgets[0].title,'Club only');
        assert.equal((await access('add',main)).status,200);
        const previous=(await get()).version;
        assert.equal((await access('add',second)).status,200);
        assert.equal((await access('add',third,{version:previous})).status,409);
        assert.equal((await access('add',second)).status,409);
        const all=async()=> (await self()).body.reports;
        const names=async()=> (await all()).map(r=>r.name).sort();
        assert.deepEqual(await names(),[inherited.name,reopenedDraft.name].sort());
        const directPath=id=>base+'/self/'+id+'?'+new URLSearchParams({day:matchDate,today,activityId:match.activity.id});
        const secondPath=directPath((await all()).find(r=>r.name===reopenedDraft.name).id);
        assert.equal((await server.api(athleteCookie,secondPath)).body.widgets[0].title,'By day');
        assert.equal((await server.api(athleteCookie,secondPath)).body.name,reopenedDraft.name);
        assert.equal((await call(previewPath+'&reportKey='+third)).body.name,clubInput.name);
        const sub={athleteIds:[athleteId]};
        assert.equal((await access('assign',second,{includeTeamAverage:true})).status,200);
        assert.equal((await access('assign',second,{...sub,includeTeamAverage:false})).status,200);
        assert.equal((await all()).length,2);
        assert.equal((await server.api(athleteCookie,secondPath)).status,404);
        assert.equal((await access('remove',second,sub)).status,200);
        assert.equal((await server.api(athleteCookie,secondPath)).status,200);
        assert.equal((await access('replace',third,{...sub,replaceKey:second})).status,200);
        assert.deepEqual(await names(),[inherited.name,clubInput.name].sort());
        assert.equal((await server.api(athleteCookie,secondPath)).status,404);
        assert.equal((await all()).find(r=>r.name===clubInput.name).kind,'club');
        assert.equal((await all()).find(r=>r.name===inherited.name).kind,'system');
        const personalPath=directPath((await all()).find(r=>r.name===clubInput.name).id);
        assert.equal((await server.api(athleteCookie,personalPath)).body.widgets[0].title,'Club only');
        assert.equal((await access('exclude',main,sub)).status,200);
        assert.deepEqual(await names(),[clubInput.name]);
        assert.equal((await access('remove',third,sub)).status,200);
        assert.equal((await access('restore',second,sub)).status,200);
        assert.deepEqual(await names(),[reopenedDraft.name]);
        assert.equal((await access('replace',third,{replaceKey:main})).status,200);
        // An old tab opened before the release cannot silently restore the old
        // team report or change a player's exceptions after replacement.
        const afterReplacement=await get();
        const colleague=await f.user('Other admin of this club');
        await f.grantClub(colleague,club);
        await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)",[colleague,club]);
        const colleagueCookie=await server.cookieFor(colleague);
        const parallel=await server.api(colleagueCookie,base+'/assignments?teamId='+team);
        assert.equal(parallel.status,200);
        assert.deepEqual(parallel.body.assignments,afterReplacement.assignments);
        assert.notEqual(parallel.body.version,afterReplacement.version);
        const wrongActor=await server.api(colleagueCookie,base+'/assignments',{method:'PUT',
          body:{teamId:team,action:'remove',reportKey:third,version:afterReplacement.version}});
        assert.equal(wrongActor.status,409);
        for (const obsolete of [{action:'assign',reference},{action:'restore',...sub},
          {action:'remove',...sub},{action:'exclude',...sub},{action:'remove',reportKey:third}]) {
          assert.equal((await call(base+'/assignments','PUT',{teamId:team,...obsolete})).status,409);
        }
        assert.equal((await get()).version,afterReplacement.version);
        assert.deepEqual(await names(),[reopenedDraft.name]); // team replacement preserved the individual opt-out
        assert.equal((await access('restore',third,sub)).status,200);
        assert.deepEqual(await names(),[clubInput.name,reopenedDraft.name].sort());
        assert.equal((await access('replace',third,{replaceKey:second})).status,409);
        assert.equal((await access('replace',randomUUID(),{replaceKey:second})).status,404);
        assert.equal((await all()).length,2);
        const changed=await updateDraft({revision:2,name:'Second version',widgets:[{...sampleWidget,title:'New published title'}]});
        assert.equal(changed.status,200,changed.text);
        assert.equal((await server.api(athleteCookie,secondPath)).body.widgets[0].title,'By day');
        assert.equal((await publish(platformCookie,3)).body.publication.id,second);
        assert.equal((await server.api(athleteCookie,secondPath)).body.widgets[0].title,'New published title');
        assert.equal((await call(previewPath+'&reportKey='+third)).body.widgets[0].title,'Club only');
        assert.equal((await access('remove',third)).status,200);
        assert.equal((await access('remove',second)).status,200);
        assert.equal((await access('restore',main,sub)).status,200);
        assert.deepEqual(await all(),[]);
        if(process.env.BORAC_ASSIGNMENT_ARTIFACTS) {
          const {verifyAthleteLibrary}=await import('./support/athlete-library-browser.mjs');
          assert.equal((await access('add',main)).status,200);
          await verifyAthleteLibrary({server,cookie,artifacts:process.env.BORAC_ASSIGNMENT_ARTIFACTS,main,
            second,third,get,names,activityId:match.activity.id,athleteCookie,matchDate});
          assert.equal((await access('remove',main)).status,200);
          assert.deepEqual(await all(),[]);
        }
      }
      if(process.env.BORAC_ATHLETE_AXES)return; // separate expanded fixture, retain the three-axis staff replay below
      assert.deepEqual((await self()).body.reports,[]);
      const coach=await f.user('Report team coach');
      await f.grantTeam(coach,team);
      await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)",[coach,team]);
      const coachCookie=await server.cookieFor(coach);
      const coachRead=await server.api(coachCookie,base+'/assignments');
      assert.equal(coachRead.status,200,coachRead.text);
      assert.deepEqual(coachRead.body.teams.map(item=>item.id),[team]);
      const assignedClubReference=await write({action:'assign',reference:{id:sourceVersion.id,kind:'club'}});
      assert.equal(assignedClubReference.status,200,assignedClubReference.text);
      const hiddenReference=await server.api(coachCookie,base+'/assignments');
      assert.equal(hiddenReference.status,200,hiddenReference.text);
      assert.ok(!hiddenReference.body.references.some(item=>item.id===sourceVersion.id));
      assert.equal(hiddenReference.body.assignments[0].clubReferenceVersionId,null);
      const coachAssign=await server.api(coachCookie,base+'/assignments',{method:'PUT',
        body:{teamId:team,version:hiddenReference.body.version,action:'assign',reference:{id:systemReference.id,kind:'system'}}});
      assert.equal(coachAssign.status,200,coachAssign.text);
      const otherTeam=await f.team(club,'Other team');
      const cross=await server.api(coachCookie,base+'/assignments',{method:'PUT',
        body:{teamId:otherTeam,action:'assign',reference:{id:systemReference.id,kind:'system'}}});
      assert.equal(cross.status,404,cross.text);
      await client.query("update public.athlete_memberships set status='paused' where athlete_id=$1 and team_id=$2",[athleteId,team]);
      assert.deepEqual((await self()).body.reports,[]);
      await client.query("update public.athlete_memberships set status='active' where athlete_id=$1 and team_id=$2",[athleteId,team]);
    }
    if(process.env.BORAC_NATIVE_DISTANCE_HISTORY){
      const metric=definition('total_distance');
      const original=await platformReference('/'+native.body.id+'/versions/'+systemReference.id);
      assert.equal(original.status,200,original.text);
      const copied=await platformReference('','POST',{requestId:randomUUID(),name:'GPEXE – Athlete history',
        sourceSystem:'gpexe',seedVersionId:systemReference.id,historyVariant:true});
      assert.equal(copied.status,201,copied.text);
      const copiedDraft=await platformReference('/'+copied.body.id);
      const originalPolicy=original.body.fixedThresholds[metric.id];
      const copiedPolicy=copiedDraft.body.fixedThresholds[metric.id];
      assert.deepEqual(copiedPolicy.targets.filter(rule=>rule.name!=='athlete_history'),originalPolicy.targets);
      assert.deepEqual(copiedPolicy.sharedZones,originalPolicy.sharedZones);
      const history=copiedPolicy.targets.find(rule=>rule.name==='athlete_history').history;
      assert.deepEqual(history,{activityTypes:['match'],window:{kind:'count',value:5},minimum:{kind:'percent',value:70},
        minimumSessions:3,fallbackTargetName:'game_reference'});
      for(const id of Object.keys(original.body.fixedThresholds)){
        const source=original.body.fixedThresholds[id],copied=copiedDraft.body.fixedThresholds[id];
        assert.deepEqual(copied.targets.filter(rule=>rule.name!=='athlete_history'),source.targets);
        assert.deepEqual(copied.targets.find(rule=>rule.name==='athlete_history').history,history);
      }
      assert.deepEqual(copiedDraft.body.cells,original.body.cells);
      assert.deepEqual((await platformReference('/'+native.body.id+'/versions/'+systemReference.id)).body,original.body);
      const publishHistory=await platformReference('/'+copied.body.id+'/publish','POST',{
        requestId:randomUUID(),expectedRevision:copied.body.revision,
      });
      assert.equal(publishHistory.status,200,publishHistory.text);
      assert.notEqual(publishHistory.body.publishedVersionId,systemReference.id);
      const report=await seedReport(client,{
        widget:{...snapshot.widget,title:'Athlete distance history',group_by:'athlete',display_config:{schemaVersion:1},
          presentation_config:null},
        series:[{...snapshot.series[0],id:metric.id,built_in_series_key:null,pinned:false}],
      },{actor:platformActor,club,platform:true});
      const fixedReport=await server.api(platformCookie,dashboardApi+'/'+report.dashboard.id+'/clone',{
        method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:systemReference.id},
      });
      assert.equal(fixedReport.status,201,fixedReport.text);
      const draft=await server.api(platformCookie,dashboardApi+'/'+fixedReport.body.dashboard.id+'/clone',{
        method:'POST',body:{name:'Daily Report – GPEXE · Athlete History'},
      });
      assert.equal(draft.status,201,draft.text);
      const inherited=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',
        [draft.body.dashboard.id]);
      assert.equal(inherited.display_config.systemReferenceOffer.id,systemReference.id);
      const publishedReport=await server.api(platformCookie,dashboardApi+'/'+draft.body.dashboard.id+'/clone',{
        method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:publishHistory.body.publishedVersionId},
      });
      assert.equal(publishedReport.status,201,publishedReport.text);
      const enrolled=await one(client,'select display_config,page_id from training_load.dashboard_widgets where dashboard_id=$1',
        [publishedReport.body.dashboard.id]);
      assert.equal(enrolled.display_config.systemReferenceOffer.targets[metric.id],'athlete_history');
      assert.equal(enrolled.display_config.systemReferenceOffer.id,publishHistory.body.publishedVersionId);
      const fixedAfter=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',
        [fixedReport.body.dashboard.id]);
      assert.equal(fixedAfter.display_config.systemReferenceOffer.id,systemReference.id);
      const endpoint=dashboardApi+'/'+publishedReport.body.dashboard.id+'/pages/'+enrolled.page_id+'/query';
      const nativePreview=await server.api(platformCookie,endpoint,{method:'POST',body:filter});
      assert.equal(nativePreview.status,200,nativePreview.text);
      assert.equal(nativePreview.body.widgets[0].series[0].data.current.length,14);
      assert.ok(nativePreview.body.widgets[0].series[0].data.current.every(row=>
        row.fixedReference?.history?.source==='fixedFallback'&&row.fixedReference.history.fallbackReason==='insufficientHistory'),
        JSON.stringify(nativePreview.body.widgets[0].series[0].data.current[0]?.fixedReference));
      const clubPreview=await call(endpoint,'POST',filter);
      assert.equal(clubPreview.status,200,clubPreview.text);
      assert.equal(clubPreview.body.widgets[0].series[0].data.current.length,14);
      assert.ok(clubPreview.body.widgets[0].series[0].data.current.every(row=>row.fixedReference?.history?.source==='fixedFallback'));
      const [{athleteId,occasionId}]=[...match.people.values()];
      const connection=await one(client,`select event.source_connection_id from training_load.metric_events event
        join training_load.metric_event_participants participant on participant.event_id=event.id
        join training_load.metric_measurement_occasions occasion on occasion.event_participant_id=participant.id
        where occasion.id=$1`,[occasionId]);
      const duration=definition('duration');
      for(const [day,value] of [['2026-11-23',8800],['2026-11-27',9200],['2026-12-01',9400]]){
        const started=day+'T11:00:00Z';
        const activity=await one(client,`insert into training.activities
          (activity_type_key,name,occurred_local_date,started_at,ended_at,timezone_snapshot,owner_scope,owner_team_id,origin,lifecycle_state,created_by_user_id)
          values('match','Earlier match',$1,$2,$2::timestamptz+interval '100 minutes','Europe/Sarajevo','team',$3,'manual','confirmed',$4) returning id`,
        [day,started,team,actor]);
        const historyEvent=await one(client,`insert into training_load.metric_events
          (event_name,occurred_date,occurred_instant,scope_level,owner_scope,owner_team_id,source_connection_id,created_by_user_id)
          values('Earlier match',$1,$2,'session','team',$3,$4,$5) returning id`,
        [day,started,team,connection.source_connection_id,actor]);
        await client.query("insert into training.activity_metric_event_links(activity_id,metric_event_id,link_method,link_status) values($1,$2,'manual','confirmed')",[activity.id,historyEvent.id]);
        const entry=await one(client,`insert into training.activity_participants
          (activity_id,athlete_id,local_date,timezone_snapshot,participation_status)
          values($1,$2,$3,'Europe/Sarajevo','participated') returning id`,[activity.id,athleteId,day]);
        const participant=await one(client,`insert into training_load.metric_event_participants
          (event_id,athlete_id,athlete_timezone_snapshot) values($1,$2,'Europe/Sarajevo') returning id`,[historyEvent.id,athleteId]);
        await client.query("insert into training.activity_participant_metric_participant_links(activity_participant_id,metric_event_participant_id,link_method,link_status) values($1,$2,'manual','confirmed')",[entry.id,participant.id]);
        const occasion=await one(client,`insert into training_load.metric_measurement_occasions(event_participant_id,entry_method)
          values($1,'api_import') returning id`,[participant.id]);
        await client.query(`insert into training_load.metric_values
          (occasion_id,metric_definition_id,metric_definition_version_id,value_numeric,unit_at_capture,aggregation_role,coverage)
          values($1,$2,$3,$4,'m','source_rollup','complete'),($1,$5,$6,$8,$7,'source_rollup','complete')`,
        [occasion.id,metric.id,versions.get(metric.id),value,duration.id,versions.get(duration.id),duration.unit,duration.unit==='s'?4800:80]);
      }
      for(const response of [await server.api(platformCookie,endpoint,{method:'POST',body:filter}),await call(endpoint,'POST',filter)]){
        assert.equal(response.status??200,200,response.text);
        const rows=(response.body??response).widgets[0].series[0].data.current;
        const actual=rows.find(row=>row.athleteId===athleteId).fixedReference;
        assert.equal(actual.history.source,'athleteHistory',JSON.stringify(actual));
        assert.equal(actual.history.included.length,3);
        assert.equal(actual.history.target,actual.baseline);
        assert.equal(rows.filter(row=>row.fixedReference?.history?.source==='fixedFallback').length,13);
      }
    }
    const systemPublished = await server.api(platformCookie,dashboardApi+'/'+platformReport.dashboard.id+'/clone',{
      method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:systemReference.id},
    });
    assert.equal(systemPublished.status,201,systemPublished.text);
    const publishedStyle=await one(client, "select display_config->'tablePresentation'->'radarStyles' styles from training_load.dashboard_widgets where dashboard_id=$1",
      [systemPublished.body.dashboard.id]);
    assert.deepEqual(publishedStyle.styles,styles);
    const systemClone = dashboardApi+'/'+systemPublished.body.dashboard.id+'/clone';
    const clubDestination = {adoptTemplate:true,ownerScope:'club',ownerClubId:club};
    const {metricReview} = await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(metricReview.referenceOffer.id,systemReference.id);
    assert.equal(metricReview.referenceOffer.sourceLabel,"GPEXE");
    assert.equal(metricReview.referenceOffer.recommended,true);
    const otherProvider='catapult';
    await client.query("insert into training_load.source_host_catalog(source_system,host_key,label,api_family) values($1,'test-only','Catapult fixture','api')",[otherProvider]);
    const alternate=await platformReference('','POST',{...createBody,requestId:randomUUID(),name:'Catapult match reference',sourceSystem:otherProvider});
    assert.equal(alternate.status,201,alternate.text);
    const alternateDraft = structuredClone((await one(client,
      'select draft from training_load.system_reference_catalog where id=$1', [alternate.body.id])).draft);
    for (const rule of alternateDraft.fixedThresholds[radarMetrics[0].id].targets) rule.baseline = 1e6;
    const editedAlternate = await platformReference('/'+alternate.body.id+'/draft','PATCH',{
      requestId:randomUUID(), expectedRevision:alternate.body.revision, draft:alternateDraft,
    });
    assert.equal(editedAlternate.status,200,editedAlternate.text);
    const publishedAlternate=await platformReference('/'+alternate.body.id+'/publish','POST',{requestId:randomUUID(),expectedRevision:editedAlternate.body.revision});
    assert.equal(publishedAlternate.status,200,publishedAlternate.text);
    const readPlatformColor = async (tableId, versionId) => {
      const {revision,display_config} = await one(client,
        'select revision,display_config from training_load.dashboard_widgets where id=$1',[platformReport.widget.id]);
      const saved = await server.api(platformCookie,platformWidgetPath,{method:'PATCH',body:{
        expectedWidgetRevision:revision, displayConfig:{...display_config,tableCriteria:{
          [radarMetrics[0].id]:{tableId,versionId},
        }},
      }});
      assert.equal(saved.status,200,saved.text);
      const report = await server.api(platformCookie,platformPath.replace('/query','/pages/'+platformPage.id+'/query'),{method:'POST',body:filter});
      assert.equal(report.status,200,report.text);
      return report.body.widgets[0].series.flatMap(series=>series.data?.current??[])
        .find(row=>row.athleteId===namedAthlete && row.unit===radarMetrics[0].unit)?.fixedReference;
    };
    const originalColor = await readPlatformColor(native.body.id,systemReference.id);
    assert.equal(originalColor?.table,'Football match reference');
    assert.equal(originalColor?.baseline,150);
    assert.equal(originalColor?.status,'matched');
    const newColor = await readPlatformColor(alternate.body.id,publishedAlternate.body.publishedVersionId);
    assert.equal(newColor?.table,'Catapult match reference');
    assert.equal(newColor?.baseline,1e6);
    assert.equal(newColor?.status,'matched');
    assert.notEqual(newColor?.zone?.tone,originalColor?.zone?.tone);
    const invalidColor = await readPlatformColor(native.body.id,publishedAlternate.body.publishedVersionId);
    assert.equal(invalidColor?.zone,undefined);
    if (process.env.BORAC_NATIVE_REFERENCE_PUBLICATION) {
      const metric=radarMetrics[0];
      const bind=versionId=>({[metric.id]:{tableId:native.body.id,versionId,targetName:'game_reference'}});
      const saved=await seedReport(client,{
        widget:{...snapshot.widget,title:'GPS athlete table',display_config:{schemaVersion:1,tableCriteria:bind(systemReference.id)},presentation_config:null},
        series:[{...snapshot.series[0],id:metric.id,built_in_series_key:null,pinned:false}],
      },{actor:platformActor,club,platform:true});
      await client.query("update training_load.dashboards set name='Daily Report – GPEXE' where id=$1",[saved.dashboard.id]);
      const page=(await one(client,"select page_id from training_load.dashboard_widgets where id=$1",[saved.widget.id])).page_id;
      for(const [index,title,groupBy,style] of [[2,'Team Load Radar','athlete','gameRadarOnly'],[3,'Exercise Intensity','component','componentRadar']]){
        const widget=await one(client,`insert into training_load.dashboard_widgets
          (dashboard_id,page_id,widget_type,title,widget_order,mobile_order,x,y,width,height,group_by,display_config)
          values($1,$2,'table',$3,$4,$4,0,$5,6,5,$6,$7) returning id`,
        [saved.dashboard.id,page,title,index,index*10,groupBy,{schemaVersion:1,tableCriteria:bind(systemReference.id),
          tablePresentation:{[style]:true,...(style==='gameRadarOnly'?{gameRadarTeamHistory:true}:{})}}]);
        await client.query(`insert into training_load.dashboard_widget_series
          (widget_id,series_order,metric_definition_id,resolution_status,analytical_aggregation,data_scope_level)
          values($1,1,$2,'resolved',$3,'session')`,[widget.id,metric.id,style==='gameRadarOnly'?'avg':'sum']);
      }
      const publish=body=>server.api(platformCookie,dashboardApi+'/'+saved.dashboard.id+'/clone',{method:'POST',body:{publishSystemTemplate:true,...body}});
      const verify=async (response,expectedId)=>{
        assert.equal(response.status,201,response.text);
        const {rows}=await client.query("select title,display_config from training_load.dashboard_widgets where dashboard_id=$1 order by widget_order",[response.body.dashboard.id]);
        assert.deepEqual(rows.map(row=>row.title),['GPS athlete table','Team Load Radar','Exercise Intensity']);
        for(const row of rows)assert.deepEqual(row.display_config.systemReferenceOffer,{id:expectedId,targets:{[metric.id]:'game_reference'}});
      };
      const ordinary=await publish({});
      await verify(ordinary,systemReference.id);
      const systemPage=await one(client,'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home',[ordinary.body.dashboard.id]);
      const publishedPath=dashboardApi+'/'+ordinary.body.dashboard.id;
      const readTable=()=>one(client,'select id,revision,display_config from training_load.dashboard_widgets where dashboard_id=$1 order by widget_order limit 1',[ordinary.body.dashboard.id]);
      const originalOffer=(await readTable()).display_config.systemReferenceOffer;
      assert.equal(originalOffer.id,systemReference.id);
      for(const [root,zoneMarker] of [[publishedPath+'/pages/'+systemPage.id,'arrows'],[publishedPath,'icons']]){
        const table=await readTable();
        const patch=displayConfig=>server.api(platformCookie,root+'/widgets/'+table.id,{method:'PATCH',body:{expectedWidgetRevision:table.revision,displayConfig}});
        const display={schemaVersion:1,tablePresentation:{zoneMarker}};
        const forged=await patch({...display,systemReferenceOffer:{...originalOffer,id:randomUUID()}});
        assert.ok([400,404].includes(forged.status),forged.text);
        const changed=await patch(display);
        assert.equal(changed.status,200,changed.text);
        assert.deepEqual((await readTable()).display_config,{...display,systemReferenceOffer:originalOffer});
      }
      const previewPath=dashboardApi+'/'+ordinary.body.dashboard.id+'/pages/'+systemPage.id+'/query';
      const preview=body=>server.api(platformCookie,previewPath,{method:'POST',body});
      assert.equal((await preview({...filter,activityId:null})).body.systemPreview.status,'chooseActivity');
      assert.equal((await preview({...filter,activityId:randomUUID()})).status,404);
      assert.equal((await preview({...filter,shellFilter:{clubIds:[],teamIds:[randomUUID()],athleteIds:[],organizationOnly:true}})).status,404);
      const measured=await preview(filter);
      assert.equal(measured.status,200,measured.text);
      assert.equal(measured.body.systemPreview.status,'ready');
      assert.equal(measured.body.widgets.length,3);
      for(const widget of measured.body.widgets.slice(0,2)){
        const rows=widget.series[0].data.current;
        assert.equal(rows.length,14);
        assert.ok(rows.every(row=>row.fixedReference?.gameBaseline?.tableId===systemReference.id));
        assert.ok(rows.every(row=>!row.fixedReference?.teamMatchHistory));
      }
      const radarId=measured.body.widgets[1].widgetId;
      assert.equal((await preview({...filter,teamRadarReferences:{[radarId]:'history'}})).status,400);
      const historyPreview=await preview({...filter,teamRadarReferences:{[radarId]:true}});
      assert.equal(historyPreview.status,200,historyPreview.text);
      assert.ok(historyPreview.body.widgets[1].series[0].data.current.every(row =>
        row.fixedReference?.gameBaseline?.tableId===systemReference.id && !row.fixedReference.teamMatchHistory));
      const removeRadarCriteria = id => client.query(
        "update training_load.dashboard_widgets set display_config=display_config-'tableCriteria' where dashboard_id=$1 and widget_order in (2,3)",[id]);
      await removeRadarCriteria(saved.dashboard.id);
      await verify(await publish({}),systemReference.id);
      await client.query(
        "update training_load.dashboard_widgets set display_config=display_config-'systemReferenceOffer' where dashboard_id=$1 and widget_order in (2,3)",
        [ordinary.body.dashboard.id],
      );
      const inheritedPreview=await preview(filter);
      assert.equal(inheritedPreview.status,200,inheritedPreview.text);
      assert.equal(inheritedPreview.body.widgets[1].series[0].data.current.length,14);
      assert.ok(inheritedPreview.body.widgets[1].series[0].data.current.every(row=>row.fixedReference?.gameBaseline?.tableId===systemReference.id));
      assert.equal((await one(client,"select count(*)::integer as n from training_load.dashboard_widgets where dashboard_id=$1 and display_config ? 'systemReferenceOffer'",[ordinary.body.dashboard.id])).n,1);
      await verify(await publish({systemReferenceTemplateId:publishedAlternate.body.publishedVersionId}),publishedAlternate.body.publishedVersionId);
      await client.query("update training_load.dashboard_widgets set display_config=jsonb_set(display_config,'{tableCriteria}',$2) where dashboard_id=$1",[saved.dashboard.id,bind(publishedAlternate.body.publishedVersionId)]);
      const invalid=await publish({});
      assert.equal(invalid.status,409,invalid.text);
      assert.equal(invalid.body.error,'templateNotPortable');
    }
    const widgetBeforeRestore=await one(client,'select revision from training_load.dashboard_widgets where id=$1',[platformReport.widget.id]);
    const restoredColorFixture=await server.api(platformCookie,platformWidgetPath,{method:'PATCH',body:{
      expectedWidgetRevision:widgetBeforeRestore.revision,
      displayConfig:pageDisplay,
    }});
    assert.equal(restoredColorFixture.status,200,restoredColorFixture.text);
    await client.query("insert into training_load.metric_source_connections(source_system,owner_scope,owner_user_id) values($1,'user',$2) returning id",[otherProvider,actor]);
    const stillRecommended=await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(stillRecommended.metricReview.recommendedReference,'system','private connection is excluded');
    const credential=await one(client,`insert into training_load.source_credential_connections
      (source_system,host_key,owner_scope,owner_club_id,account_label,credential_kind,state,last_verified_at,created_by_user_id,
       credential_ciphertext,credential_nonce,credential_auth_tag,credential_key_version)
      values($1,'test-only','club',$2,'Fixture credential','api_token','verified',now(),$3,decode('01','hex'),decode(repeat('00',12),'hex'),decode(repeat('00',16),'hex'),1) returning id`,[otherProvider,club,actor]);
    const unbound=await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(unbound.metricReview.recommendedReference,'system','verified account without a team binding is excluded');
    await client.query(`insert into training_load.source_team_bindings
      (team_id,connection_id,source_system,source_team_id,bound_by_user_id)
      values($1,$2,$3,'fixture-team',$4)`,[team,credential.id,otherProvider,actor]);
    const multiple=await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(multiple.metricReview.recommendedReference,undefined,'multiple active GPS sources require an explicit choice');
    assert.equal(multiple.metricReview.referenceOffer.sourceLabel,'GPEXE');
    await client.query("insert into training_load.source_host_catalog(source_system,host_key,label,api_family) values($1,'another-host','Another Catapult host','api')",[otherProvider]);
    await client.query("update training_load.source_host_catalog set state='retired' where source_system=$1 and host_key='test-only'",[otherProvider]);
    const recommendationRestored=await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(recommendationRestored.metricReview.recommendedReference,'system');
    const {rows:variablesViewRoles}=await client.query("select role_id from public.permission_role_items where permission_word='variables.view' order by role_id");
    const setVariablesView=async add=>{
      await client.query('begin');
      try {
        await takeFixtureCeilings(client);
        for (const {role_id} of variablesViewRoles) await reviseFixtureRole(client,'variables.view',add,role_id);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    };
    await setVariablesView(false);
    const hiddenOffer = await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(hiddenOffer.metricReview.referenceOffer,undefined);
    if (process.env.BORAC_SYSTEM_PREVIEW) {
      await setVariablesView(true);
      const source = systemClone.replace('/clone','');
      const page = await one(client,'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home',[source.split('/').at(-1)]);
      const path = source + '/pages/' + page.id + '/query';
      const shellFilter = { clubIds: [], teamIds: [team], athleteIds: [], organizationOnly: true };
      const counts = () => one(client,`select
        (select count(*) from training_load.dashboards) dashboards,
        (select count(*) from training_load.dashboard_template_links) links,
        (select count(*) from training_load.dashboard_reference_tables) reference_tables,
        (select count(*) from training_load.dashboard_widgets) dashboard_widgets,
        (select count(*) from training_load.dashboard_reference_team_assignments) team_reference_assignments`);
      const beforePreview = await counts();
      const otherClub = await f.club('Other GPS club');
      const otherTeam = await f.team(otherClub, 'Other GPS team');
      const foreignActivity = await one(client, `insert into training.activities
        (activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,
         owner_scope,owner_team_id,origin,lifecycle_state,created_by_user_id)
        select activity_type_key,'Foreign match',occurred_local_date,started_at,timezone_snapshot,
         'team',$2,origin,lifecycle_state,created_by_user_id from training.activities where id=$1 returning id`,
      [match.activity.id,otherTeam]);
      for (const body of [
        { ...filter, activityId: foreignActivity.id, shellFilter },
        { ...filter, activityId: randomUUID(), shellFilter },
        { ...filter, shellFilter: { ...shellFilter, teamIds: [otherTeam] } },
      ]) assert.equal((await call(path,'POST',body)).status,404);
      const activityPrompt = await must(200,path,'POST',{ ...filter, activityId: null, shellFilter });
      assert.equal(activityPrompt.systemPreview.status,'chooseActivity');
      const inferred = { ...shellFilter, teamIds: [] };
      const result = await must(200,path,'POST',{...filter,shellFilter:inferred});
      const selected = await must(200,path,'POST',{...filter,shellFilter});
      const plain = await must(200,path,'POST',filter);
      const platform = await server.api(platformCookie,platformPath.replace('/query','/pages/'+platformPage.id+'/query'),{
        method:'POST', body:filter,
      });
      assert.equal(platform.status,200,platform.text);
      assert.deepEqual(selected.widgets,result.widgets);
      assert.deepEqual(plain.widgets,result.widgets);
      assert.deepEqual(selected.systemPreview,result.systemPreview);
      assert.deepEqual(plain.systemPreview,result.systemPreview);
      const byMetric = (widgets, series) => Object.fromEntries(series.flatMap(entry => {
        const rows = widgets[0].series.find(answer=>answer.seriesId===entry.id)?.data?.current;
        return entry.metric_definition_id && rows ? [[entry.metric_definition_id,
          rows.map(({athleteId,value,unit})=>({athleteId,value,unit})).sort((a,b)=>a.athleteId.localeCompare(b.athleteId))]] : [];
      }));
      const platformSeries = (await client.query('select id,metric_definition_id from training_load.dashboard_widget_series where widget_id=$1',[platformReport.widget.id])).rows;
      assert.deepEqual(byMetric(result.widgets,result.systemPreview.widgets[0].series),byMetric(platform.body.widgets,platformSeries));
      assert.equal(result.systemPreview.status,'ready');
      const playerRows = result.widgets[0].series.filter(series => series.data?.current?.length === 14);
      const previewSeries = result.systemPreview.widgets[0].series;
      for (const definition of expected.values()) {
        const column = previewSeries.find(series => series.metric_definition_id === definition.id);
        const rows = playerRows.find(series => series.seriesId === column?.id)?.data.current ?? [];
        assert.equal(rows.length,14,definition.key);
        const values = snapshot.facts.filter(fact => fact.metric === definition.id);
        for (const [person, {athleteId}] of match.people) {
          assert.equal(rows.filter(row => row.athleteId === athleteId).length,1,definition.key);
          assert.ok(Math.abs(rows.find(row => row.athleteId === athleteId).value - values.find(fact => fact.p === person).value) < 1e-6,definition.key);
        }
      }
      assert.equal(new Set(playerRows.flatMap(series => series.data.current.map(row => row.athleteId))).size,14);
      assert.deepEqual(playerRows.flatMap(series=>series.data?.current?.[0]?.fixedReference?.gameBaseline?.value??[]).sort((a,b)=>a-b),[100,101,102]);
      assert.ok(playerRows.flatMap(series=>series.data?.current?.[0]?.fixedReference?.gameBaseline??[])
        .every(baseline=>baseline.tableId===systemReference.id));
      assert.deepEqual(await counts(),beforePreview);
      await setVariablesView(false);
      const withoutReferences = await must(200,path,'POST',{...filter,shellFilter});
      assert.equal(withoutReferences.systemPreview.missingReferences,true);
      assert.ok(withoutReferences.systemPreview.widgets.every(widget=>!widget.display_config?.tableCriteria && !widget.display_config?.systemReferenceOffer));
      assert.ok(withoutReferences.widgets.every(widget=>widget.series.every(series=>(series.data?.current??[]).every(row=>!row.fixedReference))));
      await setVariablesView(true);
      if (process.env.BORAC_SYSTEM_PREVIEW_ARTIFACTS) {
        const compactTable = process.env.BORAC_MOBILE_GPEXE_TABLE === '1';
        if (compactTable) {
          const athlete = [...match.people.values()][0];
          await client.query("update public.athletes set first_name=$2,last_name=$3,display_name=$4,full_name=$4 where id=$1",
            [athlete.athleteId,'Aleksandar','Petrović-Đorđević','Aleksandar Petrović-Đorđević']);
        }
        const { verifyLinkedBoracReportInBrowser } = await import('./support/dashboard-borac-browser.mjs');
        const artifacts = process.env.BORAC_SYSTEM_PREVIEW_ARTIFACTS;
        await (await import('node:fs/promises')).mkdir(artifacts,{ recursive:true });
        await verifyLinkedBoracReportInBrowser({server,cookie,dashboard:{id:source.split('/').at(-1)},
          matchDate,activityId:match.activity.id,artifacts,systemPreview:true,compactTable,expectedReference:/Football match reference/});
        if (compactTable) {
          const saved=await one(client,"select id,display_config from training_load.dashboard_widgets where dashboard_id=$1 order by widget_order limit 1",[systemPublished.body.dashboard.id]);
          try {
            for (const [display, overrides] of Object.entries({
              badge:{zoneChips:true}, arrows:{zoneMarker:"arrows"}, icons:{zoneMarker:"icons"}, freeze:{freezeHeader:true,freezeColumns:2}
            })) {
              const options={...saved.display_config.tablePresentation,...overrides};
              await client.query("update training_load.dashboard_widgets set display_config=$2 where id=$1",[saved.id,{...saved.display_config,tablePresentation:options}]);
              await verifyLinkedBoracReportInBrowser({server,cookie,dashboard:systemPublished.body.dashboard,
                matchDate,activityId:match.activity.id,artifacts,systemPreview:true,compactTable,display,
                freezeCheck:display==="freeze",expectedReference:/Football match reference/});
            }
          } finally {
            await client.query("update training_load.dashboard_widgets set display_config=$2 where id=$1",[saved.id,saved.display_config]);
          }
        }
        await verifyLinkedBoracReportInBrowser({server,cookie:platformCookie,dashboard:platformReport.dashboard,
          matchDate,activityId:match.activity.id,artifacts,platform:true});
        await verifyLinkedBoracReportInBrowser({server,cookie:platformCookie,dashboard:systemPublished.body.dashboard,
          matchDate,activityId:match.activity.id,artifacts,systemPreview:true,platform:true,expectedReference:/Football match reference/});
      }
      assert.deepEqual(await counts(),beforePreview);
      await setVariablesView(false);
    }
    for (const clubReference of [radarTableId,'fcede942-851c-4579-91b9-2532212a1287']) {
      const denied = await must(404,systemClone,'POST',{...clubDestination,clubReference});
      assert.deepEqual(denied,{error:'notFound',message:'Reference not found.'});
    }
    await setVariablesView(true);
    const adoptionReview = process.env.BORAC_MOBILE_GPEXE_TABLE === '1'
      ? (await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true})).metricReview : metricReview;
    const adoption = await must(201,systemClone,'POST',{
      ...clubDestination,clubReference:radarTableId,metricConfirmation:{revision:adoptionReview.revision,
        selections:adoptionReview.columns.map(column=>({seriesId:column.seriesId,metricDefinitionId:column.options.find(option=>option.id===option.sourceId)?.id??column.suggestedId??null}))},
    });
    const adoptedWidget=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',[adoption.dashboard.id]);
    assert.equal(Object.values(adoptedWidget.display_config.tableCriteria)[0].tableId,radarTableId);
    const firstTeam=await must(201,dashboardApi+'/'+adoption.dashboard.id+'/clone','POST',{
      adoptTemplate:true,ownerScope:'team',ownerTeamId:team,
    });
    const firstTeamWidget=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',[firstTeam.dashboard.id]);
    assert.deepEqual(firstTeamWidget.display_config.tableCriteria,adoptedWidget.display_config.tableCriteria);
    const nativeEdit={...nativeDetail.body,columns:nativeDetail.body.columns.map(c=>({definitionId:c.definition_id,unit:c.unit,aggregation:c.aggregation,dataLevel:c.data_level,order:c.sort_order})),
      rows:nativeDetail.body.rows.map(r=>({positionId:r.position_id,order:r.sort_order})),valueKinds:nativeDetail.body.valueKinds.map(k=>({key:k.key,name:k.name,order:k.sort_order})),
      cells:nativeDetail.body.cells.map(c=>({positionId:c.position_id,definitionId:c.definition_id,valueKey:c.value_key,value:c.value+1}))};
    for(const key of ['distribution','canEdit','table','version'])delete nativeEdit[key];
    const update=await platformReference('/'+native.body.id+'/draft','PATCH',{requestId:randomUUID(),expectedRevision:publishedReference.body.revision,draft:nativeEdit});
    assert.equal(update.status,200,update.text);
    const publishedAgain=await platformReference('/'+native.body.id+'/publish','POST',{requestId:randomUUID(),expectedRevision:update.body.revision});
    assert.equal(publishedAgain.status,200,publishedAgain.text);
    assert.notEqual(publishedAgain.body.publishedVersionId,systemReference.id);
    const oldSnapshot=await one(client,'select structure from training_load.dashboard_reference_system_templates where id=$1',[systemReference.id]);
    assert.equal(oldSnapshot.structure.cells[0].value,99,'editing publishes a new snapshot without touching prior dashboard pins');
    const secondPublished = await server.api(platformCookie,dashboardApi+'/'+platformReport.dashboard.id+'/clone',{
      method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:publishedAgain.body.publishedVersionId,name:'Daily Report – Borac new assignment'},
    });
    assert.equal(secondPublished.status,201,secondPublished.text);
    const secondClone = dashboardApi+'/'+secondPublished.body.dashboard.id+'/clone';
    await stageVariablesManageForTest(client);

    const platformClub = (body) => call(secondClone,"POST",{...clubDestination,...body});
    const systemPreview = await platformClub({previewMetrics:true});
    assert.equal(systemPreview.status,200,systemPreview.text);
    assert.equal(systemPreview.body.metricReview.mayImportReference,true);
    const confirmation = systemPreview.body.metricReview;
    const systemAdopted = await platformClub({clubReference:'system',metricConfirmation:{revision:confirmation.revision,
      selections:confirmation.columns.map(column=>({seriesId:column.seriesId,
        metricDefinitionId:column.options.find(option=>option.id===option.sourceId)?.id??column.suggestedId??null}))}});
    assert.equal(systemAdopted.status,201,systemAdopted.text);
    assert.ok((await one(client,"select first_checked_write_at from training_load.variables_manage_v113_use where singleton")).first_checked_write_at);

    const importedWidget=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',[systemAdopted.body.dashboard.id]);
    const importedBinding=Object.values(importedWidget.display_config.tableCriteria)[0];
    assert.notEqual(importedBinding.tableId,radarTableId);
    const savedPolicy=await one(client,'select fixed_thresholds from training_load.dashboard_reference_versions where id=$1',[importedBinding.versionId]);
    assert.equal(savedPolicy.fixed_thresholds[radarMetrics[0].id].targets.find(rule=>rule.when.positionId===position.id).baseline,150);
    const teamTable=await client.query('begin').then(async()=>{
      try {
        await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
        const table=await one(client,"insert into training_load.dashboard_reference_tables(club_id,owner_team_id,name,created_by) values($1,$2,'First team own reference',$3) returning id",[club,team,actor]);
        const version=await one(client,"insert into training_load.dashboard_reference_versions(table_id,version,fixed_thresholds,created_by) select $1,1,fixed_thresholds,$2 from training_load.dashboard_reference_versions where id=$3 returning id",[table.id,actor,importedBinding.versionId]);
        await client.query("insert into training_load.dashboard_reference_columns select $1,definition_id,unit,aggregation,data_level,sort_order from training_load.dashboard_reference_columns where version_id=$2",[version.id,importedBinding.versionId]);
        await client.query("update training_load.dashboard_reference_versions set published=true,published_at=now() where id=$1",[version.id]);
        await client.query("update training_load.dashboard_reference_tables set published_version_id=$2 where id=$1",[table.id,version.id]);
        await client.query('commit');
        return {...table,versionId:version.id};
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    });
    const overridePath=dashboardApi+'/'+systemAdopted.body.dashboard.id+'/clone';
    const teamDestination={adoptTemplate:true,ownerScope:'team',ownerTeamId:team};
    await setVariablesView(false);
    const hiddenTeamTables=await must(200,dashboardApi+'/'+systemAdopted.body.dashboard.id);
    assert.ok(hiddenTeamTables.templateDestinations.some(item=>item.id===team));
    assert.ok(hiddenTeamTables.templateDestinations.every(item=>!item.referenceTables.length));
    for (const referenceTableId of [teamTable.id,'fcede942-851c-4579-91b9-2532212a1287']) {
      const denied = await must(404,overridePath,'POST',{...teamDestination,referenceTableId});
      assert.deepEqual(denied,{error:'notFound',message:'Reference not found.'});
    }
    await setVariablesView(true);
    const overridden=await must(201,dashboardApi+'/'+systemAdopted.body.dashboard.id+'/clone','POST',{
      adoptTemplate:true,ownerScope:'team',ownerTeamId:team,referenceTableId:teamTable.id,
    });
    const overriddenWidget=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',[overridden.dashboard.id]);
    assert.ok(Object.values(overriddenWidget.display_config.tableCriteria).length);
    assert.ok(Object.values(overriddenWidget.display_config.tableCriteria).every(binding =>
      binding.tableId===teamTable.id && binding.versionId===teamTable.versionId));
    const teamUser=await f.user('boracNewDashboardViewer');
    await f.grantTeam(teamUser,team);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)",[teamUser,team]);
    const teamCookie=await server.cookieFor(teamUser);
    for (const [entry,tableName] of [[firstTeam,'Game Reference – Borac'],[overridden,'First team own reference']]) {
      const home=await one(client,'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home',[entry.dashboard.id]);
      const response=await server.api(teamCookie,dashboardApi+'/'+entry.dashboard.id+'/pages/'+home.id+'/query',{method:'POST',body:filter});
      assert.equal(response.status,200,response.text);
      const baselines=response.body.widgets[0].series.flatMap(series=>series.data?.current?.[0]?.fixedReference?.gameBaseline??[]);
      assert.deepEqual(baselines.map(baseline=>baseline.value).sort((a,b)=>a-b),[100,101,102]);
      assert.ok(baselines.every(baseline=>baseline.table===tableName));
    }
    if (process.env.BORAC_LINKED_APPROVAL_ARTIFACTS) {
      const { approveLinkedBoracTemplateInBrowser, verifyLinkedBoracReportInBrowser } = await import("./support/dashboard-borac-browser.mjs");
      const artifacts = process.env.BORAC_LINKED_APPROVAL_ARTIFACTS;
      await (await import("node:fs/promises")).mkdir(artifacts,{recursive:true});
      const checkClubStatus = async status => {
        if (!process.env.BORAC_CLUB_TEMPLATE_STATUS) return;
        await verifyLinkedBoracReportInBrowser({server,cookie,dashboard:secondPublished.body.dashboard,artifacts,
          matchDate,activityId:match.activity.id,systemPreview:true,templateStatus:status});
      };
      await checkClubStatus("copy");
      const linkedDashboard = await approveLinkedBoracTemplateInBrowser({server,cookie,dashboard:secondPublished.body.dashboard,artifacts});
      await checkClubStatus("both");
      const linkedTeam = await must(201,dashboardApi+"/"+linkedDashboard.id+"/clone","POST",teamDestination);
      await verifyLinkedBoracReportInBrowser({server,cookie:teamCookie,dashboard:linkedTeam.dashboard,matchDate,activityId:match.activity.id,artifacts});
      if (process.env.BORAC_DASHBOARD_VIEW_LAYOUT) {
        const {verifyPublishedDashboardLayoutInBrowser}=await import('./support/dashboard-borac-browser.mjs');
        await verifyPublishedDashboardLayoutInBrowser({server,platformCookie,clubCookie:cookie,teamCookie,
          source:secondPublished.body.dashboard,linkedClub:linkedDashboard,linkedTeam:linkedTeam.dashboard,
          independent:systemAdopted.body.dashboard,active:platformReport.dashboard,authoring:platformReport.dashboard,
          matchDate,activityId:match.activity.id,artifacts});
      }
      if (process.env.BORAC_SYSTEM_PREVIEW) {
        const sourcePath = secondClone.replace('/clone','');
        const sourcePage = await one(client,'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home',[secondPublished.body.dashboard.id]);
        const preview = await must(200,sourcePath+'/pages/'+sourcePage.id+'/query','POST',filter);
        const bindings = preview.widgets[0].series.flatMap(item=>item.data?.current?.[0]?.fixedReference?.gameBaseline??[]);
        assert.equal(bindings.length,3);
        const configuredReference = await one(client,`select display_config->'tableCriteria' as criteria
          from training_load.dashboard_widgets where dashboard_id=$1 order by widget_order limit 1`,[linkedDashboard.id]);
        const expectedTable = Object.values(configuredReference.criteria)[0].tableId;
        assert.ok(bindings.every(item=>item.tableId===expectedTable));
      }
    }
    const halves = [];
    let recordedMetrics;
    if (process.env.TRAINING_LOAD_CALENDAR_BROWSER_ARTIFACTS || process.env.BORAC_SYSTEM_COMPONENT_PREVIEW) {
      const sourceIds=[...match.people.values()].map(person=>person.occasionId);
      ({rows:recordedMetrics}=await client.query(`select distinct metric_definition_id id from training_load.metric_values
        where occasion_id=any($1::uuid[]) and value_numeric is not null and not is_derived order by id`, [sourceIds]));
      await client.query(`insert into training_load.metric_definition_scope_capabilities
        select id,'component' from unnest($1::uuid[]) id on conflict do nothing`, [recordedMetrics.map(metric=>metric.id)]);
      for (const [order, name] of [[1, 'I pol'], [2, 'II pol']]) {
        const component = await one(client, `insert into training.activity_components
          (activity_id,component_type_key,name_snapshot,sort_order,origin)
          select $1,key,$2,$3,'manual' from training.component_types order by key limit 1 returning id`, [match.activity.id,name,order]);
        const segment=await one(client,`insert into training_load.metric_event_segments(event_id,label,segment_order)
          select metric_event_id,$2,$3 from training.activity_metric_event_links where activity_id=$1 returning id`, [match.activity.id,name,order]);
        await client.query(`insert into training.activity_component_metric_segment_links
          (activity_component_id,metric_event_segment_id,link_method,link_status) values($1,$2,'manual','confirmed')`, [component.id,segment.id]);

        halves.push({ ...component, name, segmentId:segment.id });
        await client.query(`with targets as (
          insert into training_load.metric_measurement_occasions(event_participant_id,segment_id,entry_method)
          select event_participant_id,$2,entry_method from training_load.metric_measurement_occasions where id=any($1::uuid[])
          returning id,event_participant_id
        )
        insert into training_load.metric_values(occasion_id,metric_definition_id,metric_definition_version_id,value_numeric,unit_at_capture,aggregation_role,coverage)
        select t.id,v.metric_definition_id,v.metric_definition_version_id,v.value_numeric/$3,v.unit_at_capture,v.aggregation_role,v.coverage
        from targets t join training_load.metric_measurement_occasions o on o.event_participant_id=t.event_participant_id and o.id=any($1::uuid[])
        join training_load.metric_values v on v.occasion_id=o.id where v.value_numeric is not null and not v.is_derived`, [sourceIds,segment.id,1+order]);
      }
    }
    if (process.env.TRAINING_LOAD_CALENDAR_BROWSER_ARTIFACTS) {
      const otherActivity=await one(client,`insert into training.activities
        (activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,owner_scope,owner_team_id,origin,lifecycle_state,created_by_user_id)
        values('training_session','Second session',$1,$2,'Europe/Sarajevo','team',$3,'manual','confirmed',$4) returning id`,
        [matchDate,'2026-12-06T10:00:00Z',team,actor]);
      const {verifyTrainingLoadCalendarInBrowser}=await import('./support/dashboard-borac-browser.mjs');
      await verifyTrainingLoadCalendarInBrowser({server,cookie:teamCookie,matchDate,dashboardId:firstTeam.dashboard.id,
        matchId:match.activity.id,trainingId:otherActivity.id,recordedMetrics,artifacts:process.env.TRAINING_LOAD_CALENDAR_BROWSER_ARTIFACTS});
    }
    if (process.env.BORAC_SYSTEM_COMPONENT_PREVIEW) {
      const durationMetric = definition('duration');
      const partMetrics = [definition('distance_per_minute'), definition('maximal_running_speed')];
      for (const [key,unit] of [['hmld_sum','m/min'],['sprint_distance','m/min'],['exp_distance','m/min'],
        ['total_accelerations_decelerations','count/min'],['total_burst_brakes','count/min']]) {
        const input = definition(key);
        const id = randomUUID();
        await client.query(`insert into training_load.metric_definitions(id,key,label,owner_scope,state,created_by_user_id)
          values($1,$2,$3,'system','active',$4)`,[id,'preview_test_'+key,input.label+' per minute',actor]);
        await client.query("insert into training_load.metric_definition_scope_capabilities values($1,'session')",[id]);
        const ver = await one(client,`insert into training_load.metric_definition_versions
          (metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id,calculation)
          values($1,1,$2,'numeric','ratio',$3,$4) returning id`,[id,unit,actor,{kind:'ratio',inputs:[input.id,durationMetric.id],scale:1}]);
        await client.query('update training_load.metric_definitions set current_version_id=$2 where id=$1',[id,ver.id]);
        partMetrics.push({id,key:'preview_test_'+key,unit});
      }
      // The Borac replay's original evidence contains whole-match facts. The
      // two segment fixtures borrow those players with controlled drill facts.
      const {rows:drillOccasions} = await client.query("select id from training_load.metric_measurement_occasions where segment_id=any($1::uuid[])",[halves.map(half=>half.segmentId)]);
      const sumIds = snapshot.definitions.filter(metric=>metric.owner_scope==='system' && metric.calculation?.kind==='sum').map(metric=>metric.id);
      await client.query("insert into training_load.metric_definition_scope_capabilities select id,'component' from unnest($1::uuid[]) id on conflict do nothing",[sumIds]);
      for (const {id} of drillOccasions) await writeCalculatedValues(client,{occasionId:id,level:'drill',ownerTeamId:team,kinds:['sum']});
      const thresholds = Object.fromEntries(partMetrics.map(metric=>[metric.id,{
        sharedZones:GAME_LOAD_ZONES,targets:[{name:'game_reference',when:{},baseline:40}],
      }]));
      let reference;
      await client.query('begin');
      try {
        await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
        const table = await one(client,"insert into training_load.dashboard_reference_tables(club_id,name,created_by) values($1,'Borac component reference',$2) returning id",[club,actor]);
        const version = await one(client,"insert into training_load.dashboard_reference_versions(table_id,version,fixed_thresholds,created_by) values($1,1,$2,$3) returning id",[table.id,thresholds,actor]);
        for (const [i,metric] of partMetrics.entries()) {
          await client.query("insert into training_load.dashboard_reference_columns values($1,$2,$3,$4,$5,$6)",
            [version.id,metric.id,metric.unit,metric.key==='maximal_running_speed'?'max':'ratio',
              'session',i]);
        }
        await client.query("update training_load.dashboard_reference_versions set published=true,published_at=now() where id=$1",[version.id]);
        await client.query("update training_load.dashboard_reference_tables set published_version_id=$2 where id=$1",[table.id,version.id]);
        await client.query('commit');
        reference={tableId:table.id,versionId:version.id,targetName:'game_reference'};
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
      const sourceReference=await platformReference('','POST',{...createBody,requestId:randomUUID(),name:'Borac component reference',seedVersionId:reference.versionId});
      assert.equal(sourceReference.status,201,sourceReference.text);
      const publishedReference=await platformReference('/'+sourceReference.body.id+'/publish','POST',{requestId:randomUUID(),expectedRevision:sourceReference.body.revision});
      assert.equal(publishedReference.status,200,publishedReference.text);
      const series=partMetrics.map((metric,i)=>({
        id:metric.id,series_order:i+1,resolution_status:'resolved',axis:'primary',source_policy:'all_with_conflicts',
        data_scope_level:metric.key==='maximal_running_speed'?'component':'session',
        analytical_aggregation:metric.key==='maximal_running_speed'?'max':'ratio',
        aggregation_role_policy:'all_including_derived',coverage_policy:'complete_and_partial',pinned:false,
      }));
      const screen={
        widget:{...snapshot.widget,title:'Exercise Intensity',group_by:'component',presentation_config:null,
          display_config:{schemaVersion:1,tablePresentation:{componentRadar:true}}},
        series,
      };
      const platformParts=await seedReport(client,screen,{actor:platformActor,club,platform:true});
      const published=await server.api(platformCookie,dashboardApi+'/'+platformParts.dashboard.id+'/clone',{
        method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:publishedReference.body.publishedVersionId},
      });
      assert.equal(published.status,201,published.text);
      const teamParts=await seedReport(client,{widget:{...screen.widget,display_config:{...screen.widget.display_config,
        tableCriteria:Object.fromEntries(partMetrics.map(metric=>[metric.id,reference]))}},series},{actor,club,team,ownerScope:'team'});
      const endpoint=async dashboard=>{
        const page=await one(client,'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home',[dashboard.id]);
        return dashboardApi+'/'+dashboard.id+'/pages/'+page.id+'/query';
      };
      const systemEndpoint=await endpoint(published.body.dashboard);
      const teamEndpoint=await endpoint(teamParts.dashboard);
      const platformComponent=await server.api(platformCookie,systemEndpoint,{method:'POST',body:filter});
      assert.equal(platformComponent.status,200,platformComponent.text);
      assert.equal(platformComponent.body.systemPreview.status,'ready');
      assert.equal(platformComponent.body.widgets[0].series.length,7);
      assert.ok(platformComponent.body.widgets[0].series.every(series=>series.data?.current?.length===28
        && series.data.current.every(row=>row.fixedReference?.gameBaseline?.value===40
          && row.fixedReference.gameBaseline.tableId===publishedReference.body.publishedVersionId)),
      JSON.stringify(platformComponent.body.widgets[0].series.map(series=>[series.data?.current?.length,series.data?.current?.[0]?.fixedReference])));
      const scoped=await must(200,systemEndpoint,'POST',filter);
      assert.equal(scoped.systemPreview.missingMetrics,false);
      assert.equal(scoped.systemPreview.missingReferences,false);
      assert.ok(scoped.widgets[0].series.every(series=>series.data?.current?.every(row=>row.fixedReference?.gameBaseline?.tableId===publishedReference.body.publishedVersionId)));
      const orderedFacts=answer=>answer.widgets[0].series.map(entry=>entry.data?.current?.map(({athleteId,bucketKey,value,unit,fixedReference})=>
        [athleteId,bucketKey,value,unit,fixedReference?.gameBaseline?.value]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
      for (const half of [null,...halves]) {
        const body=half ? {...filter,componentId:half.id} : filter;
        const actual=half ? await must(200,systemEndpoint,'POST',body) : scoped;
        const control=await server.api(teamCookie,teamEndpoint,{method:'POST',body});
        assert.equal(control.status,200,control.text);
        const actualFacts=orderedFacts(actual);
        assert.equal(actualFacts.length,7);
        assert.ok(actualFacts.every(column=>column?.length===(half?14:28) && column.every(row=>Number.isFinite(row[2]) && row[4]===40)),JSON.stringify(actualFacts.map(column=>[column?.length,column?.[0]])));
        assert.deepEqual(actualFacts,orderedFacts(control.body));
        if(half) assert.ok(actualFacts.every(column=>column.every(row=>row[1]===half.id)));
      }
      const anotherActivity=await one(client,`insert into training.activities
        (activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,owner_scope,owner_team_id,origin,lifecycle_state,created_by_user_id)
        values('training_session','Other same-team session',$1,$2,'Europe/Sarajevo','team',$3,'manual','confirmed',$4) returning id`,
      [matchDate,'2026-12-06T10:00:00Z',team,actor]);
      const unrelatedHalf=await one(client,`insert into training.activity_components
        (activity_id,component_type_key,name_snapshot,sort_order,origin)
        select $1,key,'Other component',0,'manual' from training.component_types order by key limit 1 returning id`,[anotherActivity.id]);
      const foreignComponent=await must(200,systemEndpoint,'POST',{...filter,componentId:unrelatedHalf.id});
      assert.ok(foreignComponent.widgets[0].series.every(series=>!series.data?.current?.length));
      if (process.env.BORAC_SYSTEM_PREVIEW_ARTIFACTS) {
        const {verifyBoracComponentPreviewInBrowser}=await import('./support/dashboard-borac-browser.mjs');
        await verifyBoracComponentPreviewInBrowser({server,cookie,dashboard:published.body.dashboard,matchDate,
          activityId:match.activity.id,artifacts:process.env.BORAC_SYSTEM_PREVIEW_ARTIFACTS});
        await verifyBoracComponentPreviewInBrowser({server,cookie:platformCookie,dashboard:published.body.dashboard,matchDate,
          activityId:match.activity.id,artifacts:process.env.BORAC_SYSTEM_PREVIEW_ARTIFACTS,platform:true});
      }
      const teamLoadRoles=(await client.query("select role_id from public.permission_role_items where permission_word='load.view.team'")).rows;
      const setTeamLoad=async allowed=>{
        await client.query('begin');
        try {
          await takeFixtureCeilings(client);
          for (const {role_id} of teamLoadRoles) await reviseFixtureRole(client,'load.view.team',allowed,role_id);
          await client.query('commit');
        } catch (error) {
          await client.query('rollback');
          throw error;
        }
      };
      await setTeamLoad(false);
      const denied=await call(systemEndpoint,'POST',filter);
      assert.ok([403,404,409].includes(denied.status),denied.text);
      assert.equal(denied.body.widgets,undefined);
      await setTeamLoad(true);
      // Keep the unrelated Platform auto-discovery probes below independent.
      await client.query('begin');
      try {
        await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
        await client.query("update training_load.dashboard_reference_tables set archived=true where id=$1",[reference.tableId]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    }
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
      await client.query('update training_load.dashboard_reference_tables set archived=true where id=any($1::uuid[])',[[teamTable.id]]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    const unaffected=await server.api(platformCookie,
      platformPath.replace('/query', '/pages/' + platformPage.id + '/query'), {method:'POST',body:filter});
    assert.equal(unaffected.status,200,unaffected.text);
    assert.deepEqual(unaffected.body.widgets[0].series.flatMap(series=>
      series.data?.current?.[0]?.fixedReference?.gameBaseline?.value??[]).sort((a,b)=>a-b),[100,101,102]);
    if(process.env.SYSTEM_REFERENCE_BROWSER_ARTIFACTS){
      const {verifyClubReferenceSwitchingInBrowser,verifyPlatformSystemReferenceInBrowser}=await import('./support/dashboard-borac-browser.mjs');
      const draft=await call(referenceApi,'POST',{requestId:randomUUID(),name:'Reference switch test draft'});
      assert.equal(draft.status,201,draft.text);
      await verifyClubReferenceSwitchingInBrowser({server,cookie,artifacts:process.env.SYSTEM_REFERENCE_BROWSER_ARTIFACTS});
      await verifyPlatformSystemReferenceInBrowser({server,platformCookie,sourceVersionId:sourceVersion.id,artifacts:process.env.SYSTEM_REFERENCE_BROWSER_ARTIFACTS});
    }
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
      await client.query('update training_load.dashboard_reference_tables set archived=true where id=$1',[radarTableId]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    const archivedRadar = await server.api(platformCookie,
      platformPath.replace('/query', '/pages/' + platformPage.id + '/query'), { method:'POST',body:filter });
    assert.equal(archivedRadar.status,200,archivedRadar.text);
    assert.ok(archivedRadar.body.widgets[0].series.every(series =>
      !series.data?.current?.some(row => row.fixedReference?.gameBaseline)));
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
      const {id: activeTable} = await one(client, `insert into training_load.dashboard_reference_tables(club_id,name,created_by)
        values($1,'Active Game Reference',$2) returning id`, [club,actor]);
      const {id: activeVersion} = await one(client, `insert into training_load.dashboard_reference_versions(table_id,version,fixed_thresholds,created_by)
        select $1,1,fixed_thresholds,$2 from training_load.dashboard_reference_versions where id=$3 returning id`,
        [activeTable,actor,sourceVersion.id]);
      await client.query(`insert into training_load.dashboard_reference_columns(version_id,definition_id,unit,aggregation,data_level,sort_order)
        select $1,c.definition_id,c.unit,c.aggregation,c.data_level,c.sort_order from training_load.dashboard_reference_columns c
        join training_load.dashboard_reference_versions v on v.id=c.version_id where v.table_id=$2`, [activeVersion,radarTableId]);
      await client.query('update training_load.dashboard_reference_versions set published=true,published_at=now() where id=$1',[activeVersion]);
      await client.query('update training_load.dashboard_reference_tables set published_version_id=$2 where id=$1',[activeTable,activeVersion]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
    const activeRadar = await server.api(platformCookie,
      platformPath.replace('/query', '/pages/' + platformPage.id + '/query'), { method:'POST',body:filter });
    assert.equal(activeRadar.status,200,activeRadar.text);
    const activeBaselines = activeRadar.body.widgets[0].series.flatMap(series =>
      series.data?.current?.[0]?.fixedReference?.gameBaseline ?? []);
    assert.equal(activeBaselines.length,3);
    assert.ok(activeBaselines.every(ref=>ref.table==='Active Game Reference'));
    const storedPlatformWidget = await one(client, 'select revision, display_config from training_load.dashboard_widgets where id=$1', [platformReport.widget.id]);
    const disabled = await server.api(platformCookie, platformWidgetPath, { method: 'PATCH', body: {
      expectedWidgetRevision: storedPlatformWidget.revision,
      displayConfig: { ...storedPlatformWidget.display_config, tableColumns: [columns[0]] },
    } });
    assert.equal(disabled.status, 200, disabled.text);
    const disabledResult = await server.api(platformCookie, platformPath, { method: 'POST', body: filter });
    assert.equal(disabledResult.status, 200, disabledResult.text);
    assert.equal(Object.hasOwn(disabledResult.body, 'athletePositions'), false);
    const platformRows=platformResult.body.widgets[0].series.filter(series=>series.data?.current?.length===14);
    assert.equal(platformRows.length,9);
    const keys=series=>series.data.current.map(row=>[row.athleteId,row.bucketKey]).sort();
    for(const series of platformRows) assert.deepEqual(keys(series),keys(platformRows[0]));
    assert.equal(new Set(keys(platformRows[0]).map(JSON.stringify)).size,14);
    console.log('Platform report: nine metrics share 14 athlete row keys for the selected match.');
    for (const row of stored) if (!expected.has(row.id)) assert.equal(count(after, row.id), 0);
    const page = await one(client, 'select id from training_load.dashboard_pages where dashboard_id=$1 and is_home', [dashboard.id]);
    const pageRun = await measured(() => must(200, path + '/pages/' + page.id + '/query', 'POST', filter));
    assert.equal(pageRun.proofQueries, 1);
    for (const [id] of expected) assert.equal(count(pageRun.result, id), 14);
    await client.query('update public.teams set is_active=false where id=$1', [team]);
    const archivedTeam = await must(200, path + '/query', 'POST', filter);
    for (const [id] of expected) assert.equal(count(archivedTeam, id), 0);
    await client.query('update public.teams set is_active=true where id=$1', [team]);
    const noActivity = await must(200, path + '/query', 'POST', { dateFrom: matchDate, dateTo: matchDate });
    for (const [id, metric] of expected) if (metric.key !== 'total_distance') assert.equal(count(noActivity,id),0);
    const otherClub=await f.club('Other club');
    const otherTeam=await f.team(otherClub,'Other team');
    const otherMatch=await seedMatch(client,{club:otherClub,team:otherTeam,actor,versions,
      facts:snapshot.facts.filter(fact=>!fact.derived && fact.p === snapshot.facts[0].p && versions.has(fact.metric))});
    const foreignPlatform = await server.api(platformCookie,
      platformPath.replace('/query', '/pages/' + platformPage.id + '/query'),
      { method:'POST', body:{...filter,activityId:otherMatch.activity.id} });
    assert.equal(foreignPlatform.status,200,foreignPlatform.text);
    assert.ok(foreignPlatform.body.widgets[0].series.some(series => series.data?.current?.length));
    assert.ok(foreignPlatform.body.widgets[0].series.every(series =>
      !series.data?.current?.some(row => row.fixedReference?.gameBaseline)));
    const teamFilter = teamId => ({ clubIds: [], teamIds: [teamId], athleteIds: [], organizationOnly: true });
    const scopedMatch = await must(200, path + '/query', 'POST', { ...filter, shellFilter: teamFilter(team) });
    for (const [id] of expected) assert.equal(count(scopedMatch, id), 14);
    const outsideTeam = await must(200, path + '/query', 'POST', { ...filter, shellFilter: teamFilter(otherTeam) });
    for (const [id] of expected) assert.equal(count(outsideTeam, id), 0);
    const calendarUrl = `/api/training-load/calendar?dateFrom=${matchDate}&dateTo=${matchDate}&activityOrganizationOnly=true&teamIds=`;
    const scopedCalendar = await must(200, calendarUrl + team, 'GET');
    const foreignCalendar = await must(200, calendarUrl + otherTeam, 'GET');
    assert.ok(scopedCalendar.days.flatMap(day => day.items).some(item => item.activityId === match.activity.id));
    assert.ok(!foreignCalendar.days.flatMap(day => day.items).some(item => item.activityId === match.activity.id || item.activityId === otherMatch.activity.id));
    const foreignMatch=await must(200,path+'/query','POST',{...filter,activityId:otherMatch.activity.id});
    for (const [id] of expected) assert.equal(count(foreignMatch,id),0);
    if (process.env.BORAC_BROWSER_ARTIFACTS) {
      const { verifyBoracMetricReviewInBrowser } = await import('./support/dashboard-borac-browser.mjs');
      await verifyBoracMetricReviewInBrowser({
        server, cookie, matchDate, activityId: match.activity.id,
        freshReport: () => seedReport(client, snapshot, { actor, club }),
        artifacts: process.env.BORAC_BROWSER_ARTIFACTS,
      });
    }
    if (process.env.CLUB_HOME_CALENDAR_BROWSER_ARTIFACTS) {
      await client.query('select calendar.seed_club_event_types($1)',[club]);
      const opts = await server.api(teamCookie, '/api/calendar/events/types');
      assert.equal(opts.status, 200, opts.text);
      const eventTypeId = opts.body.types.find(type => type.kind === 'match')?.id;
      assert.ok(eventTypeId);
      const planName = 'Borac home calendar match plan';
      const created = await server.api(teamCookie, '/api/calendar/events', {method:'POST',body:{
        requestKey:randomUUID(), timezone:'Europe/Sarajevo', day:matchDate, eventTypeId, title:planName, targets:[{kind:'team',id:team}],
      }});
      assert.equal(created.status, 201, created.text);
      const ev = created.body.event;
      const attached = await server.api(teamCookie, '/api/calendar/events/'+ev.id+'/activities', {method:'POST',body:{
        requestKey:randomUUID(), expectedRevision:ev.revision, activityId:match.activity.id,
      }});
      assert.equal(attached.status, 200, attached.text);
      await client.query(`insert into training_load.planned_rpe_workspace_settings
        (owner_scope, owner_team_id, enabled, enabled_at) values ('team',$1,true,'2000-01-01T00:00:00Z') on conflict do nothing`, [team]);
      for (const [index, player] of [...match.people.values()].slice(0, 6).entries()) {
        const playerId = player.athleteId;
        const plan = await one(client, `insert into plans.plans
          (plan_type, created_by_user_id, athlete_id, name, status, week_start, is_active, is_edit_draft)
          values ('weekly',$1,$2,'Home fixture','active','2026-11-30',true,false) returning id`, [actor, playerId]);
        await client.query(`insert into training_load.plan_workspace_ownership
          (plan_id, owner_scope, owner_team_id) values ($1,'team',$2)`, [plan.id, team]);
        const day = await one(client, "insert into plans.plan_days (plan_id,date,day_order) values ($1,$2,7) returning id", [plan.id, matchDate]);
        const logical = randomUUID();
        await client.query(`insert into plans.plan_sessions
          (plan_day_id,name,am_pm,bta,session_order,logical_session_id,rpe_enabled,training_load_enabled)
          values ($1,$2,'PM','T',1,$3,true,true)`, [day.id, `Fixture session ${index + 1}`, logical]);
        if (index === 0) {
          const participant = await one(client, `select id from training.activity_participants where activity_id=$1 and athlete_id=$2`, [match.activity.id, playerId]);
          await client.query(`insert into training.activity_participant_session_links
            (activity_participant_id,athlete_id,logical_session_id,link_method,link_status,confirmed_at)
            values ($1,$2,$3,'manual','confirmed',now())`, [participant.id, playerId, logical]);
          await client.query(`insert into training_load.session_feedback
            (athlete_id,session_date,logical_session_id,source,rpe,duration_minutes)
            values ($1,$2,$3,'planned',6,90)`, [playerId, matchDate, logical]);
          const otherDay = await one(client, "insert into plans.plan_days (plan_id,date,day_order) values ($1,'2026-12-05',6) returning id", [plan.id]);
          const rpeOnly = randomUUID();
          await client.query(`insert into plans.plan_sessions
            (plan_day_id,name,am_pm,bta,session_order,logical_session_id,rpe_enabled,training_load_enabled)
            values ($1,'RPE without GPS','PM','T',1,$2,true,true)`, [otherDay.id, rpeOnly]);
          await client.query(`insert into training_load.session_feedback
            (athlete_id,session_date,logical_session_id,source,rpe,duration_minutes)
            values ($1,'2026-12-05',$2,'planned',5,45)`, [playerId, rpeOnly]);
        }
      }
      const firstPlayer = [...match.people.values()][0];
      const wellnessVersion = '7a386bd1-d25e-4651-9012-e76d9dc32559';
      const seedWellness = async (day, teamId, athleteId, completed) => {
        const schedule = await one(client, `insert into tests.test_schedules
          (test_version_id,schedule_kind,timezone,start_date,opens_time,closes_time,status,created_by_user_id,owner_scope,owner_team_id)
          values ($1,'one_time','UTC',$2,'07:00','09:00','active',$3,'team',$4) returning id`, [wellnessVersion, day, actor, teamId]);
        const times = [`${day}T07:00:00Z`, `${day}T09:00:00Z`];
        const occurrence = await one(client, `insert into tests.test_schedule_occurrences
          (schedule_id,scheduled_date,opens_at,closes_at,status,snapshot_test_version_id) values ($1,$2,$3,$4,'closed',$5) returning id`,
          [schedule.id, day, ...times, wellnessVersion]);
        const assignment = await one(client, `insert into tests.test_assignments
          (occurrence_id,athlete_id,snapshot_test_version_id,status,timezone,local_scheduled_date,opens_at,closes_at,completed_at)
          values ($1,$2,$3,$4,'UTC',$5,$6,$7,$8) returning id`,
          [occurrence.id, athleteId, wellnessVersion, completed ? 'completed' : 'pending', day, ...times, completed ? `${day}T08:00:00Z` : null]);
        if (completed) await client.query(`insert into tests.test_assessments
          (athlete_id,test_version_id,assignment_id,source,status,completed_at)
          values ($1,$2,$3,'coach_manual','completed',$4)`, [athleteId, wellnessVersion, assignment.id, `${day}T08:00:00Z`]);
      };
      await seedWellness(matchDate, team, firstPlayer.athleteId, true);
      await seedWellness('2026-12-05', team, firstPlayer.athleteId, false);
      await seedWellness('2026-12-04', otherTeam, [...otherMatch.people.values()][0].athleteId, true);
      const iconUrl = '/api/calendar?from=2026-11-30&to=2026-12-06&kinds=planned&include=homeWellness&teamIds=';
      const ownIcons = await server.api(cookie, iconUrl + team);
      assert.equal(ownIcons.status, 200, ownIcons.text);
      assert.deepEqual(ownIcons.body.homeWellnessDates, [matchDate]);
      const foreignIcons = await server.api(cookie, iconUrl + otherTeam);
      assert.equal(foreignIcons.status, 200, foreignIcons.text);
      assert.deepEqual(foreignIcons.body.homeWellnessDates, []);
      const platformIcons = await server.api(platformCookie, iconUrl + otherTeam);
      assert.deepEqual(platformIcons.body.homeWellnessDates, ['2026-12-04']);
      const playersWithPhotos = [...match.people.values()].slice(0, 6).map(({athleteId}) => athleteId);
      await client.query("update public.athletes set image_url = '/icons/icon-192.png' where id = any($1::uuid[])", [playersWithPhotos]);
      const foreignPlayerId = [...otherMatch.people.values()][0].athleteId;
      const forbidden = await server.api(cookie, `/api/athletes/${foreignPlayerId}/program-data?program=__weekly__&homeAthlete=uuid`);
      assert.equal(forbidden.status, 403, forbidden.text);
      const activeHomeDashboard = await server.api(cookie, dashboardApi + '/active', {method:'POST', body:{ dashboardId: dashboard.id }});
      assert.equal(activeHomeDashboard.status, 200, activeHomeDashboard.text);
      const {verifyClubHomeCalendar, verifyHomeAthleteFallback} = await import('./support/coach-home-calendar-browser.mjs');
      const input = { server, date:matchDate, club, team, matchName, planName, artifacts:process.env.CLUB_HOME_CALENDAR_BROWSER_ARTIFACTS };
      await verifyClubHomeCalendar({...input, cases:[{role:'club',cookie,load:true},{role:'platform',cookie:platformCookie,load:true}]});
      await client.query('begin');
      try {
        await takeFixtureCeilings(client);
        const {rows} = await client.query("select role_id from public.permission_role_items where permission_word='dashboards.view' order by role_id");
        for (const {role_id} of rows) await reviseFixtureRole(client,'dashboards.view',false,role_id);
        await client.query('commit');
      } catch (error) { await client.query('rollback'); throw error; }
      await verifyHomeAthleteFallback(server, cookie);
      await client.query('begin');
      try {
        await takeFixtureCeilings(client);
        const {rows} = await client.query("select role_id from public.permission_role_items where permission_word='load.view.team' order by role_id");
        for (const {role_id} of rows) await reviseFixtureRole(client,'load.view.team',false,role_id);
        await client.query('commit');
      } catch (error) { await client.query('rollback'); throw error; }
      const deniedIcons = await server.api(cookie, iconUrl + team);
      assert.equal(deniedIcons.status, 200, deniedIcons.text);
      assert.equal(Object.hasOwn(deniedIcons.body, 'homeWellnessDates'), false);
      await verifyClubHomeCalendar({...input, cases:[{role:'club_denied',cookie,load:false},{role:'team_denied',cookie:teamCookie,load:false}]});
    }
    if(process.env.BORAC_ATHLETE_REPORT) {
      // The teammates have recorded data, but a participant without a device
      // must not inherit their marker or their link.
      const account=await f.user('Untracked participant');
      const player=await one(client,`insert into public.athletes
        (athlete_id,first_name,last_name,full_name,display_name,user_id)
        values(nextval('public.athlete_generated_id_seq')::text,'No','Tracker','No Tracker','No Tracker',$1) returning id`,[account]);
      await client.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status,starts_at)
        values($1,$2,null,'club','active','2026-01-01'),($1,$2,$3,'team','active','2026-01-01')`,[player.id,club,team]);
      await client.query(`insert into training.activity_participants
        (activity_id,athlete_id,local_date,timezone_snapshot,participation_status)
        values($1,$2,$3,'Europe/Sarajevo','participated')`,[match.activity.id,player.id,matchDate]);
      const range=new URLSearchParams({from:matchDate,to:matchDate,today:new Date().toISOString().slice(0,10)});
      const own=await server.api(await server.cookieFor(account),'/api/training-load/athlete-reports/self/gps?'+range);
      assert.equal(own.status,200,own.text);
      assert.deepEqual(own.body,{activities:[]});
      const fact=snapshot.facts.find(row=>!row.derived&&versions.has(row.metric));
      for (const [label,options] of [['CSV',{method:'csv_import'}],['Other API',{source:'other'}],['Calculated only',{derivedOnly:true}]]) {
        // A team has a single active GPEXE connection. Only the other API needs a new one.
        const extra=await seedMatch(client,{club,team,actor,versions,facts:[fact],
          existingConnection:options.source?null:match.connection,...options});
        const viewer=await f.user(label);
        await client.query('update public.athletes set user_id=$1 where id=$2',[viewer,extra.people.get(fact.p).athleteId]);
        const response=await server.api(await server.cookieFor(viewer),'/api/training-load/athlete-reports/self/gps?'+range);
        assert.equal(response.status,200,response.text);
        assert.deepEqual(response.body,{activities:[]},label);
      }
    }
    await client.query("update public.user_club_roles set is_active=false where user_id=$1 and club_id=$2", [actor, club]);
    const revoked = await call(path + '/query', 'POST', filter);
    assert.ok([403, 404].includes(revoked.status), revoked.text);
    const denied = await call(path + '/metric-review', 'POST', { previewMetrics: true });
    assert.ok([403, 404].includes(denied.status), denied.text);
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({ rows: [...expected.values()].map(d => [d.key, 14]), revoked: revoked.status, beforeQueries: beforeRun.queries, queryCounts, proofCounts, pageQueries: pageRun.queries, pageMs: Math.round(pageRun.duration), samplesMs: samples.map(x => Math.round(x)) }));
  } finally {
    delete process.env.DASHBOARD_REFERENCES_ENABLED;
    await server?.stop();
    await database.drop();
  }
});
