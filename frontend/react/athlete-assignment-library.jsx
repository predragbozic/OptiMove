import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {api} from '../api.js';

const base='/api/training-load/athlete-reports/assignments';
const byKey=(data,key)=>data.assignments.filter(r=>r.reportKey===key);
const refKey=ref=>ref?ref.kind+':'+ref.id:'';
const assignedRef=(data,row)=>data.references.find(ref=>ref.kind==='club'
  ?ref.id===row?.clubReferenceVersionId:ref.id===row?.systemReferenceId);
const teamRule=rows=>rows.find(row=>row.athleteId===null);
const sourceLabel=d=>d.kind==='club'?'Club':'System';
const title=d=>(d.name||d.draftName)+' · '+sourceLabel(d);
function accessLabel(rule,inherited){
  if(rule?.excluded)return 'Revoked';
  return rule?'Individual assignment':inherited?'Team access':'No assignment';
}

function Glyph({kind}){
  const paths={plus:'M12 5v14M5 12h14',change:'M4 8h16l-4-4M20 16H4l4 4',
    table:'M3 4h18v16H3zM3 10h18M10 10v10',club:'M4 20V8l8-5 8 5v12H4zM9 20v-7h6v7',
    edit:'M4 16l12-12 4 4L8 20H4zM14 6l4 4',back:'M19 12H5m6-6-6 6 6 6'};
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]}/></svg>;
}
function Action({icon,children,...props}){
  return <button type="button" {...props}>{icon&&<Glyph kind={icon}/>}{children}</button>;
}

