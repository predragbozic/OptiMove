import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { athleteMatches } from "../athlete-list-tools.js";
import { assessment, fields, hours, notes, purposes, validLevel } from "../athlete-fitness-model.js";
import { GroupEntry, RatingInput, dateNow, numberFrom, Field, levelText } from "./fitness-controls.jsx";

const columns = { team:"Team", position:"Position", age:"Birth year · age", level:"Fitness level", date:"Rating date",
  source:"Source", recentMax:"Possible min · 6 mo", oldMax:"Possible min · 7–12 mo", usual:"Full week (h)",
  foot:"Dominant foot", code:"ID", count:"Teams", account:"Login" };
const defaults = { basic:["team","code","account"], detailed:["team","position","age","level","date","account"] };
const colKeys = Object.keys(columns);
const storageKey = context => "optimove:athlete-columns:1:" + context;
function preferences(context) {
  const result = {};
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(context)));
    for (const mode of Object.keys(defaults)) {
      if (Array.isArray(saved?.[mode])) result[mode] = colKeys.filter(k => saved[mode].includes(k));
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
    team: team?.name || member.map(t=>t.name).join(", ") || "—", position: person.position || position?.name || "—",
    age: person.birthYear ? person.birthYear + " · " + person.age : "—", level: levelText(h?.level), date:h?.date, source:source(h),
    recentMax:data.recentMax, oldMax:data.oldMax, usual:data.usual, foot:data.foot,
    code:person.athlete_id || person.source_external_id, count:member.length,
    account:!person.user_id ? "No login" : person.login_is_multi_role ? "Multi-role account" : person.login_active ? "Active" : "Disabled",
  };
}

