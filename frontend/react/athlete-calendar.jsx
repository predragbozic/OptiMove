import React, { memo, useLayoutEffect, useRef } from "react";
import { localDateIso, addDaysIso, weekMondayIso } from "../utils.js";
import { renderIconSvg } from "../icon-render.js";
import { athleteGpsWeek, athleteGpsLocked, athleteGpsRecovery } from "../athlete-gps-data.js";
import { athleteCalendarDays, athleteCalendarDayLabel, athleteCalendarShortWeekday, athleteCalendarWeekLabel, calendarRange } from "../athlete-calendar-data.js";
import { answerHtml, buttonHtml, sessionsHtml } from "../athlete-calendar-view.js";
import { athleteDayMarks } from "../athlete-calendar-marks.js";
import { eventWeatherPanelHtml } from "../event-weather-panel.js";
import { renderCentralCalendarEventPlaceHtml } from "../central-calendar-event-details.js";
import { centralCalendarItemIconKey } from "../central-calendar-view.js";

// All HTML here is produced by the same escaping renderers as the corresponding
// plain controls. In particular a late GPS response must not replace an open
// weather island, its inputs or its focus.
const Html = memo(function Html({ html, className }) {
  return html ? <div className={className} dangerouslySetInnerHTML={{ __html: html }} /> : null;
});
function Icon({ name, size = 17 }) {
  return <span aria-hidden="true" className="ap-icon" dangerouslySetInnerHTML={{ __html: renderIconSvg(name, { size }) }} />;
}

const dateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const short = iso => dateLabel.format(new Date(iso + "T12:00Z"));
const at = time => time?.slice(0, 5);
const place = card => card.place?.name || card.place?.text || card.place?.address;
const multiDay = card => card.from && card.to && card.from !== card.to;
const standaloneReport = c => c.kind === "activity" && c.buttons.length === 1 && c.buttons[0].action === "open-gps" ? c.buttons[0] : null;
const title = card => card.recordedType === "match" ? "Match" : card.recordedType === "training_session" ? "Training" : card.title;
const symbol = card => card.recordedType === "match" || card.eventKind === "match" ? "football"
  : card.recordedType === "training_session" || card.eventKind === "training" || card.kind === "planned" ? "cone" : centralCalendarItemIconKey(card);
const dateHeading = iso => athleteCalendarDayLabel(iso).split(" ")[0] + ", " + short(iso);

function timing(card) {
  if (multiDay(card)) return [short(card.from), at(card.startTime), "–", short(card.to), at(card.endTime), card.timezone].filter(Boolean).join(" ");
  return card.when || (card.eventKind === "day_off" ? "" : "Unscheduled");
}

function indicators(day, recordings) {
  const distinct = new Map(athleteDayMarks(day, recordings).filter(m => m.id !== "other").map(m => [m.id, m]));
  for (const c of day.cards) {
    if (c.cancelled) distinct.set("cancelled", { id: "cancelled", icon: "alert", label: "Cancelled" });
    else if ((c.kind === "event" && !["training", "match"].includes(c.eventKind)) ||
        c.kind === "test" || (c.kind === "external" && !c.answer) || (c.kind === "activity" && !c.gps)) {
      const id = symbol(c) + "/" + c.word;
      distinct.set(id, { id, icon: symbol(c), label: c.word });
    }
  }
  return [...distinct.values()];
}

function calendarModel(slice, questions, today) {
  const range = calendarRange(slice, today);
  const days = new Map(), legend = new Map();
  if (slice.status === "ready" && slice.data) {
    for (const week of range.weeks) {
      const gpsActivities = slice.signedOut ? [] : athleteGpsWeek(week[0]);
      const items = slice.data.days?.filter(day => week.includes(day.date)) || [];
      const rows = athleteCalendarDays({ days: items }, { from: week[0], today, questions, gpsActivities });
      for (const day of rows) {
        day.marks = indicators(day, gpsActivities.filter(r => r.day === day.date));
        day.marks.forEach(m => legend.set(m.id, m));
        days.set(day.date, day);
      }
    }
  }
  return { days, legend, range };
}

function Mark({ mark }) {
  return <span className={(mark.id === "gps" ? "athlete-gps-mark " : "") + "is-" + mark.id.split("/")[0]}>
    <Icon name={mark.icon} size={15} />
  </span>;
}

