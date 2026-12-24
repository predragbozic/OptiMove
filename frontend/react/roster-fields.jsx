import React from "react";
import { fields, notes, hours, validRosterDate, validRosterName } from "../athlete-fitness-model.js";
import { dateNow } from "./fitness-controls.jsx";

export const sections = [
  ["Profile",["birthDate","positionId","foot","fullName","externalId","imageUrl"]],
  ["Last 6 months",["recentMax","recent"]],
  ["Previous 6 months",["oldMax","old"]],
  ["Training",["usual","total","group","individual","week","maximum"]],
  ["Experience",["seasons","breakWeeks","participation","positionYears","league","topLeague","change"]],
  ["Fitness",["level"]],
];
export const editableColumns = Object.fromEntries(sections.flatMap(([,keys])=>keys.map(k=>[k,({
  birthDate:"Date of birth",fullName:"Athlete name",externalId:"External ID",imageUrl:"Image URL",positionId:"Position",foot:"Dominant foot",level:"Fitness level",
  recentMax:"Team matches · last 6 months",oldMax:"Team matches · previous 6 months",
  seasons:"Seasons at this level or higher (out of 4)"
})[k]??fields[k]?.[0]??notes[k]])));
export const profileKeys=["birthDate","positionId","fullName","externalId","imageUrl"];
export const displayDate=s=>s?new Date(s+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}):"";
export const positionName=(positions,id)=>positions?.list?.find(p=>p.id===id)?.name;
export function dateFromCell(text) {
  const match=/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})\.?$/.exec(text);
  const value=match?[match[3],match[2].padStart(2,"0"),match[1].padStart(2,"0")].join("-"):text;
  return validRosterDate(value,dateNow())?value:null;
}
export function profileChange(p,key,after) {
  if (!after||after===p[key]) return {};
  return {[key]:{before:p[key]??null,after}};
}
export const formatProfile = (key,v,positions)=>key==="birthDate"?displayDate(v):key==="positionId"?positionName(positions,v):v;
export function profileError(key,raw) {
  if(!raw.trim())return "Enter a value or restore the saved one.";
  if(key==="birthDate"&&!validRosterDate(raw,dateNow()))return "Enter a valid date of birth.";
  if(key==="fullName"&&!validRosterName(raw))return "Use up to 100 characters for each name and 150 in total.";
  if(key==="imageUrl"&&(!/^https?:\/\//i.test(raw)||!URL.canParse(raw)))return "Enter a valid image URL.";
  if(raw.length>({fullName:150,externalId:64,imageUrl:1024}[key]??100))return "Value is too long.";
  return "";
}
export function RosterInput({field,value,change,name,positions,extra={},saved}) {
  const {originalDate,...events}=extra;
  const attrs={"aria-label":editableColumns[field]+(name?" · "+name:""),value,onChange:e=>change(e.target.value),...events};
  if(["fullName","externalId","imageUrl"].includes(field))return <input type={field==="imageUrl"?"url":"text"} maxLength={{fullName:150,externalId:64,imageUrl:1024}[field]} {...attrs}/>;
  if(field==="birthDate"){
    const partial=value==="incomplete";
    return <div className="af-birthday">
      <input type="date" min="1900-01-01" max={dateNow()} {...attrs} value={partial?"":value}
        aria-invalid={partial} onBlur={e=>{if(e.target.validity.badInput)change("incomplete");}}/>
      {!partial&&value&&<small>{displayDate(value)}</small>}
      {partial&&<button type="button" className="af-link" onClick={()=>change(originalDate||saved||"")}>Reset date</button>}
    </div>;
  }
  if(field==="positionId") {
    if(!positions?.canSet) return <small>{positions?.error||"Edit positions in a club or team workspace."}</small>;
    const list=positions.list.filter(p=>p.active);
    return <select {...attrs}>
      <option value="">Choose position</option>
      {value&&!list.some(p=>p.id===value)&&<option value={value} disabled>Unavailable position</option>}
      {list.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>;
  }
  if(field==="foot")return <select {...attrs}><option value="">Choose</option><option>Right</option><option>Left</option><option>Both</option></select>;
  return <input type="text" {...attrs} maxLength={field in notes?64:8} inputMode={field in notes?"text":hours.includes(field)?"decimal":"numeric"}/>;
}
export function Picker({labels=editableColumns,selected,setColumns,locked=()=>false,close,groups=sections}) {
  const keys=groups.flatMap(([,items])=>items);
  const checked=k=>selected.includes(k);
  const apply=items=>setColumns(keys.filter(k=>locked(k)||items.includes(k)));
  return <section className="af-chooser" aria-label="Choose columns">
    <div className="af-bar">
      <button onClick={()=>apply(keys)}>All fields ({keys.length})</button>
      <button onClick={()=>apply(["birthDate","positionId","foot","recentMax","recent","level"])}>Essentials</button>
      <button onClick={()=>apply(["recentMax","recent","oldMax","old"])}>Matches only</button>
      <button className="af-primary" onClick={close}>Done</button>
    </div>
    <div className="af-choices">{groups.map(([title,items])=><div key={title}><strong>{title}</strong>
      {items.map(k=><label className="af-check" key={k}>
        <input type="checkbox" checked={checked(k)} disabled={locked(k)||checked(k)&&selected.length===1}
          onChange={()=>apply(checked(k)?selected.filter(x=>x!==k):[...selected,k])}/>{labels[k]}</label>)}
    </div>)}</div>
    <p>Choose columns for the roster and group entry. Edited fields stay visible. Dates are entered separately for each athlete.</p>
  </section>;
}

const presets=[
  ["Overview",["birthDate","positionId","recentMax","recent","level"],"M3 4h18v16H3z M3 9h18 M9 9v11"],
  ["Profile",sections[0][1],"M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"],
  ["Matches",[...sections[1][1],...sections[2][1]],"M3 5h18v14H3z M12 5v14 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M3 9h2v6H3 M21 9h-2v6h2"],
  ["Training",sections[3][1],"M3 12h4l3-8 4 16 3-8h4"],
  ["Experience",sections[4][1],"M4 20h16 M6 16v-4 M12 16V8 M18 16V4"],
  ["Fitness",["level","usual","total","recentMax","recent","seasons"],"M3 18a10 10 0 1 1 18 0 M12 14l5-6 M13 15a1 1 0 1 1-2 0 1 1 0 0 1 2 0"],
  ["All fields",Object.keys(editableColumns),"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"],
];
export function FieldTabs({selected,apply}) {
  return <div className="af-tabs" role="group" aria-label="Roster views">{presets.map(([title,keys,icon])=>{
    const current=keys.length===selected.length&&keys.every(k=>selected.includes(k));
    return <button key={title} aria-pressed={current} onClick={()=>apply(keys)}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={icon}/></svg>
      {title}</button>;
  })}</div>;
}
