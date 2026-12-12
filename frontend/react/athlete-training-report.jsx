import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDate, localDateIsoInTimeZone } from '../utils.js';
import { radarSeriesData } from '../dashboard-radar-presentation.js';
import { FIXED_ZONE_TONES, GAME_LOAD_ZONES, fixedZoneBands, fixedZoneForValue, fixedZonePercentRange } from '../fixed-reference-zones.js';

const path='/api/training-load/athlete-reports';
const sampleColumns=[['duration','Minutes'],['total_distance','Distance'],['sprint_distance','Sprint'],['maximal_running_speed','Top speed']]
  .map(([key,label])=>({key,label}));
const number=new Intl.NumberFormat(undefined,{maximumFractionDigits:1});

function useRead(url) {
  const [result,setResult]=useState({});
  useEffect(()=>{
    if(!url)return;
    let active=true;
    api(url).then(data=>{if(active)setResult({url,data});})
      .catch(()=>{if(active)setResult({url,error:'Could not load this report.'});});
    return ()=>{active=false;};
  },[url]);
  return result.url===url?result:{};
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
  const {data}=useRead(path+'/self');
  return data?.reports.length>0?<button type="button" className="athlete-report-entry" onClick={onOpen}>
    <span className="athlete-report-entry-icon"><ReportIcon kind="load"/></span>
    <span>Training Load</span><span className="athlete-report-entry-arrow" aria-hidden="true">›</span>
  </button>:null;
}

function TableLegend({rows,columns,reference}) {
  if (!reference) return null;
  const groups=new Map();
  for (const row of rows) for (const {key,label} of columns) {
    const bands=row.metrics[key]?.comparison?.bands;
    if (!bands?.length) continue;
    const keyOfBands=JSON.stringify(bands.map(band=>[band.label,band.tone,fixedZonePercentRange(band)]));
    if (!groups.has(keyOfBands)) groups.set(keyOfBands,{labels:new Set(),bands});
    groups.get(keyOfBands).labels.add(label);
  }
  return <details className="tl-table-legend">
    <summary aria-label="Table info and legend">ⓘ Info</summary>
    <p><strong>Reference</strong> · {reference}</p>
    <p>Cells show recorded values. Colors mark the zone reached against the available comparison.</p>
    {[...groups].map(([id,{labels,bands}])=><div key={id} className="tl-game-load-legend">
      {groups.size>1&&<strong>{[...labels].join(', ')}</strong>}
      <ul>{bands.map((band,index)=><li key={index}>
        <span className="athlete-report-zone-swatch" data-tone={FIXED_ZONE_TONES.includes(band.tone)?band.tone:'neutral'} aria-hidden="true"/>
        <span>{band.label}</span><span>{fixedZonePercentRange(band)}</span>
      </li>)}</ul>
    </div>)}
  </details>;
}

function ReportTable({rows,columns=sampleColumns,reference,onSelect,showSession=false}) {
  if(!rows.length)return <p className="muted">No recorded activities in this period.</p>;
  return <><TableLegend rows={rows} columns={columns} reference={reference}/>
    <div className="tl-analysis-table-wrap"><table className="tl-analysis-table">
    <thead><tr><th scope="col">Date</th>{showSession&&<th scope="col">Activity</th>}
      {columns.map(({key,label})=><th scope="col" key={key}>{label}</th>)}</tr></thead>
    <tbody>{rows.map(row=><tr key={row.id??row.date}><th scope="row">
      <button type="button" className="plain-button compact-button" onClick={()=>onSelect(row)}>{formatDate(row.date)}</button></th>
      {showSession&&<td>{row.name}</td>}{columns.map(({key})=>{
        const metric=row.metrics[key];
        const zone=metric?.comparison?.zone;
        const tone=FIXED_ZONE_TONES.includes(zone?.tone)?zone.tone:undefined;
        const value=metric?`${number.format(metric.value)} ${metric.unit}`:'—';
        return <td key={key} aria-label={tone?`${value} · ${zone.label}`:undefined}>
          {tone?<span className="athlete-report-zone-value" data-tone={tone}>{value}</span>:value}
        </td>;
      })}</tr>)}</tbody>
  </table></div></>;
}

