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

async function seedMatch(client, {club, team, actor, facts, versions}) {
  const connection=await one(client,`insert into training_load.metric_source_connections
    (source_system,owner_scope,owner_team_id) values('gpexe','team',$1) returning id`,[team]);
  const activity=await one(client,`insert into training.activities
    (activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,owner_scope,owner_team_id,origin,lifecycle_state,created_by_user_id)
    values('training_session',$1,$2,$3,'Europe/Sarajevo','team',$4,'manual','confirmed',$5) returning id`,
    [matchName,matchDate,factDate,team,actor]);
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
        values($1,'api_import') returning id`,[eventParticipant.id]);
      people.set(fact.p,{athleteId:athlete.id,occasionId:occasion.id});
    }
    const person=people.get(fact.p);
    await client.query(`insert into training_load.metric_values
      (occasion_id,metric_definition_id,metric_definition_version_id,value_numeric,unit_at_capture,aggregation_role,coverage)
      values($1,$2,$3,$4,$5,$6,$7)`,[
      person.occasionId,fact.metric,versions.get(fact.metric),fact.value,fact.unit,
      fact.role,'complete',
    ]);
  }
  for(const {occasionId} of people.values()) {
    await writeCalculatedValues(client,{occasionId,level:'full',ownerTeamId:team});
  }
  return { activity, people };
}


test('existing Borac report confirms the nine selected-activity GPS series for all 14 replay athletes', { skip: !fixtureDirectory }, async () => {
  const load = async name => JSON.parse((await readFile(new URL(name, pathToFileURL(resolve(fixtureDirectory) + sep)), 'utf8')).replace(/^\uFEFF/, ''));
  const snapshot = await load('borac-replay.json');
  snapshot.definitions.push(...await load('borac-input-definitions.json'), ...await load('borac-nested-definitions.json'));
  snapshot.facts.push(...await load('borac-input-facts.json'), ...await load('borac-nested-facts.json'));
  snapshot.series = await load('borac-all-series.json');
  const database = await createPagesDatabase({ through: '202701151236', label: 'borac_metric_review' });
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
      displayConfig: { ...initialPlatformWidget.display_config, tableColumns: columns, tablePresentation:{boracGameRadar:true} },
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
    const radarMetrics = [...expected.values()].slice(0,3);
    let radarTableId;
    await client.query('begin');
    try {
      await client.query("select set_config('optimove.reference_writer',txid_current()::text,true)");
      const {id: tableId} = await one(client, `insert into training_load.dashboard_reference_tables(club_id,name,created_by)
        values($1,'Game Reference – Borac',$2) returning id`, [club,actor]);
      radarTableId = tableId;
      const policy = Object.fromEntries(radarMetrics.map((metric,index) => [metric.id, {
        sharedZones: GAME_LOAD_ZONES, targets: [{name:'game_reference',when:{},baseline:100+index}],
      }]));
      const {id: versionId} = await one(client, `insert into training_load.dashboard_reference_versions(table_id,version,fixed_thresholds,created_by)
        values($1,1,$2,$3) returning id`, [tableId,policy,actor]);
      for (const [index,metric] of radarMetrics.entries()) {
        await client.query(`insert into training_load.dashboard_reference_columns(version_id,definition_id,unit,aggregation,data_level,sort_order)
          values($1,$2,$3,'sum','session',$4)`, [versionId,metric.id,metric.unit,index]);
      }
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
    assert.deepEqual(plotted.sort((a,b)=>a-b), [100,101,102]);
    await client.query("select training_load.publish_reference_system_values($1,$2,$3,published_version_id) from training_load.dashboard_reference_tables where id=$3",[platformActor,club,radarTableId]);
    const systemReference = await one(client,'select id from training_load.dashboard_reference_system_templates where name=$1',['Game Reference – Borac']);
    const systemPublished = await server.api(platformCookie,dashboardApi+'/'+platformReport.dashboard.id+'/clone',{
      method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:systemReference.id},
    });
    assert.equal(systemPublished.status,201,systemPublished.text);
    const systemClone = dashboardApi+'/'+systemPublished.body.dashboard.id+'/clone';
    const clubDestination = {adoptTemplate:true,ownerScope:'club',ownerClubId:club};
    const {metricReview} = await must(200,systemClone,'POST',{...clubDestination,previewMetrics:true});
    assert.equal(metricReview.referenceOffer.id,systemReference.id);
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
    for (const clubReference of [radarTableId,'fcede942-851c-4579-91b9-2532212a1287']) {
      const denied = await must(404,systemClone,'POST',{...clubDestination,clubReference});
      assert.deepEqual(denied,{error:'notFound',message:'Reference not found.'});
    }
    await setVariablesView(true);
    const adoption = await must(201,systemClone,'POST',{
      ...clubDestination,clubReference:radarTableId,metricConfirmation:{revision:metricReview.revision,
        selections:metricReview.columns.map(column=>({seriesId:column.seriesId,metricDefinitionId:column.options.find(option=>option.id===option.sourceId)?.id??column.suggestedId??null}))},
    });
    const adoptedWidget=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',[adoption.dashboard.id]);
    assert.equal(Object.values(adoptedWidget.display_config.tableCriteria)[0].tableId,radarTableId);
    const firstTeam=await must(201,dashboardApi+'/'+adoption.dashboard.id+'/clone','POST',{
      adoptTemplate:true,ownerScope:'team',ownerTeamId:team,
    });
    const firstTeamWidget=await one(client,'select display_config from training_load.dashboard_widgets where dashboard_id=$1',[firstTeam.dashboard.id]);
    assert.deepEqual(firstTeamWidget.display_config.tableCriteria,adoptedWidget.display_config.tableCriteria);
    const secondPublished = await server.api(platformCookie,dashboardApi+'/'+platformReport.dashboard.id+'/clone',{
      method:'POST',body:{publishSystemTemplate:true,systemReferenceTemplateId:systemReference.id,name:'Daily Report – Borac new assignment'},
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
        select $1,1,fixed_thresholds,$2 from training_load.dashboard_reference_versions where table_id=$3 returning id`,
        [activeTable,actor,radarTableId]);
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
