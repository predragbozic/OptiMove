import React from "react";
import { validLevel } from "../athlete-fitness-model.js";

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

export function RatingInput({ name, value, change, rating=true, disabled=false, paste, next }) {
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
      placeholder="—" value={value} onPaste={paste} onKeyDown={next} onChange={e=>change(e.target.value)}/>
  </div>;
}
