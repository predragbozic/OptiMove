import React, { useEffect, useRef, useState } from "react";
import { fields, inputError, mergeInputs, validLevel, weeklyAverage } from "../athlete-fitness-model.js";
import { dateNow, numberFrom, RatingInput } from "./fitness-controls.jsx";
import { Schedule, usesTotal, blankSchedule, empty, isSchedule, readSchedule, scheduleInputs, scheduleText, share } from "./fitness-matches.jsx";

export const editableColumns = {
  level:"Fitness level", foot:"Dominant foot", usual:fields.usual[0], total:fields.total[0],
  recentMax:"Total matches · last 6 months", recent:fields.recent[0],
  oldMax:"Total matches · previous 6 months", old:fields.old[0],
  seasons:"Seasons at this level or higher (out of 4)",
};
const shareable=["level","usual","recentMax","oldMax","foot"];
const initial = (p,k) => isSchedule(k) ? readSchedule(p.inputs,k) :
  String((k==="level"?p.history[0]?.level:k==="total"?weeklyAverage(p.inputs):p.inputs[k])??"");
const blank = (k,v) => isSchedule(k)?blankSchedule(v):empty(v);
const display = (k,v) => isSchedule(k)?scheduleText(v,k):String(v);
const parse = (key,v) => key==="foot"?v:numberFrom(v);
const splitHours = p => p.inputs.group!=null || p.inputs.individual!=null;
const invalidLevel = "Use 0–100 with up to one decimal place.";
function diff(p,edits) {
  const changes={}, lines=[];
  const value={changes};
  let error="";
  for(const [k,entry] of Object.entries(edits||{})) {
    const raw=entry.value, old=initial(p,k);
    if (isSchedule(k) && !blank(k,old)) {
      if (usesTotal(raw) && !old.direct && numberFrom(raw.total)===p.inputs[k]) continue;
    }
    if (blank(k,raw)) {
      if (!blank(k,old)) error="Restore the previous value or undo this edit.";
      continue;
    }
    if (isSchedule(k)) {
      if (display(k,old)===display(k,raw)) continue;
      Object.assign(changes,scheduleInputs(raw,k));
    } else {
      const n=parse(k,raw);
      if (!empty(old)&&n===parse(k,old)) continue;
      if(k==="level") {
        if(!validLevel(n)) error=invalidLevel;
        value.manual=n;
      } else changes[k]=n;
    }
    lines.push({key:k,from:display(k,old)||"Empty",to:display(k,raw)});
  }
  const inputs=mergeInputs(p.inputs,changes);
  return {p,inputs,value,lines,error:error||inputError(inputs)};
}

