import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AssignmentLibrary } from './athlete-assignment-library.jsx';
import { flushSync } from 'react-dom';
import { api } from '../api.js';
import { athleteDraftPath } from '../athlete-dashboard-drafts.js';
import { localDateIsoInTimeZone } from '../utils.js';
import { radarSeriesData } from '../dashboard-radar-presentation.js';
import { radarAxisPresentation } from '../daily-report-component-radar.js';
import { WidgetCanvas, defaults, ReportTable, orderedMetrics, metricIcon } from './athlete-widgets.jsx';
import '../training-load-analysis-echarts.js';
import { GAME_LOAD_ZONES, fixedZoneBands, fixedZoneForValue } from '../fixed-reference-zones.js';

const path='/api/training-load/athlete-reports';
const sampleColumns=[['duration','Minutes'],['total_distance','Distance'],['sprint_distance','Sprint'],['maximal_running_speed','Top speed']]
  .map(([key,label])=>({key,label}));
const number=new Intl.NumberFormat(undefined,{maximumFractionDigits:1});

function ReportDate({today,selection,setSelection}) {
  const min=new Date(Date.parse(today)-180*86400000).toISOString().slice(0,10);
  return <label>Date <input type="date" min={min} max={today} value={selection.day}
    onChange={({target})=>{if(target.value&&target.validity.valid)setSelection({day:target.value});}}/></label>;
}

// The staff editor can retain unsaved form fields on tab return only when
// its roster, draft and any open athlete preview are still authorized.
const StaffReads=createContext(null);

function useRead(url, scope=url, attempt=0) {
  const [result,setResult]=useState({});
  const reads=useContext(StaffReads);
  useLayoutEffect(()=>{
    if(!reads||!url)return;
    const entry={url,data:result.url===url&&result.scope===scope?result.data:null};
    reads.add(entry);
    return ()=>{reads.delete(entry);};
  },[reads,url,scope,result]);
  useEffect(()=>{
    if(!url)return;
    let active=true;
    api(url).then(data=>{if(active)setResult({url,scope,data});})
      .catch(()=>{if(active)setResult({url,scope,error:'Could not load this report.'});});
    return ()=>{active=false;};
  },[url,scope,attempt]);
  if (!url || scope!==result.scope) return {};
  return result.url===url?result:{data:result.data,loading:true};
}

function ReportIcon({kind,className='athlete-report-icon'}) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind==='match'?<><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M3 9h3v6H3m18-6h-3v6h3"/><circle cx="12" cy="12" r="2.5"/></>
      :kind==='radar'?<><path d="m12 3 9 7-3.5 10h-11L3 10Z"/><path d="m12 8 4.5 3.5-1.8 5h-5.4l-1.8-5Z"/></>
      :<><path d="M3.5 18.5h17M5 14.5l4.5-4 4 2 5.5-6"/><path d="M15 6.5h4v4"/></>}
  </svg>;
}

export function AthleteReportEntry({ onOpen }) {
  return <button type="button" className="athlete-report-entry" onClick={onOpen}>
    <span className="athlete-report-entry-icon"><ReportIcon kind="load"/></span>
    <span>Training Load</span><span className="athlete-report-entry-arrow" aria-hidden="true">›</span>
  </button>;
}

