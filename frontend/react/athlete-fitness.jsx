import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { athleteMatches } from "../athlete-list-tools.js";
import { assessment, fields, hours, notes, purposes, validLevel, periods, defaultMatchLength, rosterVersions, rosterRevision, weeklyAverage } from "../athlete-fitness-model.js";
import { GroupEntry } from "./fitness-group.jsx";
import { editableColumns, profileKeys, profileChange, profileError, displayDate, formatProfile, RosterInput, Picker, FieldTabs, sections } from "./roster-fields.jsx";
import { Feedback, MatchPeriod, readSchedule, scheduleInputs, scheduleText, usesTotal } from "./fitness-matches.jsx";
import { RatingInput, dateNow, numberFrom, Field, levelText } from "./fitness-controls.jsx";

const columns = { ...editableColumns, team:"Team", age:"Birth year · age", date:"Rating date",source:"Source", code:"ID",count:"Teams",account:"Login" };
const defaults = { basic:["team","birthDate","recentMax","recent","level"], detailed:["birthDate","positionId","recentMax","recent","level"] };
const colKeys = Object.keys(columns);
const storageKey = context => "optimove:athlete-columns:1:" + context;
function preferences(context) {
  const result = {};
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(context)));
    for (const mode of Object.keys(defaults)) {
      if (!Array.isArray(saved?.[mode])) continue;
      const extra = saved.version===2 ? [] : defaults[mode];
      const visible=colKeys.filter(k => extra.includes(k)||saved[mode].includes(k)||k==="positionId"&&saved[mode].includes("position"));
      if (visible.length) result[mode]=visible;
    }
  } catch { /* in-memory choices still work */ }
  return result;
}
const label = p => p.name || p.full_name || p.display_name || p.athlete_id;
const source = h => !h ? "—" : h.source === "manual" ? "Manual" : purposes[h.purpose]?.[0] || "Estimate";
const has = (p,t) => p.memberships?.some(m => m.status === "active" && m.teamId === t);
const byClub = (p,c) => !c || p.memberships?.some(m => m.status === "active" && m.clubId === c);

function cells(person, teams, positions, team) {
  const h = person.history?.[0], data = person.inputs || {};
  const member = teams.filter(t => has(person,t.id));
  const position = positions?.assignmentsLoaded && positions.list?.find(p => p.id === positions.assignments?.[person.id]);
  return {
    team: team?.name || member.map(t=>t.name).join(", ") || "—", positionId:person.position || (!Object.hasOwn(person,"positionId")&&position?.name) || "",
    birthDate:displayDate(person.birthDate), fullName:person.fullName,externalId:person.externalId,imageUrl:person.imageUrl,
    age: person.birthYear ? person.birthYear + " · " + person.age : "—", level: h ? levelText(h.level) : "", date:h?.date, source:source(h),
    ...data, total:weeklyAverage(data), recentMax:data.recentGames??scheduleText(readSchedule(data,"recentMax"),"recentMax"),
    oldMax:data.oldGames??scheduleText(readSchedule(data,"oldMax"),"oldMax"),
    code:person.athlete_id || person.source_external_id, count:member.length,
    account:!person.user_id ? "No login" : person.login_is_multi_role ? "Multi-role account" : person.login_active ? "Active" : "Disabled",
  };
}