export function FitnessRoster({ context, teams, athletes, fixed, clubId, positions, search, load, save, onExpanded, reads }) {
  const [mode, setMode] = useState("basic");
  const [prefs, setPrefs] = useState(()=>preferences(context));
  const [original, showOriginal] = useState(false);
  const [options, setOptions] = useState(false);
  const [teamId, setTeam] = useState(fixed);
  const [query, setQuery] = useState(search?.value || "");
  const [filter, setFilter] = useState("");
  const [record, setRecord] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [panel, setPanel] = useState(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const top = useRef(null), request = useRef(null);
  const team = teams.find(t=>t.id === teamId);
  const selected = prefs[mode] ?? defaults[mode];
  const classic = mode === "basic" && (!prefs.basic || original) && !panel && !options;
  useLayoutEffect(()=>{ onExpanded(!classic); },[classic,onExpanded]);
  const ready = team && record?.id === teamId && record.round === refresh;
  const byId = new Map((ready && record.rows || []).map(row=>[row.id,row]));
  const failed = ready && Boolean(record.error);
  const roster = athletes.filter(p=>byClub(p,clubId) && (!team || has(p,teamId)))
    .map(p=>({ ...p, ...byId.get(p.id), name:label(p) }));
  const people = roster.filter(p => athleteMatches(p,query)
    && (!team || !filter || (filter === "empty" ? !p.history?.length : p.history?.[0]?.source === filter)));
  const eligible = people.filter(p=>byId.has(p.id));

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
    try { localStorage.setItem(storageKey(context), JSON.stringify(next)); } catch { /* private browsing */ }
  }
  function open(next) { setFailure(""); setNotice(""); setOptions(false); setPanel(next); }
  function manage() {
    setPanel(null); setFailure(""); setRecord(null); setOptions(false); setFilter(""); setTeam(fixed); setMode("basic"); showOriginal(true);
    if (search) { search.value=query; search.dispatchEvent(new Event("input",{ bubbles:true })); }
  }
  function reload() { open(null); setRefresh(r=>r+1); }
  async function submit(payload) {
    if (busy || !ready || failed || document.hidden || top.current?.closest("[inert]")) return;
    const encoded = JSON.stringify([teamId,payload]);
    if (request.current?.encoded !== encoded) request.current = { encoded, requestId:crypto.randomUUID() };
    setBusy(true); setFailure("");
    try {
      const result = await save(teamId,{ context, requestId:request.current.requestId, ...payload });
      request.current = null;
      setMode("detailed"); setFilter(""); reload();
      setNotice("Saved · " + result.saved + (result.saved === 1 ? " athlete" : " athletes") + " · " + team.name);
    } catch (error) {
      if (error.status === 404 || error.status === 401) { setRecord(null); reload(); setNotice("Access changed. Check your workspace."); }
      else setFailure(error.status === 409 ? "conflict" : error.status === 400 ? "Check the values and date before saving." : "Could not confirm the save. Your entries are still here. Try again.");
    } finally { setBusy(false); }
  }
  const teamPicker = <label>Team<select aria-label="Fitness team" value={teamId} disabled={!!fixed}
    onChange={e=>{setTeam(e.target.value);setFilter("");setNotice("");setRecord(null);}}>
    {!fixed && <option value="">All teams</option>}
    {teams.map(t=><option key={t.id} value={t.id}>{t.club_name ? t.club_name + " · " : ""}{t.name}</option>)}
  </select></label>;
  const status = !team ? <p role="status">Select one team to see ratings or enter data.</p> :
    !ready ? <p role="status">Loading team…</p> : failed ? <p role="alert">{record.error === 404 ? "Fitness is unavailable in this team." : "Could not load fitness."} <button onClick={reload}>Retry</button></p> : null;
  const editor = panel && (panel === "group" || (byId.has(panel) && roster.some(p=>p.id===panel)));
  const messages = failure && <div role="alert">{failure === "conflict" ? <>Someone changed the roster or a record. Nothing from this attempt was saved. <button onClick={reload}>Discard draft and reload</button></> : failure}</div>;
  const shared = { team, submit, busy, messages, close:()=>open(null) };
  function switchMode(next) {
    showOriginal(false);setMode(next);setOptions(false);setNotice("");
    if (next === "basic" && !prefs.basic) manage();
  }
  return <div className="af" ref={top} tabIndex={-1} data-expanded={!classic}
    data-team={classic ? undefined : team?.id}
    data-versions={ready && !failed ? record.rows.map(p=>p.id+"@"+p.revision).sort().join(",") : undefined}>
    {!panel && <div className="af-bar">
      {Object.keys(defaults).map(key=><button key={key} aria-pressed={mode===key} onClick={()=>switchMode(key)}>{key==="basic"?"Basic":"Detailed"}</button>)}
      <button aria-expanded={options} onClick={()=>{showOriginal(false); if (!options && !prefs[mode]) updatePrefs({...prefs,[mode]:defaults[mode]}); setOptions(!options);}}>Columns</button>
      <button className="af-primary" onClick={()=>open("group")}>Group entry</button>
      {!classic && <button onClick={manage}>Manage roster</button>}
    </div>}
    {notice && <p role="status">{notice}</p>}
    {options && <div className="af-options">
      <strong>Columns · {mode}</strong>
      {colKeys.map(key=><label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={()=>updatePrefs({...prefs,[mode]:colKeys.filter(k=>k===key?!selected.includes(k):selected.includes(k))})}/>{columns[key]}</label>)}
      <button onClick={()=>updatePrefs({...prefs,[mode]:defaults[mode]})}>Reset columns</button>
      <button className="af-primary" onClick={()=>setOptions(false)}>Done</button>
    </div>}
    {!classic && !panel && <>
      <div className="af-fields">{teamPicker}
        <label>Search athletes<input type="search" placeholder="Name or ID" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        {team && <label>Rating<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All athletes</option><option value="empty">No rating</option><option value="manual">Manual</option><option value="estimate">Estimated</option></select></label>}
      </div>
      {status}
      <div className="af-scroll"><table><thead><tr><th>Athlete · {people.length}</th>
        {selected.map(k=><th key={k}>{columns[k]}</th>)}{team && <th>Assessment</th>}</tr></thead>
        <tbody>{people.map(p=>{
          const values = cells(p,teams,positions,team);
          return <tr key={p.id}><th scope="row">{p.name}</th>{selected.map(k=><td key={k} data-caption={columns[k]}>{values[k] ?? "—"}</td>)}
            {team && <td>{byId.has(p.id) && <button aria-label={"Fitness · "+p.name} onClick={()=>open(p.id)}>Fitness</button>}</td>}</tr>;
        })}</tbody></table></div>
      {!people.length && <p>No athletes match these filters.</p>}
    </>}
    {panel && (!team || !ready || failed || !editor) && <>
      <div className="af-bar"><button onClick={()=>open(null)}>Back to athletes</button><h3>Group entry</h3></div>
      {teamPicker}{status}{!editor && ready && !failed && <p>Athlete unavailable. Return to the roster.</p>}
    </>}
    {panel === "group" && ready && !failed && <GroupEntry {...shared} key={teamId + ":" + eligible.map(p=>p.id+"@"+p.revision).join(",")} people={eligible} query={query} filter={filter}
      teamPicker={teamPicker}/>}
    {panel && panel !== "group" && editor && <Single key={panel+"@"+byId.get(panel).revision} {...shared} person={roster.find(p=>p.id===panel)} peers={eligible}/>}
  </div>;
}