function AssignmentEditor({data,action,source,Preview,cancel,saved,reload,onEditorStatus}){
  const editing=action==='edit',replacing=action==='replace';
  const offered=data.dashboards.filter(d=>d.name&&(!replacing||d.key!==source.key));
  const first=editing?source:offered.find(d=>!teamRule(byKey(data,d.key)))??offered[0];
  const [key,choose]=useState(first?.key);
  const [target,setTarget]=useState(source&&!teamRule(byKey(data,source.key))?'athletes':'team');
  const [ids,select]=useState([]);
  const [filter,search]=useState('');
  const [chosen,chooseRef]=useState('');
  const [average,setAverage]=useState(null);
  const [preview,setPreview]=useState('');
  const [confirm,ask]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [stale,setStale]=useState(false);
  useLayoutEffect(()=>{onEditorStatus?.({busy,dirty:false});},[busy,onEditorStatus]);
  const confirmButton=useRef(null);
  const heading=useRef(null);
  useEffect(()=>{heading.current?.focus();},[]);
  useEffect(()=>{if(confirm)confirmButton.current?.focus();},[confirm]);
  const dashboard=offered.find(d=>d.key===key);
  const individual=target==='athletes';
  const rules=byKey(data,key);
  const original=replacing?byKey(data,source.key):rules;
  const prior=teamRule(original);
  const team=teamRule(rules);
  const direct=(list,id)=>list.find(r=>r.athleteId===id);
  const previous=individual&&ids.length===1?direct(original,ids[0])??prior:prior;
  const defaultRef=data.references.find(r=>r.kind==='system'&&r.id===dashboard?.referenceId);
  const pinned=assignedRef(data,previous);
  const reference=chosen?data.references.find(r=>refKey(r)===chosen)
    :editing&&previous&&!previous.excluded?pinned:pinned??defaultRef;
  const includeTeamAverage=!!data.canIncludeTeamAverage&&(average??!!previous?.includeTeamAverage);
  const roster=data.athletes.filter(item=>item.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const selected=data.athletes.filter(item=>ids.includes(item.id));
  const audience=individual?selected.map(a=>a.name).join(', '):data.teams.find(t=>t.id===data.teamId).name+' · Whole team';
  const selectedHidden=selected.filter(a=>!roster.includes(a)).length;
  const noSelection=individual&&!ids.length;
  const duplicate=!editing&&(individual?ids.some(id=>direct(rules,id)):!!team);
  const inaccessible=replacing&&(individual?ids.some(id=>{const old=direct(original,id)??prior;return !old||old.excluded;}):!prior);
  const label=editing?'Save assignment':replacing?'Replace dashboard':'Assign dashboard';
  function reset(){chooseRef('');setPreview('');setAverage(null);setError('');}
  async function apply(){
    if(busy||!confirm)return;
    const {verb}=confirm;
    const body={action:verb,teamId:data.teamId,version:data.version,reportKey:key,...(individual?{athleteIds:ids}:{})};
    if(['add','assign','replace'].includes(verb)){
      body.reference={kind:reference.kind,id:reference.id};
      body.includeTeamAverage=includeTeamAverage;
    }
    if(verb==='replace')body.replaceKey=source.key;
    setBusy(true);setError('');
    try{
      await api(base,{method:'PUT',body:JSON.stringify(body)});
      saved(confirm.success+' · '+dashboard.name);
    }catch(e){
      setStale(e.status===409||e.status===404);
      setError(e.status===409?'Assignments changed. Review the current list.':e.status===404?'This selection is no longer available.':'Could not verify the change. Check the assignments before retrying.');
      ask(null);setBusy(false);
    }
  }
  const request=(verb,text,success)=>ask({verb,text,success});
  if(!dashboard)return <><p>No other published dashboard is available. Publish a club dashboard or ask a platform admin to publish another.</p><Action onClick={cancel}>Back to assignments</Action></>;
  return <section className="ad-edit" aria-busy={busy}>
    <h2 ref={heading} tabIndex={-1}>{editing?'Manage access':replacing?'Replace '+source.name:'Add dashboard'}</h2>
    <fieldset disabled={busy||!!confirm||stale} className="ad-form">
      <div className="ad-fields">
        <label>{replacing?'Replace with':'Dashboard'}<select value={key} disabled={editing} onChange={e=>{choose(e.target.value);reset();select([]);}}>
          {offered.map(d=><option key={d.key} value={d.key}>{title(d)}</option>)}
        </select></label>
        <label>Assign to<select value={target} onChange={e=>{setTarget(e.target.value);select([]);search('');reset();}}>
          <option value="team" disabled={replacing&&!prior}>Whole team</option>
          <option value="athletes">Selected athletes</option>
        </select></label>
      </div>
      {individual?<div>
        <div className="ad-line"><strong>{ids.length} selected{selectedHidden?' · '+selectedHidden+' outside search':''}</strong>
          {ids.length>0&&<Action onClick={()=>{select([]);reset();}}>Clear selection</Action>}</div>
        <label>Find athlete<input type="search" value={filter} onChange={e=>search(e.target.value)}/></label>
        <div className="ad-roster">{roster.map(a=>{
          const rule=direct(original,a.id);
          return <label key={a.id}><input type="checkbox" checked={ids.includes(a.id)}
            disabled={!ids.includes(a.id)&&ids.length>=200}
            onChange={()=>{select(ids.includes(a.id)?ids.filter(id=>id!==a.id):[...ids,a.id]);reset();}}/>
            <span>{a.name}</span><small>{accessLabel(rule,prior)}</small></label>;
        })}{!roster.length&&<p>No athletes found.</p>}</div>
        {ids.length>1&&<p>The same reference and team comparison will apply to the selected athletes.</p>}
      </div>:<p>Includes current and future members. Individual exceptions are kept.</p>}
      <label>Reference<select value={refKey(reference)} onChange={e=>chooseRef(e.target.value)}>
        <option disabled value="">Choose a reference</option>
        {data.references.map(item=><option key={refKey(item)} value={refKey(item)}>{item.name} · {sourceLabel(item)}</option>)}
      </select></label>
      {data.canIncludeTeamAverage&&<label className="ad-check"><input type="checkbox" checked={includeTeamAverage}
          onChange={e=>setAverage(e.target.checked)}/>Include team average for measured components</label>}
      {duplicate&&<p role="status">Already assigned or individually configured. Use Manage access to change it.</p>}
      {inaccessible&&<p role="status">Select only athletes who currently use {source.name}.</p>}
      {data.canPreview&&reference&&<details className="ad-preview" onToggle={e=>{if(!e.currentTarget.open)setPreview('');}}>
        <summary>Preview with club data</summary>
        <label>Athlete<select value={preview} onChange={e=>setPreview(e.target.value)}>
          <option value="">Choose an athlete</option>
          {data.athletes.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
        {preview&&<Preview key={[key,preview,refKey(reference),includeTeamAverage].join('/')} reportKey={key} teamId={data.teamId}
          athleteId={preview} reference={reference} teamAverage={includeTeamAverage}/>}
      </details>}
      <div className="ad-actions">
        <Action className="ad-primary" disabled={!reference||noSelection||duplicate||inaccessible}
          onClick={()=>request(editing?'assign':action,label,replacing?'Replaced '+source.name:'Assigned')}>{label}</Action>
        {editing&&(individual?<><Action disabled={noSelection} onClick={()=>request('exclude','Revoke access','Access revoked')}>Revoke access</Action>
          <Action disabled={noSelection||!ids.some(id=>direct(rules,id))} onClick={()=>request('remove',team?'Use team access':'Remove individual assignment','Individual settings cleared')}>{team?'Use team access':'Remove individual assignment'}</Action></>
          :team&&<Action onClick={()=>request('remove','Remove team assignment','Team assignment removed')}>Remove team assignment</Action>)}
        <Action onClick={cancel}>Cancel</Action>
      </div>
    </fieldset>
    {error&&<div role="alert">{error} <Action onClick={reload}>Reload assignments</Action></div>}
    {confirm&&<div className="ad-confirm" role="group" aria-label="Review changes" onKeyDown={e=>{if(e.key==='Escape'&&!busy)ask(null);}}>
      <h3>{confirm.text}</h3>
      <strong>{replacing?source.name+' → ':''}{title(dashboard)}</strong>
      <p>{audience}</p>
      {['add','replace','assign'].includes(confirm.verb)&&<p>{reference.name} · Team average {includeTeamAverage?'on':'off'}</p>}
      {confirm.verb==='remove'&&<p>{individual?(team?'These athletes will inherit the team settings.':'These athletes will no longer have this assignment.'):'Individual assignments will remain active.'}</p>}
      {confirm.verb==='replace'&&<p>Other dashboards stay assigned. Individual exceptions are kept.</p>}
      <div className="ad-actions"><button type="button" ref={confirmButton} className="ad-primary" disabled={busy} onClick={apply}>{busy?'Saving…':'Confirm'}</button>
        <Action disabled={busy} onClick={()=>ask(null)}>Go back</Action></div>
    </div>}
  </section>;
}

function NewClubDashboard({data,open,cancel}){
  const [name,setName]=useState('');
  const [copy,setCopy]=useState('');
  return <form className="ad-form" onSubmit={e=>{
    e.preventDefault();
    if(name.trim())open({club:{teamId:data.teamId,copy},initial:{name:name.trim(),starter:copy?'template':'blank'}});
  }}>
    <h2>New club dashboard</h2>
    <div className="ad-fields">
      <label>Name<input autoFocus maxLength={200} required value={name} onChange={e=>setName(e.target.value)} placeholder="Dashboard name"/></label>
      <label>Start from<select value={copy} onChange={e=>setCopy(e.target.value)}>
        <option value="">Blank dashboard</option>
        {data.dashboards.filter(d=>d.name).map(d=><option key={d.key} value={d.key}>{title(d)}</option>)}
      </select></label>
    </div>
    <p>{copy?'The copy is independent. ':''}Publish it in your club, then choose who gets access.</p>
    <div className="ad-actions"><button className="ad-primary" disabled={!name.trim()} type="submit">Edit widgets</button>
      <Action onClick={cancel}>Cancel</Action></div>
  </form>;
}
function AssignmentRow({data,report,act}){
  const rows=byKey(data,report.key);
  const team=teamRule(rows);
  const exceptions=rows.filter(row=>row.athleteId);
  const revoked=exceptions.filter(row=>row.excluded).length;
  const direct=exceptions.length-revoked;
  const refSummary=row=>(assignedRef(data,row)?.name??'Reference unavailable')+(row.includeTeamAverage?' · Team average on':'');
  const whole=team?'Whole team':'';
  const active=!!team||direct>0;
  const details=[active?whole:'No active assignments',direct?direct+' individual':'',revoked?revoked+' revoked':''].filter(Boolean).join(' · ');
  return <article className="ad-item">
    <div className="ad-line">
      <div className="ad-label"><h3>{report.name}</h3><span>{sourceLabel(report)}</span></div>
      <div className="ad-actions">
        <Action onClick={()=>act('edit',report)}>Manage access</Action>
        {active&&<Action icon="change" onClick={()=>act('replace',report)}>Replace</Action>}
      </div>
    </div>
    <strong>{details}</strong>
    {team&&<p>{refSummary(team)}</p>}
    {exceptions.length>0&&<details><summary>Individual settings ({exceptions.length})</summary>
      {exceptions.map(row=><div className="ad-exception" key={row.athleteId}>
        <strong>{data.athletes.find(a=>a.id===row.athleteId)?.name}</strong>
        <span>{row.excluded?'Revoked':refSummary(row)}</span></div>)}</details>}
  </article>;
}

export function AssignmentLibrary({onBack,Editor,Preview,useRead,onEditorStatus}){
  const [team,setTeam]=useState('');
  const [refresh,renew]=useState(0);
  const [mode,setMode]=useState(null);
  useLayoutEffect(()=>{if(!mode)onEditorStatus?.(null);},[mode,onEditorStatus]);
  const [notice,setNotice]=useState('');
  // The editor has its own authorized team + layout read. Do not retain a
  // second, outdated grant snapshot across saves. list() fetches it afresh.
  const {data,error}=useRead(mode?.editor?null:base+'?'+new URLSearchParams({...(team?{teamId:team}:{}),refresh}));
  function list(text=''){
    setMode(null);setNotice(text);renew(n=>n+1);
  }
  function act(action,source){
    setNotice('');setMode({action,source});
  }
  const cancel=()=>setMode(null);
  const edit=editor=>setMode({editor});
  const back=<Action icon="back" onClick={onBack}>Back to dashboards</Action>;
  if(mode?.editor)return <Editor onEditorStatus={onEditorStatus} entry={mode.editor} onBack={()=>list()}
    onDraftSaved={(row,action)=>{if(action==='publish')list('Published · '+row.name);}}/>;
  if(!data?.teamId)return <div className="ad-library">{back}
    {error?<p role="alert">Assignments unavailable. <Action onClick={()=>list()}>Try again</Action></p>
      :<p role="status">{data?'No teams available.':'Loading assignments…'}</p>}</div>;
  const current=data.teams.find(item=>item.id===data.teamId);
  const assigned=data.dashboards.filter(d=>d.name&&byKey(data,d.key).some(r=>!r.excluded));
  const inactive=data.dashboards.filter(d=>d.name&&!assigned.includes(d)&&byKey(data,d.key).length);
  const owned=data.dashboards.filter(d=>d.kind==='club');
  return <section className="ad-library" aria-label="Athlete dashboards">
    {mode?<><div className="ad-line"><strong>{current.name} · Athlete dashboards</strong></div>
      {mode.action==='new'?<NewClubDashboard data={data} open={edit} cancel={cancel}/>:
        <AssignmentEditor onEditorStatus={onEditorStatus} data={data} action={mode.action} source={mode.source} Preview={Preview}
          cancel={cancel} saved={list} reload={()=>list()}/>}</>:<>
      <div className="ad-line">{back}
        <label>Team<select value={current.id} onChange={e=>{setTeam(e.target.value);setNotice('');}}>
          {data.teams.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      {notice&&<p role="status" className="ad-notice">{notice}</p>}
      <div className="ad-line"><h2>Assigned to athletes</h2>
        <Action icon="plus" className="ad-primary" onClick={()=>act('add')}>Add dashboard</Action></div>
      {!assigned.length&&<p>No dashboards assigned to {current.name}.</p>}
      {assigned.map(report=><AssignmentRow key={report.key} report={report} data={data} act={act}/>)}
      {inactive.length>0&&<details><summary>Revoked access ({inactive.length})</summary>
        {inactive.map(report=><AssignmentRow key={report.key} report={report} data={data} act={act}/>)}</details>}
      {data.editClub&&<section className="ad-owned">
        <div className="ad-line"><h2>Club dashboards</h2><Action icon="plus" onClick={()=>act('new')}>New club dashboard</Action></div>
        {!owned.length&&<p>Create your own layout or start from a published dashboard.</p>}
        {owned.map(d=><div key={d.key} className="ad-line ad-draft">
          <div><h3>{d.draftName}</h3>
            <p>{!d.name?'Draft':d.revision===d.draftRevision?'Published':'Unpublished changes · Live as '+d.name}</p></div>
          <Action icon="edit" onClick={()=>edit({club:{teamId:data.teamId},draftId:d.key})}>Edit widgets</Action>
        </div>)}
      </section>}
    </>}
  </section>;
}
