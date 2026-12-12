import {seedGalleryMeasurements} from './support/dashboard-gallery-seed.mjs';
import {before,after,test} from 'node:test';import assert from 'node:assert/strict';import crypto from 'node:crypto';import pg from 'pg';
import {startDashboardShellFixture} from './support/dashboard-shell-fixture.mjs';import {draft} from './fixtures/dashboard-simple/contracts.mjs';
let world,q,actor,dashboard,home,definitions;const saved=[];
const period={dateFrom:'2026-11-01',dateTo:'2026-11-07',timeZone:'UTC'};
async function api(path,body,method='POST',account=actor){const r=await fetch(world.baseUrl+path,{method,headers:{Cookie:`optimove_session=${account.sessionToken}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();return{status:r.status,text,body:JSON.parse(text)}}

before(async()=>{
 world=await startDashboardShellFixture({envOverrides:{DASHBOARD_PAGES_ENABLED:'true',DASHBOARD_REFERENCES_ENABLED:'true',DASHBOARD_SIMPLE_MODE:'enabled',DASHBOARD_SIMPLE_BUDGET_VERIFIED:'true',DASHBOARD_SIMPLE_SESSION_AFFINITY_VERIFIED:'true',DASHBOARD_SIMPLE_PREVIEW_MAX_ACTIVE:'1',DASHBOARD_SIMPLE_KEY_ID:'gallery-http-test',DASHBOARD_SIMPLE_KEY_BASE64:crypto.randomBytes(32).toString('base64')}});
 q=new pg.Client({connectionString:world.databaseUrl});await q.connect();actor=world.accounts[0];
 dashboard=(await api('/api/training-load/dashboards',{name:'Gallery HTTP'})).body.dashboard;assert.ok(dashboard);
 home=(await q.query('select id from training_load.dashboard_pages where dashboard_id=$1',[dashboard.id])).rows[0].id;
 for(const athlete of world.ids.athleteIds.slice(0,2)){
  const activity=(await q.query("insert into training.activities(activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,owner_scope,owner_club_id,origin,lifecycle_state,created_by_user_id) values('training_session','Gallery session','2026-11-03','2026-11-03T10:00Z','UTC','club',$1,'manual','confirmed',$2) returning id",[world.ids.clubA,actor.id])).rows[0].id;
  await q.query("insert into training.activity_participants(activity_id,athlete_id,local_date,timezone_snapshot,participation_status) values($1,$2,'2026-11-03','UTC','participated')",[activity,athlete]);
 }
});
after(async()=>{await q?.end();await world?.stop()});
for(const kind of ['area','horizontal_bar','heatmap','boxplot'])test(kind+': real preview → atomic save/replay → saved query uses the same chart model',async()=>{
 const inputDraft=draft();inputDraft.title=kind;inputDraft.metricRef={kind:'builtin',key:'session_count'};inputDraft.athleteSelection={mode:'allAuthorized'};
 inputDraft.view={type:kind==='area'?'line_chart':'bar_chart',groupBy:'day',dataScopeLevel:'day',analyticalAggregation:['heatmap','boxplot'].includes(kind)?'none':'sum',chartKind:kind};
 const input={contractVersion:1,context:{kind:'legacyDashboard',period},draftRef:{draftId:inputDraft.draftId,draftVersion:1},draft:inputDraft,editTarget:null};
 const preview=await api(`/api/training-load/dashboards/${dashboard.id}/simple/preview`,input);assert.equal(preview.status,200,preview.text);assert.equal(preview.body.status,'valid',preview.text);assert.ok(preview.body.widgetResult.gallery);
 const body={requestId:crypto.randomUUID(),requestIssuedAt:preview.body.requestIssuedAt,resolvedPeriod:preview.body.resolvedPeriod,previewToken:preview.body.previewToken,input};
 const save=await api(`/api/training-load/dashboards/${dashboard.id}/simple/widgets`,body);assert.equal(save.status,200,save.text);
 const replay=await api(`/api/training-load/dashboards/${dashboard.id}/simple/widgets`,body);assert.equal(replay.status,200,replay.text);assert.equal(replay.body.widgetId,save.body.widgetId);
 const w=(await q.query('select * from training_load.dashboard_widgets where id=$1',[save.body.widgetId])).rows[0];assert.deepEqual(w.presentation_config.chartShape.seriesIds,[save.body.seriesId]);
 const query=await api(`/api/training-load/dashboards/${dashboard.id}/query`,{dateFrom:period.dateFrom,dateTo:period.dateTo});assert.equal(query.status,200,query.text);const result=query.body.widgets.find(w=>w.widgetId===save.body.widgetId);assert.ok(result.gallery);
 assert.deepEqual(result.gallery.groups,preview.body.widgetResult.gallery.groups);assert.equal(result.gallery.status,'ready',JSON.stringify(result));saved.push({widget:w,receipt:save.body});
});
test('Page query and copy remap shape bindings, preserve source, and keep constrained-empty empty',async()=>{
 await q.query('update training_load.dashboard_pages_activation set enabled=true');
 const target=(await q.query("insert into training_load.dashboard_pages(dashboard_id,name,position) values($1,'Copies',1) returning *",[dashboard.id])).rows[0];
 const source=saved[0].widget;
 const copied=await api(`/api/training-load/dashboards/${dashboard.id}/pages/${home}/widgets/${source.id}/copy`,{requestId:crypto.randomUUID(),requestIssuedAt:new Date().toISOString(),destinationPageId:target.id,expectedWidgetRevision:source.revision,expectedPageRevision:target.revision});assert.equal(copied.status,200,copied.text);
 const created=(await q.query('select * from training_load.dashboard_widgets where id=$1',[copied.body.receipt.widgetId])).rows[0];assert.notDeepEqual(created.presentation_config.chartShape.seriesIds,source.presentation_config.chartShape.seriesIds);
 const query=await api(`/api/training-load/dashboards/${dashboard.id}/pages/${target.id}/query`,period);assert.equal(query.status,200,query.text);assert.equal(query.body.widgets[0].gallery.status,'ready');
 const empty=await api(`/api/training-load/dashboards/${dashboard.id}/pages/${target.id}/query`,{...period,shellFilter:{clubIds:[],teamIds:[],athleteIds:[]}});assert.equal(empty.status,200,empty.text);assert.equal(empty.body.widgets[0].series[0].status,'ok');assert.deepEqual(empty.body.widgets[0].gallery.groups,[]);assert.equal(empty.body.widgets[0].gallery.status,'empty');
});
test('the platform pilot and club Pages expose chart shapes through their respective editors',async()=>{
 const cap=await api(`/api/training-load/dashboards/${dashboard.id}` ,null,'GET');assert.equal(cap.body.chartShapes,true);
 const club=world.accounts.find(a=>a.role==='club_admin');const own=(await api('/api/training-load/dashboards',{name:'Coach ordinary'},'POST',club)).body.dashboard;
 const detail=await api(`/api/training-load/dashboards/${own.id}`,null,'GET',club);
 assert.equal(detail.body.chartShapes,true);assert.equal(detail.body.simplePreview,undefined);
 const page=(await q.query("select id,revision from training_load.dashboard_pages where dashboard_id=$1",[own.id])).rows[0];
 const url="/api/training-load/dashboards/"+own.id+"/pages/"+page.id+"/widgets";
 const created=await api(url,{expectedPageRevision:page.revision,widgetType:"line_chart",title:"Scoped shape",widgetOrder:1,x:0,y:0,width:6,height:5,mobileOrder:1,groupBy:"day"},"POST",club);
 assert.equal(created.status,200,created.text);
 const widgetId=created.body.widgetId;
 const snapshot=async()=>(await q.query("select title,revision,presentation_config from training_load.dashboard_widgets where id=$1",[widgetId])).rows[0];
 const before=await snapshot();
 await q.query("update public.user_workspace_preferences set workspace_type='team',scope_id=$2 where user_id=$1",[club.id,world.ids.teamA]);
 try {
  const denied=await api(url+"/"+widgetId,{expectedWidgetRevision:before.revision,title:"Wrong workspace",chartShape:null},"PATCH",club);
  assert.deepEqual([denied.status,denied.body],[404,{error:"notFound"}]);
  assert.deepEqual(await snapshot(),before);
 } finally {
  await q.query("update public.user_workspace_preferences set workspace_type='club',scope_id=$2 where user_id=$1",[club.id,world.ids.clubA]);
 }
 const permitted=await api(url+"/"+widgetId,{expectedWidgetRevision:before.revision,title:"Correct workspace",chartShape:null},"PATCH",club);
 assert.equal(permitted.status,200,permitted.text);
});
for(const kind of ['combined','scatter','stacked'])test(kind+': real measured inputs produce paired or declared-component chart data',async()=>{
 definitions??=await seedGalleryMeasurements(q,{actorId:actor.id,clubId:world.ids.clubA,athleteIds:world.ids.athleteIds});
 const revision=(await q.query('select revision from training_load.dashboards where id=$1',[dashboard.id])).rows[0].revision;
 const position=(await q.query('select coalesce(max(y+height),0)::int y,coalesce(max(widget_order)+1,0)::int n from training_load.dashboard_widgets where dashboard_id=$1',[dashboard.id])).rows[0];
 const created=await api(`/api/training-load/dashboards/${dashboard.id}/widgets`,{expectedDashboardRevision:revision,widgetType:'bar_chart',title:kind,groupBy:'day',widgetOrder:position.n,x:0,y:position.y,width:6,height:4,mobileOrder:position.n});assert.equal(created.status,201,created.text);
 const widgetId=created.body.widgetId,ids=[];let widgetRevision=1;
 for(const [i,definition]of definitions.entries()){
  const added=await api(`/api/training-load/dashboards/${dashboard.id}/widgets/${widgetId}/series`,{expectedWidgetRevision:widgetRevision,seriesOrder:i,metricDefinitionId:definition.id,axis:i?'secondary':'primary',sourcePolicy:'manual',dataScopeLevel:'session',analyticalAggregation:'none'});assert.equal(added.status,201,added.text);ids.push(added.body.seriesId);widgetRevision=added.body.widgetRevision;
 }
 const shape={schemaVersion:1,kind,seriesIds:ids,...(kind==='stacked'?{additive:true}:{}),...(kind==='combined'?{bindings:ids.map((seriesId,i)=>({seriesId,mark:i?'line':'bar',axis:i}))}:{})};
 const configured=await api(`/api/training-load/dashboards/${dashboard.id}/widgets/${widgetId}`,{expectedWidgetRevision:widgetRevision,presentation:{mode:'replace',value:{schemaVersion:1,chartShape:shape}}},'PATCH');assert.equal(configured.status,200,configured.text);
 const result=await api(`/api/training-load/dashboards/${dashboard.id}/query`,{dateFrom:period.dateFrom,dateTo:period.dateTo});assert.equal(result.status,200,result.text);const plot=result.body.widgets.find(w=>w.widgetId===widgetId).gallery;assert.equal(plot.status,'ready',JSON.stringify(plot));assert.equal(plot.groups.length,6);assert.deepEqual(plot.groups.map(g=>g.values).sort((a,b)=>a[0]-b[0]),[[10,20],[10,20],[20,40],[20,40],[30,60],[30,60]]);if(kind==='stacked')assert.deepEqual(plot.groups.map(g=>g.total).sort((a,b)=>a-b),[30,30,60,60,90,90]);
});
test('clone remaps every gallery series reference to the new widget identities',async()=>{
 await q.query('update training_load.dashboards set is_template=true where id=$1',[dashboard.id]);
 const cloned=await api(`/api/training-load/dashboards/${dashboard.id}/clone`,{name:'Gallery clone'});assert.equal(cloned.status,201,cloned.text);
 const widgets=(await q.query('select * from training_load.dashboard_widgets where dashboard_id=$1',[cloned.body.dashboard.id])).rows;assert.ok(widgets.length>=4);
 for(const w of widgets){const ids=(await q.query('select id from training_load.dashboard_widget_series where widget_id=$1',[w.id])).rows.map(s=>s.id);assert.deepEqual(w.presentation_config.chartShape.seriesIds,ids);}
});

test('Page gallery previews and atomically creates every shape with matching values and replay',async()=>{
 await q.query('update training_load.dashboard_pages_activation set enabled=true');
 definitions??=await seedGalleryMeasurements(q,{actorId:actor.id,clubId:world.ids.clubA,athleteIds:world.ids.athleteIds});
 const club=world.accounts.find(a=>a.role==='club_admin');
 const created=await api('/api/training-load/dashboards',{name:'New shape gallery'},'POST',club);
 assert.equal(created.status,201,created.text);
 const d=created.body.dashboard;
 const {id:pageId}=(await q.query('select id from training_load.dashboard_pages where dashboard_id=$1',[d.id])).rows[0];
 const url=`/api/training-load/dashboards/${d.id}/pages/${pageId}`;
 for(const kind of ['area','horizontal_bar','heatmap','boxplot','combined','scatter','stacked']){
  const multi=['combined','scatter','stacked'].includes(kind);
  const measure=['heatmap','boxplot'].includes(kind);
  const galleryDraft={kind,title:`New ${kind}`,groupBy:'day',series:definitions.slice(0,multi?2:1).map((def,i)=>({
   metricDefinitionId:def.id,dataScopeLevel:'session',analyticalAggregation:measure?'none':'sum',
   ...(kind==='combined'?{mark:i?'line':'bar',axis:i?'secondary':'primary'}:{}),
  })),...(kind==='stacked'?{additive:true}:{})};
  const preview=await api(url+'/query',{...period,galleryDraft},'POST',club);
  assert.equal(preview.status,200,preview.text);
  assert.equal(preview.body.result.gallery.status,'ready',preview.text);
  const count=async()=>(await q.query('select count(*)::int n from training_load.dashboard_widgets where page_id=$1 and title=$2',[pageId,galleryDraft.title])).rows[0].n;
  assert.equal(await count(),0);
  const state=await api(url,null,'GET',club);
  const body={requestId:crypto.randomUUID(),requestIssuedAt:preview.body.requestIssuedAt,draft:galleryDraft,
   expectedDashboardRevision:state.body.dashboard.revision,expectedPageRevision:state.body.page.revision};
  const save=await api(url+'/gallery',body,'POST',club);
  assert.equal(save.status,200,save.text);
  assert.equal(await count(),1);
  const replay=await api(url+'/gallery',body,'POST',club);
  assert.deepEqual(replay.body,save.body);
  assert.equal(await count(),1);
  const saved=await api(url+'/query',{...period,widgetIds:[save.body.widgetId]},'POST',club);
  assert.equal(saved.status,200,saved.text);
  assert.deepEqual(saved.body.widgets[0].gallery.groups,preview.body.result.gallery.groups);
 }
});

test('new Radar uses measured team reference and binds the newly saved series IDs',async()=>{
 await q.query('update training_load.dashboard_pages_activation set enabled=true');
 const club=world.accounts.find(a=>a.role==='team_coach');
 const measured=await seedGalleryMeasurements(q,{actorId:actor.id,clubId:world.ids.clubA,teamId:world.ids.teamA,athleteIds:world.ids.athleteIds,
  entryMethod:'csv_import',labels:['Radar distance A','Radar distance B','Radar distance C']});
 const created=await api('/api/training-load/dashboards',{name:'New Radar gallery'},'POST',club);
 assert.equal(created.status,201,created.text);
 const d=created.body.dashboard;
 const page=(await q.query('select * from training_load.dashboard_pages where dashboard_id=$1',[d.id])).rows[0];
 const url=`/api/training-load/dashboards/${d.id}/pages/${page.id}`;
 const draft={kind:'radar',title:'Radar profile',groupBy:'cohort',teamId:world.ids.teamA,series:measured.map(def=>({
  metricDefinitionId:def.id,dataScopeLevel:'session',analyticalAggregation:'sum',
 }))};
 const preview=await api(url+'/query',{...period,galleryDraft:draft},'POST',club);
 assert.equal(preview.status,200,preview.text);
 assert.equal(preview.body.result.references.axes.length,3);
 assert.equal(preview.body.result.references.status,'ready',preview.text);
 const body={requestId:crypto.randomUUID(),requestIssuedAt:preview.body.requestIssuedAt,draft,
  expectedDashboardRevision:d.revision,expectedPageRevision:page.revision};
 const denied=await api(url+'/gallery',body,'POST',world.accounts.find(a=>a.role==='athlete'));
 assert.equal(denied.status,404,denied.text);
 const saved=await api(url+'/gallery',body,'POST',club);
 assert.equal(saved.status,200,saved.text);
 const stored=(await q.query('select presentation_config from training_load.dashboard_widgets where id=$1',[saved.body.widgetId])).rows[0];
 const ids=(await q.query('select id from training_load.dashboard_widget_series where widget_id=$1 order by series_order',[saved.body.widgetId])).rows.map(row=>row.id);
 assert.deepEqual(stored.presentation_config.referenceConfig.axes.map(axis=>axis.seriesId),ids);
 const queried=await api(url+'/query',{...period,widgetIds:[saved.body.widgetId]},'POST',club);
 assert.equal(queried.status,200,queried.text);
 assert.deepEqual(queried.body.widgets[0].references.axes.map(axis=>axis.points),preview.body.result.references.axes.map(axis=>axis.points));
 const snapshot=async()=>(await q.query(`select
  (select to_jsonb(w) from training_load.dashboard_widgets w where w.id=$1) widget,
  (select jsonb_agg(to_jsonb(s) order by s.id) from training_load.dashboard_widget_series s where s.widget_id=$1) series,
  (select to_jsonb(p) from training_load.dashboard_page_requests p where p.initiator_user_id=$2 and p.request_id=$3) page_receipt,
  (select to_jsonb(r) from training_load.dashboard_reference_requests r where r.actor_id=$2 and r.request_id=$3) reference_receipt`,
 [saved.body.widgetId,club.id,body.requestId])).rows[0];
 const before=await snapshot();
 await q.query("insert into public.user_club_roles(user_id,club_id,role,is_active) values($1,$2,'club_admin',true)",[club.id,world.ids.clubA]);
 await q.query("update public.user_workspace_preferences set workspace_type='club',scope_id=$2 where user_id=$1",[club.id,world.ids.clubA]);
 try{
  const replay=await api(url+'/gallery',body,'POST',club);
  assert.deepEqual([replay.status,replay.body],[404,{error:'notFound'}]);
  assert.deepEqual(await snapshot(),before);
 }finally{
  await q.query("update public.user_workspace_preferences set workspace_type='team',scope_id=$2 where user_id=$1",[club.id,world.ids.teamA]);
  await q.query("delete from public.user_club_roles where user_id=$1 and club_id=$2",[club.id,world.ids.clubA]);
 }
 const setReferencesClosed=async closed=>{
  await q.query('begin');
  try{
   await q.query("select set_config('optimove.permission_actor',$1||':'||pg_current_xact_id()::text,true)",[actor.id]);
   await q.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[world.ids.clubA]]);
   if(closed)await q.query("insert into public.club_permission_ceiling(club_id,module_word,closed_by_user_id,reason) values($1,'data_configuration',$2,'Radar replay test')",[world.ids.clubA,actor.id]);
   else await q.query("delete from public.club_permission_ceiling where club_id=$1 and module_word='data_configuration'",[world.ids.clubA]);
   await q.query("insert into public.club_permission_ceiling_changes(club_id,module_word,action,performed_by_user_id,reason) values($1,'data_configuration',$2,$3,'Radar replay test')",[world.ids.clubA,closed?'close':'open',actor.id]);
   await q.query('commit');
  }catch(error){await q.query('rollback');throw error;}
 };
 assert.deepEqual((await api(url+'/gallery',body,'POST',club)).body,saved.body);
 await setReferencesClosed(true);
 try{
  const detail=await api(url,null,'GET',club);
  assert.equal(detail.status,200,detail.text);
  assert.equal(detail.body.canManage,true,'dashboard management remains available');
  const references=await api('/api/training-load/reference-tables/options',null,'GET',club);
  assert.equal(references.status,404,references.text);
  const replay=await api(url+'/gallery',body,'POST',club);
  assert.deepEqual([replay.status,replay.body],[404,{error:'notFound'}]);
  const status=await api(`/api/training-load/dashboards/${d.id}/pages/requests/${body.requestId}`,null,'GET',club);
  assert.deepEqual([status.status,status.body],[200,{status:'notRecorded',requestId:body.requestId,retrySameRequest:true}]);
  assert.deepEqual(await snapshot(),before);
 }finally{await setReferencesClosed(false);}
 assert.deepEqual((await api(url+'/gallery',body,'POST',club)).body,saved.body);
});

test('new Radar shows actual club values against a published reference before saving',async()=>{
 await q.query('update training_load.dashboard_pages_activation set enabled=true');
 const club=world.accounts.find(a=>a.role==='club_admin');
 const ids=world.ids.athleteIds.slice(0,3);
 const measured=await seedGalleryMeasurements(q,{actorId:actor.id,clubId:world.ids.clubA,athleteIds:ids,labels:['Preset A','Preset B','Preset C']});
 const position=(await q.query('select id from public.sport_positions order by sort_order limit 1')).rows[0].id;
 await q.query('begin');
 try{
  await q.query("select set_config('optimove.position_actor',$1||':'||pg_current_xact_id()::text,true)",[club.id]);
  for(const id of ids)await q.query("insert into public.athlete_positions(athlete_id,club_id,position_id,set_by_user_id,basis,request_key,request_hash) values($1,$2,$3,$4,'club_admin',gen_random_uuid(),repeat('a',64))",[id,world.ids.clubA,position,club.id]);
  await q.query('commit');
 }catch(error){await q.query('rollback');throw error;}
 const reference='/api/training-load/reference-tables';
 const made=await api(reference,{requestId:crypto.randomUUID(),name:'Radar benchmarks'},'POST',club);
 assert.equal(made.status,201,made.text);
 const table=reference+'/'+made.body.id;
 const edited=await api(table+'/draft',{requestId:crypto.randomUUID(),expectedRevision:1,draft:{
  columns:measured.map((def,order)=>({definitionId:def.id,unit:'m',aggregation:'sum',dataLevel:'session',order})),
  rows:[{positionId:position,order:0}],valueKinds:[{key:'target',name:'Target',order:0}],
  cells:measured.map(def=>({positionId:position,definitionId:def.id,valueKey:'target',value:100})),
 }},'PATCH',club);
 assert.equal(edited.status,200,edited.text);
 const published=await api(table+'/publish',{requestId:crypto.randomUUID(),expectedRevision:edited.body.revision},'POST',club);
 assert.equal(published.status,200,published.text);
 const dash=await api('/api/training-load/dashboards',{name:'Club Radar'},'POST',club);
 assert.equal(dash.status,201,dash.text);
 const page=(await q.query('select * from training_load.dashboard_pages where dashboard_id=$1',[dash.body.dashboard.id])).rows[0];
 const url=`/api/training-load/dashboards/${dash.body.dashboard.id}/pages/${page.id}`;
 const draft={kind:'radar',title:'Club comparison',groupBy:'athlete',tableId:made.body.id,versionId:published.body.publishedVersionId,
  anchorKey:'target',series:measured.map(def=>({metricDefinitionId:def.id,dataScopeLevel:'session',analyticalAggregation:'sum'}))};
 const preview=await api(url+'/query',{...period,galleryDraft:draft},'POST',club);
 assert.equal(preview.status,200,preview.text);
 assert.equal(preview.body.result.references.status,'ready',preview.text);
 assert.equal(preview.body.result.references.axes[0].points.length,3);
 assert.ok(preview.body.result.references.axes.every(axis=>axis.points.every(point=>Number.isFinite(point.normalized))));
 const saved=await api(url+'/gallery',{requestId:crypto.randomUUID(),requestIssuedAt:preview.body.requestIssuedAt,draft,
  expectedDashboardRevision:dash.body.dashboard.revision,expectedPageRevision:page.revision},'POST',club);
 assert.equal(saved.status,200,saved.text);
 const result=await api(url+'/query',{...period,widgetIds:[saved.body.widgetId]},'POST',club);
 assert.equal(result.status,200,result.text);
 assert.deepEqual(result.body.widgets[0].references.axes.map(axis=>axis.points),preview.body.result.references.axes.map(axis=>axis.points));
});

test('Advanced table preview reads staged measurements and leaves the saved widget intact',async()=>{
 await q.query('update training_load.dashboard_pages_activation set enabled=true');
 const club=world.accounts.find(a=>a.role==='club_admin');
 const measures=await seedGalleryMeasurements(q,{actorId:actor.id,clubId:world.ids.clubA,athleteIds:world.ids.athleteIds,
  labels:['Preview distance A','Preview distance B','Preview distance C']});
 const made=await api('/api/training-load/dashboards',{name:'Advanced preview table'},'POST',club);
 assert.equal(made.status,201,made.text);
 const dash=made.body.dashboard;
 const page=(await q.query('select * from training_load.dashboard_pages where dashboard_id=$1',[dash.id])).rows[0];
 const url=`/api/training-load/dashboards/${dash.id}/pages/${page.id}`;
 const create=await api(url+'/widgets',{expectedPageRevision:page.revision,widgetType:'table',title:'Stored title',
  widgetOrder:1,x:0,y:0,width:6,height:5,mobileOrder:1,groupBy:'athlete'},'POST',club);
 assert.equal(create.status,200,create.text);
 const widgetId=create.body.widgetId;
 const stamped=(await q.query('select revision from training_load.dashboard_widgets where id=$1',[widgetId])).rows[0];
 const draft={widgetId,expectedWidgetRevision:stamped.revision,title:'Preview title',widgetType:'table',groupBy:'athlete',localFilterOverride:null,
  series:[measures[1],measures[0]].map((def,index)=>({draftId:crypto.randomUUID(),settings:{
   metricDefinitionId:def.id,seriesOrder:index+1,dataScopeLevel:'session',analyticalAggregation:'sum',
   sourcePolicy:'all_with_conflicts',coveragePolicy:'complete_and_partial',aggregationRolePolicy:'standalone_and_source_rollup',axis:'primary',
  }}))};
 const response=await api(url+'/query',{...period,advancedPreview:draft},'POST',club);
 assert.equal(response.status,200,response.text);
 assert.equal(response.body.widget.title,'Preview title');
 assert.deepEqual(response.body.widget.series.map(item=>item.metric_definition_id),[measures[1].id,measures[0].id]);
 assert.ok(response.body.result.series.every(item=>item.data.current.some(row=>typeof row.value==='number')));
 const persistent=(await q.query('select w.title,w.revision,(select count(*)::int from training_load.dashboard_widget_series s where s.widget_id=w.id) count from training_load.dashboard_widgets w where w.id=$1',[widgetId])).rows[0];
 assert.deepEqual(persistent,{title:'Stored title',revision:stamped.revision,count:0});
 const stale=await api(url+'/query',{...period,advancedPreview:{...draft,expectedWidgetRevision:stamped.revision+1}},'POST',club);
 assert.equal(stale.status,409,stale.text);
 const denied=await api(url+'/query',{...period,advancedPreview:draft},'POST',world.accounts.find(a=>a.role==='athlete'));
 assert.equal(denied.status,404,denied.text);
});

test('table display configuration writes and resets require the dashboard workspace', async () => {
 const club = world.accounts.find(account => account.role === 'club_admin');
 const made = await api('/api/training-load/dashboards', {name:'Scoped table settings'}, 'POST', club);
 assert.equal(made.status, 201, made.text);
 const dash = made.body.dashboard;
 const page = (await q.query('select id,revision from training_load.dashboard_pages where dashboard_id=$1',[dash.id])).rows[0];
 const legacy = '/api/training-load/dashboards/' + dash.id + '/widgets';
 const pages = '/api/training-load/dashboards/' + dash.id + '/pages/' + page.id + '/widgets';
 const config = {schemaVersion:1,tableColumns:[{key:'date',position:0}],tableDimensions:['date'],
  tableCriteria:{[crypto.randomUUID()]:{tableId:crypto.randomUUID(),versionId:crypto.randomUUID()}}};
 const create = {widgetType:'table',title:'Scoped config',widgetOrder:1,x:0,y:0,width:6,height:5,mobileOrder:1,groupBy:'day',displayConfig:config};
 const initial = await api(pages,{...create,expectedPageRevision:page.revision},'POST',club);
 assert.equal(initial.status,200,initial.text);
 const widgetId = initial.body.widgetId;
 const rows = async () => (await q.query(
  'select id,title,revision,display_config from training_load.dashboard_widgets where dashboard_id=$1 order by id',[dash.id])).rows;
 const before = await rows();
 const pageRevision = (await q.query('select revision from training_load.dashboard_pages where id=$1',[page.id])).rows[0].revision;
 const dashRevision = (await q.query('select revision from training_load.dashboards where id=$1',[dash.id])).rows[0].revision;
 const updated = {...config,tableDimensions:['date','athlete'],tablePresentation:{freezeColumns:2,freezeHeader:true,zoneChips:true,
  componentRadar:true,componentTableCustom:true,componentTableColumns:{'builtin:duration_minutes':{aggregation:'sum',tableOnly:true}}}};
 const changeWorkspace = (type,id) => q.query('update public.user_workspace_preferences set workspace_type=$2,scope_id=$3 where user_id=$1',[club.id,type,id]);
 await q.query("insert into public.user_team_roles(user_id,team_id,role,is_active) values($1,$2,'team_coach',true)",[club.id,world.ids.teamA]);
 await changeWorkspace('team',world.ids.teamA);
 try {
  const list = '/api/training-load/dashboards';
  const legacyList = await api(list,null,'GET',club);
  const scopedList = await api(list+'?activeWorkspaceOnly=true',null,'GET',club);
  assert.equal(legacyList.status,200,legacyList.text);
  assert.equal(scopedList.status,200,scopedList.text);
  assert.ok(legacyList.body.dashboards.some(row=>row.id===dash.id));
  assert.ok(!scopedList.body.dashboards.some(row=>row.id===dash.id));
  const otherSpace = await api(list+'/'+dash.id,null,'GET',club);
  assert.equal(otherSpace.status,200,otherSpace.text);
  assert.equal(otherSpace.body.inActiveWorkspace,false);
  for (const [url, version] of [[pages, {expectedPageRevision:pageRevision}], [legacy, {expectedDashboardRevision:dashRevision}]]) {
   const deniedCreate = await api(url,{...create,...version,widgetOrder:2,y:5,mobileOrder:2},'POST',club);
   assert.equal(deniedCreate.status,404,deniedCreate.text);
   for (const displayConfig of [updated,{schemaVersion:1}]) {
    const denied = await api(url+'/'+widgetId,{expectedWidgetRevision:before[0].revision,displayConfig},'PATCH',club);
    assert.equal(denied.status,404,denied.text);
   }
  }
  assert.deepEqual(await rows(),before);
  const ordinary = await api(legacy+'/'+widgetId,{expectedWidgetRevision:before[0].revision,title:'Ordinary title edit'},'PATCH',club);
  assert.equal(ordinary.status,200,ordinary.text);
  assert.deepEqual((await rows())[0].display_config,config);
 } finally {
  await changeWorkspace('club',world.ids.clubA);
 }
 for (const url of [pages,legacy]) {
  const [current] = await rows();
  const invalid = await api(url+'/'+widgetId,{expectedWidgetRevision:current.revision,displayConfig:{
   ...updated,tablePresentation:{freezeColumns:3,freezeHeader:true}
  }},'PATCH',club);
  assert.equal(invalid.status,400,invalid.text);
  const badStyle=await api(url+'/'+widgetId,{expectedWidgetRevision:current.revision,displayConfig:{
   ...updated,tablePresentation:{zoneChips:'false'}
  }},'PATCH',club);
  assert.equal(badStyle.status,400,badStyle.text);
  const invalidTable = await api(url+'/'+widgetId,{expectedWidgetRevision:current.revision,displayConfig:{
   ...updated,tablePresentation:{componentTableColumns:{'builtin:duration_minutes':{aggregation:'ratio',tableOnly:true}}}
  }},'PATCH',club);
  assert.equal(invalidTable.status,400,invalidTable.text);
  const saved = await api(url+'/'+widgetId,{expectedWidgetRevision:current.revision,displayConfig:updated},'PATCH',club);
  assert.equal(saved.status,200,saved.text);
  assert.deepEqual((await rows())[0].display_config,updated);
 }
});

test('platform legacy table settings can be written and cleared with the dashboard lock', async () => {
 await q.query('update training_load.dashboard_pages_activation set enabled=true');
 const made = await api('/api/training-load/dashboards',{name:'Platform table settings'});
 assert.equal(made.status,201,made.text);
 const dash = made.body.dashboard;
 const url = '/api/training-load/dashboards/' + dash.id + '/widgets';
 const displayConfig = {schemaVersion:2,tablePresentation:{icons:false,boracGameRadar:true}};
 const widget = await api(url,{expectedDashboardRevision:dash.revision,widgetType:'table',title:'Platform table',
  widgetOrder:1,x:0,y:0,width:6,height:5,mobileOrder:1,groupBy:'day',displayConfig});
 assert.equal(widget.status,201,widget.text);
 const snapshot = async () => (await q.query('select revision,display_config from training_load.dashboard_widgets where id=$1',[widget.body.widgetId])).rows[0];
 const stored = await snapshot();
 assert.deepEqual(stored.display_config,displayConfig);
 const page = (await q.query('select id,revision from training_load.dashboard_pages where dashboard_id=$1 and is_home',[dash.id])).rows[0];
 const copy = await api('/api/training-load/dashboards/'+dash.id+'/pages/'+page.id+'/widgets/'+widget.body.widgetId+'/copy',{
  requestId:crypto.randomUUID(),requestIssuedAt:new Date().toISOString(),destinationPageId:page.id,
  expectedWidgetRevision:stored.revision,expectedPageRevision:page.revision});
 assert.equal(copy.status,200,copy.text);
 const radarId = copy.body.receipt.widgetId;
 const radar = (await q.query('select revision,y,display_config from training_load.dashboard_widgets where id=$1',[radarId])).rows[0];
 assert.deepEqual(radar.display_config,displayConfig);
 assert.ok(radar.y >= 5);
 const radarConfig = {schemaVersion:2,tablePresentation:{gameRadarOnly:true,gameRadarTotal:true,widgetHidden:true}};
 const savedRadar = await api(url+'/'+radarId,{expectedWidgetRevision:radar.revision,title:'Team radar',displayConfig:radarConfig},'PATCH');
 assert.equal(savedRadar.status,200,savedRadar.text);
 assert.deepEqual((await q.query('select display_config from training_load.dashboard_widgets where id=$1',[radarId])).rows[0].display_config,radarConfig);
 assert.deepEqual((await snapshot()).display_config,displayConfig);
 const reset = await api(url+'/'+widget.body.widgetId,{expectedWidgetRevision:stored.revision,displayConfig:{schemaVersion:2}},'PATCH');
 assert.equal(reset.status,200,reset.text);
 assert.deepEqual((await snapshot()).display_config,{schemaVersion:2});
});

test('system templates are offered and cloned into the active club workspace', async () => {
 const template = await api('/api/training-load/dashboards', {
  name: 'System workload template', ownerScope: 'system', isTemplate: true,
 });
 assert.equal(template.status,201,template.text);
 const club = world.accounts.find(account => account.role === 'club_admin');
 const list = '/api/training-load/dashboards';
 const scoped = await api(list+'?activeWorkspaceOnly=true',null,'GET',club);
 assert.equal(scoped.status,200,scoped.text);
 assert.ok(scoped.body.dashboards.some(row=>row.id===template.body.dashboard.id && row.is_template));
 const copied = await api(list+'/'+template.body.dashboard.id+'/clone',{ownerScope:'user',isTemplate:false},'POST',club);
 assert.equal(copied.status,201,copied.text);
 assert.equal(copied.body.dashboard.data_workspace_type,'club');
 assert.equal(copied.body.dashboard.data_workspace_scope_id,world.ids.clubA);
 assert.equal(copied.body.dashboard.is_template,false);
});

test('workspace templates remain available to authorized personal, club and team creators',async()=>{
 const base='/api/training-load/dashboards';
 const club=world.accounts.find(a=>a.role==='club_admin');
 const team=world.accounts.find(a=>a.role==='team_coach');
 for(const [ownerScope,scope,account,other] of [
  ['user',{},club,team],['club',{ownerClubId:world.ids.clubA},club,team],['team',{ownerTeamId:world.ids.teamA},team,club],
 ]){
  const made=await api(base,{name:'Workspace template '+ownerScope,ownerScope,...scope,isTemplate:true},'POST',account);
  assert.equal(made.status,201,made.text);
  const id=made.body.dashboard.id;
  const visible=await api(base+'?activeWorkspaceOnly=true',null,'GET',account);
  assert.ok(visible.body.dashboards.some(row=>row.id===id),visible.text);
  const out=await api(base+'?activeWorkspaceOnly=true',null,'GET',other);
  assert.ok(!out.body.dashboards.some(row=>row.id===id),out.text);
  const copy=await api(base+'/'+id+'/clone',{ownerScope:'user',isTemplate:false},'POST',account);
  assert.equal(copy.status,201,copy.text);
  assert.equal(copy.body.dashboard.data_workspace_type,ownerScope==='team'?'team':'club');
 }
});

test('the same manager can clone a workspace template only from its own workspace',async()=>{
 const base='/api/training-load/dashboards';
 const club=world.accounts.find(a=>a.role==='club_admin');
 const made=await api(base,{name:'Dual scope template',ownerScope:'user',isTemplate:true},'POST',club);
 assert.equal(made.status,201,made.text);
 const id=made.body.dashboard.id;
 // This account can manage dashboards in both workspaces.
 await q.query("insert into public.user_team_roles(user_id,team_id,role,is_active) values($1,$2,'team_coach',true) on conflict do nothing",[club.id,world.ids.teamA]);
 const switchTo=(type,scope)=>q.query('update public.user_workspace_preferences set workspace_type=$2,scope_id=$3 where user_id=$1',[club.id,type,scope]);
 const copies=async()=>Number((await q.query('select count(*) as n from training_load.dashboards where cloned_from_dashboard_id=$1',[id])).rows[0].n);
 const body={ownerScope:'user',isTemplate:false};
 await switchTo('team',world.ids.teamA);
 try {
  const listed=await api(base+'?activeWorkspaceOnly=true',null,'GET',club);
  assert.equal(listed.status,200,listed.text);
  assert.equal(listed.body.canCreateDashboard,true);
  assert.ok(!listed.body.dashboards.some(row=>row.id===id));
  const refused=await api(base+'/'+id+'/clone',body,'POST',club);
  assert.deepEqual([refused.status,refused.body.error],[404,'notFound']);
  assert.equal(await copies(),0);
 } finally { await switchTo('club',world.ids.clubA); }
 const accepted=await api(base+'/'+id+'/clone',body,'POST',club);
 assert.equal(accepted.status,201,accepted.text);
 assert.equal(accepted.body.dashboard.data_workspace_scope_id,world.ids.clubA);
 assert.equal(await copies(),1);
});

test('platform owner publishes a portable system copy of a live dashboard', async () => {
 const base = '/api/training-load/dashboards';
 const club = world.accounts.find(account => account.role === 'club_admin');
 const athleteId = world.ids.athleteIds[0];
 const [metric] = await seedGalleryMeasurements(q,{actorId:actor.id,clubId:world.ids.clubA,athleteIds:[athleteId],labels:['Portable distance']});
 const source = await api(base,{name:'Publishable dashboard',defaultFilter:{athleteIds:[athleteId]}});
 assert.equal(source.status,201,source.text);
 const dash = source.body.dashboard;
 const widget = await api(base+'/'+dash.id+'/widgets',{expectedDashboardRevision:dash.revision,widgetType:'table',
  title:'Distance',widgetOrder:0,x:0,y:0,width:6,height:4,mobileOrder:0,groupBy:'day',
  displayConfig:{schemaVersion:2,tablePresentation:{boracGameRadar:true}},localFilterOverride:{athleteIds:[athleteId]}});
 assert.equal(widget.status,201,widget.text);
 const bound = await api(base+'/'+dash.id+'/widgets/'+widget.body.widgetId+'/series',{
  expectedWidgetRevision:1,seriesOrder:0,metricDefinitionId:metric.id,dataScopeLevel:'session',analyticalAggregation:'sum'});
 assert.equal(bound.status,201,bound.text);
 const detail=await api(base+'/'+dash.id,null,'GET');
 assert.equal(detail.body.canPublishSystemTemplate,true);
 const denied = await api(base+'/'+dash.id+'/clone',{publishSystemTemplate:true},'POST',club);
 assert.equal(denied.status,404,denied.text);
 const published = await api(base+'/'+dash.id+'/clone',{publishSystemTemplate:true});
 assert.equal(published.status,201,published.text);
 const template = published.body.dashboard;
 assert.equal(template.owner_scope,'system');
 assert.equal(template.name,dash.name);
 assert.equal(template.default_filter,null);
 const original=await api(base+'/'+dash.id,null,'GET');
 assert.equal(original.body.dashboard.is_template,false);
 assert.deepEqual(original.body.dashboard.default_filter,{athleteIds:[athleteId]});
 const clubCopy=await api(base+'/'+template.id+'/clone',{ownerScope:'user',isTemplate:false},'POST',club);
 assert.equal(clubCopy.status,201,clubCopy.text);
 const copy=await api(base+'/'+clubCopy.body.dashboard.id,null,'GET',club);
 assert.equal(copy.body.dashboard.data_workspace_scope_id,world.ids.clubA);
 assert.equal(copy.body.widgets[0].local_filter_override,null);
 assert.equal(copy.body.widgets[0].display_config.tablePresentation.boracGameRadar,true);
 assert.equal(copy.body.widgets[0].series[0].metric_definition_id,metric.id);
});

test('publication refuses opaque settings without creating a system template',async()=>{
 const base='/api/training-load/dashboards';
 const source=await api(base,{name:'Dashboard with opaque settings'});
 assert.equal(source.status,201,source.text);
 const dash=source.body.dashboard;
 const widget=await api(base+'/'+dash.id+'/widgets',{expectedDashboardRevision:dash.revision,
  widgetType:'table',title:'Distance',widgetOrder:0,x:0,y:0,width:6,height:4,mobileOrder:0,groupBy:'day',
  displayConfig:{schemaVersion:2,opaque:{privateId:crypto.randomUUID()}}});
 assert.equal(widget.status,201,widget.text);
 const denied=await api(base+'/'+dash.id+'/clone',{publishSystemTemplate:true});
 assert.deepEqual([denied.status,denied.body.error],[409,'templateNotPortable']);
 const count=(await q.query("select count(*)::int as n from training_load.dashboards where owner_scope='system' and name=$1",[dash.name])).rows[0].n;
 assert.equal(count,0);
});
