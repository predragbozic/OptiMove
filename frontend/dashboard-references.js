import {GAME_LOAD_ZONES,DEFAULT_REFERENCE_NAMES,availableReferenceNames,hiddenReferenceNameKey,referenceNameInUse} from './fixed-reference-zones.js';
import { namedReferencePolicy, referenceKindsForMetric, referenceMetricChoices } from './fixed-reference-zones.js';
import {pageApiPath} from './training-load-pages-data.js';
import {api} from './api.js';
import {state} from './state.js';
import {currentUserWorkspaceContextParts} from './access.js';
import {reportHandlerError} from './app-errors-capture.js';
import {loadDashboardDetail,queryAnalysisDashboard,analysisRuntimeFilterPayload} from './training-load-analysis-data.js';
const R='/api/training-load/reference-tables';
let islandsPromise,islands,root,renderApp,generation=0,hosts=[],observer,bindingGeneration=0,bindingPreviewGeneration=0;
const context=()=>JSON.stringify(currentUserWorkspaceContextParts());
export function referenceState(){
 const key=context();
 const previous=state.trainingLoad.references;
 if(previous?.context===key)return previous;
 if(previous)cancelTableRead(previous);
 state.trainingLoad.analysis.referencesAvailable=false;
 return state.trainingLoad.references={
  context:key,initialized:false,available:false,loading:false,busy:false,pending:null,tableRequest:null,failedTableId:null,
  error:'',notice:'',tables:[],options:{positions:[],teams:[]},definitions:[],detail:null,draft:null,dirty:false,binding:null,
 };
}
const tableDetails=new WeakMap();
const tableDetailMaxAge=20_000;
const tableDetailLimit=12;
function payloadFromDetail(detail){return {columns:detail.columns.map(c=>({definitionId:c.definition_id,unit:c.unit,aggregation:c.aggregation,dataLevel:c.data_level,order:c.sort_order})),rows:detail.rows.map(r=>({positionId:r.position_id,order:r.sort_order})),valueKinds:detail.valueKinds.map(k=>({key:k.key,name:k.name,order:k.sort_order})),cells:detail.cells.map(c=>({positionId:c.position_id,definitionId:c.definition_id,valueKey:c.value_key,value:Number(c.value)})),fixedThresholds:structuredClone(detail.fixedThresholds??{})};}
function message(error){return ({staleRevision:'This changed while you were editing. Reopen it before saving.',referenceEmpty:'Add a value before publishing.',referenceNotAvailable:'These references do not match the widget. Choose matching values.',referenceTemplateNotPortable:'Use active system variables and positions with compatible units.',referenceSourceUnavailable:'Choose a supported GPS system.',invalidRequest:'Check the names, calculations and numeric values before saving.'})[error?.data?.error]??'This update could not be completed. Try again.';}
export function referencesMayBeLeft(){const s=referenceState();if(s.busy||s.pending){s.error='This update is not confirmed. Check it before leaving.';paint();return false;}if((s.dirty||s.binding?.dirty)&&globalThis.confirm&&!globalThis.confirm('Leave without saving the reference changes?'))return false;cancelTableRead(s);s.dirty=false;if(s.detail)s.draft=payloadFromDetail(s.detail);s.binding=null;state.trainingLoad.analysis.referenceEditorOpen=false;return true;}
export function disposeReferenceIslands(){generation++;for(const host of hosts)islands?.unmountIsland(host);hosts=[];observer?.disconnect();observer=null;}
function release(){for(const host of hosts.filter(h=>!h.isConnected))islands?.unmountIsland(host);hosts=hosts.filter(h=>h.isConnected);if(!hosts.length){observer?.disconnect();observer=null;}}
async function readList(s,key){
 const response=await api(R);
 if(context()!==key||referenceState()!==s)return;
 s.tables=response.tables;s.canEdit=response.canCreate;s.available=true;
}

function cancelTableRead(s){
 s.tableRequest?.controller.abort();
 s.tableRequest=null;
}

