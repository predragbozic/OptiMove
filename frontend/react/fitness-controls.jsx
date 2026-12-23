import React, { useEffect, useRef, useState } from "react";
import { bulkFields, inputError, validLevel } from "../athlete-fitness-model.js";

export function numberFrom(value) {
  const text = String(value).trim();
  return /^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(text) ? Number(text.replace(",",".")) : NaN;
}
export const dateNow = () => {
  const date = new Date();
  return new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
export const levelText = n => n == null ? "—" : n + " / 100";

export function Field({label, value, onChange, mode}) {
  return <label>{label}<input inputMode={mode} maxLength={mode==="text" ? 64 : 8} value={value} onChange={onChange}/></label>;
}

export function RatingInput({ name, value, change, rating=true, disabled=false }) {
  const n = numberFrom(value), known = validLevel(n);
  return <div className="af-value">
    {rating && <input aria-label={"Slider · "+name} type="range" min="0" max="100" step="0.1"
      aria-valuetext={known ? levelText(n) : "Not rated"} data-blank={!known} disabled={disabled} value={known?n:0}
      onChange={e=>change(String(Math.round(e.target.valueAsNumber)))}
      onKeyDown={e=>{if (["ArrowRight","ArrowUp","ArrowLeft","ArrowDown","Home","End"].includes(e.key)) {
        e.preventDefault();
        const inc = ["ArrowRight","ArrowUp"].includes(e.key) ? 1 : -1;
        change(String(e.key==="Home" ? 0 : e.key==="End" ? 100 : Math.max(0,Math.min(100,Math.round(known?n:0)+inc))));
      }}}/>}
    <input type="text" aria-label={"Value · "+name} disabled={disabled} maxLength={8} inputMode="decimal"
      placeholder="—" value={value} onChange={e=>change(e.target.value)}/>
  </div>;
}

export function GroupEntry({ people, team, teamPicker, close, submit, messages, busy, query, filter }) {
  const [kind,setKind] = useState("manual");
  const [only,setOnly] = useState(true);
  const [when,setWhen] = useState(dateNow);
  const [picked,select] = useState([]);
  const [common,setCommon] = useState("");
  const [edits,edit] = useState({});
  const [review,preview] = useState(false);
  const [drag,mark] = useState(null);
  const [confirmExit,ask] = useState(false);
  const start = useRef(null), top = useRef(null);
  const rating = kind === "manual";
  const old = p=>rating?p.history[0]?.level:p.inputs[kind];
  const eligible = p=>!only || old(p)==null;
  const active = people.filter(eligible);
  const selected = active.filter(p=>picked.includes(p.id));
  const value = p=>edits[p.id] ?? String(old(p) ?? "");
  const error = (p,n)=> rating ? (validLevel(n)?"":"Enter 0–100, up to one decimal.") : inputError({...p.inputs,[kind]:n});
  const changes = active.filter(p=>edits[p.id]?.trim() && numberFrom(edits[p.id])!==old(p));
  const invalid = changes.some(p=>error(p,numberFrom(value(p))));
  const dirty = Object.keys(edits).length>0 || !!common || !!picked.length;
  const canApply = selected.length>0 && common.trim() && selected.every(p=>!error(p,numberFrom(common)));
  const badDate = rating && (!when || when<"1900-01-01" || when>dateNow());
  function apply(rows,v) {
    const next = {...edits};
    for (const p of rows) if (eligible(p)) next[p.id] = v;
    edit(next);ask(false);
  }
  function clear() { edit({}); select([]);setCommon("");ask(false); }
  function rowsBetween(i,j) { return people.slice(Math.min(i,j),Math.max(i,j)+1); }
  function pointerDown(e,i,p) {
    if (e.button!==0 || !e.isPrimary || error(p,numberFrom(value(p)))) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current={i,j:i,v:value(p),pointer:e.pointerId};
    mark([i,i]);
  }
  function move(e) {
    const s=start.current;
    if (!s || s.pointer!==e.pointerId) return;
    const over=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-af-row]");
    if (!over || !top.current?.contains(over)) return;
    s.j=Number(over.dataset.afRow);
    mark([s.i,s.j]);
  }
  function stop(e,cancel) {
    const s=start.current;
    if (!s || s.pointer!==e.pointerId) return;
    if (!cancel && s.i!==s.j) apply(rowsBetween(s.i,s.j).filter(p=>p.id!==people[s.i].id),s.v);
    if (!cancel && s.i===s.j) setCommon(s.v);
    start.current=null;mark(null);
  }
  useEffect(()=>{
    const el=top.current;
    const prevent=e=>{ if (e.cancelable && e.target.closest(".af-pull:enabled")) e.preventDefault(); };
    el.addEventListener("touchstart",prevent,{passive:false});
    return ()=>el.removeEventListener("touchstart",prevent);
  },[]);
  useEffect(()=>{top.current?.focus({preventScroll:true});top.current?.scrollIntoView({block:"start"});},[review]);

  function save() {
    if (invalid || badDate || !review || !changes.length) return;
    submit({ kind, ...(rating?{date:when}:{}), rows:changes.map(p=>({id:p.id,revision:p.revision,value:numberFrom(value(p))})) });
  }
  return <div ref={top} tabIndex={-1} className="af-group">
    <div className="af-bar"><button disabled={busy} onClick={()=>review?preview(false):dirty?ask(true):close()}>← {review?"Edit entries":"Athletes"}</button>
      <h3>{review ? "Review changes" : "Group entry"} · {team.name}</h3></div>
    {confirmExit && <div className="af-bar" role="alert"><strong>Discard unsaved entries?</strong><button onClick={()=>ask(false)}>Keep editing</button><button onClick={close}>Discard</button></div>}
    {review ? <>
      <p>{bulkFields[kind]} {rating && " · "+when+" · Manual"}</p>
      {changes.map(p=><div className="af-delta" key={p.id}><strong>{p.name}</strong>
        <span>{old(p)??"Empty"} → <b>{numberFrom(value(p))}</b></span>
        {rating && p.history[0]?.date>when && <small>History only · newer rating stays current.</small>}</div>)}
      {messages}
      <div className="af-bar"><button disabled={busy} onClick={()=>preview(false)}>Back to editing</button>
        <button className="af-primary" disabled={busy || !changes.length || invalid || badDate} onClick={save}>{busy?"Saving…":"Confirm changes ("+changes.length+")"}</button></div>
    </> : <>
      <fieldset className="af-fields" disabled={dirty}>
        {teamPicker}
        <label>Field<select aria-label="Field" value={kind} onChange={e=>setKind(e.target.value)}>{Object.entries(bulkFields).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
      </fieldset>
      <div className="af-bar">
        <strong>{people.length} shown{query && " · "+query}{filter && " · "+filter}</strong>
        <label className="af-check"><input type="checkbox" checked={only} disabled={Object.keys(edits).length>0}
          onChange={()=>{setOnly(!only);select([]);}}/>Empty fields only</label>
        {rating && <label>Assessment date<input type="date" max={dateNow()} min="1900-01-01" value={when} onChange={e=>setWhen(e.target.value)}/></label>}
      </div>
      {!active.length && <p role="status">{people.length?"All fields are filled. Turn off “Empty fields only” to change existing values.":"No athletes match these filters."}</p>}
      <p>Drag ↕ across rows to copy a value. For separate rows, select athletes and apply a shared value.</p>
      <div className="af-common">
        <label className="af-check"><input type="checkbox" disabled={!active.length} checked={!!active.length && selected.length===active.length}
          ref={el=>{if(el) el.indeterminate=selected.length>0 && selected.length<active.length;}}
          onChange={e=>select(e.target.checked?active.map(p=>p.id):[])}/>Select all · {selected.length}/{active.length}</label>
        <RatingInput name="Shared" value={common} change={setCommon} rating={rating}/>
        <button disabled={!canApply} className="af-primary" onClick={()=>apply(selected,common)}>Apply to {selected.length}</button>
      </div>
      {common && selected.length>0 && !canApply && <p role="alert">{selected.map(p=>error(p,numberFrom(common))).find(Boolean)}</p>}
      {people.map((p,i)=>{
        const editable=eligible(p), v=value(p), n=numberFrom(v), problem=v.trim()?error(p,n):"";
        const highlighted=drag && i>=Math.min(...drag) && i<=Math.max(...drag);
        return <div key={p.id} data-af-row={i} data-highlight={!!(editable && (highlighted || picked.includes(p.id) || changes.includes(p)))}>
          <label className="af-check"><input type="checkbox" disabled={!editable} checked={editable && picked.includes(p.id)}
            onChange={e=>select(e.target.checked?[...picked,p.id]:picked.filter(id=>p.id!==id))}/>
            <span><b>{p.name}</b><small>Current · {old(p)??"—"}</small></span></label>
          <RatingInput name={p.name} rating={rating} value={v} disabled={!editable} change={x=>apply([p],x)}/>
          <button className="af-pull" aria-label={"Copy value · "+p.name} title="Drag to copy or press to use as shared value"
            disabled={!v.trim() || !!problem} onPointerDown={e=>pointerDown(e,i,p)} onPointerMove={move}
            onPointerUp={e=>stop(e,false)} onPointerCancel={e=>stop(e,true)} onLostPointerCapture={e=>stop(e,true)}
            onClick={e=>{if(e.detail===0) setCommon(v);}}>↕</button>
          {problem && <span className="af-problem" role="alert">{problem}</span>}
        </div>;
      })}
      <div className="af-bar af-foot">
        <span role="status">Changes · {changes.length}</span>
        <button disabled={!dirty} onClick={clear}>Reset</button>
        <button className="af-primary" disabled={!changes.length || invalid || badDate || changes.length>250} onClick={()=>{ask(false);preview(true);}}>Review changes</button>
      </div>
      <p>{changes.length>250?"Select up to 250 athletes at a time.":rating?"Each change adds a manual rating to this team’s history.":"Inputs only. Confirmed ratings stay unchanged."}</p>
    </>}
  </div>;
}