function WeekCell({ date, day, selected, today, month, detail, ready }) {
  const marks = day?.marks || [];
  const label = [athleteCalendarDayLabel(date), today && "today", ...marks.map(m => m.label), ready && !day && "nothing planned"].filter(Boolean).join(", ");
  return <div className={"ap-cell" + (selected ? " ap-selected" : "") + (month && date.slice(0,7) !== month ? " ap-outside" : "")}>
    <button type="button" className={"ac-strip-day" + (selected ? " is-selected" : "") + (today ? " is-today" : "")}
      data-action="athlete-calendar-day" data-date={date} aria-label={label} aria-pressed={selected} aria-current={today ? "date" : undefined}>
      {!month && <small>{athleteCalendarShortWeekday(date)}</small>}
      <b>{Number(date.slice(-2))}</b>
      <span className={"ap-marks ac-strip-dot" + (day ? " is-busy" : "")} aria-hidden="true">
        {marks.slice(0, 3).map(m => <Mark key={m.id} mark={m} />)}
        {marks.length > 3 && <span>+{marks.length - 3}</span>}
      </span>
    </button>
    {!month && day?.cards.slice(0, 3).map(card => {
      const report = standaloneReport(card);
      const mini = <><span><Icon name={symbol(card)} size={15}/>{card.gps && <Icon name="gps" size={14}/>}
        {multiDay(card) ? short(card.from) + " – " + short(card.to) : card.when?.split(" ")[0] || "No time"}</span>
        <b>{title(card)}</b></>;
      return card.cancelled
        ? <div key={card.key} className="ap-mini ap-cancel">{mini}<small>Cancelled</small></div>
        : report ? <button type="button" className="ap-mini" key={card.key} data-action="athlete-calendar-recording"
            data-recording={report.recording} data-date={date} data-gps-index={report.gpsIndex}
            aria-label={title(card) + ", " + report.label + ", " + dateHeading(date)}>
            {mini}{report.label.includes(" · GPS ") && <small>{report.label.split(" · ")[1]}</small>}
          </button>
        : <button type="button" className="ap-mini" key={card.key} aria-pressed={selected && detail === card.key}
            data-action="athlete-calendar-detail" data-key={card.key} data-date={date}>{mini}</button>;
    })}
    {!month && day?.cards.length > 3 && <button type="button" className="ap-mini" data-action="athlete-calendar-day" data-date={date}>+{day.cards.length - 3} more</button>}
  </div>;
}

function Header({ slice, range, days, legend, today }) {
  const month = slice.mode === "month" ? slice.selectedDate.slice(0, 7) : "";
  const period = month ? monthLabel.format(new Date(month + "-01T12:00Z")) : athleteCalendarWeekLabel(range.from);
  const grid = useRef(null), start = useRef(null);
  useLayoutEffect(() => {
    // Stop Chrome starting a horizontal fling that consumes the next tap.
    // React delegates touchmove passively, so scope this to the grid itself.
    const element = grid.current;
    function move(e) {
      if (e.touches.length !== 1) start.current = null;
      if (!start.current || !e.cancelable) return;
      const dx = Math.abs(e.touches[0].clientX - start.current.clientX);
      const dy = Math.abs(e.touches[0].clientY - start.current.clientY);
      if (dx > 8 && dx > 1.7 * dy) e.preventDefault();
    }
    element.addEventListener("touchmove", move, { passive: false });
    return () => element.removeEventListener("touchmove", move);
  }, []);
  function onKeys(e) {
    if (!e.target.matches(".ac-strip-day")) return;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!delta) return;
    const next = addDaysIso(e.target.dataset.date, delta);
    const cell = grid.current.querySelector('.ac-strip-day[data-date="' + next + '"]');
    if (cell) { e.preventDefault(); cell.focus(); }
  }
  function swipe(e) {
    if (!start.current || e.touches.length) { start.current = null; return; }
    const x = e.changedTouches[0].clientX - start.current.clientX;
    const y = e.changedTouches[0].clientY - start.current.clientY;
    start.current = null;
    if (Math.abs(x) > 48 && Math.abs(x) > 1.7 * Math.abs(y))
      grid.current.closest(".athlete-calendar").querySelector(x < 0 ? '[data-delta="1"]' : '[data-delta="-1"]').click();
  }
  return <>
    <div className="ap-switch"><h2><Icon name="calendar" size={21}/> Calendar</h2>
      <div role="group" aria-label="Calendar view">{["week", "month"].map(value =>
        <button type="button" key={value} data-action="athlete-calendar-mode" data-mode={value} aria-pressed={slice.mode === value}>
          {value === "week" ? "Week" : "Month"}
        </button>)}</div>
    </div>
    <div className="ac-head">
      <button type="button" className="plain-button ac-nav-arrow" data-action="athlete-calendar-week" data-delta="-1" aria-label={"Previous " + slice.mode}>‹</button>
      <h3 className="ac-period" aria-live="polite">{period}</h3>
      <button type="button" className="plain-button ac-nav-arrow" data-action="athlete-calendar-week" data-delta="1" aria-label={"Next " + slice.mode}>›</button>
      <button type="button" className="plain-button ac-today" data-action="athlete-calendar-today">Today</button>
    </div>
    <div ref={grid} className={"ac-strip" + (month ? " ap-month" : "")} role="group" aria-label={month ? "Days of the month" : "Days of the week"}
      onKeyDown={onKeys} onTouchStart={e => { start.current = e.touches.length === 1 ? e.touches[0] : null; }}
      onTouchCancel={() => { start.current = null; }} onTouchEnd={swipe}>
      {month && range.weeks[0].map(date => <small key={"day" + date}>{athleteCalendarShortWeekday(date)}</small>)}
      {range.weeks.flat().map(date => <WeekCell key={date} date={date} day={days.get(date)}
        selected={date === slice.selectedDate} today={date === today} month={month} detail={slice.detailKey} ready={slice.status === "ready"} />)}
    </div>
    {!!legend.size && <div className="athlete-day-legend ap-legend" role="group" aria-label="Day indicators">
      {[...legend.values()].map(m => <span key={m.id}><Mark mark={m} />{m.label}</span>)}
    </div>}
  </>;
}