export function FitnessRoster({ startEditing, openPlayer, context, teams, athletes, fixed, clubId, positions, search, load, save, onExpanded, reads }) {
  const [mode, setMode] = useState(startEditing?"detailed":"basic");
  const [prefs, setPrefs] = useState(()=>preferences(context));
  const [original, showOriginal] = useState(false);
  const [options, setOptions] = useState(false);
  const [teamId, setTeam] = useState(fixed);
  const [query, setQuery] = useState(search?.value || "");
  const [selection, select] = useState([]);
  const [target, focusField] = useState("");
  const [filter, setFilter] = useState("");
  const [record, setRecord] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [panel, setPanel] = useState(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [savedOffline, requireReload]=useState(false);
  const [busy, setBusy] = useState(false);
  const top = useRef(null), request = useRef(null), returnTo = useRef(null);
  const team = teams.find(t=>t.id === teamId);
  useEffect(()=>{
    if(!startEditing) return;
    if(!panel) { setMode("detailed");showOriginal(false); }
    if(openPlayer&&(!panel||panel===openPlayer)){
      const player=athletes.find(p=>p.id===openPlayer);
      const choices=player?teams.filter(t=>has(player,t.id)):[];
      if(!choices.length)return;
      if(!choices.some(t=>t.id===teamId)) setTeam(choices.length===1?choices[0].id:"");
      if(!panel) edit(openPlayer,"birthDate");
      else top.current?.querySelector('[data-entry="birthDate"] input')?.focus();
    }
  },[startEditing,openPlayer]);
  const selected = prefs[mode] ?? defaults[mode];
  const classic = mode === "basic" && (!prefs.basic || original) && !panel && !options && !selection.length;
  useLayoutEffect(()=>{ onExpanded(!classic); },[classic,onExpanded]);
  // Access can edit the same profile outside this island. Refresh the list when its
  // identity data changes, but never replace a draft or its original conflict checks.
  const identityStamp=JSON.stringify(athletes.filter(p=>has(p,teamId)&&byClub(p,clubId))
    .map(p=>[p.id,label(p),p.source_external_id,p.athlete_id,p.image_url]).sort((a,b)=>a[0].localeCompare(b[0])));
  const snapshot=useRef(null);
  useLayoutEffect(()=>{
    const last=snapshot.current;
    if(panel && last?.teamId===teamId && refresh===last.refresh) return;
    snapshot.current={teamId,refresh,identityStamp};
    if(!classic && last?.teamId===teamId && last.refresh===refresh &&
       last.identityStamp!==identityStamp) setRefresh(r=>r+1);
  },[identityStamp,teamId,refresh,panel,classic]);
  const ready = team && record?.id === teamId && record.round === refresh;
  const byId = new Map((ready && record.rows || []).map(row=>[row.id,row]));
  const failed = ready && Boolean(record.error);
  const roster = athletes.filter(p=>byClub(p,clubId) && (!team || has(p,teamId)))
    .map(p=>({ ...p, ...byId.get(p.id), name:byId.get(p.id)?.fullName || label(p), athlete_id:byId.get(p.id)?.externalId??p.athlete_id }));
  const people = roster.filter(p => athleteMatches(p,query)
    && (!team || !filter || (filter === "empty" ? !p.history?.length : p.history?.[0]?.source === filter)));
  const eligible = people.filter(p=>byId.has(p.id));
  const all = roster.filter(p=>byId.has(p.id));
  const picked = all.filter(p=>selection.includes(p.id));
  const group = selection.length ? picked : eligible;
  useLayoutEffect(()=>{
    if(!returnTo.current || panel || !ready || failed) return;
    const focus=top.current?.querySelector('[data-roster-id="'+returnTo.current+'"]')||top.current?.querySelector('[type="search"]');
    returnTo.current=null;
    focus?.focus();
  },[ready,failed,panel]);
  function syncBasicSearch(value) {
    if (!search) return;
    search.value=value;
    // The original roster keeps its own filter and hides rows on input.
    search.dispatchEvent(new Event("input",{bubbles:true}));
  }
  function replaceMembers(ids) {
    select(ids);
    setQuery("");
    setFilter("");
    syncBasicSearch("");
  }
  const setColumns = list => updatePrefs({...prefs,[mode]:colKeys.filter(k=>list.includes(k))});
  function edit(id,key="") { focusField(key); open(id); }
  function togglePick(id) { select(selection.includes(id)?selection.filter(x=>x!==id):[...selection,id]); }

  useEffect(() => {
    if (!classic || !search) return;
    const update = () => setQuery(search.value);
    search.addEventListener("input",update);
    return () => search.removeEventListener("input",update);
  }, [classic,search]);

  useLayoutEffect(() => {
    if (!team || classic) {
      setRecord(null);
      return;
    }
    const controller = new AbortController();
    reads.cancel = () => controller.abort();
    reads.accept = rows => {
      controller.abort();
      setRecord({id:team.id,round:refresh,rows});
    };
    load(team.id,controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.context !== context) throw new Error("context");
      setRecord({id:team.id,round:refresh,rows:result.rows});
    }).catch(error=>{
      if (!controller.signal.aborted) setRecord({id:team.id,round:refresh,error:error.status || 500});
    });
    return () => {
      controller.abort();
      delete reads.cancel;
      delete reads.accept;
    };
  }, [context,team?.id,classic,refresh,reads]);

  useEffect(()=>{
    if (panel) {
      top.current?.focus({preventScroll:true});
      top.current?.scrollIntoView({block:"start"});
    }
  },[panel]);

  function updatePrefs(next) {
    setPrefs(next);
    try { localStorage.setItem(storageKey(context), JSON.stringify({...next,version:2})); } catch { /* private browsing */ }
  }
  function open(next) { setFailure(""); setNotice(""); setOptions(false); setPanel(next); }
  function manage() {
    select([]); setPanel(null); setFailure(""); setRecord(null); setOptions(false); setFilter(""); setTeam(fixed); setMode("basic"); showOriginal(true);
    syncBasicSearch(query);
  }
  function reload() { open(null); setRefresh(r=>r+1); }
  async function submit(payload,nextId) {
    if (busy || !ready || failed || document.hidden || top.current?.closest("[inert]")) return;
    const encoded = JSON.stringify([teamId,payload]);
    if (request.current?.encoded !== encoded) request.current = { encoded, requestId:crypto.randomUUID() };
    setBusy(true); setFailure("");
    try {
      const result = await save(teamId,{ context, requestId:request.current.requestId, ...payload });
      request.current = null;
      if (result.refreshRequired) {requireReload(true);return;}
      returnTo.current=nextId?null:payload.rows[0]?.id;
      select([]); setFilter(""); reload();
      if (nextId) edit(nextId);
      setNotice("Saved · " + result.saved + (result.saved === 1 ? " athlete" : " athletes") + " · " + team.name);
    } catch (error) {
      if (error.status === 404 || error.status === 401) { setRecord(null); reload(); setNotice("Access changed. Check your workspace."); }
      else setFailure(error.data?.error==="identifierUnavailable" ? "External ID unavailable. Go back and choose a different ID." : error.status === 409 ? "conflict" : error.status === 400 ? "Check the values and date before saving." : "Could not confirm the save. Your entries are still here. Try again.");
    } finally { setBusy(false); }
  }
  const teamPicker = <label>Team<select aria-label="Fitness team" value={teamId} disabled={!!fixed}
    onChange={e=>{select([]);setTeam(e.target.value);setFilter("");setNotice("");setRecord(null);}}>
    {!fixed && <option value="">All teams</option>}
    {teams.map(t=><option key={t.id} value={t.id}>{t.club_name ? t.club_name + " · " : ""}{t.name}</option>)}
  </select></label>;
  const status = !team ? <p role="status">Select one team to see ratings or enter data.</p> :
    !ready ? <p role="status">Loading team…</p> : failed ? <p role="alert">{record.error === 404 ? "Fitness is unavailable in this team." : "Could not load fitness."} <button onClick={reload}>Retry</button></p> : null;
  const editor = panel && (panel === "group" || (byId.has(panel) && roster.some(p=>p.id===panel)));
  const messages = failure && <div role="alert">{failure === "conflict" ? <>Someone changed the roster or a record. Nothing from this attempt was saved. <button onClick={reload}>Discard draft and reload</button></> : failure}</div>;
  const shared = { positions, team, submit, busy, messages, close:()=>{returnTo.current=panel==="group"?selection[0]:panel;open(null);} };
  function switchMode(next) {
    select([]);showOriginal(false);setMode(next);setOptions(false);setNotice("");
    if (next === "basic" && !prefs.basic) manage();
  }
  if(savedOffline)return <div className="af" data-expanded="true" role="status">
    Changes saved. Reload to see the latest roster. <button className="af-primary" onClick={()=>window.location.reload()}>Reload</button>
  </div>;
  return <div className="af" ref={top} tabIndex={-1} data-expanded={!classic}
    data-team={classic ? undefined : team?.id}
    data-versions={ready && !failed ? rosterVersions(record.rows) : undefined}>
    {!panel && <div className="af-bar af-top">
      {Object.keys(defaults).map(key=><button key={key} aria-pressed={mode===key} onClick={()=>switchMode(key)}>{key==="basic"?"Basic":"Detailed"}</button>)}
      <button aria-expanded={options} onClick={()=>{showOriginal(false); if (!options && !prefs[mode]) updatePrefs({...prefs,[mode]:defaults[mode]}); setOptions(!options);}}>Columns</button>
      <button className="af-primary" onClick={()=>open("group")}>Group entry{selection.length?" ("+selection.length+")":""}</button>
      {!classic && <button onClick={manage}>Memberships & logins</button>}
    </div>}
    {!classic&&!panel&&<FieldTabs selected={selected} apply={list=>{setColumns(list);setOptions(false);}}/>}
    {notice && <p role="status">{notice}</p>}
    {options && <Picker selected={selected} setColumns={setColumns} labels={columns} close={()=>setOptions(false)}
      groups={[...sections,["Reference · view only",["team","age","date","source","code","count","account"]]]}/>}
    {classic&&<div className="af-bar af-hint"><button className="af-primary" onClick={()=>switchMode("detailed")}>Edit roster</button>
      <span>Date of birth, position, training, matches and fitness</span></div>}
    {!classic && !panel && <>
      <div className="af-fields af-filters" data-fixed={!!fixed}>{teamPicker}
        <label>Search athletes<input type="search" placeholder="Name or ID" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        {team && <label>Rating<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All athletes</option><option value="empty">No rating</option><option value="manual">Manual</option><option value="estimate">Estimated</option></select></label>}
      </div>
      {status}
      {team&&<p>Select a cell to edit one athlete. Use Group entry to type or paste several rows.</p>}
      {picked.length>0&&<div className="af-bar af-picked"><b>Selected ({picked.length})</b>
        {picked.map(p=><button key={p.id} onClick={()=>togglePick(p.id)} aria-label={"Remove "+p.name}>{p.name} ×</button>)}
        <button onClick={()=>select([])}>Clear selection</button></div>}
      <div className="af-scroll" data-athlete-filter-scope=""><table><thead><tr><th>Athlete · {people.length}</th>
        {selected.map(k=><th key={k}>{columns[k]}</th>)}{team && <th>Actions</th>}</tr></thead>
        <tbody>{people.map(p=>{
          const values = cells(p,teams,positions,team);
          const allowed=byId.has(p.id);
          return <tr key={p.id}><th scope="row">{allowed?<div className="af-check">
            <input type="checkbox" aria-label={"Select "+p.name} aria-keyshortcuts="Enter" title="Select athletes, then press Enter for group entry" onKeyDown={e=>{if(e.key==="Enter"&&picked.length){e.preventDefault();open("group");}}} checked={selection.includes(p.id)} onChange={()=>togglePick(p.id)}/>
            <button className="af-link" data-roster-id={p.id} aria-label={"Edit profile · "+p.name} onClick={()=>edit(p.id,"birthDate")}>{p.name}</button></div>:p.name}</th>
            {selected.map(k=><td key={k} data-caption={columns[k]}>
              {allowed&&Object.hasOwn(editableColumns,k)?<button className="af-link" aria-label={"Edit "+columns[k]+" · "+p.name+" · "+(values[k]??"Empty")}
                onClick={()=>edit(p.id,k)}>{values[k]!==""&&values[k]!=null?values[k]:"Add"}</button>:values[k]??"—"}</td>)}
            {team&&<td>{allowed&&<><button aria-label={"Fitness · "+p.name} onClick={()=>edit(p.id)}>Fitness</button>
              <ProfileButton person={p} compact/></>}</td>}</tr>;
        })}</tbody></table></div>
      {picked.length>0&&<div className="af-mobile-pick"><button className="af-primary" onClick={()=>open("group")}>Edit selected ({picked.length})</button></div>}
      {!people.length && <p>No athletes match these filters.</p>}
    </>}
    {panel && (!team || !ready || failed || !editor) && <>
      <div className="af-bar"><button onClick={()=>open(null)}>Back to athletes</button><h3>{panel==="group"?"Group entry":"Fitness"}</h3></div>
      {teamPicker}{status}{!editor && ready && !failed && <p>Athlete unavailable. Return to the roster.</p>}
    </>}
    {panel === "group" && ready && !failed && <GroupEntry {...shared} key={teamId + ":" + rosterVersions(all)}
      people={group} replaceMembers={replaceMembers} selected={selected} setColumns={setColumns} preselected={!!selection.length} all={all} query={query} filter={filter}
      teamPicker={teamPicker}/>}
    {panel && panel !== "group" && editor && <Single key={rosterRevision(byId.get(panel))} {...shared} person={roster.find(p=>p.id===panel)} peers={eligible} target={target}/>}
  </div>;
}

