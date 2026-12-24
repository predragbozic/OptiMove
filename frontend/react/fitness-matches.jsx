import React from "react";
import { defaultMatchLength, periods, weeklyAverage, purposes } from "../athlete-fitness-model.js";
import { dateNow, numberFrom } from "./fitness-controls.jsx";

export const isSchedule = k => k === "recentMax" || k === "oldMax";
export const empty = v => v == null || String(v).trim() === "";
const fmt = n => n.toLocaleString("en-GB");
export const readSchedule = (inputs, key) => {
  const p = key.slice(0,-3);
  return {
    games: String(inputs[p+"Games"] ?? ""), length: String(inputs[p+"Length"] ?? defaultMatchLength),
    direct: inputs[key] != null && inputs[p+"Games"] == null, total: inputs[p+"Games"] == null ? String(inputs[key] ?? "") : "",
  };
};
// An explicit total remains authoritative until a replacement count is entered.
export const usesTotal = s => s.direct || empty(s.games);
export const blankSchedule = s => empty(usesTotal(s) ? s.total : s.games);
export function scheduleInputs(s, key) {
  if (blankSchedule(s)) return {};
  if (usesTotal(s)) return { [key]: numberFrom(s.total) };
  const p = key.slice(0,-3), games=numberFrom(s.games), length=numberFrom(s.length);
  return { [p+"Games"]:games, [p+"Length"]:length, [key]:games*length };
}
export function scheduleText(s, key) {
  if (blankSchedule(s)) return "";
  const total = scheduleInputs(s,key)[key];
  return (usesTotal(s) ? "" : s.games+" × "+s.length+" = ") + fmt(total)+" min";
}
export function Schedule({ value:s, change, scope, disabled, paste, next }) {
  const box = (k,title,placeholder) => <label>{title}
    <input type="text" inputMode="numeric" aria-label={title+" · "+scope} value={s[k]} maxLength={5}
      placeholder={placeholder} disabled={disabled} onPaste={e=>{
        if(paste) return paste(e,k);
        if(/[\r\n\t]/.test(e.clipboardData.getData("text/plain"))) {
          e.preventDefault();e.target.setCustomValidity("Enter one number here. Paste a column in Group entry.");e.target.reportValidity();
        }
      }} onInput={e=>e.target.setCustomValidity("")} onKeyDown={next}
      onChange={event=>change({...s,[k]:event.target.value,...(k==="total"?{games:""}:{})},k)}/>
  </label>;
  const calc = scheduleInputs(s,"recentMax").recentMax;
  function toggle() {
    if (s.direct) change({...s,direct:false},"mode");
    else change({...s,direct:true,total:Number.isFinite(calc)?String(calc):s.total},"mode");
  }
  return <div className="af-schedule">
    <div>{s.direct ? box("total","Team minutes","e.g. 850") :
      <>{box("games","Team matches","e.g. 10")}</>}</div>
    {!s.direct&&<div className="af-duration">{box("length","Minutes per match","—")}</div>}
    <button type="button" className="af-link" disabled={disabled} onClick={toggle}
      aria-label={(s.direct?"Use match count":"Enter total minutes")+" · "+scope}>
      {s.direct?"Use match count":"Mixed lengths? Enter team minutes"}</button>
  </div>;
}
export function share(played,total) {
  if (total == null) return played == null ? "" : fmt(played)+" min entered. Add team matches to see the share played.";
  if (!total) return "No team matches in this period.";
  if (played == null) return fmt(total)+" team minutes";
  return fmt(played)+" of "+fmt(total)+" min · "+Math.round(1000*played/total)/10+"%";
}
const date = d => d.toISOString().slice(0,10).split("-").reverse().join("/");
function boundary(months, after=0) {
  const [y,m,d]=dateNow().split("-").map(Number);
  const last=new Date(Date.UTC(y,m-months,0)).getUTCDate();
  return date(new Date(Date.UTC(y,m-months-1,Math.min(d,last)+after)));
}
export function MatchPeriod({period:p, schedule, update, played, onPlayed, inputs, invalid}) {
  const period=periods[p], key=p+"Max";
  return <section className="af-period">
    <div className="af-between"><b>{period}</b><small>{p==="recent"?boundary(6,1)+" – "+boundary(0):boundary(12,1)+" – "+boundary(6)}</small></div>
    <div className="af-match" data-direct={schedule.direct}>
      <Schedule value={schedule} scope={period} change={update}/>
      <label data-entry={p}>Minutes played<input inputMode="numeric" maxLength={5} value={played??""}
        placeholder="e.g. 630" aria-label={"Minutes played · "+period} onChange={onPlayed}/></label>
    </div>
    {schedule.direct&&<small>Only the total is used. No match count is assumed.</small>}
    {!schedule.direct&&empty(schedule.games)&&!empty(schedule.total)&&<small>Enter a match count to replace the current total of {schedule.total} min.</small>}
    {!invalid&&<strong aria-live="polite">{share(inputs[p],inputs[key])}</strong>}
  </section>;
}