async function openTable(id,{fresh=false}={}){
 const s=referenceState(),key=context();
 if(s.context!==key||s.tableRequest?.id===id||s.dirty&&!referencesMayBeLeft())return;
 cancelTableRead(s);
 s.failedTableId=null;s.error='';s.notice='';
 const row=s.tables.find(table=>table.id===id);
 let cache=tableDetails.get(s);
 if(!cache)tableDetails.set(s,cache=new Map());
 const cached=cache.get(id);
 const apply=detail=>{
  s.detail=detail;s.draft=payloadFromDetail(detail);s.dirty=false;s.creating=false;s.templateChoice=null;
 };
 if(!fresh&&row&&cached?.revision===row.revision&&cached.version===row.published_version_id
   &&cached.archived===row.archived&&Date.now()-cached.loadedAt<tableDetailMaxAge){
  apply(cached.detail);paint();return;
 }
 cache.delete(id);
 const request={id,controller:new AbortController()};
 s.tableRequest=request;paint();
 const current=()=>context()===key&&referenceState()===s&&s.tableRequest===request;
 try{
  const detail=await api(R+'/'+encodeURIComponent(id),{signal:request.controller.signal});
  if(!current())return;
  if(row&&detail.table.revision===row.revision&&detail.table.archived===row.archived){
   if(cache.size>=tableDetailLimit)cache.delete(cache.keys().next().value);
   cache.set(id,{detail,revision:row.revision,version:row.published_version_id,archived:row.archived,loadedAt:Date.now()});
  }
  apply(detail);
 }catch(error){
  if(!current()||error.name==='AbortError')return;
  if(error.status===401||error.status===403||error.status===404){
   tableDetails.delete(s);
   if(s.detail?.table.id===id||error.status!==404){s.detail=null;s.draft=null;}
  }
  s.failedTableId=id;s.error='Could not load this reference table.';
 }finally{
  if(current()){s.tableRequest=null;paint();}
 }
}
async function referenceDefinitions(){
 const rows=[];let cursor=null;
 for(let page=0;page<200;page++){
  const params=new URLSearchParams({purpose:'dashboardSeries',limit:'100'});if(cursor){params.set('cursorLabel',cursor.label);params.set('cursorId',cursor.id);}
  const response=await api('/api/training-load/metrics/definitions?'+params);rows.push(...(response.rows??[]));if(!response.nextCursor)return rows.filter(row=>row.state==='active'&&!row.hiddenInClub);cursor=response.nextCursor;
 }
 throw Error('Metric catalog is too large');
}
export async function loadReferenceSection(render){
 const s=referenceState(),key=context();if(s.loading&&s.context===key)return;
 tableDetails.delete(s);s.context=key;s.loading=true;s.error='';paint();
 try{
  const [list,options,metrics,sessionTypes]=await Promise.all([api(R),api(`${R}/options`),referenceDefinitions(),api("/api/training-activity/session-types").catch(()=>({types:[]}))]);
  if(context()!==key||referenceState()!==s)return;
  const templates = list.canCreate && options.workspaceType !== 'team' ? await api(`${R}/system-templates`).catch(()=>({templates:[],unavailable:true})) : {templates:[]};
  if(context()!==key||referenceState()!==s)return;
  s.systemTemplates=templates.templates;
  s.withdrawableTemplates=templates.withdrawable??[];
  s.systemTemplatesUnavailable=templates.unavailable===true;
  s.available=true;state.trainingLoad.analysis.referencesAvailable=true;s.tables=list.tables;s.canEdit=list.canCreate;s.options={...options,sessionTypes:sessionTypes.types??[]};s.definitions=options.workspaceType==='platform'?metrics.filter(row=>(row.owner_scope??row.ownerScope)==='system'):metrics;
 }catch(error){if(context()===key){s.available=false;state.trainingLoad.analysis.referencesAvailable=false;s.error=error.status===404?'':'Reference tables could not be loaded. Try again.';}}
 finally{if(context()===key){s.initialized=true;s.loading=false;if(state.trainingLoad.section==='references')render?.();else if(state.trainingLoad.section==='analysis')render?.();else paint();}}
}
async function perform(request){
 const s=referenceState(),key=context();if(request.kind!=='binding')tableDetails.delete(s);s.busy=true;s.error='';s.pending=request;paint();
 try{const result=await api(request.path,{method:request.method,body:JSON.stringify(request.body)});if(context()!==key)return;s.pending=null;s.dirty=false;
  if(request.kind==='binding'){s.binding=null;state.trainingLoad.analysis.referenceEditorOpen=false;s.notice='References saved.';await loadDashboardDetail(state.trainingLoad.analysis.selectedDashboardId,renderApp,{force:true});await queryAnalysisDashboard(renderApp,{force:true});}
  else if(request.kind==='withdrawSystem'){
   s.withdrawableTemplates=(await api(`${R}/system-templates`)).withdrawable??[];
   s.notice='Empty system template withdrawn.';
  }else if(request.kind==='publishSystem'){
   s.systemTemplates=(await api(`${R}/system-templates`)).templates;
   s.notice='System reference template published.';
  }else{tableDetails.delete(s);await Promise.all([readList(s,key),openTable(result.id,{fresh:true})]);s.templateChoice=null;s.notice=request.kind==='assignment'?(request.body.versionId?'Reference assigned.':'Reference assignment removed.'):request.kind==='publish'?'Version published. Existing charts keep their pinned version.':'Draft saved.';}
 }catch(error){if(context()!==key)return;if(error.status){s.pending=null;s.error=message(error);}else s.error='The update is not confirmed. Check it before making another change.';}
 finally{if(context()===key){s.busy=false;paint();renderApp?.();}}
}
function fieldDirty(){const s=referenceState();s.dirty=JSON.stringify(s.draft)!==JSON.stringify(payloadFromDetail(s.detail));s.error='';paint();}
function addReferenceMetric(s, definition, {aggregation,dataLevel}) {
 const current=s.draft.columns.find(column=>column.definitionId===definition.id);
 if(current)return current;
 if(s.draft.columns.length>=20)return null;
 const {aggregations,levels}=referenceMetricChoices(definition);
 if(!aggregations.includes(aggregation)||!levels.includes(dataLevel))return null;
 const column={definitionId:definition.id,unit:definition.unit??null,aggregation,dataLevel,order:s.draft.columns.length};
 s.draft.columns.push(column);
 return column;
}
function referenceBindingConfig(b,s){return {schemaVersion:1,source:b.source,mode:b.mode,clubId:s.options.clubId,...(b.source==='preset'?{tableId:b.tableId,versionId:b.version.version.id}:{teamId:b.teamId}),axes:b.selected.map(id=>({seriesId:id,...(b.source==='teamAverage'?{valueKeys:['teamAverage']}:{anchorKey:b.axes[id]?.anchorKey??'target',valueKeys:b.axes[id]?.valueKeys??[],...(b.mode==='overlay'&&b.axes[id]?.lowerKey&&b.axes[id]?.upperKey?{band:{lowerKey:b.axes[id].lowerKey,upperKey:b.axes[id].upperKey}}:{})})}))};}
function referencePreviewBody(b,s){const a=state.trainingLoad.analysis;return {dateFrom:a.period.dateFrom,dateTo:a.period.dateTo,...analysisRuntimeFilterPayload(),widgetIds:[b.widget.id],referencePreview:{widgetId:b.widget.id,expectedWidgetRevision:b.widget.revision,groupBy:b.groupBy,referenceConfig:referenceBindingConfig(b,s)}};}
export async function referenceAction(action,value){const s=referenceState();if(s.busy)return;
 try{
  if(action==='retry'){if(s.pending)await perform(s.pending);return;}
  if(s.pending||s.tableRequest&&!['open','new','pickSystem'].includes(action))return;
  if(action==='retryOpen'){if(s.failedTableId)await openTable(s.failedTableId,{fresh:true});return;}
  if(s.binding&&['bindingField','bindingTable','bindingSeries','bindingAxis','bindingValue'].includes(action)){s.binding.preview=null;s.binding.previewFingerprint=null;bindingPreviewGeneration++;}
  if(action==='new'){if(!s.dirty||referencesMayBeLeft()){cancelTableRead(s);s.failedTableId=null;s.error='';s.creating=true;s.templateChoice=null;s.newName='';s.seedVersionId='';s.historyVariant=false;s.newSourceSystem=s.options.providers?.length===1?s.options.providers[0].id:'';s.detail=null;s.draft=null;paint();}return;}
  if(action==='copyHistoryVariant'){
   if(s.options.workspaceType!=='platform'||!s.canEdit||!s.detail?.table.publishedVersionId||!referencesMayBeLeft())return;
   const table=s.detail.table;
   s.creating=true;s.historyVariant=true;s.newName=table.name.slice(0,61)+' · Athlete history';
   s.historySourceName=table.name;s.seedVersionId=table.publishedVersionId;s.newSourceSystem=table.sourceSystem;
   s.detail=null;s.draft=null;s.notice='';s.error='';paint();return;
  }
  if(action==='name'){s.newName=value;paint();return;}
  if(action==='provider'){s.newSourceSystem=value;paint();return;}
  if(action==='seedVersion'){s.seedVersionId=value;paint();return;}
  if(action==='cancelNew'){s.creating=false;paint();return;}
  if(action==='create'){await perform({kind:'create',path:R,method:'POST',body:{requestId:crypto.randomUUID(),name:s.newName.trim(),...(s.options.workspaceType==='platform'?{sourceSystem:s.newSourceSystem,...(s.seedVersionId?{seedVersionId:s.seedVersionId}:{}),...(s.historyVariant?{historyVariant:true}:{})}:{})}});return;}
  if(action==='withdrawSystem'){
   if(!s.withdrawableTemplates.some(item=>item.id===value)||!globalThis.confirm('Withdraw this empty system template?'))return;
   await perform({kind:'withdrawSystem',method:'POST',path:`${R}/system-templates/${encodeURIComponent(value)}/withdraw-empty`,body:{requestId:crypto.randomUUID()}});
   return;
  }
  if(s.options.workspaceType==='platform'&&s.draft&&s.canEdit&&s.detail?.canEdit!==false){
   const draft=s.draft;
   if(action==='numericMetric'){
    const metric=s.definitions.find(item=>item.id===value&&(item.value_type??item.valueType)==='numeric');
    if(!metric)return;
    const {aggregations,levels}=referenceMetricChoices(metric);
    if(!addReferenceMetric(s,metric,{aggregation:aggregations.includes('sum')?'sum':aggregations[0],dataLevel:levels.includes('session')?'session':levels[0]}))return;
    if(!draft.valueKinds.some(item=>item.key==='target'))draft.valueKinds.push({key:'target',name:'Target',order:draft.valueKinds.length});
    fieldDirty();return;
   }
   if(action==='numericPosition'){
    if(draft.rows.length>=100||!s.options.positions.some(item=>item.id===value)||draft.rows.some(item=>item.positionId===value))return;
    draft.rows.push({positionId:value,order:draft.rows.length});fieldDirty();return;
   }
   if(action==='numericValue'){
    const {rowKey,columnKey,valueKey,value:number}=value;
    if(!draft.rows.some(item=>item.positionId===rowKey)||!draft.columns.some(item=>item.definitionId===columnKey)||valueKey!=='target'||number!==null&&(!Number.isFinite(number)||Math.abs(number)>1e15))return;
    const index=draft.cells.findIndex(item=>item.positionId===rowKey&&item.definitionId===columnKey&&item.valueKey===valueKey);
    if(number===null){if(index>=0)draft.cells.splice(index,1);}
    else if(index>=0)draft.cells[index].value=number;
    else if(draft.cells.length<300)draft.cells.push({positionId:rowKey,definitionId:columnKey,valueKey,value:number});
    else {s.error='The table supports up to 300 values.';paint();return;}
    fieldDirty();return;
   }
  }
  if(action==='open'){await openTable(value);return;}
  if(action==='pickSystem'){
   if(s.dirty&&!referencesMayBeLeft())return;
   cancelTableRead(s);s.failedTableId=null;s.error='';s.templateChoice=value;s.templateName=value?.name??'';paint();return;
  }
  if(action==='systemName'){s.templateName=value;paint();return;}
  if(action==='adoptSystem'){
   if(!s.templateChoice||!s.templateName.trim())return;
   await perform({kind:'adoptSystem',method:'POST',path:`${R}/system-templates/${encodeURIComponent(s.templateChoice.id)}/adopt`,
    body:{requestId:crypto.randomUUID(),name:s.templateName.trim()}});
   return;
  }
  if(action==='publishSystem'){
   if(s.dirty||!s.detail?.distribution?.canPublishSystemTemplate||
      !globalThis.confirm('Publish this reference table and its numeric values as a system template for clubs?'))return;
   await perform({kind:'publishSystem',method:'POST',path:`${R}/${encodeURIComponent(s.detail.table.id)}/system-template`,
    body:{versionId:s.detail.distribution.publishedVersionId,includeValues:true}});
   return;
  }
  if(action==='assignTeam'){
   const {detail}=s;
   if(!s.canEdit||s.dirty||!detail?.distribution)return;
   const {publishedVersionId}=detail.distribution;
   const team=s.options.teams.find(item=>item.id===value.teamId)??detail.distribution.assignments.find(item=>item.team_id===value.teamId);
   if(!team)return;
   const prompt=value.remove?`Remove the assigned version for ${team.name}?`:
    `Assign the latest published version to ${team.name}?`;
   if(!globalThis.confirm(prompt))return;
   await perform({kind:'assignment',method:'PUT',path:`${R}/${encodeURIComponent(detail.table.id)}/teams/${encodeURIComponent(value.teamId)}`,
    body:{expectedRevision:detail.table.revision,versionId:value.remove?null:publishedVersionId}});
   return;
  }
  if(action==='addTargetName'){
   if(!s.canEdit||s.detail?.canEdit===false||!s.draft)return;
   const name=value.trim();
   const key=name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
   if(!/^[a-z][a-z0-9_]{0,29}$/.test(key)||availableReferenceNames(s.draft).some(item=>item.key===key)){
    s.error='Choose a unique reference name beginning with a letter.';paint();return;
   }
   if(DEFAULT_REFERENCE_NAMES.some(item=>item.key===key)){
    s.draft.valueKinds=s.draft.valueKinds.filter(item=>item.key!==hiddenReferenceNameKey(key)).map((item,order)=>({...item,order}));
   }else{
    if(s.draft.valueKinds.length>=20){s.error='This table has reached its reference name limit.';paint();return;}
    s.draft.valueKinds.push({key:'ref__'+key,name:'Reference name: '+name,order:s.draft.valueKinds.length});
   }
   fieldDirty();return true;
  }
  if(action==='removeTargetName'){
   if(!s.canEdit||s.detail?.canEdit===false||s.detail?.table.archived||!s.draft)return;
   if(!availableReferenceNames(s.draft).some(item=>item.key===value)||referenceNameInUse(s.draft,value))return;
   const builtIn=DEFAULT_REFERENCE_NAMES.find(item=>item.key===value);
   if(builtIn){
    if(s.draft.valueKinds.length>=20){s.error='Remove an unused custom name first.';paint();return;}
    s.draft.valueKinds.push({key:hiddenReferenceNameKey(value),name:'Hidden reference name: '+builtIn.name,order:s.draft.valueKinds.length});
   }else{
    s.draft.valueKinds=s.draft.valueKinds.filter(item=>item.key!=='ref__'+value).map((item,order)=>({...item,order}));
   }
   fieldDirty();return true;
  }
  if(action==='addTarget'){
   if(!s.canEdit||s.detail?.canEdit===false||!s.draft)return;
   const definition=s.definitions.find(item=>item.id===value.metricId&&item.unit&&(item.value_type??item.valueType)==='numeric');
   const nameAllowed=availableReferenceNames(s.draft).some(item=>item.key===value.name);
   if(!definition||!nameAllowed)return;
   const policy=namedReferencePolicy(s.draft.fixedThresholds[definition.id]);
   if(policy.targets.length>=100||!addReferenceMetric(s,definition,value))return;
   s.requestedTarget={tableId:s.detail.table.id,metric:definition.id,index:policy.targets.length};
   s.draft.fixedThresholds[definition.id]={...policy,targets:[...policy.targets,{name:value.name,when:{},baseline:null,zones:null}]};
   fieldDirty();return;
  }
  if(action==='dataLevel'){s.draft.columns.find(c=>c.definitionId===value.id).dataLevel=value.value;fieldDirty();return;}
  if(action==='aggregation'){s.draft.columns.find(c=>c.definitionId===value.id).aggregation=value.value;fieldDirty();return;}
  if(action==='gameLoadZones'){
   if(!s.canEdit||s.detail?.canEdit===false||s.detail?.table?.archived||!s.draft)return true;
   for(const [id,value] of Object.entries(s.draft.fixedThresholds)){
    if (!value?.targets?.some(rule=>rule.name==='game_reference' && !rule.history)) continue;
    s.draft.fixedThresholds[id]={...value,targets:value.targets.map(rule=>
      rule.name==='game_reference' && !rule.history ? {...rule,zones:GAME_LOAD_ZONES.map(zone=>({...zone}))} : rule)};
   }
   fieldDirty();return true;
  }
  if(action==='fixedThresholds'){
   s.draft.fixedThresholds[value.id]=value.rules;
   s.dirty=JSON.stringify(s.draft)!==JSON.stringify(payloadFromDetail(s.detail));s.error='';paint();return;
  }
  if(action==='save'||action==='publish'||action==='archive'){
   if(action==='archive'&&!confirm('Archive this table? Existing charts keep their published version.'))return;
   const id=s.detail.table.id,body={requestId:crypto.randomUUID(),expectedRevision:s.detail.table.revision,...(action==='save'?{draft:s.draft}:{})};
   await perform({kind:action,path:`${R}/${id}/${action==='save'?'draft':action}`,method:action==='save'?'PATCH':'POST',body});return;
  }
  if(action==='openBinding'){
   if(!s.initialized)await loadReferenceSection();
   if(!s.available)return;
   const a=state.trainingLoad.analysis,response=await api(`/api/training-load/dashboard-references/${a.selectedDashboardId}/widgets/${value}`),existing=response.widget.referenceConfig;
   s.binding={widget:response.widget,series:response.series,mode:existing?.mode??'overlay',source:existing?.source??'preset',groupBy:['athlete','cohort'].includes(response.widget.groupBy)?response.widget.groupBy:'athlete',tableId:existing?.tableId??'',teamId:existing?.teamId??'',selected:existing?.axes.map(axis=>axis.seriesId)??response.series.filter(item=>item.metric_definition_id).map(item=>item.id),axes:Object.fromEntries((existing?.axes??[]).map(axis=>[axis.seriesId,{...axis,lowerKey:axis.band?.lowerKey,upperKey:axis.band?.upperKey}]))};
   s.error='';
   if(existing?.source==='preset'){
    try{s.binding.version=await api(`${R}/${existing.tableId}/versions/${existing.versionId}`);}
    catch(error){if(error.status!==404)throw error;s.binding.tableId='';s.error='The saved reference is no longer available. Choose another reference or clear it.';}
   }
   a.menu='';a.referenceEditorOpen=true;renderApp?.();paint();return;
  }
  if(action==='closeBinding'){if(s.binding?.dirty&&!confirm('Close without saving the reference settings?'))return;s.binding=null;state.trainingLoad.analysis.referenceEditorOpen=false;s.error='';renderApp?.();return;}
  if(action==='bindingField'){s.binding.dirty=true;s.binding[value.key]=value.value;paint();return;}
  if(action==='bindingTable'){const binding=s.binding,ticket=++bindingGeneration,key=context();binding.dirty=true;binding.tableId=value;binding.version=null;const table=s.tables.find(t=>t.id===value);paint();const version=table?await api(`${R}/${table.id}/versions/${table.published_version_id}`):null;if(context()!==key||s.binding!==binding||ticket!==bindingGeneration)return;binding.version=version;if(version){binding.axes=Object.fromEntries(binding.selected.map(id=>{const kinds=referenceKindsForMetric(version,binding.series.find(series=>series.id===id)?.metric_definition_id);return [id,{anchorKey:kinds.find(k=>k.key==='target')?.key??kinds[0]?.key,valueKeys:kinds.map(k=>k.key)}];}));}paint();return;}
  if(action==='bindingSeries'){s.binding.dirty=true;s.binding.selected=s.binding.selected.includes(value)?s.binding.selected.filter(id=>id!==value):[...s.binding.selected,value];paint();return;}
  if(action==='bindingAxis'){s.binding.dirty=true;(s.binding.axes[value.id]??={anchorKey:'target',valueKeys:[]})[value.key]=value.value;paint();return;}
  if(action==='bindingValue'){s.binding.dirty=true;const axis=s.binding.axes[value.id]??={anchorKey:'target',valueKeys:[]};axis.valueKeys=axis.valueKeys.includes(value.key)?axis.valueKeys.filter(k=>k!==value.key):[...axis.valueKeys,value.key];paint();return;}
  if(action==='previewBinding'||action==='saveBinding'||action==='clearBinding'){
   const b=s.binding,a=state.trainingLoad.analysis;
   if(action!=='clearBinding'&&(b.mode==='radar'?b.selected.length<3:b.selected.length!==1)){s.error=b.mode==='radar'?'Choose at least three variables for Radar.':'Choose one variable for reference lines, or choose Radar.';paint();return;}
   if(action!=='clearBinding'&&b.groupBy==='cohort'&&b.source!=='teamAverage'){s.error='Choose Team average to compare a group.';paint();return;}
   if(action!=='clearBinding'&&(b.source==='preset'&&!b.version||b.source==='teamAverage'&&!b.teamId)){s.error='Choose a reference table or team before saving.';paint();return;}
   const config=action==='clearBinding'?null:referenceBindingConfig(b,s);
   if(action==='previewBinding'){
    const body=referencePreviewBody(b,s),key=context(),ticket=++bindingPreviewGeneration;b.preview=null;b.previewFingerprint=null;b.previewRequestKey=null;b.previewLoading=true;s.error='';paint();
    try{const path=a.pagesAvailable&&a.selectedPageId?pageApiPath(a.selectedDashboardId,a.selectedPageId):'/api/training-load/dashboards/'+encodeURIComponent(a.selectedDashboardId);const response=await api(path+'/query',{method:'POST',body:JSON.stringify(body)});
     if(context()===key&&s.binding===b&&ticket===bindingPreviewGeneration){b.preview=response.widgets.find(w=>w.widgetId===b.widget.id)?.references;b.previewFingerprint=response.referencePreviewFingerprint;b.previewRequestKey=JSON.stringify(body);}
    }finally{b.previewLoading=false;paint();}return;
   }
   if(action==='saveBinding'&&(!b.previewFingerprint||b.previewRequestKey!==JSON.stringify(referencePreviewBody(b,s)))){s.error='Preview this comparison before saving.';paint();return;}
   await perform({kind:'binding',path:`/api/training-load/dashboard-references/${a.selectedDashboardId}/widgets/${b.widget.id}`,method:'PUT',body:{requestId:crypto.randomUUID(),expectedWidgetRevision:b.widget.revision,groupBy:b.groupBy,referenceConfig:action==='clearBinding'?null:config}});return;
  }
 }catch(error){s.error=message(error);paint();}
}
function paint(){if(!islands||!root?.isConnected)return;const s=referenceState();
 for(const host of root.querySelectorAll('[data-reference-island]')){
  const kind=host.dataset.referenceIsland;
  let Component,props;
  if(kind==='entry'){Component=islands.ReferenceEntry;props={available:s.available};}
  if(kind==='workspace'){Component=islands.ReferenceWorkspace;props={model:s,onAction:referenceAction,embedded:host.hasAttribute('data-reference-embedded')};}
  if(kind==='binding'){Component=islands.ReferenceBindingEditor;props={model:s,onAction:referenceAction};}
  if(kind==='chart'){const widget=state.trainingLoad.analysis.widgets.find(w=>w.id===host.dataset.widgetId),result=state.trainingLoad.analysis.queryResult?.widgets.find(w=>w.widgetId===widget?.id);Component=islands.ReferenceChart;props={data:result?.references,widget};}
  if(Component){islands.mountIsland(host,Component,props,{name:'dashboard_references'});if(!hosts.includes(host))hosts.push(host);}
 }
}
export async function mountReferenceIslands(container,render){const token=++generation;root=container;renderApp=render;referenceState();
 if(!container.querySelector('[data-reference-island]'))return;
 try{islandsPromise??=import('./react-build/islands.js');islands=await islandsPromise;if(token!==generation||!container.isConnected)return;await import('./training-load-analysis-echarts.js');release();paint();observer??=new MutationObserver(release);observer.observe(document.body,{childList:true,subtree:true});
  if(!referenceState().initialized&&!referenceState().loading)void loadReferenceSection(render);
 }catch(error){islandsPromise=null;reportHandlerError(error,'dashboard_references');}
}
