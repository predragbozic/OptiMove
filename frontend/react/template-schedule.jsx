import { useState } from "react";
import { createNode, structureNodes } from "../program-structure.js";
import { renderStoredIconHtml } from "../icon-render.js";
import { renderImage } from "../media.js";

const phases = { B: "Before training", T: "Training", A: "After training" };

function Session({ session, index, path, entry, onOpen }) {
  const phase = phases[session.bta];
  const title = session.name || phase || `Session ${index + 1}`;
  const timing = [session.time, session.amPm, session.name && phase !== title && phase].filter(Boolean).join(" · ");
  const nodes = structureNodes(session.items, createNode);
  return <div className="ts-session">
    {timing && <span className="ts-time">{timing}</span>}
    <strong className="ts-title">{title}</strong>
    {nodes.length ? nodes.map((node, i) => {
      const key = `${entry}-${i}`;
      const icon = renderStoredIconHtml(node.icon, { size: 18 }) || (node.icon && renderImage(node.icon, "ts-icon-image", "", "", { lazy: true }));
      return <button type="button" className="ts-entry" data-template-entry={key} key={key}
        onClick={() => onOpen(node, [...path, [timing, title].filter(Boolean).join(" · ")], key)}>
        {icon && <span aria-hidden="true" className="ts-icon" dangerouslySetInnerHTML={{ __html: icon }} />}
        <span className="ts-label">{node.label}<small>{node.subtitle}</small></span>
        <span className="ts-sr">{[...path, timing, title].filter(Boolean).join(", ")}</span>
        <span aria-hidden="true" className="ts-go">›</span>
      </button>;
    }) : <span className="ts-empty">No exercises</span>}
  </div>;
}

export function TemplateSchedule({ pages, initialPage = 0, onPage, onOpen }) {
  const [index, setIndex] = useState(Math.min(initialPage, pages.length - 1));
  const page = pages[index];
  if (!page?.days.length) return <p className="ts-empty">No blocks in this template.</p>;
  const change = i => { setIndex(i); onPage(i); };
  const total = page.days.reduce((count, d) => count + d.sessions.length, 0);
  return <section className="template-schedule" aria-label="Program schedule">
    <div className="ts-toolbar">
      {pages.length > 1 ? <div className="ts-switch">
        <button type="button" aria-label="Previous week" disabled={!index} onClick={() => change(index - 1)}>‹</button>
        <select aria-label="Template week" value={index} onChange={e => change(Number(e.target.value))}>
          {pages.map((p, i) => <option value={i} key={i}>{p.title}{p.weekly ? ` of ${pages.length}` : ""}</option>)}
        </select>
        <button type="button" aria-label="Next week" disabled={index === pages.length - 1} onClick={() => change(index + 1)}>›</button>
      </div> : <strong>{page.title || "Blocks"}</strong>}
      <span role="status">{page.title && <span className="ts-sr">{page.title} · </span>}{total} {total === 1 ? "session" : "sessions"}</span>
    </div>
    <div className={`ts-days${page.weekly ? " ts-week" : ""}`} key={index}>
      {page.days.map((day, d) => {
        const path = [page.title, day.label, day.name].filter(Boolean);
        return <article className="ts-day" key={d}>
          <header>
            <h4>{day.label}</h4>
            {day.name && <strong>{day.name}</strong>}
            {day.note && <span className="ts-note">{day.note}</span>}
          </header>
          <div className="ts-contents">
            {day.sessions.length ? day.sessions.map((session, s) =>
              <Session key={s} session={session} index={s} path={path} entry={`${d}-${s}`} onOpen={onOpen} />)
              : <span className="ts-empty">No sessions</span>}
          </div>
        </article>;
      })}
    </div>
  </section>;
}