export function Feedback({data:d, result, purpose, split, jump, manual}) {
  const average = weeklyAverage(d), range = result.low != null && result.level == null;
  const missing = [];
  const require = (key,name) => { if (d[key]==null) missing.push([key,name]); };
  if (range) {
    if (d.oldMax==null&&d.old==null) require("oldMax","match data for the previous 6 months");
    else if (d.oldMax!==0) {
      require("oldMax","total matches in the previous 6 months");
      require("old","minutes played in the previous 6 months");
    }
    require("seasons","seasons at this level or higher");
  } else {
    require("recentMax","total matches");
    require("recent","minutes played");
    require("usual","full training week");
    if (split) { require("group","team hours"); require("individual","individual hours"); }
    else require("total","30-day weekly average");
  }
  const manualOnly=d.recentMax===0 || (average===0 && d.recent===0);
  const weights=purposes[purpose].slice(1), sum=weights.reduce((n,v)=>n+v,0);
  const title=result.error?"Check your entries":range?"Fitness estimate range":
    result.level!=null?"Estimated fitness":Object.keys(d).length?"Partial data":"No estimate yet";
  return <section className="af-report" aria-live="polite">
    <div className="af-between"><h4>{title}</h4>
      {result.low!=null&&<strong>{range?result.low+"–"+result.high:result.level} / 100</strong>}</div>
    {range&&<p>This range reflects missing information and cannot be saved as a rating.</p>}
    {!result.error&&<>
      {average!=null&&<div className="af-between">Training<b>{average}{d.usual?" of "+d.usual:""} h/week</b></div>}
      {Object.entries(periods).map(([k,label])=> (d[k]!=null||d[k+"Max"]!=null)&&
        <div className="af-between" key={k}>{label}<b>{share(d[k],d[k+"Max"])}</b></div>)}
      {d.seasons!=null&&<div className="af-between">Experience<b>{d.seasons} of 4 seasons</b></div>}
    </>}
    {result.error?<p role="alert">{result.error}</p>:manualOnly?<><p>{result.reason}</p>
      <button onClick={manual}>Use manual rating</button></>:missing.length?<><p>
      {range?"For a single rating, add ":"For an estimate, add "}{new Intl.ListFormat("en-GB").format(missing.map(x=>x[1]))}.
      {" "}You can save these details now and finish later.</p><button onClick={()=>jump(missing[0][0])}>Add missing details</button></>:
      <p>{purpose!=="general"?"Comparison only. This cannot change the general rating.":"Confirm the estimate to record a rating."}</p>}
    <details><summary>How is it calculated?</summary>
      {["Training","Match time","Experience"].map((name,i)=>{
        const part=result.parts?.[i];
        return <p key={name}><b>{name} · {Math.round(weights[i]*1000/sum)/10}%</b>
          {part&&" · "+part.from+(part.to!==part.from?"–"+part.to:"")+"% achieved"}
          {" · "}{["Average weekly hours over 30 days divided by a full training week, capped at 100%.",
          "The most recent 6 months account for 75% and the previous 6 for 25%. If the team had no earlier matches, only recent matches count.",
          "Regular seasons in this role at this level or higher out of the last four."][i]}</p>;
      })}
    </details>
  </section>;
}
