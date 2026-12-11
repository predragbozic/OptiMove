import { dashboardDisclosureOpen } from '../training-load-dashboard-disclosures.js';
import { safeReferenceText,formatReferenceValue,referenceReason,referenceChartModel,referenceDisplayAxes,referenceNextStep } from '../dashboard-reference-model.js';
import { ReferenceTables, ReferenceValues } from './reference-tables.jsx';
import { useEffect, useId, useRef, useState } from 'react';
import { FIXED_ZONE_TONES, SYSTEM_HISTORY_ACTIVITY_TYPES, availableReferenceNames, referenceNameInUse, fixedZoneBands, fixedZoneForValue, fixedZoneIssues, namedReferencePolicy, referenceKindsForMetric, referenceMetricChoices } from '../fixed-reference-zones.js';
const Button=({children,...props})=><button type="button" className="plain-button" {...props}>{children}</button>;
function FixedZonePreview({rule,unit,issues}) {
 const [sample,setSample]=useState('');
 const ready=Number.isFinite(rule.baseline)&&rule.baseline>0&&!issues.length&&rule.zones.length>0;
 const bands=ready?fixedZoneBands(rule.zones,rule.baseline):[];
 const value=sample.trim()===''?null:Number(sample);
 const match=value===null?null:fixedZoneForValue(bands,value);
 const bounds=(band,relative)=>{
  const [low,high]=relative?[band.lower,band.upper]:[band.min,band.max];
  const suffix=relative?'%':` ${unit}`;
  const format=value=>`${Number(value.toPrecision(12))}${suffix}`;
  if(low!==null&&low===high)return `= ${format(low)}`;
  return [low===null?'':`${band.lowerInclusive?'≥':'>'} ${format(low)}`,high===null?'':`${band.upperInclusive?'≤':'<'} ${format(high)}`].filter(Boolean).join(' · ')||'Any value';
 };
 return <section className="tl-reference-zone-preview" aria-label="Rule preview">
  <h4>Rule preview</h4>
  <label>Test value ({unit})<input type="number" step="any" value={sample} onChange={event=>setSample(event.target.value)}/></label>
  {value!==null&&ready&&<output className="tl-fixed-criteria-cell" data-tone={match?.tone??'neutral'}>{match?.label??'No matching zone'} · {formatReferenceValue(value/rule.baseline*100)}% of reference</output>}
  {ready&&<ul>{bands.map((band,index)=><li key={index}><strong>{band.label||`Zone ${index+1}`}</strong><span>{bounds(band,true)}</span><span>{bounds(band,false)}</span></li>)}</ul>}
 </section>;
}
const targetLabel=name=>name==='rtp'?'RTP':name.charAt(0).toUpperCase()+name.slice(1).replaceAll('_',' ');
function FixedThresholds({columns, policies, positions, sports, editable, onChange, requestedTarget, referenceNames, sessionTypes, platform=false}) {
 const [selected,setSelected]=useState({});
 const [removed,setRemoved]=useState(null);
 const targetInputs=useRef(new Map());
 const sourceInputs=useRef(new Map());
 const focusedRequest=useRef(null);
 useEffect(()=>{if(requestedTarget)setSelected(previous=>({...previous,[requestedTarget.metric]:requestedTarget.index}));},[requestedTarget]);
 useEffect(()=>{
  if(!requestedTarget||focusedRequest.current===requestedTarget||selected[requestedTarget.metric]!==requestedTarget.index)return;
  const input=(requestedTarget.history?sourceInputs:targetInputs).current.get(requestedTarget.metric);
  if(input){focusedRequest.current=requestedTarget;input.focus();}
 },[requestedTarget,selected]);
 const number = value => value === '' ? null : Number(value);
 return <section className="tl-reference-fixed" aria-label="Target cards">
  {columns.filter(column=>column.unit).map(column=>{
   const policy=namedReferencePolicy(policies[column.key]);
   const rules=policy.targets;
   const index=Math.min(selected[column.key]??0,rules.length-1);
   const change=next=>onChange(column.key,next);
   const remove=i=>{
    const remaining=rules.filter((_,position)=>position!==i);
    setRemoved({metric:column.key,index:i,rule:rules[i]});
    setSelected({...selected,[column.key]:Math.max(0,index-(i<index?1:0))});
    change({...policy,targets:remaining});
   };
   const undo=()=>{
    const restored=[...rules];
    restored.splice(removed.index,0,removed.rule);
    setSelected({...selected,[column.key]:Math.min(removed.index,rules.length)});
    setRemoved(null);
    change({...policy,targets:restored});
   };
   const update=(index, rule)=>change({...policy,targets:rules.map((item,i)=>i===index?rule:item)});
   if(!rules.length&&removed?.metric!==column.key)return null;
   return <section key={column.key} className="tl-reference-card-metric"><h3>{column.name}</h3>
    <div className="tl-reference-card-layout"><div className="tl-reference-card-list">
     {rules.map((rule,i)=><div key={i} className="tl-reference-target-row"><button type="button" className="tl-reference-target-card" aria-pressed={i===index} onClick={()=>setSelected({...selected,[column.key]:i})}>
       <span><strong>{referenceNames.find(item=>item.key===rule.name)?.name??targetLabel(rule.name)}</strong> · {positions.find(position=>position.id===rule.when.positionId)?.name??(Object.keys(rule.when).length?'Specific profile':'All athletes')}</span>
       <strong>{rule.history?"From athlete history":`${formatReferenceValue(rule.baseline)} ${column.unit}`}</strong><small>{rule.zones===null?'Shared zones · All':'Custom zones'}</small>
     </button>{editable&&<Button className="plain-button tl-remove-target" aria-label={`Remove ${targetLabel(rule.name)} target`} onClick={()=>remove(i)}>Remove</Button>}</div>)}
     {editable&&removed?.metric===column.key&&<div className="tl-reference-undo" role="status">{targetLabel(removed.rule.name)} removed from draft. <Button onClick={undo}>Undo</Button></div>}
    </div>
    {rules.slice(Math.max(index,0),index+1).map(rule=>{
     const criterion=(key,value)=>{
      const when={...rule.when};
      if(value!==''&&value!==null)when[key]=value;else delete when[key];
      update(index,{...rule,when});
     };
     const zones=rule.zones??policy.sharedZones;
     const age=rule.when.age;
     const ageMode=!age?'any':age.max===undefined?'over':age.min===age.max?'exact':'range';
     const changeAge=range=>{
      const {birthYear: _birthYear,age: _age,...when}=rule.when;
      if(range)when.age=range;
      update(index,{...rule,when});
     };
     const setZones=next=>rule.zones===null?change({...policy,sharedZones:next}):update(index,{...rule,zones:next});
     const issues=fixedZoneIssues(zones);
     const names=[...new Map([{key:rule.name,name:targetLabel(rule.name)},...referenceNames].map(item=>[item.key,item])).values()];
     const history=rule.history;
     const updateHistory=patch=>update(index,{...rule,history:{...history,...patch}});
     const switchSource=event=>{
      if(event.target.value==='history')update(index,{...rule,when:{},baseline:null,history:{
       activityTypes:[sessionTypes.find(type=>type.key==='match')?.key??sessionTypes[0]?.key??''],
       window:{kind:'count',value:5},minimum:{kind:'percent',value:70},minimumSessions:3,
      }});
      else {const {history: _history,...fixed}=rule;update(index,fixed);}
     };
     return <fieldset key={index} className="tl-reference-card-detail"><legend>{targetLabel(rule.name)} target</legend>
      <label>Reference name<select aria-label="Reference name" value={rule.name} onChange={event=>update(index,{...rule,name:event.target.value})} disabled={!editable}>{names.map(item=><option key={item.key} value={item.key}>{item.name}</option>)}</select></label>
      {(history||!platform&&column.unit==='m'&&/^total distance$/i.test(column.name)&&sessionTypes.length>0)&&
       <label>Target source<select ref={input=>{if(input)sourceInputs.current.set(column.key,input);else sourceInputs.current.delete(column.key);}} value={history?'history':'fixed'} onChange={switchSource} disabled={!editable||Boolean(history?.fallbackTargetName)}>
        <option value="fixed">Fixed target</option><option value="history">Athlete history</option>
       </select></label>}
      {history?<div className="tl-reference-history">
       <p>One rule for all athletes. Each target uses that athlete’s earlier confirmed sessions.</p>
       {history.fallbackTargetName&&<p>When comparable history is unavailable, use the fixed Game reference for the athlete’s position.</p>}
       <label>Session type<select value={history.activityTypes[0]} onChange={event=>updateHistory({activityTypes:[event.target.value]})} disabled={!editable}>
        <option value="">Choose session type</option>
        {!sessionTypes.some(type=>type.key===history.activityTypes[0])&&history.activityTypes[0]&&<option value={history.activityTypes[0]}>Saved session type</option>}
        {sessionTypes.filter(type=>type.active||type.key===history.activityTypes[0]).map(type=><option value={type.key} key={type.key}>{type.label}</option>)}
       </select></label>
       <label>Match-day filter<select value={history.matchCycle?.daysBefore??(history.matchCycle?3:'any')} onChange={event=>{
        if(event.target.value==='any'){const {matchCycle: _cycle,...remaining}=history;update(index,{...rule,history:remaining});return;}
        const daysBefore=Number(event.target.value);
        const currentLength=history.matchCycle?.length;
        updateHistory({matchCycle:{daysBefore,length:currentLength>daysBefore?currentLength:null}});
       }} disabled={!editable}><option value="any">Any day</option>
        {Array.from({length:20},(_,i)=>i+1).map(day=><option key={day} value={day}>M−{day}</option>)}
       </select></label>
       {history.matchCycle&&<label>Microcycle length<select value={history.matchCycle.length??'all'} onChange={event=>updateHistory({matchCycle:{...history.matchCycle,length:event.target.value==='all'?null:Number(event.target.value)}})} disabled={!editable}>
        <option value="all">All lengths</option>{Array.from({length:21-(history.matchCycle.daysBefore??3)},(_,i)=>i+(history.matchCycle.daysBefore??3)+1).map(days=><option key={days} value={days}>{days} days</option>)}
       </select></label>}
       <label>Look back by<select value={history.window.kind} onChange={event=>updateHistory({window:{kind:event.target.value,value:event.target.value==='count'?5:30}})} disabled={!editable}>
        <option value="count">Number of valid sessions</option><option value="days">Days</option>
       </select></label>
       <label>{history.window.kind==='count'?'Most recent valid sessions (past 365 days)':'Days before activity'}<input type="number" min="1" max={history.window.kind==='count'?30:365} value={history.window.value??''} onChange={event=>updateHistory({window:{...history.window,value:number(event.target.value)}})} disabled={!editable}/></label>
       <label>Minimum playing time<select value={history.minimum.kind} onChange={event=>updateHistory({minimum:{kind:event.target.value,value:event.target.value==='percent'?70:30}})} disabled={!editable}>
        <option value="percent">Percentage of session duration</option><option value="minutes">Minutes</option>
       </select></label>
       {history.minimum.kind==='percent'&&<small>Requires the recorded duration of the entire session. Use minutes when that duration is unavailable.</small>}
       <label>{history.minimum.kind==='percent'?'Minimum (%)':'Minimum (min)'}<input type="number" min="1" max={history.minimum.kind==='percent'?100:240} value={history.minimum.value??''} onChange={event=>updateHistory({minimum:{...history.minimum,value:number(event.target.value)}})} disabled={!editable}/></label>
       <label>Minimum valid sessions<input type="number" min="1" max={history.window.kind==='count'?history.window.value:30} value={history.minimumSessions??''} onChange={event=>updateHistory({minimumSessions:number(event.target.value)})} disabled={!editable}/></label>
      </div>:<><label>Target ({column.unit})<input ref={input=>{if(input)targetInputs.current.set(column.key,input);else targetInputs.current.delete(column.key);}} type="number" min="0" step="any" value={rule.baseline??''} onChange={event=>update(index,{...rule,baseline:number(event.target.value)})} disabled={!editable}/></label>
      <details><summary>Athlete filters · {Object.keys(rule.when).length||'All'}</summary>
      <label>Sport<select value={rule.when.sportId??''} onChange={event=>criterion('sportId',event.target.value)} disabled={!editable}><option value="">Any</option>{sports.map(sport=><option key={sport.id} value={sport.id}>{sport.name}</option>)}</select></label>
      <label>Position<select value={rule.when.positionId??''} onChange={event=>criterion('positionId',event.target.value)} disabled={!editable}><option value="">Any</option>{positions.map(position=><option key={position.id} value={position.id}>{position.name}</option>)}</select></label>
      {rule.when.birthYear!==undefined&&<p>Existing birth-year rule: {rule.when.birthYear}. Choose an age rule to replace it.</p>}
      <label>Age on activity date<select aria-label="Age on activity date" value={ageMode} onChange={event=>{
       const mode=event.target.value;
       changeAge(mode==='any'?null:mode==='exact'?{min:14,max:14}:mode==='range'?{min:14,max:16}:{min:19});
      }} disabled={!editable}><option value="any">Any age</option><option value="exact">Exactly</option><option value="range">From – to</option><option value="over">Older than</option></select></label>
      {age&&<label>{ageMode==='range'?'From age':ageMode==='over'?'Older than (years)':'Age (years)'}<input type="number" min="0" max={ageMode==='over'?119:120} value={age.min==null?'':ageMode==='over'?age.min-1:age.min} onChange={event=>{
       const value=number(event.target.value);
       changeAge(ageMode==='exact'?{min:value,max:value}:ageMode==='over'?{min:value===null?null:value+1}:{...age,min:value});
      }} disabled={!editable}/></label>}
      {ageMode==='range'&&<label>To age (inclusive)<input type="number" min="0" max="120" value={age.max??''} onChange={event=>changeAge({...age,max:number(event.target.value)})} disabled={!editable}/></label>}
      <label>Sex<select value={rule.when.sex??''} onChange={event=>criterion('sex',event.target.value)} disabled={!editable}><option value="">Any</option><option value="female">Female</option><option value="male">Male</option></select></label>
      </details>
      </>}<label>Zones<select aria-label="Zones" value={rule.zones===null?'shared':'custom'} onChange={event=>{
       if(event.target.value==='shared')change({...policy,sharedZones:policy.sharedZones.length?policy.sharedZones:zones,targets:rules.map((item,i)=>i===index?{...rule,zones:null}:item)});
       else update(index,{...rule,zones:structuredClone(zones)});
      }} disabled={!editable}><option value="shared">Shared zones · All</option><option value="custom">Custom zones</option></select></label>
      <details><summary>{rule.zones===null?'Edit shared zones':'Edit custom zones'}</summary>
      {zones.map((zone,zoneIndex)=>{
       const setBounds=changes=>setZones(zones.map((item,i)=>i===zoneIndex?{...item,...changes}:item));
       const edit=(key,value)=>setBounds({[key]:value});
       const exact=zone.exact||zone.lower!==null&&zone.lower===zone.upper&&zone.lowerInclusive&&zone.upperInclusive;
       return <div className="tl-reference-zone" key={zoneIndex}>
        <label>Zone name<input maxLength={80} value={zone.label} onChange={event=>edit('label',event.target.value)} disabled={!editable}/></label>
        <label>Lower operator<select aria-label="Lower operator" value={exact?'eq':zone.lowerInclusive===false?'gt':'gte'} onChange={event=>{
         const operator=event.target.value;
         if(operator==='eq'){const point=zone.lower??zone.upper??100;setBounds({exact:true,lower:point,upper:point,lowerInclusive:true,upperInclusive:true});}
         else setBounds({exact:undefined,lowerInclusive:operator==='gte',...(exact?{upper:null,upperInclusive:false}:{})});
        }} disabled={!editable}><option value="gte">≥</option><option value="gt">&gt;</option><option value="eq">=</option></select></label>
        <label>{exact?'Exact %':'Lower %'}<input type="number" step="any" value={zone.lower??''} onChange={event=>{
         const value=number(event.target.value);
         if(exact) setBounds({exact:true,lower:value,upper:value}); else edit('lower',value);
        }} disabled={!editable}/></label>
        {!exact&&<><label>Upper operator<select aria-label="Upper operator" value={zone.upperInclusive?'lte':'lt'} onChange={event=>edit('upperInclusive',event.target.value==='lte')} disabled={!editable}><option value="lt">&lt;</option><option value="lte">≤</option></select></label>
        <label>Upper %<input type="number" step="any" value={zone.upper??''} onChange={event=>edit('upper',number(event.target.value))} disabled={!editable}/></label></>}
        <label>Color<select value={zone.tone} onChange={event=>edit('tone',event.target.value)} disabled={!editable}>{FIXED_ZONE_TONES.map(tone=><option key={tone}>{tone}</option>)}</select></label>
        {editable&&<Button aria-label="Remove zone" onClick={()=>setZones(zones.filter((_,i)=>i!==zoneIndex))}>×</Button>}
       </div>;
      })}
      {issues.map(({index:issue,next,boundary})=><p role="alert" key={`${issue}-${next}`}>{next===undefined
       ? `${zones[issue].label||`Zone ${issue+1}`} has an invalid range.`
       : `${zones[issue].label||`Zone ${issue+1}`} overlaps ${zones[next].label||`Zone ${next+1}`}${boundary===null?'':` at ${boundary}%`}.`}</p>)}
      {editable&&<Button disabled={zones.length>=20} onClick={()=>setZones([...zones,{lower:zones.at(-1)?.upper??null,upper:null,label:'',tone:'neutral'}])}>Add zone</Button>}
      </details>
      {!history&&<FixedZonePreview rule={{...rule,zones}} unit={column.unit} issues={issues}/>}
     </fieldset>;
    })}
    </div></section>;
  })}
 </section>;
}