function SessionRadar({parts,reference,teamAverageEnabled}) {
  const [partIndex,setPartIndex]=useState(0);
  const [mode,setMode]=useState('reference');
  const index=Math.min(partIndex,Math.max(0,parts.length-1));
  const part=parts[index];
  if(!part)return <p className="muted">No measured components for this session.</p>;
  const values=Object.values(part.metrics);
  const hasHistory=values.some(metric=>metric.comparison?.source==='history');
  const teamRequested=teamAverageEnabled&&mode==='team';
  const comparable=(metric,comparison)=>metric.unit!=='min'&&Number.isFinite(comparison?.baseline)&&comparison.baseline>0
    &&Number.isFinite(comparison.percent)&&comparison.percent>=0;
  const hasTeamRadar=values.filter(metric=>comparable(metric,metric.teamAverage)).length>=3;
  const useTeam=teamRequested&&hasTeamRadar;
  const measurements=values.map(metric=>({...metric,comparison:useTeam?metric.teamAverage
    :mode==='game'||teamRequested?metric.gameComparison:metric.comparison}));
  const referenceLabel=useTeam?'Team average (100%)':'Reference (100%)';
  const axes=measurements.filter(metric=>comparable(metric,metric.comparison));
  const chart=axes.length>=3?{
    precision:1,radarLegend:true,radarTooltipLabels:axes.map(metric=>metric.label),
    option:{animation:false,legend:{show:false},tooltip:{renderMode:'richText'},
      radar:{radius:'52%',axisNameGap:6,indicator:axes.map(metric=>({
        name:metric.label.length>13?metric.label.slice(0,12).trimEnd()+'…':metric.label,
        max:Math.max(125,...axes.map(item=>Math.ceil(item.comparison.percent/25)*25)),
      }))},
      series:[{type:'radar',data:radarSeriesData(
        {name:referenceLabel,value:axes.map(()=>100),styleKey:'reference'},
        [{name:part.name,value:axes.map(metric=>metric.comparison.percent),styleKey:'team'}],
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
      <optimove-dashboard-chart key={JSON.stringify(chart)} data-chart={JSON.stringify(chart)}>
        <div className="tl-analysis-echarts" aria-hidden="true"/>
        <p className="muted tl-analysis-chart-failure" role="status" hidden>Chart unavailable. See the measured values below.</p>
      </optimove-dashboard-chart>
    </figure>}
    {teamRequested&&<p className="muted">{useTeam?'100% is the average of the players measured for this component in the selected session.'
      :'Too few comparable player measurements for a team radar. Showing the game reference where available.'}</p>}
    <ul>{measurements.map(metric=><li key={metric.label}>{metric.label} · {number.format(metric.value)} {metric.unit}
      {metric.comparison&&` · ${number.format(metric.comparison.percent)}% · ${useTeam?`Team ${number.format(metric.comparison.baseline)} ${metric.unit}`:metric.comparison.source==='history'?'History':'Fixed'}`}</li>)}</ul>
  </>;
}

function ReportTabs({ page, setPage }) {
  return <>
    <button type="button" className="plain-button athlete-report-icon-label" aria-pressed={page==='overview'}
      onClick={()=>setPage('overview')}><ReportIcon kind="load"/>Overview</button>
    <button type="button" className="plain-button athlete-report-icon-label" aria-pressed={page==='matches'}
      onClick={()=>setPage('matches')}><ReportIcon kind="match"/>Matches</button>
  </>;
}

function AthleteReportContent({ data, page, today, selection, setSelection, onSelect }) {
  if(page==='matches')return <section className="panel athlete-report-panel">
    <h2 className="athlete-report-icon-label"><ReportIcon kind="match"/>My matches</h2><ReportTable rows={data.matches} columns={data.columns} reference={data.reference} onSelect={onSelect} showSession/>
  </section>;
  return <>
    <section className="panel athlete-report-panel"><h2 className="athlete-report-icon-label"><ReportIcon kind="load"/>Last 7 days</h2>
      <ReportTable rows={data.daily} columns={data.columns} reference={data.reference} onSelect={onSelect}/>
    </section>
    <section className="panel athlete-report-panel"><h2 className="athlete-report-icon-label"><ReportIcon kind="radar"/>Session intensity</h2>
      <div className="athlete-report-controls">
        <label>Date <input type="date" max={today} value={selection.day} onChange={event=>{if(event.target.value)setSelection({day:event.target.value});}}/></label>
        {data.sessions.length>1&&<label>Session <select value={data.selectedActivityId}
          onChange={event=>setSelection({day:selection.day,activityId:event.target.value})}>
          {data.sessions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
      </div>
      <SessionRadar key={data.selectedActivityId??data.day} parts={data.parts} reference={data.reference} teamAverageEnabled={data.teamAverageEnabled}/>
    </section>
  </>;
}

function systemPreviewData(today, selection, columns, sampleMetrics) {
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
  const sessionExtras=minutes=>Object.fromEntries(extraMetrics.map(({key,label,unit},index)=>{
    const baseline=sampleBaseline[unit]??100;
    return [key,measure(label,Number((baseline*minutes/97*(1+(index%5)*0.07)).toFixed(1)),unit??'',baseline)];
  }));
  const sessionMetrics=(minutes,distance,sprint,speed)=>({
    duration:measure('Duration',minutes,'min',97),
    total_distance:measure('Distance',distance,'m',10500),
    sprint_distance:measure('Sprint distance',sprint,'m',150),
    maximal_running_speed:measure('Top speed',speed,'km/h',30),
    ...sessionExtras(minutes),
  });
  const drillMetrics=(distance,sprint,speed)=>{
    const sample=Number((0.92+distance/1400).toFixed(2));
    const measured=(label,value,unit,baseline)=>measure(label,value,unit,baseline,Number((baseline*sample).toFixed(2)));
    const normalizable=new Set(['m','count']);
    const radarUnits=new Set(['m','count','km/h','m/min','count/min']);
    return {
      total_distance:measured('Distance',distance,'m/min',105),
      sprint_distance:measured('Sprint distance',sprint,'m/min',1.55),
      maximal_running_speed:measured('Top speed',speed,'km/h',30),
      ...Object.fromEntries(extraMetrics.filter(metric=>radarUnits.has(metric.unit)).map(({key,label,unit},index)=>{
        const baseline=sampleBaseline[unit]/(normalizable.has(unit)?97:1);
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
  const daySessions=sessions.filter(session=>session.date===selection.day);
  const active=daySessions.find(session=>session.id===selection.activityId)??daySessions[0];
  return {day:selection.day,selectedActivityId:active?.id,reference:'Sample game reference',sessions:daySessions,parts:active?.parts??[],columns,teamAverageEnabled:true,
    daily:dates.map(date=>sessions.find(session=>session.date===date)??{date,metrics:{}}),
    matches:sessions.filter(session=>session.id==='sample-match')};
}

function SystemReportPreview({columns,sampleMetrics}) {
  const today=localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  const [page,setPage]=useState('overview');
  const [selection,setSelection]=useState({day:today});
  const data=systemPreviewData(today,selection,columns,sampleMetrics);
  const show=row=>{setSelection({day:row.date,...(row.id?{activityId:row.id}:{})});setPage('overview');};
  return <section className="athlete-report-grid athlete-report-preview" aria-label="Athlete view preview">
    <h3>Athlete view preview</h3>
    <p className="muted">Sample data</p>
    <div className="athlete-report-tabs"><ReportTabs page={page} setPage={setPage}/></div>
    <AthleteReportContent data={data} page={page} today={today} selection={selection} setSelection={setSelection} onSelect={show}/>
  </section>;
}

export function AthleteTrainingReport({ onBack }) {
  const today=localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  const [reportId,setReportId]=useState('');
  const [page,setPage]=useState('overview');
  const [selection,setSelection]=useState({day:today});
  const {data:list,error:listError}=useRead(path+'/self');
  const id=list?.reports.find(item=>item.id===reportId)?.id??list?.reports[0]?.id;
  const url=id?`${path}/self/${id}?${new URLSearchParams({...selection,today})}`:null;
  const {data,error}=useRead(url);
  const show=row=>{setSelection({day:row.date,...(row.id?{activityId:row.id}:{})});setPage('overview');};
  if(listError)return <p role="alert">{listError}</p>;
  return <div className="athlete-report-grid">
    <div className="athlete-report-actions">
      <button type="button" className="plain-button" onClick={onBack}>Back to Home</button>
      {list?.reports.length>1&&<label>Report <select value={id} onChange={event=>{setReportId(event.target.value);setSelection({day:today});}}>
        {list.reports.map(item=><option key={item.id} value={item.id}>{item.teamName} · {item.direct?'Individual':'Team'}</option>)}
      </select></label>}
      {id&&<div className="athlete-report-tabs"><ReportTabs page={page} setPage={setPage}/></div>}
    </div>
    {list&&list.reports.length===0?<p role="status">No training load report has been assigned to you.</p>
      :error?<p role="alert">{error}</p>:!data?<p role="status">Loading report…</p>:<>
        {data.reference&&<p className="muted">Reference · {data.reference}</p>}
        <AthleteReportContent data={data} page={page} today={today} selection={selection} setSelection={setSelection} onSelect={show}/>
      </>}
  </div>;
}

export function AthleteSystemTemplate({onBack}) {
  const [version,setVersion]=useState(0);
  const {data,error}=useRead(path+'/system-template?refresh='+version);
  const [draft,setDraft]=useState('');
  const [draftHidden,setDraftHidden]=useState(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const selected=draft||data?.settings.draftReferenceId
    ||data?.references.find(item=>/GPEXE.*Football Game Reference$/i.test(item.name))?.id||'';
  const published=data?.references.find(item=>item.id===data?.settings.publishedReferenceId);
  const hidden=draftHidden??data?.settings.draftHiddenMetricIds??[];
  const metricColumns=data?.metricColumns??[];
  const visibleColumns=metricColumns.length?metricColumns.filter(column=>!hidden.includes(column.metricId)):sampleColumns;
  async function save(action){
    setBusy(true);setNotice('');
    try {
      await api(path+'/system-template',{method:'PUT',body:JSON.stringify({referenceId:selected,revision:data.settings.revision,action,hiddenMetricIds:hidden})});
      setDraft('');
      setDraftHidden(null);
      setNotice(action==='publish'?'Template available for club review.':'Draft saved.');
      setVersion(value=>value+1);
    } catch(error) {
      setNotice(error.status===409?'Template changed. The latest version has been loaded.':'Could not save this template.');
      if(error.status===409){setDraft('');setDraftHidden(null);setVersion(value=>value+1);}
    } finally {setBusy(false);}
  }
  return <section className="panel athlete-report-panel">
    <div className="athlete-report-actions"><button type="button" className="plain-button" onClick={onBack}>Back to dashboards</button><h2>My Training Load</h2></div>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading template…</p>:<>
      <label>Default system reference <select value={selected} onChange={event=>setDraft(event.target.value)} disabled={busy}>
        <option value="" disabled>Choose a system reference</option>
        {data.references.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <p className="muted">{published?`Available to clubs · ${published.name}`:'Draft · Not yet available to clubs'}</p>
      {metricColumns.length>0&&<details className="athlete-report-column-settings">
        <summary>Table columns <span>{visibleColumns.length} shown</span></summary>
        <div className="athlete-report-roster athlete-report-column-list">{metricColumns.map(column=><label key={column.metricId}>
          <input type="checkbox" checked={!hidden.includes(column.metricId)} disabled={busy}
            onChange={event=>setDraftHidden(event.target.checked?hidden.filter(id=>id!==column.metricId):[...hidden,column.metricId])}/>
          {column.label}{column.unit?` · ${column.unit}`:''}
        </label>)}</div>
      </details>}
      <div className="athlete-report-actions">
        <button type="button" className="plain-button" disabled={!selected||busy} onClick={()=>save('save')}>Save draft</button>
        <button type="button" className="plain-button tl-analysis-primary" disabled={!selected||busy} onClick={()=>save('publish')}>Publish for club review</button>
      </div>
    </>}
    {notice&&<p role="status">{notice}</p>}
    <SystemReportPreview columns={visibleColumns} sampleMetrics={metricColumns}/>
  </section>;
}

function ClubReportPreview({teamId,athleteId,reference,teamAverage}){
  const today=localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  const [selection,setSelection]=useState({day:today});
  const {data,error}=useRead(`${path}/club-preview?${new URLSearchParams({teamId,athleteId,referenceId:reference.id,
    referenceKind:reference.kind,teamAverage:String(teamAverage),today,...selection})}`);
  const show=row=>setSelection({day:row.date,...(row.id?{activityId:row.id}:{})});
  return <section className="athlete-report-panel">
    <h3>Club preview</h3>
    <p className="muted">Changes here do not assign the report to an athlete.</p>
    <label>Date <input type="date" max={today} value={selection.day} onChange={event=>{if(event.target.value)setSelection({day:event.target.value});}}/></label>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading club preview…</p>:<>
      <p className="muted">Reference · {data.reference??'Unavailable'}</p>
      <h4>Last 7 days</h4><ReportTable rows={data.daily} columns={data.columns} reference={data.reference} onSelect={show}/>
      <h4>Matches</h4><ReportTable rows={data.matches} columns={data.columns} reference={data.reference} onSelect={show} showSession/>
      <h4>Session intensity</h4>
      {data.sessions.length>1&&<label>Session <select value={data.selectedActivityId}
        onChange={event=>setSelection({day:selection.day,activityId:event.target.value})}>
        {data.sessions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      <SessionRadar key={data.selectedActivityId??data.day} parts={data.parts} reference={data.reference} teamAverageEnabled={data.teamAverageEnabled}/>
    </>}
  </section>;
}

export function AthleteReportManager({ onBack }) {
  const [team,setTeam]=useState('');
  const [target,setTarget]=useState('team');
  const [selected,setSelected]=useState([]);
  const [referenceKey,setReference]=useState('');
  const [revision,setRevision]=useState(0);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [teamAverage,setTeamAverage]=useState(null);
  const [previewAthlete,setPreviewAthlete]=useState('');
  const url=`${path}/assignments?${new URLSearchParams({...(team?{teamId:team}:{}),refresh:revision})}`;
  const {data,error}=useRead(url);
  const assigned=data?.assignments?.find(item=>item.athleteId===null);
  const picked=data?.references?.find(item=>`${item.kind}:${item.id}`===referenceKey);
  const fallback=data?.references?.find(item=>(item.kind==='system'&&item.id===assigned?.systemReferenceId)
    || (item.kind==='club'&&item.id===assigned?.clubReferenceVersionId));
  const reference=picked??fallback??data?.references?.find(item=>item.kind==='system'&&item.id===data.publishedReferenceId);
  const athleteIds=target==='athletes'?selected:undefined;
  const includeTeamAverage=teamAverage??(target==='team'&&assigned?.includeTeamAverage===true);
  async function save(action){
    setBusy(true);setNotice('');
    try {
      await api(path+'/assignments',{method:'PUT',body:JSON.stringify({action,teamId:data.teamId,
        athleteIds,...(action==='assign'?{reference:{id:reference.id,kind:reference.kind},includeTeamAverage}:{})})});
      setNotice(action==='assign'?'Dashboard assigned.':action==='exclude'?'Access revoked.':action==='restore'?'Team access restored.':'Assignment removed.');
      setRevision(value=>value+1);
    } catch {setNotice('Could not update this assignment.');}
    finally{setBusy(false);}
  }
  return <section className="panel athlete-report-panel">
    <div className="athlete-report-actions"><button type="button" className="plain-button" onClick={onBack}>Back to dashboards</button><h2>Assign to athletes</h2></div>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading teams…</p>:!data.teams.length?<p>No teams available for assignment.</p>:<>
      <p><strong>{data.template.name}</strong></p>
      <div className="athlete-report-actions">
        <label>Team <select value={data.teamId} disabled={busy} onChange={event=>{setTeam(event.target.value);setSelected([]);setReference('');setTeamAverage(null);setPreviewAthlete('');}}>
          {data.teams.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Assign to <select value={target} disabled={busy} onChange={event=>{setTarget(event.target.value);setTeamAverage(null);}}>
          <option value="team">Whole team</option><option value="athletes">Selected athletes</option>
        </select></label>
        <label>Reference <select value={reference?`${reference.kind}:${reference.id}`:''} disabled={busy} onChange={event=>setReference(event.target.value)}>
          <option value="" disabled>Choose a reference</option>
          {data.references.map(item=><option key={item.id} value={`${item.kind}:${item.id}`}>{item.name} · {item.kind==='system'?'System':'Club'}</option>)}
        </select></label>
      </div>
      <label><input type="checkbox" checked={includeTeamAverage} disabled={busy}
        onChange={event=>setTeamAverage(event.target.checked)}/> Include team average for measured components</label>
      {data.publishedReferenceId?<label>Preview with club data <select value={previewAthlete} onChange={event=>setPreviewAthlete(event.target.value)}>
        <option value="">Select an athlete to preview</option>
        {data.athletes.map(athlete=><option key={athlete.id} value={athlete.id}>{athlete.name}</option>)}
      </select></label>:<p className="muted">The system template is awaiting publication for club review.</p>}
      {previewAthlete&&reference&&data.publishedReferenceId&&<ClubReportPreview key={`${data.teamId}:${previewAthlete}`}
        teamId={data.teamId} athleteId={previewAthlete} reference={reference} teamAverage={includeTeamAverage}/>}
      {target==='team'?<p className="muted">{assigned?'Assigned to the team.':'No team assignment.'} Active and future team members inherit team access.</p>
        :<fieldset><legend>Athletes</legend><div className="athlete-report-roster">
          {data.athletes.map(athlete=>{
            const direct=data.assignments.find(item=>item.athleteId===athlete.id);
            return <label key={athlete.id}><input type="checkbox" checked={selected.includes(athlete.id)} disabled={busy}
              onChange={event=>setSelected(ids=>event.target.checked?[...ids,athlete.id]:ids.filter(id=>id!==athlete.id))}/>
              {athlete.name} · {direct?.excluded?'Revoked':direct?'Individual assignment':assigned?'Team access':'No assignment'}
            </label>;
          })}
        </div></fieldset>}
      <div className="athlete-report-actions">
        <button type="button" className="plain-button tl-analysis-primary" disabled={busy||!reference||!data.publishedReferenceId||athleteIds?.length===0} onClick={()=>save('assign')}>Assign dashboard</button>
        {target==='team'?<button type="button" className="plain-button" disabled={busy||!assigned} onClick={()=>save('remove')}>Remove team assignment</button>
          :<><button type="button" className="plain-button" disabled={busy||!selected.length} onClick={()=>save('exclude')}>Revoke access</button>
            <button type="button" className="plain-button" disabled={busy||!selected.length} onClick={()=>save('remove')}>Use team access</button></>}
      </div>
    </>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
