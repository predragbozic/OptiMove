import React, { useEffect, useRef, useState } from "react";
import { ICON_CATEGORIES, renderIconSvg, searchIcons } from "../icon-render.js";

function Icon({ iconKey }) {
  return <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: renderIconSvg(iconKey, { size: 20 }) }} />;
}

export function PresetIconChoice({ initialKey, onChange }) {
  const [selected, setSelected] = useState(initialKey || "");
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const search = useRef(null);
  const toggle = useRef(null);
  useEffect(() => { if (expanded) search.current?.focus(); }, [expanded]);

  function choose(key) {
    setSelected(key);
    onChange(key);
    setExpanded(false);
    toggle.current?.focus({ preventScroll: true });
  }

  const results = expanded ? searchIcons({ query, category }) : [];
  return <div className="preset-icon-choice">
    <div className="preset-icon-choice-actions">
      <button ref={toggle} type="button" className="plain-button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{selected ? "Change icon" : "Choose icon"}</button>
      {selected && <>
        <span className="preset-icon-selection"><Icon iconKey={selected} />{selected.replaceAll("-", " ")}</span>
        <button type="button" className="plain-button" onClick={() => choose("")}>Remove icon</button>
      </>}
    </div>
    {expanded && <div className="preset-icon-chooser">
      <label className="search-field"><span>Search icons</span><input ref={search} type="search" value={query}
        onChange={event => setQuery(event.target.value)} /></label>
      <label className="search-field"><span>Icon category</span><select value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">All categories</option>
        {ICON_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      {results.length ? <ul className="preset-icon-results" aria-label="Matching icons">
        {results.map(icon => <li key={icon.key}><button type="button" className="plain-button"
          aria-pressed={selected === icon.key} onClick={() => choose(icon.key)}>
          <Icon iconKey={icon.key} />{icon.key.replaceAll("-", " ")}
        </button></li>)}
      </ul> : <p className="muted" role="status">No matching icons.</p>}
    </div>}
  </div>;
}