function suggestion(result) {
  if (result.level != null) return result.level + " / 100";
  if (result.low != null) return result.low + "–" + result.high;
  return "No suggestion";
}

function ProfileButton({person:p,compact}) {
  return <button type="button" data-action="organization-edit" data-org-type="athlete"
    data-org-id={p.id} title="Membership and permissions" aria-label={"Membership and permissions · "+p.name}>{compact?"Access":"Membership & permissions"}</button>;
}

function Single({ person:p, team, positions, close, peers, submit, busy, messages, target }) {
  const form=useRef(null);
  function jump(key) {
    if (key==="total" && split) key="group";
    if (["individual","group"].includes(key)&&!split) key="total";
    const field=form.current?.querySelector('[data-entry="'+key+'"]');
    if (!field) return;
    const details=field.closest("details");
    if (details) details.open=true;
    field.querySelector("input,select")?.focus({preventScroll:true});
    field.scrollIntoView({block:"center"});
  }
  useEffect(()=>{
    if (!target) return;
    const frame=requestAnimationFrame(()=>jump(target));
    return ()=>cancelAnimationFrame(frame);
  },[target]);
  const current = p.history[0];
  const [identity,setIdentity]=useState({});
  const profile=Object.assign({},...Object.keys(identity).map(k=>profileChange(p,k,identity[k].trim())));
  const profileChanged=Object.keys(profile).length>0;
  const invalidProfile=Object.keys(identity).filter(k=>identity[k]!== (p[k]??"")).map(k=>profileError(k,identity[k].trim())).find(Boolean);
  const [manual, setManual] = useState(target==="level");
  const [score, setScore] = useState(String(current?.level ?? ""));
  const [when, setWhen] = useState(dateNow);
  const [purpose, setPurpose] = useState("general");
  const [values, setValues] = useState(p.inputs);
  const [schedules,setSchedules]=useState(()=>Object.fromEntries(Object.keys(periods).map(k=>[k,readSchedule(p.inputs,k+"Max")])));
  const [split, setSplit] = useState(p.inputs.group != null || p.inputs.individual != null ||
    (["group","individual"].includes(target)&&p.inputs.total==null));
  const [peer, setPeer] = useState("");
  const other = peers.find(r=>r.id===peer);
  const inputs = {};
  for (const [key,v] of Object.entries(values)) {
    if (split ? key === "total" : ["individual","group"].includes(key)) continue;
    if (String(v).trim()) inputs[key] = key in fields ? numberFrom(v) : String(v).trim();
  }
  for (const [k,schedule] of Object.entries(schedules)) {
    // Switching modes alone must not erase a known total or the original count.
    const prior=p.inputs[k+"Max"];
    if (prior!=null && usesTotal(schedule) && numberFrom(schedule.total)===prior && p.inputs[k+"Games"]!=null) continue;
    for (const suffix of ["Max","Games","Length"]) delete inputs[k+suffix];
    Object.assign(inputs,scheduleInputs(schedule,k+"Max"));
  }
  const result = assessment(inputs,purpose);
  const change = key => e=>setValues({...values,[key]:e.target.value});
  const entry = key => <div key={key} data-entry={key}><Field label={fields[key]?.[0] || notes[key]} value={values[key] ?? ""} onChange={change(key)}
    mode={key in notes ? "text" : hours.includes(key) ? "decimal" : "numeric"}/></div>;
  const comparing = !manual && purpose !== "general";
  const older = manual && when && current && when < current.date;
  const validDate = when && when <= dateNow() && when >= "1900-01-01";
  const [review,setReview]=useState(null);
  const [follow,setFollow]=useState(false);
  const [include,setInclude]=useState(true);
  const [discard,askDiscard]=useState(false);
  const index=peers.findIndex(person=>person.id===p.id);
  const next=index<0?null:peers[index+1];
  const differences=Object.keys({...p.inputs,...inputs}).filter(k=>inputs[k]!==p.inputs[k]);
  const dirty=profileChanged||!!invalidProfile||!!differences.length||score!==String(current?.level??"");
  const leave=()=>dirty?askDiscard(true):close();
  const combined=manual&&include&&differences.length>0;
  const commit = kind => submit({kind, rows:[{id:p.id,revision:p.revision,...(profileChanged?{profile}:{}),value:kind==="manualInputs"?{inputs,manual:numberFrom(score)}:manual?numberFrom(score):inputs}],
    ...(kind==="inputs"?{}:{date:manual ? when : dateNow()}), ...(kind==="estimate"?{purpose}:{})},follow?next?.id:undefined);
  const priorReview=useRef(null);
  useEffect(()=>{
    if(review) {
      priorReview.current=review;
      form.current?.querySelector("h3")?.focus({preventScroll:true});
      form.current?.scrollIntoView({block:"start"});
    } else if(priorReview.current) {
      const button=priorReview.current==="inputs"?"inputs":"rating";
      form.current?.querySelector('[data-review="'+button+'"]')?.focus();
      priorReview.current=null;
    }
  },[review]);
  useEffect(()=>{
    if(!dirty)return;
    const guard=e=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[dirty]);
  if(review) return <div className="af-edit" ref={form}>
    <div className="af-bar"><button disabled={busy} onClick={()=>setReview(null)}>Back to editing</button><h3 tabIndex={-1}>Review changes · {p.name} · {team.name}</h3></div>
    {profileChanged&&<p>Name, date of birth, external ID and photo are shared across all teams, including other clubs. Position changes apply only to this club.</p>}
    {Object.entries(profile).map(([k,v])=><div className="af-delta" key={k}>
      <span>{editableColumns[k]}</span><span>{formatProfile(k,v.before,positions)||"Empty"} → <b>{formatProfile(k,v.after,positions)}</b></span></div>)}
    {review!=="manual"&&differences.map(k=><div key={k} className="af-delta">
      <span>{fields[k]?.[0]||notes[k]||"Dominant foot"}</span>
      <span>{p.inputs[k]??"Empty"} → <b>{inputs[k]??"Clear value"}</b></span></div>)}
    {review!=="inputs"?<div className="af-delta"><b>{manual?"Manual":"Estimate"} · {manual?when:dateNow()}</b>
      <b>{levelText(manual?numberFrom(score):result.level)}</b></div>:<p>Inputs only. Your current rating stays unchanged.</p>}
    {older&&<p>The rating goes into history. Your newer rating stays current.{combined&&" Training changes take effect now."}</p>}
    {next&&<label className="af-check"><input type="checkbox" checked={follow} onChange={()=>setFollow(!follow)}/>After saving, open the next profile · {next.name}</label>}
    {messages}
    <button className="af-primary" disabled={busy} onClick={()=>commit(review)}>{busy?"Saving…":"Save changes"}</button>
  </div>;
  return <div className="af-edit" ref={form}>
    <div className="af-bar"><button disabled={busy} onClick={leave}>← Athletes</button><h3>{p.name} · {team.name}</h3><ProfileButton person={p}/></div>
    {discard&&<div role="alert" className="af-bar">Discard unsaved entries?<button onClick={()=>askDiscard(false)}>Keep editing</button><button onClick={close}>Discard</button></div>}
    <div className="af-jump">
      <button onClick={()=>jump("birthDate")}>Profile</button>
      {["Training","Matches","Experience"].map((label,i)=><button key={label} onClick={()=>{
        setManual(false);requestAnimationFrame(()=>jump(["usual","recentMax","seasons"][i]));
      }}>{label}</button>)}
      <button onClick={()=>{setManual(true);requestAnimationFrame(()=>jump("level"));}}>Fitness</button>
    </div>
    <section className="af-profile">
      <h4>Player profile</h4>
      <div className="af-fields">
        {["birthDate","positionId"].map(k=><label key={k} data-entry={k}>{editableColumns[k]}
          <RosterInput field={k} saved={p[k]} positions={positions} value={identity[k]??p[k]??""} change={v=>setIdentity({...identity,[k]:v})}/></label>)}
        <label data-entry="foot">Dominant foot<RosterInput field="foot" value={values.foot??""} change={v=>setValues({...values,foot:v})}/></label>
      </div>
      <details><summary>Name, external ID and image</summary><div className="af-fields">
        {["fullName","externalId","imageUrl"].map(k=><label key={k} data-entry={k}>{editableColumns[k]}
          <RosterInput field={k} value={identity[k]??p[k]??""} change={v=>setIdentity({...identity,[k]:v})}/></label>)}
      </div></details>
      {invalidProfile&&<p role="alert">{invalidProfile} <button type="button" onClick={()=>setIdentity({})}>Reset profile fields</button></p>}
      {(profileChanged||differences.includes("foot"))&&!manual&&<button className="af-primary" disabled={!!invalidProfile||!!result.error||busy}
        data-review="inputs" onClick={()=>setReview("inputs")}>Review changes</button>}
    </section>
    <p>Current · {current ? levelText(current.level)+" · "+current.date+" · "+source(current) : "Not yet rated"}</p>
    <div className="af-bar"><button disabled={busy} aria-pressed={!manual} onClick={()=>setManual(false)}>Estimate</button>
      <button disabled={busy} aria-pressed={manual} onClick={()=>setManual(true)}>Enter manually</button></div>
    <fieldset disabled={busy}>
      {manual ? <>
        <h4>Fitness level · 0–100</h4>
        <div data-entry="level"><RatingInput name={p.name} value={score} change={setScore}/></div>
        {differences.length>0&&<>
          <label className="af-check"><input type="checkbox" checked={include} onChange={()=>setInclude(!include)}/>Save training changes with the rating</label>
          {!include&&<p role="status">{profileChanged?"Profile changes and the rating will be saved.":"Only the rating will be saved."} Unsaved training changes will be discarded.</p>}
          {include&&result.error&&<p role="alert">{result.error} Return to Estimate to correct the inputs.</p>}
        </>}
        {score && !validLevel(numberFrom(score)) && <p role="alert">Use 0–100 with up to one decimal.</p>}
      </> : <>
        <label>Purpose<select aria-label="Purpose" value={purpose} onChange={e=>setPurpose(e.target.value)}>
          {Object.entries(purposes).map(([key,[title]])=><option value={key} key={key}>{title}</option>)}</select></label>
        <p>{p.updatedAt ? "Last roster edit · "+new Date(p.updatedAt).toLocaleDateString("en-GB")+". " : ""}Check the periods before rating. Leave unknown values empty.</p>
        <h4>1 · Training</h4>
        <label className="af-check"><input type="checkbox" checked={split} onChange={e=>setSplit(e.target.checked)}/>Separate team and individual hours</label>
        <p>Weekly average over the last 30 days</p>
        <div className="af-fields">{entry("usual")}{(split?["group","individual"]:["total"]).map(entry)}</div>
        <h4>2 · Match minutes</h4>
        <p>Enter the number of team matches, including those missed. Type the athlete’s actual minutes played. Each match defaults to {defaultMatchLength} minutes.</p>
        {Object.keys(periods).map(k=><div key={k} data-entry={k+"Max"}>
          <MatchPeriod period={k} schedule={schedules[k]} update={s=>setSchedules({...schedules,[k]:s})}
            played={values[k]} onPlayed={change(k)} inputs={inputs} invalid={!!result.error}/>
        </div>)}
        <p>Leave unknown values blank. Enter 0 for no matches or no minutes played.</p>
        {inputs.oldMax===0&&<p>No earlier matches. The most recent six months count for 100% of match rhythm.</p>}
        <h4>3 · Experience</h4>{entry("seasons")}
        <details><summary>Optional details · outside the score</summary>
          <div className="af-fields">{["week","maximum","breakWeeks","participation","league","topLeague","change","positionYears"].map(entry)}
          </div>
        </details>
        <Feedback data={inputs} result={result} purpose={purpose} split={split} jump={jump} manual={()=>setManual(true)}/>
        {peers.length>1 && <details><summary>Compare with a teammate</summary>
          <select aria-label="Teammate" value={peer} onChange={e=>setPeer(e.target.value)}><option value="">Choose athlete</option>
          {peers.filter(q=>q.id!==p.id).map(q=><option key={q.id} value={q.id}>{q.name}</option>)}</select>
          {other && <p>{purposes[purpose][0]} · {other.name} · {suggestion(assessment(other.inputs,purpose))}</p>}
        </details>}
      </>}
      {manual ? <label>Assessment date<input type="date" min="1900-01-01" max={dateNow()} value={when} onChange={e=>setWhen(e.target.value)}/></label>
        : !comparing && <p>Assessment date · {dateNow()}</p>}
      {older && <p>The rating goes into history. Your newer rating stays current.{combined&&" Training changes take effect now."}</p>}
      {messages}
      <div className="af-bar">
        {!manual && ((!profileChanged && !differences.includes("foot")) || differences.some(k=>k!=="foot")) && <button data-review="inputs" disabled={!!invalidProfile || !!result.error || (!profileChanged && !Object.keys(inputs).length && !Object.keys(p.inputs).length)} onClick={()=>setReview("inputs")}>{profileChanged||differences.includes("foot")?"Review changes":"Review inputs only"}</button>}
        {comparing ? <button className="af-primary" onClick={()=>setPurpose("general")}>Return to general</button> :
          <button className="af-primary" data-review="rating" disabled={invalidProfile?true:manual ? !validDate || !validLevel(numberFrom(score)) || combined&&!!result.error : result.level == null}
            onClick={()=>setReview(manual?(combined?"manualInputs":"manual"):"estimate")}>{busy?"Saving…":manual?"Save manual rating":"Confirm estimate"}</button>}
        <button onClick={leave}>Cancel</button>
      </div>
    </fieldset>
    {p.history.length>0 && <details><summary>Rating history · latest 12</summary>
      {p.history.map(item=><p key={item.revision}>{item.date} · {levelText(item.level)} · {source(item)}</p>)}</details>}
  </div>;
}