// Only group otherwise indistinguishable, untimed plans for display.
// All actions below keep the individual session id supplied by the API.
function agenda(cards) {
  const rows = [], groups = new Map();
  for (const card of cards) {
    const untimed = card.kind === "planned" && !card.cancelled && !card.when?.includes(":");
    const key = untimed && JSON.stringify([card.when, card.title]);
    if (key && groups.has(key)) groups.get(key).push(card);
    else {
      const group = [card];
      rows.push(group);
      if (key) groups.set(key, group);
    }
  }
  return rows;
}

function ScheduleRow({ group, active, changed }) {
  const c = group[0], multi = multiDay(c);
  const report = standaloneReport(c);
  const time = multi ? short(c.from) : at(c.startTime) || c.when?.split(" ")[0];
  const end = multi ? short(c.to) : at(c.endTime);
  const caption = group.length > 1 ? group.length + " sessions" : [place(c), c.sessions.length ? "My plan" : "",
    c.kind === "planned" ? (c.slot && c.slot !== "Training" ? c.slot : "My plan") : "", c.answer ? "RPE given" : "",
    ...c.buttons.filter(b => b.action.startsWith("rate-") || b.action === "open-test").map(b => b.label)].filter(Boolean).join(" · ");
  const info = <>
    <span className="ap-time">{time || <small>No time</small>}{end && <small>{end}</small>}</span>
    <span className="ap-symbol"><Icon name={symbol(c)} size={19} /></span>
    <span className="ap-text"><strong>{title(c)}</strong>
      {c.cancelled ? <small>Cancelled</small> : <>
        {caption && <small>{caption}</small>}
        {c.gps && <small className="athlete-gps-mark"><Icon name="gps" size={15}/> GPS recorded</small>}
        {report && <span>{report.label}</span>}
        {changed && <span>{changed.time && changed.place ? "Time and place changed" : changed.time ? "Time changed" : "Place changed"}</span>}
      </>}
    </span>{!c.cancelled && <span aria-hidden="true">›</span>}
  </>;
  if (c.cancelled) return <div className="ap-row ap-cancel" data-key={c.key}>{info}</div>;
  return <button type="button" className={"ap-row" + (active ? " ap-active" : "")}
    data-action={report ? "athlete-calendar-card" : "athlete-calendar-detail"} data-key={c.key} data-date={c.date}
    data-ac-action={report?.action} data-recording={report?.recording} data-gps-index={report?.gpsIndex}>{info}</button>;
}

function Detail({ card, changes, number, planOnly }) {
  const c = card;
  const buttons = c.buttons.map(b => planOnly && b.action === "open-training" ? { ...b, label: "View plan" } : b);
  return <article className={"ac-card ac-card-" + c.kind} data-key={c.key}>
    <div className="ac-card-body">
      <div className="ac-card-top"><Icon name={symbol(c)} />{c.word}{number && " · Session " + number}
        {c.gps && <span className="athlete-gps-mark"><Icon name="gps" size={15}/>GPS</span>}
      </div>
      <h3 className="ac-card-title">{title(c)}</h3>
      <div className="ac-card-when">{timing(c)}</div>
      {planOnly && <div className="ap-note">Plan only · No team session scheduled</div>}
      {changes && <div className="ap-note">
        <b>{changes.time && changes.place ? "Time and place changed" : changes.time ? "Time changed" : "Place changed"}</b>
        <div>Previously {[changes.time, changes.place].filter(Boolean).join(" · ")}</div>
      </div>}
      {c.place && <Html html={renderCentralCalendarEventPlaceHtml({ place: c.place, location: null })} />}
      <Html html={sessionsHtml(c)} />
      <Html html={answerHtml(c, weekMondayIso(c.date))} />
      <Html className="ac-card-actions" html={buttons.map(b => buttonHtml(b, c)).join("")} />
      <Html html={eventWeatherPanelHtml(c, { athlete: true })} />
    </div>
  </article>;
}