function suggestion(result) {
  if (result.level != null) return result.level + " / 100";
  if (result.low != null) return result.low + "–" + result.high;
  return "No suggestion";
}

function Single({ person:p, team, close, peers, submit, busy, messages }) {
  const current = p.history[0];
  const [manual, setManual] = useState(false);
  const [score, setScore] = useState(String(current?.level ?? ""));
  const [when, setWhen] = useState(dateNow);
  const [purpose, setPurpose] = useState("general");
  const [values, setValues] = useState(p.inputs);
  const [split, setSplit] = useState(p.inputs.group != null || p.inputs.individual != null);
  const [peer, setPeer] = useState("");
  const other = peers.find(r=>r.id===peer);
  const inputs = {};
  for (const [key,v] of Object.entries(values)) {
    if (split ? key === "total" : ["individual","group"].includes(key)) continue;
    if (String(v).trim()) inputs[key] = key in fields ? numberFrom(v) : String(v).trim();
  }
  const result = assessment(inputs,purpose);
  const change = key => e=>setValues({...values,[key]:e.target.value});
  const entry = key => <Field key={key} label={fields[key]?.[0] || notes[key]} value={values[key] ?? ""} onChange={change(key)}
    mode={key in notes ? "text" : hours.includes(key) ? "decimal" : "numeric"}/>;
  const comparing = !manual && purpose !== "general";
  const older = manual && when && current && when < current.date;
  const validDate = when && when <= dateNow() && when >= "1900-01-01";
  const commit = kind => submit({kind, rows:[{id:p.id,revision:p.revision,value:manual?numberFrom(score):inputs}],
    ...(kind==="inputs"?{}:{date:manual ? when : dateNow()}), ...(kind==="estimate"?{purpose}:{})});
  return <div className="af-edit">
    <div className="af-bar"><button disabled={busy} onClick={close}>← Athletes</button><h3>{p.name} · {team.name}</h3></div>
    <p>Current · {current ? levelText(current.level)+" · "+current.date+" · "+source(current) : "Not yet rated"}</p>
    <div className="af-bar"><button disabled={busy} aria-pressed={!manual} onClick={()=>setManual(false)}>Estimate</button>
      <button disabled={busy} aria-pressed={manual} onClick={()=>setManual(true)}>Enter manually</button></div>
    <fieldset disabled={busy}>
      {manual ? <>
        <h4>Fitness level · 0–100</h4>
        <RatingInput name={p.name} value={score} change={setScore}/>
        {Object.keys({...p.inputs,...inputs}).some(k=>inputs[k]!==p.inputs[k]) && <p role="status">Only the rating will be saved. To keep your changes to the inputs, return to Estimate and save them separately.</p>}
        {score && !validLevel(numberFrom(score)) && <p role="alert">Use 0–100 with up to one decimal.</p>}
      </> : <>
        <label>Purpose<select value={purpose} onChange={e=>setPurpose(e.target.value)}>
          {Object.entries(purposes).map(([key,[title]])=><option value={key} key={key}>{title}</option>)}</select></label>
        <p>{p.updatedAt ? "Last record · "+new Date(p.updatedAt).toLocaleDateString()+". " : ""}Check the periods before rating. Leave unknown values empty.</p>
        <h4>1 · Training</h4>
        <label className="af-check"><input type="checkbox" checked={split} onChange={e=>setSplit(e.target.checked)}/>Separate team and individual hours</label>
        <p>Weekly average over the last 30 days</p>
        <div className="af-fields">{entry("usual")}{(split?["group","individual"]:["total"]).map(entry)}</div>
        <h4>2 · Match minutes</h4>
        <div className="af-fields">{["recent","recentMax","old","oldMax"].map(entry)}</div>
        <p>{inputs.oldMax === 0 ? "No earlier matches. The most recent six months count for 100% of match rhythm." :
          "Recent matches count for 75%, earlier matches for 25%. Enter 0 possible minutes if there were no matches."}</p>
        <h4>3 · Experience</h4>{entry("seasons")}
        <details><summary>Optional details · outside the score</summary>
          <div className="af-fields">{["week","maximum","breakWeeks","participation","league","topLeague","change","positionYears"].map(entry)}
          <label>Dominant foot<select value={values.foot || ""} onChange={change("foot")}>
            <option value="">Unknown</option><option>Left</option><option>Right</option><option>Both</option></select></label></div>
        </details>
        <section className="af-report" aria-live="polite"><h4>{suggestion(result)}</h4>
          {result.parts?.map((part,i)=><div key={i}>{["Training","Match rhythm","Experience"][i]} ({part.weight}%) · {part.from}{part.to!==part.from ? "–"+part.to : ""}%</div>)}
          <p>{result.error || result.reason || (comparing ? "Comparison only. This cannot change the general rating." : "Training is capped at a full week. Confirm the suggestion to record a rating.")}</p>
          {inputs.recentMax === 0 && !result.error && <button onClick={()=>setManual(true)}>Use manual rating</button>}
        </section>
        {peers.length>1 && <details><summary>Compare with a teammate</summary>
          <select aria-label="Teammate" value={peer} onChange={e=>setPeer(e.target.value)}><option value="">Choose athlete</option>
          {peers.filter(q=>q.id!==p.id).map(q=><option key={q.id} value={q.id}>{q.name}</option>)}</select>
          {other && <p>{purposes[purpose][0]} · {other.name} · {suggestion(assessment(other.inputs,purpose))}</p>}
        </details>}
      </>}
      {manual ? <label>Assessment date<input type="date" min="1900-01-01" max={dateNow()} value={when} onChange={e=>setWhen(e.target.value)}/></label>
        : !comparing && <p>Assessment date · {dateNow()}</p>}
      {older && <p>This goes into history. Your more recent rating stays current.</p>}
      {messages}
      <div className="af-bar">
        {!manual && <button disabled={!!result.error || (!Object.keys(inputs).length && !Object.keys(p.inputs).length)} onClick={()=>commit("inputs")}>Save inputs only</button>}
        {comparing ? <button className="af-primary" onClick={()=>setPurpose("general")}>Return to general</button> :
          <button className="af-primary" disabled={manual ? !validDate || !validLevel(numberFrom(score)) : result.level == null}
            onClick={()=>commit(manual?"manual":"estimate")}>{busy?"Saving…":manual?"Save manual rating":"Confirm estimate"}</button>}
        <button onClick={close}>Cancel</button>
      </div>
    </fieldset>
    {p.history.length>0 && <details><summary>Rating history · latest 12</summary>
      {p.history.map(item=><p key={item.revision}>{item.date} · {levelText(item.level)} · {source(item)}</p>)}</details>}
  </div>;
}