function AddReferenceTarget({definitions, draft, referenceNames, editable, onAction}) {
 const [open,setOpen]=useState(false);
 const [search,setSearch]=useState('');
 const [metric,setMetric]=useState(null);
 const [name,setName]=useState('');
 const [aggregation,setAggregation]=useState('');
 const [dataLevel,setDataLevel]=useState('');
 const [newName,setNewName]=useState('');
 const nameMenu=useRef(null);
 const [namesOpen,setNamesOpen]=useState(false);
 const namePanel=useId();
 const nameInput=useRef(null);
 useEffect(()=>{if(namesOpen)nameInput.current?.focus();},[namesOpen]);
 const closeNames=()=>{setNamesOpen(false);setNewName('');nameMenu.current?.focus();};
 const selectedName=referenceNames.some(item=>item.key===name)?name:'';
 const close=()=>{setOpen(false);setSearch('');setMetric(null);setName('');};
 const chooseMetric=item=>{
  const column=draft.columns.find(candidate=>candidate.definitionId===item.id);
  const {aggregations,levels}=referenceMetricChoices(item);
  setMetric(item);setAggregation(column?.aggregation??(aggregations.includes(item.daily_aggregation_method)?item.daily_aggregation_method:aggregations[0]??''));
  setDataLevel(column?.dataLevel??(levels.includes('session')?'session':levels[0]));
 };
 const matching=definitions.filter(item=>(item.value_type??item.valueType)==='numeric'&&item.unit
   && (draft.columns.length<20||draft.columns.some(column=>column.definitionId===item.id))
   && namedReferencePolicy(draft.fixedThresholds?.[item.id]).targets.length<100
   && `${item.label} ${item.unit}`.toLowerCase().includes(search.trim().toLowerCase()));
 return <div className="tl-reference-target-toolbar">
  <div className="tl-reference-toolbar-actions">
   {editable&&<Button aria-expanded={open&&!namesOpen} onClick={()=>{if(namesOpen){setNamesOpen(false);setOpen(true);}else if(open)close();else setOpen(true);}}>+ Add target</Button>}
   <Button ref={nameMenu} aria-expanded={namesOpen} aria-controls={namePanel} onClick={()=>{if(namesOpen)closeNames();else setNamesOpen(true);}}>
    {editable?'+ Add reference name':'Reference names'}
   </Button>
  </div>
  <section id={namePanel} aria-label="Reference names" className="tl-reference-names" hidden={!namesOpen}
   onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();closeNames();}}}>
   <div className="tl-reference-name-heading"><strong>Reference names</strong><Button onClick={closeNames}>Done</Button></div>
   <ul className="tl-reference-name-list">{referenceNames.map(item=>{
    const inUse=referenceNameInUse(draft,item.key);
    return <li key={item.key}><span>{item.name}</span>{inUse?<small>In use</small>:editable&&
     <Button aria-label={`Remove reference name: ${item.name}`} onClick={async()=>{if(await onAction('removeTargetName',item.key)){if(name===item.key)setName('');nameInput.current?.focus();}}}>Remove</Button>}</li>;
   })}</ul>
   {editable&&<form onSubmit={async event=>{
    event.preventDefault();
    if(newName.trim()&&await onAction('addTargetName',newName))setNewName('');
   }}>
    <label>New reference name<input ref={nameInput} value={newName} maxLength={30} onChange={event=>setNewName(event.target.value)}/></label>
    <button type="submit" className="plain-button" disabled={!newName.trim()}>Add name</button>
   </form>}
  </section>
  {editable&&open&&!namesOpen&&<section className="tl-reference-add-target" aria-label="Add target">
   {!metric?<><label>Search variables<input type="search" autoFocus value={search} onChange={event=>setSearch(event.target.value)}/></label>
    <div className="tl-reference-add-results">{matching.map(item=><Button key={item.id} onClick={()=>chooseMetric(item)}>{item.label} · {item.unit}</Button>)}{!matching.length&&<p>No matching variables.</p>}</div>
   </>:<form onSubmit={event=>{event.preventDefault();if(selectedName&&aggregation&&dataLevel){onAction('addTarget',{metricId:metric.id,name:selectedName,aggregation,dataLevel});close();}}}>
    <p><strong>{metric.label}</strong> <Button onClick={()=>{setMetric(null);setName('');}}>Change variable</Button></p>
    <label>Reference name<select aria-label="Choose reference name" autoFocus value={selectedName} onChange={event=>setName(event.target.value)}><option value="">Choose a name</option>{referenceNames.map(item=><option key={item.key} value={item.key}>{item.name}</option>)}</select></label>
    <button type="submit" className="plain-button" disabled={!selectedName||!aggregation||!dataLevel}>Add target</button>
   </form>}
   <Button onClick={close}>Cancel</Button>
  </section>}
 </div>;
}
function SystemNumericValues({model,editable,onAction,columns}) {
 const {draft,options,definitions}=model;
 const metricChoices=definitions.filter(item=>(item.value_type??item.valueType)==='numeric'&&!draft.columns.some(column=>column.definitionId===item.id));
 const positionChoices=options.positions.filter(item=>!draft.rows.some(row=>row.positionId===item.id));
 const rows=draft.rows.map(row=>({key:row.positionId,name:options.positions.find(pos=>pos.id===row.positionId)?.name??'Position unavailable',cells:{}}));
 const byPosition=new Map(rows.map(row=>[row.key,row]));
 for(const cell of draft.cells){const row=byPosition.get(cell.positionId);if(row)(row.cells[cell.definitionId]??={})[cell.valueKey]=cell.value;}
 return <details><summary className="tl-reference-disclosure">Numeric values by position</summary>
  {editable&&<label>Add variable<select value="" onChange={event=>onAction('numericMetric',event.target.value)}><option value="">Choose a variable</option>{metricChoices.map(item=><option key={item.id} value={item.id}>{item.label}{item.unit?' · '+item.unit:''}</option>)}</select></label>}
  {editable&&<label>Add position<select value="" onChange={event=>onAction('numericPosition',event.target.value)}><option value="">Choose a position</option>{positionChoices.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
  {rows.length>0&&columns.length>0&&<ReferenceValues title="Position targets" columns={columns.map(column=>({...column,values:[{key:'target',name:'Target'}]}))} rows={rows} canEdit={editable} onChange={change=>onAction('numericValue',change)}/>}
 </details>;
}
export function ReferenceWorkspace({model,onAction,embedded=false}){
 if(model.loading&&!model.available)return <p role="status">Loading reference tables…</p>;
 if(!model.available)return <section className="tl-reference-workspace"><p>Reference tables are not available in this workspace.</p><Button data-action="training-load-section" data-section="variables">Back to Data configuration</Button></section>;
 const platform=model.options.workspaceType==='platform';
 const detail=model.detail,draft=model.draft,editable=model.canEdit&&!model.busy&&!model.pending&&!model.tableRequest&&model.detail?.canEdit!==false;
 const inactiveAssignments=(detail?.distribution?.assignments??[]).filter(item=>!item.active);
 const assignmentTeams=[...model.options.teams,...inactiveAssignments.map(item=>({id:item.team_id,name:item.name,inactive:true}))];
 const referenceNames=availableReferenceNames(draft);
 const zoneError=Object.values(draft?.fixedThresholds??{}).some(value=>{
  const policy=namedReferencePolicy(value);
  return fixedZoneIssues(policy.sharedZones).length||policy.targets.some(rule=>fixedZoneIssues(rule.zones??policy.sharedZones).length);
 });
 const columns=(draft?.columns??[]).map(col=>({key:col.definitionId,name:safeReferenceText(detail?.columns.find(c=>c.definition_id===col.definitionId)?.name??model.definitions.find(d=>d.id===col.definitionId)?.label,'Metric unavailable'),unit:col.unit}));
 return <section className="tl-reference-workspace" aria-label="Reference tables">
  <header className="tl-reference-heading"><div>{!embedded&&<Button data-action="training-load-section" data-section="variables">← Data configuration</Button>}<h2>{platform?'System reference tables':'Reference tables'}</h2></div>{model.busy&&<p role="status">◷ Saving…</p>}</header>
  {model.error&&<p role="alert">{model.error}</p>}{model.failedTableId&&<Button onClick={()=>onAction('retryOpen')}>Retry table</Button>}{model.notice&&<p role="status">{model.notice}</p>}
  {model.pending&&<Button onClick={()=>onAction('retry')}>Check this update</Button>}
  <div className="tl-reference-layout"><aside><ReferenceTables selectedKey={model.tableRequest?.id??detail?.table.id} loadingKey={model.tableRequest?.id} tables={model.tables.map(table=>({key:table.id,name:safeReferenceText(table.name,'Reference table')+(table.source_system?' · '+((model.options.providers??[]).find(source=>source.id===table.source_system)?.name??table.source_system):''),published:Boolean(table.published_version_id)}))} canCreate={model.canEdit&&!model.busy&&!model.pending} onCreate={()=>onAction('new')} onOpen={id=>onAction('open',id)}/>{model.systemTemplatesUnavailable&&<p role="status">System templates could not be loaded. Reopen Reference tables to retry.</p>}{model.systemTemplates?.length>0&&<details><summary className="tl-reference-disclosure">System templates</summary><ul>{model.systemTemplates.map(template=><li key={template.id}><Button disabled={model.busy||Boolean(model.pending)} onClick={()=>onAction('pickSystem',template)}>{safeReferenceText(template.name,'Reference template')} · Version {template.version}{template.sourceLabel?' · '+template.sourceLabel:''}{template.recommended?' · Recommended':''}</Button></li>)}</ul></details>}{platform&&model.withdrawableTemplates?.length>0&&<details><summary className="tl-reference-disclosure">Empty legacy templates</summary><ul>{model.withdrawableTemplates.map(template=><li key={template.id}><span>{template.name}</span> <Button disabled={model.busy||Boolean(model.pending)} onClick={()=>onAction('withdrawSystem',template.id)}>Withdraw</Button></li>)}</ul></details>}</aside>
  <main aria-busy={Boolean(model.tableRequest)}>{model.tableRequest?<p role="status">Loading {model.tables.find(table=>table.id===model.tableRequest.id)?.name??"reference table"}…</p>:model.templateChoice?<form onSubmit={event=>{event.preventDefault();onAction('adoptSystem');}}>
   <h3>Use system template</h3>
   <label>Table name<input maxLength={80} value={model.templateName} onChange={event=>onAction('systemName',event.target.value)} disabled={model.busy||Boolean(model.pending)}/></label>
   <Button disabled={model.busy||Boolean(model.pending)} onClick={()=>onAction('pickSystem',null)}>Cancel</Button>
   <button type="submit" className="plain-button" disabled={model.busy||Boolean(model.pending)||!model.templateName.trim()}>Create club draft</button>
  </form>:model.creating?<form onSubmit={event=>{event.preventDefault();onAction('create');}}><h3>{model.historyVariant?'Create athlete history copy':platform?'New system reference table':'New reference table'}</h3>{model.historyVariant&&<p>Starting values: {model.historySourceName} · Latest published version</p>}<label>Table name<input autoFocus maxLength={80} value={model.newName??''} onChange={event=>onAction('name',event.target.value)} disabled={!editable}/></label>{platform&&<label>GPS system<select aria-label="GPS system" required value={model.newSourceSystem??''} onChange={event=>onAction('provider',event.target.value)} disabled={!editable||model.historyVariant}><option value="">Choose a GPS system</option>{(model.options.providers??[]).map(source=><option key={source.id} value={source.id}>{source.name}</option>)}</select></label>}{platform&&!model.historyVariant&&model.options.sourceReferences?.length>0&&<label className="tl-reference-catalog-source">Starting values<select aria-label="Starting values" value={model.seedVersionId??''} onChange={event=>onAction('seedVersion',event.target.value)} disabled={!editable}><option value="">Start with an empty table</option>{model.options.sourceReferences.map(source=><option key={source.id} value={source.id}>{source.club} · {source.name}</option>)}</select></label>}<Button onClick={()=>onAction('cancelNew')}>Cancel</Button><button type="submit" className="plain-button" disabled={!editable||!model.newName?.trim()||platform&&!model.newSourceSystem}>Create table</button></form>:!detail?<p>{model.canEdit?'Choose a reference table or add a new one.':'Choose a reference table.'}</p>:<>
   <div className="tl-reference-heading"><h3>{safeReferenceText(detail.table.name,'Reference table')}</h3><span>{detail.version.published?'✓ Published':'◷ Draft'} · Version {detail.version.number}</span></div>
   {platform&&<p>{(model.options.providers??[]).find(source=>source.id===detail.table.sourceSystem)?.name??detail.table.sourceSystem}</p>}
   {platform&&detail.table.sourceSystem==='gpexe'&&detail.table.publishedVersionId&&!detail.table.archived&&<Button disabled={!editable} onClick={()=>onAction('copyHistoryVariant')}>Create athlete history copy</Button>}
   {detail.table.archived&&<p>This table is archived. Existing charts keep their published version.</p>}
   {detail.canEdit&&!detail.table.archived&&<div className="tl-reference-setup">
    {editable && Object.values(draft?.fixedThresholds??{}).some(policy=>policy?.targets?.some(rule=>rule.name==="game_reference"&&!rule.history)) && <Button onClick={()=>onAction("gameLoadZones")}>Use six game-load zones</Button>}
    <AddReferenceTarget definitions={model.definitions} draft={draft} referenceNames={referenceNames} editable={editable} onAction={onAction}/>
   </div>}
   {detail.distribution?.canPublishSystemTemplate&&<Button disabled={model.busy||Boolean(model.pending)||model.dirty} onClick={()=>onAction('publishSystem')}>Publish system template</Button>}
   {detail.distribution&&assignmentTeams.length>0&&<details>
    <summary className="tl-reference-disclosure">Team assignments</summary>
    <p>Choose the version offered to each team for new charts. Saved charts keep their version. Latest published version {detail.distribution.publishedVersionNumber}.</p>
    <ul>{assignmentTeams.map(team=>{
     const assigned=detail.distribution.assignments.find(item=>item.team_id===team.id);
     const current=assigned?.version_id===detail.distribution.publishedVersionId;
     return <li key={team.id}>
      <span>{team.name}{team.inactive?' · Inactive':''}{assigned?` · Version ${assigned.version} assigned`:''}</span>
      {!detail.table.archived&&!team.inactive&&!current&&<Button disabled={model.busy||Boolean(model.pending)||model.dirty} aria-label={`Assign version ${detail.distribution.publishedVersionNumber} to ${team.name}`} onClick={()=>onAction('assignTeam',{teamId:team.id})}>{assigned?'Assign latest version':'Assign'}</Button>}
      {assigned&&<Button disabled={model.busy||Boolean(model.pending)||model.dirty} aria-label={`Remove assignment from ${team.name}`} onClick={()=>onAction('assignTeam',{teamId:team.id,remove:true})}>Remove assignment</Button>}
     </li>;
    })}</ul>
   </details>}
   {detail.unavailableColumns&&<p role="status">Some variables are no longer available. Choose another table before editing.</p>}
   {platform&&draft&&<SystemNumericValues model={model} editable={editable&&!detail.table.archived} onAction={onAction} columns={columns}/>}
   <FixedThresholds key={`${detail.table.id}:${detail.table.revision}`} columns={columns} policies={draft.fixedThresholds??{}} positions={model.options.positions??[]} sports={model.options.sports??[]} editable={editable&&!detail.table.archived} referenceNames={referenceNames} platform={platform} sessionTypes={platform?SYSTEM_HISTORY_ACTIVITY_TYPES:model.options.sessionTypes??[]} requestedTarget={model.requestedTarget?.tableId===detail.table.id?model.requestedTarget:null} onChange={(id,rules)=>onAction('fixedThresholds',{id,rules})}/>
   {detail.canEdit&&!detail.table.archived&&<footer className="tl-reference-footer"><Button disabled={!editable||!model.dirty||zoneError} onClick={()=>onAction('save')}>Save draft</Button><Button disabled={!editable||model.dirty||detail.version.published||zoneError} onClick={()=>onAction('publish')}>Publish version</Button><Button disabled={!editable||model.dirty} onClick={()=>onAction('archive')}>Archive table</Button>{zoneError?<span>Fix the zone ranges before saving or publishing.</span>:model.dirty&&<span>Save the draft before publishing.</span>}</footer>}
  </>}</main></div>
 </section>;
}
export function ReferenceEntry({available}){return available?<Button data-action="training-load-section" data-section="references">Reference tables →</Button>:null;}
export function ReferenceBindingEditor({model,onAction}){
 const b=model.binding;
 if(!b)return null;
 return <div className="tl-reference-dialog-backdrop" onClick={event=>{if(event.target===event.currentTarget)onAction('closeBinding');}}><section className="tl-reference-dialog" role="dialog" aria-modal="true" aria-labelledby="reference-binding-title" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onAction('closeBinding');}
    if(event.key==='Tab'){const nodes=[...event.currentTarget.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];const first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}>
  <header className="tl-reference-heading"><h2 id="reference-binding-title">References and Radar</h2><Button autoFocus onClick={()=>onAction('closeBinding')} disabled={model.busy||Boolean(model.pending)} aria-label="Close reference settings">×</Button></header>
  {model.error&&<p role="alert">{model.error}</p>}{model.pending&&<Button onClick={()=>onAction('retry')}>Check this update</Button>}
  <fieldset disabled={model.busy||Boolean(model.pending)} className="tl-reference-binding-fields"><div className="tl-reference-setup"><label>Display<select aria-label="Display" value={b.mode} onChange={e=>onAction('bindingField',{key:'mode',value:e.target.value})}><option value="overlay">Reference lines and band</option><option value="radar">Radar</option></select></label>
  <label>Compare<select aria-label="Compare" value={b.groupBy} onChange={e=>onAction('bindingField',{key:'groupBy',value:e.target.value})}><option value="athlete">Individual athletes</option><option value="cohort">Group</option></select></label>
  <label>Reference source<select aria-label="Reference source" value={b.source} onChange={e=>onAction('bindingField',{key:'source',value:e.target.value})}><option value="preset">Position reference table</option><option value="teamAverage">Team average</option></select></label>
  {b.source==='preset'?<><label>Published table<select aria-label="Published table" value={b.tableId??''} onChange={e=>onAction('bindingTable',e.target.value)}><option value="">Choose a published table</option>{[[false,'Club tables'],[true,'This team’s tables']].map(([team,label])=>{
   const tables=model.tables.filter(t=>Boolean(t.owner_team_id)===team&&t.published_version_id&&(!t.archived||t.id===b.tableId));
   return tables.length>0&&<optgroup key={label} label={label}>{tables.map(t=><option key={t.id} value={t.id}>{safeReferenceText(t.name,'Reference table')}</option>)}</optgroup>;
  })}</select></label>{b.version&&<p>Pinned to version {b.version.version.number}. Publishing another version does not change this chart.</p>}</>:<label>Team<select aria-label="Team" value={b.teamId??''} onChange={e=>onAction('bindingField',{key:'teamId',value:e.target.value})}><option value="">Choose a team</option>{model.options.teams.map(t=><option key={t.id} value={t.id}>{safeReferenceText(t.name,'Team')}</option>)}</select></label>}
  </div>
  {b.source==='preset'&&<p>Uses each athlete’s current club position.</p>}
  {b.groupBy==='cohort'&&b.source!=='teamAverage'&&<p>Choose Team average to compare a group.</p>}
  {b.series.map(series=><fieldset key={series.id}><legend>{safeReferenceText(series.label,'Metric unavailable')}{series.unit?` (${safeReferenceText(series.unit,'')})`:''}</legend><label><input type="checkbox" checked={b.selected.includes(series.id)} disabled={!series.metric_definition_id} onChange={()=>onAction('bindingSeries',series.id)}/>Show this variable</label>
   {b.selected.includes(series.id)&&b.source==='preset'&&b.version&&<><label>100% reference<select aria-label="100% reference" value={b.axes[series.id]?.anchorKey??'target'} onChange={e=>onAction('bindingAxis',{id:series.id,key:'anchorKey',value:e.target.value})}>{referenceKindsForMetric(b.version,series.metric_definition_id).map(kind=><option key={kind.key} value={kind.key}>{safeReferenceText(kind.name,'Reference')}</option>)}</select></label><div className="tl-reference-value-choices">{referenceKindsForMetric(b.version,series.metric_definition_id).map(kind=><label key={kind.key}><input type="checkbox" checked={(b.axes[series.id]?.valueKeys??[]).includes(kind.key)} onChange={()=>onAction('bindingValue',{id:series.id,key:kind.key})}/>{safeReferenceText(kind.name,'Reference')}</label>)}</div><div hidden={b.mode!=='overlay'}><label>Band lower value<select aria-label="Band lower value" value={b.axes[series.id]?.lowerKey??''} onChange={e=>onAction('bindingAxis',{id:series.id,key:'lowerKey',value:e.target.value})}><option value="">No band</option>{referenceKindsForMetric(b.version,series.metric_definition_id).map(kind=><option key={kind.key} value={kind.key}>{safeReferenceText(kind.name,'Reference')}</option>)}</select></label><label>Band upper value<select aria-label="Band upper value" value={b.axes[series.id]?.upperKey??''} onChange={e=>onAction('bindingAxis',{id:series.id,key:'upperKey',value:e.target.value})}><option value="">No band</option>{referenceKindsForMetric(b.version,series.metric_definition_id).map(kind=><option key={kind.key} value={kind.key}>{safeReferenceText(kind.name,'Reference')}</option>)}</select></label></div></>}
  </fieldset>)}
  {b.mode==='radar'&&<p>Choose at least three variables. The selected reference is 100%; this is not a performance score.</p>}
  </fieldset><div className="tl-reference-preview">{b.previewLoading?<p role="status">Loading comparison…</p>:b.preview?<><p role="status">✓ Preview · Nothing has been saved.</p><ReferenceChart data={b.preview} widget={{id:'reference-preview',widget_type:b.widget.widgetType,display_config:b.widget.displayConfig}}/></>:<p>Preview this comparison before saving.</p>}</div><footer className="tl-reference-footer"><Button onClick={()=>onAction('previewBinding')} disabled={model.busy||Boolean(model.pending)||b.previewLoading}>Preview comparison</Button><Button onClick={()=>onAction('saveBinding')} disabled={model.busy||Boolean(model.pending)||b.previewLoading||!b.previewFingerprint}>Save references</Button><Button onClick={()=>onAction('clearBinding')} disabled={model.busy||Boolean(model.pending)}>Remove references</Button></footer>
 </section></div>;
}
export function ReferenceChart({data,widget}){
 const plot=referenceChartModel(data,widget),axes=referenceDisplayAxes(data);
 if(!data)return <p role="status">Loading references…</p>;
 const reason=data.reason??axes.find(axis=>axis.status!=='ready')?.reason??axes.flatMap(axis=>axis.points??[]).find(point=>point.status!=='ok')?.reason??axes.flatMap(axis=>axis.points??[]).find(point=>point.band?.status==='unavailable')?.band.reason;
 return <div className="tl-reference-chart">{reason&&<p role="status">{referenceReason(reason)} {referenceNextStep(reason)}</p>}
  {plot?<figure className="tl-analysis-plot"><figcaption>{safeReferenceText(data.tableName,'Reference')}{data.version?` · Version ${data.version}`:''}</figcaption><optimove-dashboard-chart key={JSON.stringify(plot)} data-chart={JSON.stringify(plot)}><div className="tl-analysis-echarts" aria-hidden="true"/><p className="muted tl-analysis-chart-failure" role="status" hidden>Chart unavailable. The values below are still available.</p></optimove-dashboard-chart></figure>:<p>There are not enough compatible values to draw this comparison.</p>}
  <details className="tl-analysis-chart-values" data-dashboard-disclosure="values" open={dashboardDisclosureOpen(widget.id,'values')}><summary>Current period values</summary><div className="tl-analysis-table-wrap" role="region" aria-label="Reference comparison values" tabIndex={0}><table><thead><tr><th>Athlete or group</th><th>Variable</th><th>Actual</th><th>Reference</th></tr></thead><tbody>{axes.flatMap((axis,index)=>(axis.points??[]).map((point,i)=><tr key={`${index}-${i}`}><td>{safeReferenceText(point.label,'Athlete name unavailable')}</td><td>{safeReferenceText(axis.label,'Metric')}{axis.unit?` (${safeReferenceText(axis.unit,'')})`:''}</td><td>{formatReferenceValue(point.actual)}</td><td>{point.status!=='ok'?referenceReason(point.reason):(point.references??[]).map(ref=><span key={ref.key}>{safeReferenceText(ref.label,'Reference')}: {typeof ref.value==='number'?formatReferenceValue(ref.value):'Not available'} </span>)}{point.includedAthletes!==undefined&&<small>{point.includedAthletes} athletes included; {point.leftOutAthletes} without a value.</small>}</td></tr>))}</tbody></table></div></details>
 </div>;
}