function Agenda({ slice, days, today }) {
  const date = slice.selectedDate || today;
  const cards = days.get(date)?.cards || [];
  const rows = agenda(cards);
  const canExpand = ([c]) => !c.cancelled && !standaloneReport(c);
  const open = rows.find(group => canExpand(group) && group.some(c => c.key === slice.detailKey));
  const selected = open || rows.find(canExpand);
  const next = [...days.values()].find(d => d.date > date && d.cards.some(c => !c.cancelled));
  const zones = new Set(cards.flatMap(c => c.when && c.timezone ? [c.timezone] : []));
  const area = useRef(null), previous = useRef("");
  useLayoutEffect(() => {
    const key = open?.[0].key;
    const root = area.current;
    const back = root?.querySelector(".ap-back");
    if (key && key !== previous.current && back?.getClientRects().length) back.focus({ preventScroll: true });
    if (!key && previous.current && root?.ownerDocument.activeElement === root.ownerDocument.body)
      [...root.querySelectorAll(".ap-row")].find(b => b.dataset.key === previous.current)?.focus({ preventScroll: true });
    previous.current = key;
  }, [open?.[0].key]);
  const externalOnly = rows.length === 1 && selected?.[0].kind === "external";
  return <section ref={area} className="ac-day" data-ac-day={date} aria-labelledby="ap-selected-date"
    onKeyDown={e => { if (e.key === "Escape" && open && !e.target.closest("[data-event-weather]")) area.current.querySelector(".ap-back")?.click(); }}>
    <div className="ap-caption">
      <h3 className="ap-day-heading" id="ap-selected-date" aria-live="polite">{date === today ? "Today, " + short(date) : dateHeading(date)}</h3>
      {zones.size > 0 && <small>{[...zones].join(" · ")}</small>}
    </div>
    {!cards.length ? <div className="ac-state ac-empty">
      <p>{days.size ? "Nothing scheduled for this day." : slice.mode === "month" ? "Nothing planned this month." : "Nothing planned this week."}</p>
      {next && <button className="plain-button" type="button" data-action="athlete-calendar-day" data-date={next.date}>View {short(next.date)} ›</button>}
    </div> : <div className={"ap-layout" + (open || externalOnly ? " ap-open" : "") + (!selected ? " ap-single" : "")}>
      <div className="ap-list">{rows.map(group => <ScheduleRow key={group[0].key} group={group} active={selected === group}
        changed={slice.changes.get(group[0].eventId)} />)}</div>
      {selected && <div className="ap-details">
        {!externalOnly && <button type="button" className="ap-back" data-action="athlete-calendar-detail" data-date={date}>‹ Back to schedule</button>}
        {selected.map((c, i) => <Detail key={c.key} card={c} changes={slice.changes.get(c.eventId)}
          planOnly={c.kind === "planned" && !c.when && cards.some(r => r.cancelled && r.eventKind === "training") &&
            !cards.some(r => !r.cancelled && r.eventKind === "training")}
          number={selected.length > 1 ? i + 1 : null} />)}
      </div>}
    </div>}
  </section>;
}

export function AthleteCalendar({ slice, questions, today = localDateIso() }) {
  if (athleteGpsRecovery() === "reload") return null;
  const model = calendarModel(slice, questions, today);
  const signIn = <button className="plain-button ac-button" type="button" data-action="athlete-calendar-sign-in">Sign in</button>;
  const retry = <button className="plain-button ac-button" type="button" data-action="athlete-calendar-retry">Try again</button>;
  return <section className="athlete-calendar ap" aria-label="Calendar">
    <Header slice={slice} {...model} today={today} />
    {slice.notice && <div role="status" className={"ac-notice" + (/^Your answer was (saved|changed)/.test(slice.notice) ? " is-saved" : "")}>
      {slice.notice}{slice.signedOut && signIn}</div>}
    {slice.gpsError && !athleteGpsLocked() && <div role="status" className="ac-notice">GPS unavailable for some days. {retry}</div>}
    {slice.status === "error" ? <div className="ac-state" role="alert"><p>{slice.error}</p>{slice.signedOut ? signIn : slice.canRetry && retry}</div>
      : slice.status === "ready" && slice.data ? <Agenda slice={slice} days={model.days} today={today} />
        : <p role="status" className="ac-state">Loading calendar…</p>}
  </section>;
}