export function GroupEntry({people,all,team,teamPicker,close,submit,messages,busy,query,filter,selected,setColumns,preselected,replaceMembers}) {
  const rows=people, ids=rows.map(p=>p.id);
  const [members,setMembers]=useState(null), [remove,confirmRemove]=useState(false);
  const [edits,edit]=useState({}), [history,saveHistory]=useState([]);
  const [only,protect]=useState(true);
  const [picked,select]=useState(preselected?ids:[]);
  const [when,setWhen]=useState(dateNow);
  const [review,preview]=useState(false), [ask,confirm]=useState(false);
  const [options,showOptions]=useState(false), [message,tell]=useState("");
  const [drag,mark]=useState(null);
  const top=useRef(), start=useRef();
  const available=Object.keys(editableColumns);
  const chosen=available.filter(k=>selected.includes(k));
  const keys=chosen.length?chosen:["level"];
  const [field,setField]=useState(()=>keys.find(k=>shareable.includes(k))||"");
  const active=keys.includes(field)?field:keys.find(k=>shareable.includes(k));
  const [shared,setShared]=useState({});
  const common=shared[active]??(isSchedule(active)?readSchedule({},active):"");
  const setCommon=v=>setShared({...shared,[active]:v});
  const get=(p,k)=>edits[p.id]?.[k]?.value??initial(p,k);
  const computed=rows.map(p=>diff(p,edits[p.id]));
  const changed=computed.filter(x=>x.lines.length);
  const invalid=computed.some(x=>x.error);
  const hasRating=changed.some(x=>x.value.manual!=null);
  const badDate=hasRating&&(!when||when<"1900-01-01"||when>dateNow());
  const dirty=invalid||changed.length>0;
  const eligible=(p,k)=>!only||(blank(k,initial(p,k))&&blank(k,get(p,k)));
  const targets=rows.filter(p=>picked.includes(p.id));
  const included=active?targets.filter(p=>eligible(p,active)):[];
  const omitted=targets.filter(p=>!included.includes(p));
  const canSave=changed.length>0&&!invalid&&!badDate&&changed.length<=250&&!busy;
  const removed=members?computed.filter(x=>!members.includes(x.p.id)&&(x.lines.length||x.error)):[];
  function columns(next) {
    saveHistory([]);
    setColumns([...selected.filter(k=>!available.includes(k)),...next]);
  }
  function choose(k,v) {
    if(!keys.includes(k)) columns([...keys,k]);
    setField(k);
    if(v!==undefined)setShared({...shared,[k]:v});
    tell("");
  }
  function write(entries,note="") {
    if (!entries.length) return;
    const next={...edits};
    for (const [p,k,value,bulk=false,part] of entries) {
      const current=next[p.id]?.[k];
      let previous=bulk?(current?.bulk?current.previous:current):undefined;
      // A schedule contains two independent inputs. Keep the personal version
      // updated as each field is typed, even while a shared schedule is visible.
      const partial=current?.bulk && !bulk && isSchedule(k) && part && part!=="total";
      if (partial) {
        previous=current.previous;
        if (part!=="mode") {
          const personal=previous?.value??initial(p,k);
          previous={value:{...personal,[part]:value[part],...(part==="games"?{direct:false}:{})}};
        }
      }
      next[p.id]={...next[p.id],[k]:{value,bulk:bulk||!!partial,previous}};
    }
    saveHistory(h=>[...h.slice(-39),{edits,picked}]);
    edit(next);tell(note);confirm(false);
  }
  function undo() {
    const last=history.at(-1);
    if(!last)return;
    edit(last.edits);select(last.picked);saveHistory(history.slice(0,-1));tell("Last change undone.");
  }
  function changeSelection(next) {
    const draft={...edits};
    let count=0;
    for(const id of picked.filter(i=>!next.includes(i))) {
      const row={...draft[id]};
      for(const [key,cell] of Object.entries(row)) if(cell.bulk) {
        if(cell.previous)row[key]=cell.previous;
        else delete row[key];
        count++;
      }
      draft[id]=row;
    }
    if(count)saveHistory(h=>[...h.slice(-39),{edits,picked}]);
    edit(draft);select(next);
    tell(count?"Shared values removed · "+count+". Individual entries were kept.":"");
  }
  function updateMembers(){
    if(removed.length&&!remove){confirmRemove(true);return;}
    replaceMembers(members);
    select(picked.filter(id=>members.includes(id)));
    edit(Object.fromEntries(Object.entries(edits).filter(([id])=>members.includes(id))));
    saveHistory([]);setMembers(null);tell("Draft values kept for the remaining athletes.");
  }
  function paste(e,i,k) {
    const text=e.clipboardData.getData("text/plain").replaceAll("\r","").trimEnd();
    if(!/[\n\t]/.test(text)) return;
    e.preventDefault();
    const lines=text.split("\n"),batch=[];
    for(const [ri,line] of lines.entries()) {
      for(const [ci,cell] of line.split("\t").entries()) {
        const p=rows[i+ri],key=keys[keys.indexOf(k)+ci],v=cell.trim();
        if(!v)continue;
        if(!key||!p||key==="total"&&splitHours(p)) return tell("Check the paste area. Nothing was pasted.");
        if(key==="foot"&&!["Right","Left","Both"].includes(v))return tell("Unknown foot. Nothing was pasted.");
        if(isSchedule(key)&&get(p,key).direct)return tell("Switch total minutes to match count first. Nothing was pasted.");
        batch.push([p,key,isSchedule(key)?{...get(p,key),games:v}:v,false,"games"]);
      }
    }
    write(batch,"Pasted "+batch.length+" values. Check the roster order.");
  }
  function move(e){
    const s=start.current;
    if(!s||s.id!==e.pointerId)return;
    const el=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-af-row]");
    if(!el||!top.current?.contains(el))return;
    s.j=Number(el.dataset.afRow);mark({...s});
  }
  function stop(e,cancel) {
    const s=start.current;
    if(!s||s.id!==e.pointerId)return;
    start.current=null;mark(null);
    if(cancel)return;
    if(s.i===s.j)return choose(s.k,s.v);
    const targets=rows.slice(Math.min(s.i,s.j),Math.max(s.i,s.j)+1).filter(p=>p!==rows[s.i]&&eligible(p,s.k));
    if(!targets.length)return tell("No eligible rows. Check Empty fields only.");
    write(targets.map(p=>[p,s.k,s.v]),"Copied to "+targets.length+" rows.");
  }
  useEffect(()=>{
    if(!dirty)return;
    const guard=e=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[dirty]);
  useEffect(()=>{
    const el=top.current;
    const prevent=e=>{if(e.cancelable&&e.target.closest(".af-pull:enabled"))e.preventDefault();};
    el.addEventListener("touchstart",prevent,{passive:false});
    return ()=>el.removeEventListener("touchstart",prevent);
  },[]);
  useEffect(()=>{top.current?.focus({preventScroll:true});top.current?.scrollIntoView({block:"start"});},[review,members!==null]);
  function save(){
    if(!canSave||!review)return;
    submit({kind:"entry",...(hasRating?{date:when}:{}),rows:changed.map(({p,value})=>({id:p.id,revision:p.revision,value}))});
  }
  function control(k,v,change,name,props={}){
    if(isSchedule(k))return <Schedule value={v} change={change} scope={name+" · "+editableColumns[k]} {...props}/>;
    if(k==="level")return <RatingInput name={name} value={v} change={change} {...props}/>;
    const attrs={"aria-label":editableColumns[k]+" · "+name,value:v,onChange:e=>change(e.target.value),onPaste:props.paste,onKeyDown:props.next};
    if(k==="foot")return <select {...attrs}><option value="">Choose</option><option>Right</option><option>Left</option><option>Both</option></select>;
    return <input type="text" {...attrs} maxLength={8} inputMode={["usual","total"].includes(k)?"decimal":"numeric"}/>;
  }
  function cell(p,i,k,x) {
    const v=get(p,k);
    const next=e=>{
      if(e.key==="Enter"&&k!=="foot"){
        e.preventDefault();
        top.current.querySelector('[data-af-row="'+(i+1)+'"] [data-key="'+k+'"] input:not([type=range])')?.focus();
      }
    };
    const changed=x.lines.some(l=>l.key===k);
    const ratio=isSchedule(k)?share(x.inputs[k.slice(0,-3)],x.inputs[k]):"";
    return <div key={k} data-key={k} className="af-cell">
      <small>{editableColumns[k]}{changed?" · edited":""}</small>
      {k==="total"&&splitHours(p)?<p>Split hours · edit in Fitness</p>:<div className="af-inline">
        {control(k,v,(value,part)=>write([[p,k,value,false,part]]),p.name,{next,paste:e=>paste(e,i,k)})}
        {shareable.includes(k)&&<button className="af-pull" aria-label={"Copy "+editableColumns[k]+" · "+p.name}
          title="Drag across rows or use as shared value" disabled={blank(k,v)||!!x.error}
          onPointerDown={e=>{
            if(e.button!==0||!e.isPrimary)return;
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current={i,j:i,k,v,id:e.pointerId};mark({...start.current});
          }} onPointerMove={move} onPointerUp={e=>stop(e,false)} onLostPointerCapture={e=>stop(e,true)}
          onPointerCancel={e=>stop(e,true)} onClick={e=>{if(!e.detail)choose(k,v);}}>↕</button>}
      </div>}
      {isSchedule(k)&&!v.direct&&!v.games&&v.total&&<small>Enter a match count to replace {v.total} min.</small>}
      {!x.error&&ratio&&<small>{ratio}</small>}
    </div>;
  }
  return <div className="af-group" tabIndex={-1} ref={top}>
    <div className="af-bar"><button disabled={busy} onClick={()=>members?setMembers(null):review?preview(false):dirty?confirm(true):close()}>
      ← {members?"Entries":review?"Edit entries":"Athletes"}</button>
      <h3>{members?"Change athletes":review?"Review changes":"Group entry"} · {team.name}</h3></div>
    {ask&&<div className="af-bar" role="alert"><strong>Discard unsaved entries?</strong>
      <button onClick={()=>confirm(false)}>Keep editing</button><button onClick={close}>Discard</button></div>}
    {members?<section>
      <p>Draft values stay with the athletes you keep.</p>
      {all.map(p=><label key={p.id} className="af-check"><input type="checkbox" checked={members.includes(p.id)}
        onChange={()=>{confirmRemove(false);setMembers(members.includes(p.id)?members.filter(id=>id!==p.id):[...members,p.id]);}}/>{p.name}</label>)}
      {!!removed.length&&<p role="alert">Unsaved changes will be lost for {removed.map(x=>x.p.name).join(", ")}.</p>}
      <button className="af-primary" disabled={!members.length} onClick={updateMembers}>{remove?"Remove and discard changes":"Apply selection ("+members.length+")"}</button>
    </section>:review?<section>
      {hasRating&&<p>Manual ratings · {when}</p>}
      {changed.map(({p,lines,value})=><div className="af-delta" key={p.id}><strong>{p.name}</strong>
        <div>{lines.map(line=><div key={line.key}>{editableColumns[line.key]} · {line.from} → <b>{line.to}</b></div>)}
        {value.manual!=null&&p.history[0]?.date>when&&<small>Rating goes into history. The newer rating stays current. Input changes take effect now.</small>}</div></div>)}
      {messages}
      <div className="af-bar"><button disabled={busy} onClick={()=>preview(false)}>Back to editing</button>
        <button className="af-primary" disabled={!canSave} onClick={save}>{busy?"Saving…":"Save for "+changed.length+(changed.length===1?" athlete":" athletes")}</button></div>
    </section>:<>
      <div className="af-bar">
        <fieldset disabled={dirty}>{teamPicker}</fieldset>
        <button onClick={()=>{setMembers(ids);confirmRemove(false);}}>Change athletes ({rows.length})</button>
        <button aria-expanded={options} onClick={()=>showOptions(!options)}>Entry fields</button>
        {(!keys.includes("recent")||!keys.includes("recentMax"))&&<button onClick={()=>{columns([...keys,"recentMax","recent"]);setField("recentMax");}}>Add match fields</button>}
      </div>
      {options&&<div className="af-options">{available.map(k=><label key={k}>
        <input type="checkbox" checked={keys.includes(k)} disabled={keys.length===1&&keys[0]===k||rows.some(p=>edits[p.id]?.[k])}
          onChange={()=>columns(keys.includes(k)?keys.filter(c=>c!==k):[...keys,k])}/>{editableColumns[k]}</label>)}
        <p>These fields also appear on your roster. Edited fields stay visible until you save or reset.</p>
        <button onClick={()=>showOptions(false)}>Done</button></div>}
      <p>{rows.length} {preselected?"selected":"shown"}{!preselected&&query&&" · "+query}{!preselected&&filter&&" · "+filter}. Enter by row or paste a spreadsheet column. Drag ↕ to fill rows.</p>
      {keys.includes("level")&&<label>Assessment date<input type="date" max={dateNow()} min="1900-01-01" value={when} onChange={e=>setWhen(e.target.value)}/></label>}
      {badDate&&<p role="alert">Enter a valid date up to today.</p>}
      <div className="af-common">
        <label>Shared field<select aria-label="Field" value={active||""} onChange={e=>choose(e.target.value)}>
          {!active&&<option value="" disabled>Choose a shared field</option>}
          {shareable.map(k=><option key={k} value={k}>{editableColumns[k]}</option>)}</select></label>
        {active&&<>
          {control(active,common,setCommon,"Shared")}
          {isSchedule(active)&&!blankSchedule(common)&&!inputError(scheduleInputs(common,active))&&<b>{scheduleText(common,active)}</b>}
          <label className="af-check"><input type="checkbox" checked={only} onChange={()=>protect(!only)}/>Empty fields only</label>
          <label className="af-check"><input type="checkbox" checked={!!rows.length&&picked.length===rows.length}
            onChange={e=>changeSelection(e.target.checked?ids:[])}/>Select all · {targets.length}/{rows.length}</label>
          <button className="af-primary" disabled={!included.length||blank(active,common)}
            onClick={()=>write(included.map(p=>[p,active,common,true]),"Shared values added to draft.")}>Apply to {included.length}</button>
          <small>Deselecting removes shared values and keeps individual edits. {omitted.length>0&&"Already filled · "+omitted.map(p=>p.name).join(", ")}</small>
        </>}
      </div>
      {message&&<p role="status">{message}</p>}
      {computed.map((x,i)=>{
        const p=x.p, checked=picked.includes(p.id);
        const highlight=drag&&i>=Math.min(drag.i,drag.j)&&i<=Math.max(drag.i,drag.j);
        return <div key={p.id} data-af-row={i} data-highlight={!!(highlight||checked||x.lines.length)}>
          <label className="af-check"><input type="checkbox" checked={checked} disabled={!active||!checked&&!eligible(p,active)}
            onChange={()=>changeSelection(checked?picked.filter(id=>id!==p.id):[...picked,p.id])}/>
            <span><b>{p.name}</b>{keys.includes("level")&&<small>Current · {p.history[0]?.level??"—"}</small>}</span></label>
          <div className="af-grid">{keys.map(k=>cell(p,i,k,x))}</div>
          {x.error&&<span role="alert">{x.error}</span>}
        </div>;
      })}
      <div className="af-bar af-foot">
        <span role="status">Changes · {changed.length}</span>
        <button disabled={!history.length} onClick={undo}>Undo</button>
        <button onClick={()=>{edit({});saveHistory([]);select([]);setShared({});tell("");confirm(false);}}>Reset</button>
        <button className="af-primary" disabled={!canSave} onClick={()=>{confirm(false);preview(true);}}>Review changes</button>
      </div>
      <p>{changed.length>250?"Select up to 250 athletes at a time.":"Only changed fields will be saved. Training inputs do not replace a confirmed rating."}</p>
    </>}
  </div>;
}