function SessionRadar({session,parts,reference,teamAverageEnabled,widget}) {
  const options=widget.tablePresentation;
  const [partIndex,setPartIndex]=useState(0);
  const [mode,setMode]=useState(widget.comparison==='team'&&!teamAverageEnabled?'game':widget.comparison);
  const [lastSession,setLastSession]=useState(session);
  if(session!==lastSession){setLastSession(session);setPartIndex(0);}
  const index=Math.min(partIndex,Math.max(0,parts.length-1));
  const part=parts[index];
  if(!part)return <p className="muted">No measured components for this session.</p>;
  const available=Object.entries(part.metrics).map(([key,metric])=>({...metric,key}));
  const values=orderedMetrics(widget,available).map(metric=>({...metric,label:widget.labels[metric.metricId]||metric.label}));
  const hasHistory=values.some(metric=>metric.comparison?.source==='history');
  const teamRequested=teamAverageEnabled&&mode==='team';
  const comparable=(metric,comparison)=>metric.unit!=='min'&&Number.isFinite(comparison?.baseline)&&comparison.baseline>0
    &&Number.isFinite(comparison.percent)&&comparison.percent>=0;
  const hasTeamRadar=values.filter(metric=>comparable(metric,metric.teamAverage)).length>=3;
  const useTeam=teamRequested&&hasTeamRadar;
  const measurements=values.map(metric=>({...metric,comparison:useTeam?metric.teamAverage
    :mode==='game'||teamRequested?metric.gameComparison:metric.comparison}));
  const referenceLabel=useTeam?'Team average (100%)'
    :mode==='reference'&&hasHistory?'Report reference (100%)':'Game reference (100%)';
  const axes=measurements.filter(metric=>comparable(metric,metric.comparison));
  const max=Math.max(125,...axes.map(item=>Math.ceil(item.comparison.percent/25)*25));
  const {indicator,rich}=radarAxisPresentation(axes.map(metric=>({
    label:(options.icons?'\n':'')+(metric.label.length>10?metric.label.slice(0,9)+'…':metric.label)
      +(options.units&&options.names?'\n'+metric.unit:''),
    metric:{...metric,iconUrl:metricIcon(metric)},
  })),max,options);
  const chart=axes.length>=3?{
    precision:1,radarLegend:true,radarTooltipLabels:axes.map(metric=>metric.label),
    option:{animation:false,legend:{show:false},tooltip:{renderMode:'richText'},
      radar:{radius:options.names?'48%':'62%',axisNameGap:6,indicator,axisName:{rich,fontSize:11,lineHeight:14}},
      series:[{type:'radar',data:radarSeriesData(
        {name:referenceLabel,value:axes.map(()=>100),styleKey:'reference'},
        [{name:part.name,value:axes.map(metric=>metric.comparison.percent),styleKey:'team'}],widget.radarStyles,
      )}]},
  }:null;
  return <><div className="athlete-report-controls"><label>Component <select value={index} onChange={event=>setPartIndex(Number(event.target.value))}>
    {parts.map((item,i)=><option key={i} value={i}>{item.name}</option>)}
  </select></label>
    {teamAverageEnabled&&<label>Compare with <select value={!hasHistory&&mode==='reference'?'game':mode} onChange={event=>setMode(event.target.value)}>
      {hasHistory&&<option value="reference">Report reference</option>}
      <option value="game">Game reference</option>
      <option value="team">Team average</option>
    </select></label>}
</div>{chart&&<figure className="tl-analysis-plot tl-analysis-sizing-radar">
      <figcaption>{useTeam?referenceLabel:`${reference} · 100% ${axes.every(metric=>metric.comparison.source==='history')?'personal history':axes.every(metric=>metric.comparison.source==='fixed')?'fixed reference':'reference by metric'}`}</figcaption>
      <optimove-dashboard-chart data-chart={JSON.stringify(chart)}>
        <div className="tl-analysis-echarts" aria-hidden="true"/>
        <p className="muted tl-analysis-chart-failure" role="status" hidden>Chart unavailable. See the measured values below.</p>
      </optimove-dashboard-chart>
    </figure>}
    {teamRequested&&<p className="muted">{useTeam?'100% is the average of the players measured for this component in the selected session.'
      :chart?'Too few comparable measurements for a team radar. Game reference = 100%.'
      :'Team average unavailable. Too few game references for a comparison.'}</p>}
    {!chart&&<p role="status">A radar needs three comparable metrics. {axes.length} available for this component.</p>}
    {(options.info||!chart)&&<details className="tl-radar-info" open={!chart}><summary>ⓘ Info · {axes.length} axes</summary>
      <ul>{measurements.map(metric=><li key={metric.key}>{metric.label} · {number.format(metric.value)} {metric.unit}
        {metric.comparison?` · ${number.format(metric.comparison.percent)}% · ${useTeam?`Team ${number.format(metric.comparison.baseline)} ${metric.unit}`:metric.comparison.source==='history'?'History':'Fixed'}`:' · No comparison'}</li>)}</ul>
    </details>}
  </>;
}

const hasMatches=widgets=>!widgets||widgets.some(item=>item.page==='matches'&&!item.tablePresentation.widgetHidden);
function useVisiblePage(data){
  const [page,setPage]=useState('overview');
  const current=page==='matches'&&data&&!hasMatches(data.widgets)?'overview':page;
  useEffect(()=>{if(current!==page)setPage(current);},[current,page]);
  return [current,setPage];
}

function ReportTabs({ page, setPage, widgets }) {
  return <>
    <button type="button" className="plain-button athlete-report-icon-label" aria-pressed={page==='overview'}
      onClick={()=>setPage('overview')}><ReportIcon kind="load"/>Overview</button>
    {hasMatches(widgets)&&<button type="button" className="plain-button athlete-report-icon-label" aria-pressed={page==='matches'}
      onClick={()=>setPage('matches')}><ReportIcon kind="match"/>Matches</button>}
  </>;
}

