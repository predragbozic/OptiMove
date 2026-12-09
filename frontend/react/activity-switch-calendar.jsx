import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { addDaysIso, addMonthsIso, monthStartIso, monthWeeksIso, weekMondayIso } from "../utils.js";
import { sessionTypeLabelOf } from "../activity-session-type.js";

const displayDate = (date, options) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"));
const fullDate = (date) => displayDate(date, { weekday: "long", day: "numeric", month: "long" });
const displayType = (item) => sessionTypeLabelOf(item.activityTypeKey) || "Activity";
const displayName = (item) => item.name && !/^GPEXE\b/i.test(item.name) ? item.name : displayType(item);
function displayTime(item) {
  if (!item.startedAt) return "";
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: item.timezoneSnapshot || "UTC" }).format(new Date(item.startedAt));
}

export function ActivitySwitchCalendar({ activityId, draft, filterQuery }) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  const swipe = useRef(null);
  const moved = useRef(false);
  const [values, setValues] = useState(() => ({ ...draft }));
  const { selectedDate, monthMode, candidate, retry, answer } = values;
  const change = (next) => setValues((old) => {
    const value = { ...old, ...next };
    Object.assign(draft, value);
    return value;
  });
  const week = weekMondayIso(selectedDate);
  const month = monthStartIso(selectedDate);
  const dates = monthMode ? monthWeeksIso(month.slice(0, 7)).flat() : Array.from({ length: 7 }, (_, i) => addDaysIso(week, i));
  const from = dates[0];
  const to = dates.at(-1);
  const key = [activityId, from, to, filterQuery, retry].join("|");
  const current = answer?.key === key ? answer : null;
  const items = current?.days?.get(selectedDate) || [];

  useEffect(() => {
    const modal = dialog.current;
    if (!modal.open) modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    if (draft.answer?.key === key) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ dateFrom: from, dateTo: to, sameOwnerAs: activityId });
    api(`/api/training-load/calendar?${query}${filterQuery}`, { signal: controller.signal }).then(
      (response) => {
        if (controller.signal.aborted) return;
        const days = new Map(response.days.map((day) => [day.date, day.items.filter((item) => item.kind === "activity")]));
        change({ answer: { key, days } });
      },
      () => { if (!controller.signal.aborted) change({ answer: { key, error: true } }); },
    );
    return () => controller.abort();
  }, [key, filterQuery]);

  function selectDay(date) {
    change({ selectedDate: date, candidate: null });
  }

  function navigate(delta) {
    selectDay(monthMode ? addMonthsIso(month, delta) : addDaysIso(selectedDate, delta * 7));
  }

  return <dialog className="tl-activity-switch-dialog" ref={dialog} aria-labelledby="activitySwitchTitle" onCancel={(event) => {
    event.preventDefault();
    cancel.current.click();
  }}>
    <div className="tl-activity-switch-body">
      <header><h3 id="activitySwitchTitle">Change activity</h3><span>Calendar</span></header>
      <div className="tl-activity-switch-nav">
        <strong>{monthMode ? displayDate(selectedDate, { month: "long", year: "numeric" }) :
          `${displayDate(from, { day: "numeric", month: "short" })} – ${displayDate(to, { day: "numeric", month: "short" })}`}</strong>
        <div role="group" aria-label="Calendar view">
          <button type="button" className="plain-button" aria-pressed={!monthMode} onClick={() => change({ monthMode: false })}>Week</button>
          <button type="button" className="plain-button" aria-pressed={monthMode} onClick={() => change({ monthMode: true })}>Month</button>
        </div>
        <div role="group" aria-label="Calendar period">
          <button type="button" className="plain-button" onClick={() => navigate(-1)} aria-label={`Previous ${monthMode ? "month" : "week"}`}>‹</button>
          <button type="button" className="plain-button" onClick={() => navigate(1)} aria-label={`Next ${monthMode ? "month" : "week"}`}>›</button>
        </div>
      </div>
      <div className="tl-activity-switch-days" onPointerDown={(event) => {
        moved.current = false;
        swipe.current = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
      }} onPointerCancel={() => { swipe.current = null; }} onPointerUp={(event) => {
        const start = swipe.current;
        swipe.current = null;
        if (!start) return;
        const dx = event.clientX - start.x;
        if (Math.abs(dx) < 45 || Math.abs(dx) < 1.5 * Math.abs(event.clientY - start.y)) return;
        moved.current = true;
        navigate(dx < 0 ? 1 : -1);
      }}>
        {dates.slice(0, 7).map((date) => <span key={date} aria-hidden="true">{displayDate(date, { weekday: "short" }).slice(0, 1)}</span>)}
        {dates.map((date) => {
          const count = current?.days?.get(date)?.length || 0;
          return <button type="button" key={date} aria-label={`${fullDate(date)}${count ? `, ${count} ${count === 1 ? "activity" : "activities"}` : ""}`}
            aria-pressed={date === selectedDate} className={monthMode && date.slice(0, 7) !== month.slice(0, 7) ? "is-outside" : ""}
            onClick={() => { if (!moved.current) selectDay(date); moved.current = false; }}>{Number(date.slice(-2))}{count > 0 && <i aria-hidden="true" />}</button>;
        })}
      </div>
      <section className="tl-activity-switch-list" aria-label="Activities on selected day">
        <h4>{fullDate(selectedDate)}</h4>
        {!current && <p role="status" className="muted">Loading activities…</p>}
        {current?.error && <p role="status">Activities could not be loaded. <button type="button" className="plain-button" onClick={() => change({ retry: retry + 1 })}>Try again</button></p>}
        {current && !current.error && !items.length && <p className="muted">No activities on this day.</p>}
        {items.map((item) => <button type="button" className="plain-button tl-activity-switch-option" aria-pressed={candidate === item.activityId} key={item.activityId}
          onClick={() => change({ candidate: item.activityId })}><strong>{displayName(item)}</strong><small>{[displayType(item), displayTime(item), item.activityId === activityId ? "Current activity" : null].filter(Boolean).join(" · ")}</small></button>)}
      </section>
    </div>
    <footer><button ref={cancel} className="plain-button" type="button" data-action="training-load-calendar-switch-cancel">Cancel</button>
      <button className="plain-button tl-activity-switch-primary" type="button" disabled={!candidate || !items.some((item) => item.activityId === candidate)}
        data-action="training-load-calendar-switch-confirm" data-activity-id={candidate || ""} data-date={selectedDate}>Open activity</button></footer>
  </dialog>;
}