function AthleteReportContent({ data, page, setPage, today, selection, setSelection, onSelect, editor }) {
  return <WidgetCanvas widgets={data.widgets??defaults()} page={page} setPage={setPage} editor={editor} renderBody={widget=>{
    if(widget.kind!=='radar')return <ReportTable rows={data[widget.kind]} columns={data.columns}
      reference={data.reference} widget={widget} onSelect={row=>{
        onSelect(row);
        const radar=data.widgets?.find(item=>item.kind==='radar'&&!item.tablePresentation.widgetHidden);
        setPage(radar?.page??page);
      }}/>;
    return <>
      <div className="athlete-report-controls">
        <ReportDate today={today} selection={selection} setSelection={setSelection}/>
        {data.sessions.length>1&&<label>Session <select value={data.selectedActivityId}
          onChange={event=>setSelection({day:selection.day,activityId:event.target.value})}>
          {data.sessions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
      </div>
      <SessionRadar key={JSON.stringify([widget.comparison,!!data.teamAverageEnabled])} session={data.selectedActivityId??data.day} parts={data.parts} widget={widget}
        reference={data.reference} teamAverageEnabled={data.teamAverageEnabled}/>
    </>;
  }}/>;
}

function systemPreviewData(today, selection, columns, sampleMetrics, targets,reference) {
  const dates=Array.from({length:7},(_,index)=>{
    const date=new Date(today+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()-index);
    return date.toISOString().slice(0,10);
  });
  const measure=(label,value,unit,baseline,teamBaseline)=>{
    const bands=fixedZoneBands(GAME_LOAD_ZONES,baseline);
    const comparison={baseline,source:'fixed',percent:value/baseline*100,bands,zone:fixedZoneForValue(bands,value)};
    return {label,value,unit,comparison,
      ...(teamBaseline?{gameComparison:comparison,teamAverage:{baseline:teamBaseline,percent:value/teamBaseline*100}}:{})};
  };
  const coreKeys=new Set(sampleColumns.map(column=>column.key));
  const extraMetrics=sampleMetrics.filter(metric=>!coreKeys.has(metric.key));
  const sampleBaseline={m:1150,count:85,'km/h':32,min:97,'s':5820,'m/s²':5,'m/s2':5,AU:700,'m/min':104,'count/min':1.2};
  const sessionExtras=minutes=>Object.fromEntries(extraMetrics.map(({key,label,unit,metricId},index)=>{
    const baseline=targets?.[metricId]?.baseline??sampleBaseline[unit]??100;
    return [key,measure(label,Number((baseline*minutes/97*(1+(index%5)*0.07)).toFixed(1)),unit??'',baseline)];
  }));
  const sessionMetrics=(minutes,distance,sprint,speed)=>{
    const items={
      duration:measure('Duration',minutes,'min',97),
      total_distance:measure('Distance',distance,'m',10500),
      sprint_distance:measure('Sprint distance',sprint,'m',150),
      maximal_running_speed:measure('Top speed',speed,'km/h',30),
      ...sessionExtras(minutes),
    };
    for(const [key,volume] of Object.entries({distance_per_minute:'total_distance',hmld_per_minute:'hmld_sum',
      sprint_distance_per_minute:'sprint_distance',explosive_distance_per_minute:'exp_distance',
      total_acc_dec_per_minute:'total_accelerations_decelerations',total_burst_brake_per_minute:'total_burst_brakes'})){
      if(items[key]&&items[volume])items[key]=measure(items[key].label,items[volume].value/minutes,items[key].unit,items[key].comparison.baseline);
    }
    return items;
  };
  const duration=sampleMetrics.find(metric=>metric.key==='duration');
  const minutes=targets?.[duration?.metricId]?.baseline??97;
  const drillMetrics=(distance,sprint,speed)=>{
    const sample=Number((0.92+distance/1400).toFixed(2));
    let axis=0;
    const measured=(label,value,unit,baseline)=>measure(label,value,unit,baseline,Number((baseline*(sample+(axis++%4-1)*0.08)).toFixed(2)));
    const normalizable=new Set(['m','count']);
    const radarUnits=new Set(['m','count','km/h','m/min','count/min']);
    return {
      total_distance:measured('Distance',distance,'m/min',105),
      sprint_distance:measured('Sprint distance',sprint,'m/min',1.55),
      maximal_running_speed:measured('Top speed',speed,'km/h',30),
      ...Object.fromEntries(extraMetrics.filter(metric=>radarUnits.has(metric.unit)).map(({key,label,unit,metricId},index)=>{
        const baseline=(targets?.[metricId]?.baseline??sampleBaseline[unit])/(normalizable.has(unit)?minutes:1);
        const value=Number((baseline*(0.79+distance/460+(index%4)*0.08)).toFixed(2));
        return [key,measured(label,value,normalizable.has(unit)?`${unit}/min`:unit,baseline)];
      })),
    };
  };
  const sessions=[
    {id:'sample-training',name:'Team training',date:dates[0],metrics:sessionMetrics(72,5790,84,28.4),
      parts:[{name:'Small-sided game',metrics:drillMetrics(103,1.7,27.2)},{name:'Finishing drill',metrics:drillMetrics(79,1.2,25.5)}]},
    {id:'sample-match',name:'League match',date:dates[2],metrics:sessionMetrics(91,9550,140,31.2),
      parts:[{name:'First half',metrics:drillMetrics(108,1.6,30.2)},{name:'Second half',metrics:drillMetrics(102,1.5,31.2)}]},
    {id:'sample-recovery',name:'Recovery session',date:dates[4],metrics:sessionMetrics(42,2760,21,22),parts:[]},
  ];
  function configure(metrics,drill) {
    for(const [key,cell] of Object.entries(metrics)){
      const column=sampleMetrics.find(item=>item.key===key);
      if(!column){delete metrics[key];continue;}
      cell.metricId=column.metricId;
      cell.iconUrl=column.iconUrl;
      cell.radar=column.radar;
      cell.label=column.label;
      if(targets===undefined)continue;
      const target=targets[column.metricId];
      const isRate=drill&&['m','count'].includes(column.unit);
      const baseline=isRate?(target?.radarBaseline??target?.baseline/minutes):target?.baseline;
      const bands=baseline>0?fixedZoneBands((isRate&&target.radarBands)||target.bands||[],baseline):[];
      cell.comparison=baseline>0?{baseline,bands,source:'fixed',percent:cell.value/baseline*100,zone:fixedZoneForValue(bands,cell.value)}:null;
      if(drill)cell.gameComparison=cell.comparison;
    }
  }
  for(const session of sessions){
    configure(session.metrics,false);
    for(const part of session.parts)configure(part.metrics,true);
  }
  const daySessions=sessions.filter(session=>session.date===selection.day);
  const active=daySessions.find(session=>session.id===selection.activityId)??daySessions[0];
  const tableColumns=columns.map(column=>{
    if(!column.unit?.endsWith('/min'))return column;
    const mean=list=>{
      let amount=0,minutes=0;
      for(const {metrics} of list){
        const value=metrics[column.key]?.value, duration=metrics.duration?.value;
        if(!Number.isFinite(value)||!(duration>0))continue;
        amount+=value*duration;
        minutes+=duration;
      }
      return minutes>0?amount/minutes:null;
    };
    return {...column,rateMeans:{daily:mean(sessions),matches:mean(sessions.filter(s=>s.id==='sample-match'))}};
  });
  return {day:selection.day,selectedActivityId:active?.id,reference:reference||'Sample game reference',sessions:daySessions,parts:active?.parts??[],columns:tableColumns,teamAverageEnabled:true,
    daily:dates.map(date=>sessions.find(session=>session.date===date)??{date,metrics:{}}),
    matches:sessions.filter(session=>session.id==='sample-match')};
}

async function stillAuthorized(reads,signal){
  const entries=[...reads];
  const matches=await Promise.all(entries.map(async entry=>{
    if(!entry.data)throw new Error('Waiting for the current dashboard');
    try{
      const current=await api(entry.url,{cache:'no-store',signal});
      return JSON.stringify(current)===JSON.stringify(entry.data);
    }catch(error){
      if([401,403,404].includes(error.status)||error.requiresLogin)return false;
      throw error;
    }
  }));
  // A pending request or navigation during verification invalidates the
  // snapshot too. Never unlock a panel different from the one we checked.
  if(reads.size!==entries.length||entries.some(entry=>!reads.has(entry)))throw new Error('Dashboard changed during verification');
  return matches.every(Boolean);
}

function useReportSession(viewerScope,staffReads=null) {
  const staff=!!staffReads;
  const [session,setSession]=useState(()=>document.hidden?'checking':'active');
  const verify=useRef(null);
  const [generation,refresh]=useState(0);
  useLayoutEffect(()=>{
    let check;
    const hide=()=>{
      check?.abort();
      flushSync(()=>setSession('checking'));
    };
    const resume=async()=>{
      hide();
      if(document.hidden)return;
      check=new AbortController();
      const {signal}=check;
      const response=await api('/api/auth/me',{cache:'no-store',signal}).catch(()=>null);
      if(signal.aborted||document.hidden)return;
      if(!response)return setSession('failed');
      const user=response.user, workspace=user?.activeWorkspace;
      const valid=staff?['team','club'].includes(workspace?.type):workspace?.type==='athlete';
      const scope=JSON.stringify([workspace?.type,user?.id,workspace?.scopeId,...(staff?[!!workspace?.view]:[])]);
      if(!user?.id||!valid||scope!==viewerScope){
        setSession('changed');
        return;
      }
      if(staffReads){
        const same=await stillAuthorized(staffReads,signal).catch(()=>null);
        if(signal.aborted||document.hidden)return;
        if(same===null)return setSession('failed');
        if(!same)return setSession('outdated');
      }
      refresh(n=>n+1);
      setSession('active');
    };
    const restored=event=>{if(event.persisted)resume();};
    verify.current=resume;
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',restored);
    return ()=>{
      verify.current=null;
      check?.abort();
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',restored);
    };
  },[viewerScope,staff,staffReads]);
  return {session,verify,generation,refresh};
}

function WorkspaceNotice({session,verify}){
  if(session==='checking')return <p role="status">Checking workspace…</p>;
  if(session==='outdated')return <p role="status">Dashboard data or access changed. <button type="button" className="plain-button" onClick={()=>window.location.reload()}>Reload</button></p>;
  if(session==='changed')return <p role="status">Your account or workspace changed. <button type="button" className="plain-button" onClick={()=>window.location.reload()}>Reload</button></p>;
  return <p role="alert">Could not verify your workspace. <button type="button" className="plain-button" onClick={()=>verify.current?.()}>Try again</button></p>;
}

export function AthleteTrainingReport({ onBack, onUnassigned, initialSelection, initialReportId, backLabel, viewerScope }) {
  const today=localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  const [reportId,setReportId]=useState(initialReportId??'');
  const [selection,setSelection]=useState(()=>initialReportId&&initialSelection?.day
    ? {day:initialSelection.day,...(initialSelection.activityId?{activityId:initialSelection.activityId}:{})} : {day:today});
  const {session,verify,generation,refresh}=useReportSession(viewerScope);
  const {data:list,error:listError}=useRead(session==='active'?path+'/self':null,generation);
  useEffect(()=>{
    if (list?.reports.length===0) onUnassigned?.();
  },[list,onUnassigned]);
  const id=reportId?list?.reports.find(item=>item.id===reportId)?.id:list?.reports[0]?.id;
  const url=id?`${path}/self/${id}?${new URLSearchParams({...selection,today})}`:null;
  const [attempt,retry]=useState(0);
  const {data,error,loading}=useRead(url,`${generation}:${id}:${attempt}`);
  const [page,setPage]=useVisiblePage(data);
  const show=row=>{setSelection({day:row.date,...(row.id?{activityId:row.id}:{})});setPage('overview');};
  const showToday=()=>{setSelection({day:localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC')});setPage('overview');};
  const reset=()=>{setReportId('');showToday();refresh(n=>n+1);};
  if(session!=='active')return <WorkspaceNotice session={session} verify={verify}/>;
  return <div className="athlete-report-grid">
    <div className="athlete-report-actions">
      <button type="button" className="plain-button" onClick={onBack}>{backLabel??(initialReportId?'Back to calendar':'Back to Home')}</button>
      {id&&selection.day!==today&&<button type="button" className="plain-button" onClick={showToday}>Today</button>}
      {id&&list?.reports.length===1&&<strong className="ar-current-report">{list.reports[0].name}</strong>}
      {id&&list?.reports.length>1&&<label className="ar-report-picker">Dashboard<select value={id} onChange={event=>{
        const current=list.reports.find(item=>item.id===id);
        const next=list.reports.find(item=>item.id===event.target.value);
        setReportId(next.id);setPage('overview');
        if(!current?.teamId||current.teamId!==next.teamId)setSelection({day:selection.day});
      }}>
        {list.reports.map(item=><option key={item.id} value={item.id}>{item.name} · {item.kind==='club'?'Club':'System'} · {item.teamName}{item.direct?' · Individual':''}</option>)}
      </select></label>}
      {id&&data&&<div className="athlete-report-tabs"><ReportTabs page={page} setPage={setPage} widgets={data.widgets}/></div>}
    </div>
    {listError?<p role="alert">{listError} <button type="button" className="plain-button" onClick={()=>refresh(n=>n+1)}>Try again</button></p>
      :list&&list.reports.length===0?<p role="status">No training load report has been assigned to you.</p>
      :list&&!id?<p role="status">This report is no longer assigned. <button type="button" className="plain-button" onClick={reset}>Open today's report</button></p>
      :error?<p role="alert">{error} <button type="button" className="plain-button" onClick={()=>retry(n=>n+1)}>Try again</button> <button type="button" className="plain-button" onClick={reset}>Reload today</button></p>:!data?<p role="status">Loading report…</p>:<>
        {!data.widgets?.some(w=>w.kind==='radar'&&w.page===page)&&<ReportDate today={today} selection={selection} setSelection={setSelection}/>}
        {data.reference&&<p className="muted">Reference · {data.reference}</p>}
        {loading&&<p role="status">Updating report…</p>}
        <div className="ar-report-body" aria-busy={!!loading} inert={!!loading}>
        <AthleteReportContent data={data} page={page} setPage={setPage} today={today} selection={loading?{day:data.day}:selection} setSelection={setSelection} onSelect={show}/>
        </div>
      </>}
  </div>;
}

function selectWidgetMetrics(widget,metricIds) {
  const labels=Object.fromEntries(Object.entries(widget.labels).filter(([id])=>metricIds.includes(id)));
  return {...widget,metricIds,labels};
}

// Private drafts only store per-widget choices. Capture legacy exclusions once
// when copying, so an independent draft doesn't need the source on subsequent reads.
function copyVisibleLayout(widgets,catalog,hidden) {
  if(!hidden.length)return widgets;
  const excluded=new Set(hidden);
  return widgets.map(widget=>{
    const ids=widget.metricIds??orderedMetrics(widget,catalog).map(item=>item.metricId);
    if(!ids.some(id=>excluded.has(id))&&!Object.keys(widget.labels).some(id=>excluded.has(id)))return widget;
    return selectWidgetMetrics(widget,ids.filter(id=>!excluded.has(id)));
  });
}

export function AthleteSystemTemplate({onBack,allowPublish=true,entry,onDraftSaved,onEditorStatus}) {
  const [draftId,setDraftId]=useState(entry?.draftId);
  const personal=Boolean(draftId||entry?.initial);
  const creating=personal&&!draftId;
  const club=entry?.club;
  const copyDraft=personal&&!club;
  const canPublish=allowPublish&&(!copyDraft||!!draftId);
  const url=club?path+'/club-layouts?'+new URLSearchParams({teamId:club.teamId,...(draftId?{id:draftId}:club.copy?{copy:club.copy}:{})})
    :draftId ? athleteDraftPath+'/'+encodeURIComponent(draftId) : path+'/system-template';
  const [version,setVersion]=useState(0);
  const {data,error}=useRead(url+(club?'&':'?')+'refresh='+version);
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [page,setPage]=useState('overview');
  const [preview,setPreview]=useState(false);
  const [layout,setLayout]=useState(null);
  const [confirm,setConfirm]=useState('');
  const dirty = Boolean(creating || draft || layout);
  useLayoutEffect(()=>{onEditorStatus?.({busy,dirty});},[onEditorStatus,busy,dirty]);
  const today=localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  const [selection,setSelection]=useState({day:today});
  if(error)return <p role="alert">{error} <button type="button" onClick={()=>setVersion(v=>v+1)}>Try again</button>
    <button type="button" onClick={onBack}>Back to dashboards</button></p>;
  if(!data)return <p role="status">Loading template…</p>;
  const {references,settings,metricColumns=[]}=data;
  const sourceHidden=settings.draftHiddenMetricIds??[];
  const hasPublication=settings.publishedRevision!=null;
  const publicationCurrent=hasPublication&&settings.publishedRevision===settings.revision;
  const hidden=personal?[]:sourceHidden;
  const catalog=metricColumns.filter(item=>!hidden.includes(item.metricId));
  const details=creating?entry.initial:settings;
  const name=personal?(draft?.name??details.name):'My Training Load';
  const description=personal?(draft?.description??details.description??''):'';
  const blank=creating&&details.starter!=='template';
  const selected=draft?.referenceId??settings.draftReferenceId
    ??references.find(item=>/GPEXE.*Football Game Reference$/i.test(item.name))?.id??references[0]?.id??'';
  const reference=references.find(item=>item.id===selected);
  const published=references.find(item=>item.id===settings.publishedReferenceId);
  const initialWidgets=blank?[]:settings.draftWidgets??defaults();
  const widgets=draft?.widgets??(creating&&!blank?copyVisibleLayout(initialWidgets,metricColumns,sourceHidden):initialWidgets);
  const incomplete=personal&&widgets.find(w=>w.metricIds!==null&&w.metricIds.length<(w.kind==='radar'?3:1));
  function update(changes){
    setNotice('');setConfirm('');
    setDraft({name,description,referenceId:selected,widgets,...changes});
  }
  async function save(action){
    if(busy||!reference||!name.trim()||incomplete||(action==='publish'&&!canPublish))return;
    setBusy(true);setNotice('');setConfirm('');
    try {
      const payload={referenceId:selected,revision:creating?0:settings.revision,widgets};
      if(copyDraft&&action==='publish'){
        if(creating||draft)return;
        await api(url+'/publish',{method:'POST',body:JSON.stringify({revision:settings.revision})});
        onDraftSaved?.({...settings,publishedRevision:settings.revision},action);
        setNotice('Published for clubs. Existing assignments use this version.');
        setVersion(v=>v+1);
        return;
      }
      const response=await api(club?path+'/club-layouts':creating?athleteDraftPath:url,{
        method:creating&&!club?'POST':'PUT',body:JSON.stringify(personal
          ? {...payload,name:name.trim(),description:description.trim(),...(club?{teamId:club.teamId,id:draftId,action}:{})}
          : {...payload,action,hiddenMetricIds:hidden})});
      if(personal){
        setDraftId(response.settings.id);
        onDraftSaved?.(response.settings,action);
      }
      setDraft(null);
      setNotice(action==='publish'?(club?'Published in your club.':'Template available for club review.'):'Draft saved.');
      setVersion(value=>value+1);
    } catch(error) {
      if(error.message==='dashboard_name_taken'){setNotice('This dashboard name is already in use. Choose another name in Dashboard details.');return;}
      if(personal&&error.message==='draft_name_taken'){
        setNotice('You already have an athlete draft with this name. Change it in Dashboard details.');
        return;
      }
      if(error.status===409)setConfirm('reload');
      setNotice(error.status===409?'Someone else saved a newer version. This draft has not been saved.':
        'Could not save this template. Check your widgets and try again.');
    } finally {setBusy(false);}
  }
  const report=systemPreviewData(today,selection,catalog,catalog,data.targets?.[selected],reference?.name);
  report.widgets=widgets;
  const show=row=>{setSelection({day:row.date,...(row.id?{activityId:row.id}:{})});setPage('overview');};
  const publishable=widgets.some(item=>item.page==='overview'&&!item.tablePresentation.widgetHidden);
  const targets=data.targets?.[selected]??{};
  const refMetrics=catalog.filter(item=>targets[item.metricId]?.baseline>0&&!hidden.includes(item.metricId));
  const refAxes=refMetrics.filter(item=>item.radar);
  const canMatch=widgets.length>0&&refMetrics.length>0&&(!widgets.some(w=>w.kind==='radar')||refAxes.length>=3);
  const useReferenceMetrics=()=>update({widgets:widgets.map(widget=>{
    const metricIds=orderedMetrics({...widget,metricIds:null},refMetrics).map(item=>item.metricId);
    return selectWidgetMetrics(widget,metricIds);
  })});
  return <section className="athlete-report-grid ar-builder" aria-busy={busy}>
    <div className="panel athlete-report-panel ar-head" inert={!!layout}>
      <div className="ar-line">
        <button type="button" className="plain-button compact-button" disabled={busy} onClick={()=>draft||creating?setConfirm('leave'):onBack()}>‹ {club?'Back to assignments':'Back to dashboards'}</button>
        <span className="ar-badge">{personal?(draft||creating?(club?'Club draft · Unsaved':'Private draft · Unsaved'):publicationCurrent?(club?'Published · Club':'Published · System'):hasPublication?'Unpublished changes':club?'Club draft':'Private draft'):draft?'Unsaved changes':published?'Published version available':'Draft · Platform only'}</span>
      </div>
      <div className="ar-line"><div className="ar-report-name"><small className="ar-audience">Athletes</small><h2>{name||'Untitled dashboard'}</h2></div>
        <div className="athlete-report-actions">
          <button type="button" className="plain-button compact-button" disabled={busy} onClick={()=>{setPreview(!preview);setPage('overview');}}>
            {preview?'Edit widgets':'Preview as athlete'}</button>
          {!preview&&<button type="button" className="plain-button tl-analysis-primary" disabled={!reference||busy||!name.trim()||!!incomplete} onClick={()=>save('save')}>Save draft</button>}
        </div>
      </div>
      {club&&!preview&&<small className="muted">Independent club dashboard · Publish to make it available for assignment. Draft changes stay private to the club.</small>}
      {copyDraft&&!preview&&<small className="muted">{creating||draft?'Save your draft before publishing.':'Publish a separate system dashboard for clubs. Saving alone keeps changes private.'}</small>}
      {!personal&&!preview&&<small className="muted">System template · Saving updates the original draft. Club access stays unchanged.</small>}
      {incomplete&&!preview&&<p role="alert">Open Settings for “{incomplete.title}” and select at least {incomplete.kind==='radar'?'three axes':'one metric'} before saving.</p>}
      {personal&&!preview&&<details className="ar-draft-details">
        <summary>Dashboard details</summary>
        <div className="ar-fields">
          <label>Name<input disabled={busy} value={name} maxLength={200} onChange={e=>update({name:e.target.value})}/></label>
          <label>Description (optional)<input disabled={busy} value={description} maxLength={2000} onChange={e=>update({description:e.target.value})}/></label>
        </div>
        {!name.trim()&&<p role="alert">Give the dashboard a name.</p>}
      </details>}
      {!preview&&<div className="ar-line">
        <label>Default system reference<select value={selected} onChange={event=>update({referenceId:event.target.value})} disabled={busy}>
          {!reference&&<option value={selected} disabled>Choose a system reference</option>}
          {references.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        {canMatch&&<button type="button" className="plain-button compact-button" disabled={busy} onClick={()=>setConfirm('metrics')}>Use reference metrics</button>}
        {canPublish&&<button type="button" className="plain-button compact-button" disabled={busy||!reference||!publishable||!!incomplete||!!(copyDraft&&draft)} onClick={()=>setConfirm('publish')}>{club?'Publish to club':'Publish for club review'}</button>}
        {!publishable&&<small role="status">Add a visible widget to Overview to publish.</small>}
      </div>}
      {notice&&<p role="status">{notice}</p>}
      {confirm&&<div className="ar-confirm" role="alert">
        <p>{confirm==='metrics'?<>Replace metric selections in this draft? Each table will use {refMetrics.length} metrics. Each radar will use {refAxes.length} compatible axes.</>:
          confirm==='publish'?(club?'Publish this dashboard in your club? Existing assignments will update. No new access will be granted.':copyDraft&&!hasPublication?'Make this dashboard name and layout available to all clubs? No one will be assigned automatically.':'Publish this layout for club review and update existing assignments? No new assignments will be created.'):
          confirm==='reload'?'Discard local edits and load the latest draft?':'Leave without saving these edits?'}</p>
        <button type="button" className="plain-button" onClick={()=>setConfirm('')}>Cancel</button>
        <button type="button" className="plain-button" onClick={()=>{
          if(confirm==='publish')return save('publish');
          if(confirm==='metrics')return useReferenceMetrics();
          if(confirm==='leave')return onBack();
          setDraft(null);setNotice('');setConfirm('');setVersion(v=>v+1);
        }}>{confirm==='metrics'?'Apply metrics':confirm==='publish'?'Confirm publication':confirm==='reload'?'Discard and reload':'Discard changes'}</button>
      </div>}
    </div>
    <section className="athlete-report-grid" aria-label="Athlete view preview" inert={busy}>
      <div className="ar-line" inert={!!layout}><div className="athlete-report-tabs"><ReportTabs page={page} setPage={setPage} widgets={preview?widgets:null}/></div>
        <small className="muted">{data.targets?.[selected]?'Sample data uses fixed game targets.':'Sample data · Sample game reference'}</small></div>
      <AthleteReportContent data={report} page={page} setPage={setPage} today={today} selection={selection}
        setSelection={setSelection} onSelect={show} editor={preview?null:{catalog,layout,setLayout,change:items=>update({widgets:items})}}/>
    </section>
  </section>;
}

function ClubReportPreview({teamId,athleteId,reference,teamAverage,reportKey}){
  const today=localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  const [selection,setSelection]=useState({day:today});
  const [attempt,retry]=useState(0);
  const {data,error,loading}=useRead(`${path}/club-preview?${new URLSearchParams({teamId,athleteId,reportKey,referenceId:reference.id,
    referenceKind:reference.kind,teamAverage:String(teamAverage),today,...selection})}`,JSON.stringify([teamId,athleteId,reportKey,reference.kind,reference.id,teamAverage]),attempt);
  const [page,setPage]=useVisiblePage(data);
  const show=row=>{setSelection({day:row.date,...(row.id?{activityId:row.id}:{})});setPage('overview');};
  return <section className="athlete-report-panel">
    <h3>Club preview</h3>
    <p className="muted">Changes here do not assign the report to an athlete.</p>
    <ReportDate today={today} selection={selection} setSelection={setSelection}/>
    {error?<p role="alert">{error} <button type="button" className="plain-button" onClick={()=>{setSelection({day:today});retry(n=>n+1);}}>Reload today</button></p>:!data?<p role="status">Loading club preview…</p>:<>
      <p className="muted">Reference · {data.reference??'Unavailable'}</p>
      <div className="athlete-report-tabs"><ReportTabs page={page} setPage={setPage} widgets={data.widgets}/></div>
      {loading&&<p role="status">Updating report…</p>}
      <div className="ar-report-body" aria-busy={!!loading} inert={!!loading}>
      <AthleteReportContent data={data} page={page} setPage={setPage} today={today} selection={loading?{day:data.day}:selection} setSelection={setSelection} onSelect={show}/>
      </div>
    </>}
  </section>;
}

export function AthleteReportManager({onBack,onEditorStatus,viewerScope}){
  const [reads]=useState(()=>new Set());
  const {session,verify}=useReportSession(viewerScope,reads);
  const discard=session==='changed'||session==='outdated';
  const locked=session!=='active';
  const [started,start]=useState(!locked);
  const panel=useRef(null);
  const suspendedDialog=useRef(null);
  useLayoutEffect(()=>{
    // A hidden native modal still blocks the workspace verification controls.
    // Keep its React draft mounted, but release the top layer until verified.
    if(discard){
      start(false);
      suspendedDialog.current=null;
    }else if(locked){
      const dialog=panel.current?.querySelector('dialog[open]');
      if(dialog){
        suspendedDialog.current=dialog;
        dialog.close();
      }
    }else{
      start(true);
      const dialog=suspendedDialog.current;
      if(dialog?.isConnected&&!dialog.open)dialog.showModal();
      suspendedDialog.current=null;
    }
  },[locked,discard]);
  useLayoutEffect(()=>{if(discard)onEditorStatus?.(null);},[discard,onEditorStatus]);
  return <>
    {locked&&<WorkspaceNotice session={session} verify={verify}/>}
    {started&&!discard&&<div ref={panel} hidden={locked} inert={locked} style={locked?{display:'none'}:undefined}>
      <StaffReads.Provider value={reads}>
        <AssignmentLibrary onEditorStatus={onEditorStatus} onBack={onBack} Editor={AthleteSystemTemplate} Preview={ClubReportPreview} useRead={useRead}/>
      </StaffReads.Provider>
    </div>}
  </>;
}
