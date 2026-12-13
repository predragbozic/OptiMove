import React, { useEffect, useId, useRef, useState } from "react";
import { api } from "../api.js";
import { iconByKey } from "../icon-render.js";
import { COACH_HOME_MENU_ICONS } from "../coach-home.js";
import { calendarTime, localSlot } from "../calendar-clock.js";
import { imageSources } from "../media.js";
import { HOME_CALENDAR_MARKS, homeCalendarDateMarks, homeCalendarDays, homeCalendarPlayers, homeCalendarUrls } from "../coach-home-calendar.js";
import { centralCalendarRange } from "../central-calendar-data.js";
import { addDaysIso, localDateIso, monthLabel, programInitials } from "../utils.js";

const rangeLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const clock = (item) => calendarTime(item.startedAt, item.timezoneSnapshot);
const planType = (plan) => plan.eventKind === "match" ? "Match" : "Training";
const loadType = (activity) => activity.activityTypeKey === "match" ? "Match" : "Training";
const emptyDay = { plan: [], load: [] };
const dayNumber = (iso) => Number(iso.slice(-2));
let remembered = null;

function shiftMonth(iso, delta) {
  const [year, month, day] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + delta, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

function DateMark({ mark, size }) {
  return <svg className={`home-calendar-mark is-${mark.id}`} data-mark={mark.id} aria-hidden="true" width={size} height={size}
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    {iconByKey(mark.icon).paths.map((path) => <path key={path} d={path}/>)}
  </svg>;
}

function Segmented({ options, selected, onSelect, label }) {
  return <div className="home-calendar-segments" role="group" aria-label={label}>{options.map(([key, text]) =>
    <button type="button" key={key} aria-pressed={key === selected} onClick={() => onSelect(key)}>{text}</button>
  )}</div>;
}

function PlayerAvatar({ name, sources }) {
  const [source, setSource] = useState(0);
  return sources[source] ? <img className="coach-home-avatar" src={sources[source]} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setSource(source + 1)} />
    : <span className="coach-home-avatar coach-home-avatar-fallback" aria-hidden="true">{programInitials(name)}</span>;
}

function ActionIcon({ kind }) {
  if (kind === "dashboard") return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: COACH_HOME_MENU_ICONS.load }} />;
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/>
  </svg>;
}

function Agenda({ selected, day, players, athleteImages, mode, dashboard, onPlan, onPlayer, onReports, scope, loading, error, onRetry }) {
  const dayTitle = dayLabel.format(new Date(`${selected}T12:00:00Z`));
  const rows = mode === "players" ? players : day[mode] || [];
  const noun = mode === "players" ? "player" : "session";
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const renderRow = (item) => {
    if (mode === "players") return <button className="home-calendar-player" type="button" key={item.id} onClick={() => onPlayer({ athlete: item, date: selected, players })}>
      <span className="home-calendar-player-identity"><PlayerAvatar key={item.imageUrl || athleteImages?.get(item.id) || item.id}
        name={item.name} sources={imageSources(item.imageUrl || athleteImages?.get(item.id))} /><strong>{item.name}</strong></span><span className="muted">{item.sessions.size} {item.sessions.size === 1 ? "session" : "sessions"}</span>
    </button>;
    if (mode === "load") return <article className="home-calendar-entry" key={item.activityId}>
      <div className="home-calendar-lane is-measured">
        <span className="home-calendar-kicker">Recorded · {loadType(item)}</span>
        <strong>{item.name || loadType(item)}</strong>
        <span className="muted">{[clock(item), Number.isFinite(item.participantCount) ? `${item.participantCount} athletes` : null].filter(Boolean).join(" · ")}</span>
        {dashboard && <button className="plain-button" type="button" onClick={() => onReports({ scope, date: selected, activityId: item.activityId })}><ActionIcon kind="dashboard"/> Open in dashboard</button>}
      </div>
    </article>;
    const matchingTeams = scope.requiresPlanTeam ? scope.teamIds.filter((teamId) => item.teamIds?.includes(teamId)) : [];
    const planScope = scope.requiresPlanTeam ? (matchingTeams.length === 1 ? { ...scope, teamIds: matchingTeams } : null) : scope;
    return <article className="home-calendar-entry" key={item.key}>
      <div className="home-calendar-lane is-planned">
        <span className="home-calendar-kicker">Planned · {planType(item)}</span>
        <strong>{item.title || planType(item)}</strong>
        {item.startTime && <span className="muted">{localSlot(item)}</span>}
        {item.startTime && <span data-home-forecast={item.links?.eventId || item.key} />}
        {planScope ? <button className="plain-button" type="button" onClick={() => onPlan({ date: selected, key: item.key, scope: planScope })}>View plan</button> : <span className="muted">Choose a team to open the plan.</span>}
      </div>
    </article>;
  };
  return <section className="coach-home-panel home-calendar-agenda" aria-label="Selected day">
    <header><h3>{dayTitle}</h3>{!loading && !error && <span className="muted">{rows.length} {noun}{rows.length === 1 ? "" : "s"}</span>}</header>
    {loading && <p role="status" className="muted">Loading {noun}s…</p>}
    {error && <p role="status" className="muted">{error} <button type="button" className="text-action" onClick={onRetry}>Try again</button></p>}
    {!loading && !error && !rows.length && <p className="muted">{mode === "players" ? "No players have a training plan for this day." : "No sessions for this day."}</p>}
    <div id={listId}>{(expanded ? rows : rows.slice(0, 5)).map(renderRow)}</div>
    {rows.length > 5 && <button className="plain-button home-calendar-show-more" type="button"
      aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
      {expanded ? "Show fewer" : `Show all ${rows.length} ${noun}s`}
    </button>}
  </section>;
}

export function CoachHomeCalendar({ identity, workspace, access, clubs, athleteImages, onPlan, onPlayer, onReports, onCreate, onWeatherActivities }) {
  const modes = [
    ...(access.players ? [["players", "Players"]] : []),
    ...(access.plan ? [["plan", "Training plan"]] : []),
    ...(access.load ? [["load", "Training load"]] : []),
  ];
  const today = localDateIso();
  const [selection, setSelection] = useState(() => remembered?.identity === identity ? remembered.selection :
    { selected: today, view: "week", mode: modes[0]?.[0], clubId: "", teamId: workspace.type.startsWith("team") ? workspace.scopeId : "" });
  const { selected, view, clubId, teamId } = selection;
  const mode = modes.some(([key]) => key === selection.mode) ? selection.mode : modes[0]?.[0];

  const { from, to } = centralCalendarRange(view, selected);
  const [answer, setAnswer] = useState(null);
  const [retry, setRetry] = useState(0);
  const homePhotoDay = mode === "players" && workspace.type === "platform" ? selected : null;
  const token = JSON.stringify([identity, homePhotoDay, from, to, clubId, teamId, access.load, access.wellness, mode]);
  const current = answer?.token === token ? answer : null;
  const [teams, setTeams] = useState([]);
  const swipe = useRef(null);
  const moved = useRef(false);
  const change = (value) => setSelection((old) => {
    const updated = { ...old, ...value };
    remembered = { identity, selection: updated };
    return updated;
  });
  const step = (delta) => change({ selected: view === "week" ? addDaysIso(selected, delta * 7) : shiftMonth(selected, delta) });
  useEffect(() => {
    if (!mode) return undefined;
    const abort = new AbortController();
    const urls = homeCalendarUrls({ from, to, today, clubId, teamId, mode, homePhotoDay, wellness: access.wellness });
    const options = { signal: abort.signal };
    const requests = [api(urls.plan, options), access.load ? api(urls.load, options) : null, urls.wellness ? api(urls.wellness, options) : null];
    Promise.allSettled(requests).then(([plan, load, wellness]) => {
      if (abort.signal.aborted) return;
      if (plan.status === "fulfilled") setTeams(plan.value.teams || []);
      setAnswer({
        plan: plan.value, planError: plan.status === "rejected",
        token,
        days: homeCalendarDays(plan.value, load.value),
        wellness: new Set(wellness.value?.homeWellnessDates || []),
        marksError: load.status === "rejected" || wellness.status === "rejected",
        players: mode === "players" ? homeCalendarPlayers(plan.value) : null,
        error: plan.status === "rejected" && mode !== "load" ? (mode === "players" ? "Players could not be loaded." : "Plans could not be loaded.") : mode === "load" && load.status === "rejected" ? "Recorded sessions could not be loaded." : "",
      });
    });
    return () => abort.abort();
  }, [token, today, retry]);
  useEffect(() => {
    if (current) onWeatherActivities?.({ selected, teamId, clubId,
      plan: mode === "plan" ? current.plan : null, error: current.planError });
  }, [current, selected, teamId, clubId, mode, onWeatherActivities]);
  const available = teams.filter((team) => !clubId || team.clubId === clubId || workspace.type !== "platform");
  const scope = { clubId, teamId, requiresPlanTeam: workspace.type === "platform" && Boolean(clubId) && !teamId, teamIds: teamId ? [teamId] : clubId ? available.map((team) => team.teamId) : [] };
  const availableClubs = clubs?.length ? clubs : [...new Map(teams.map((team) => [team.clubId, { id: team.clubId, name: team.clubName }])).values()].filter((club) => club.id);
  const hasScopeControl = !workspace.type.startsWith("team");
  const dates = [];
  for (let date = from; date <= to; date = addDaysIso(date, 1)) dates.push(date);
  const marksByDate = new Map(dates.map((date) => [date, homeCalendarDateMarks(current?.days.get(date) || emptyDay,
    { access, mode, wellness: current?.wellness.has(date) })]));
  const shownMarkIds = new Set([...marksByDate.values()].flatMap((marks) => marks.map(({ id }) => id)));
  const legend = HOME_CALENDAR_MARKS.filter(({ id }) => shownMarkIds.has(id));
  if (!mode) return null;
  return <section className="home-calendar" aria-label="Team calendar">
    <header className="home-calendar-header">
      <h2>Team calendar</h2>
      <div className="home-calendar-header-actions">
        {access.create && mode !== "players" && <button className="plain-button home-calendar-action" type="button" onClick={() => onCreate({ date: selected, scope, teamName: available.find((team) => team.teamId === teamId)?.name })}><ActionIcon kind="calendar"/> New event</button>}
        {access.dashboard && <button className="plain-button home-calendar-action" type="button" onClick={() => onReports({ scope, date: selected })}><ActionIcon kind="dashboard"/> Open dashboard</button>}
      </div>
    </header>
    <div className="home-calendar-filters">
      {workspace.type === "platform" && <label>Club <select aria-label="Club" value={clubId} onChange={(event) => change({ clubId: event.target.value, teamId: "" })}><option value="">All clubs</option>{availableClubs.map((club) => <option value={club.id} key={club.id}>{club.name}</option>)}</select></label>}
      {hasScopeControl && <label>Team <select aria-label="Team" value={teamId} onChange={(event) => change({ teamId: event.target.value })}><option value="">All teams</option>{available.map((team) => <option value={team.teamId} key={team.teamId}>{!clubId && workspace.type === "platform" ? `${team.name} · ${team.clubName}` : team.name}</option>)}</select></label>}
      {modes.length > 1 && <Segmented options={modes} selected={mode} onSelect={(value) => change({ mode: value })} label="Session visibility" />}
    </div>
    <div className="home-calendar-layout">
      <section className="coach-home-panel home-calendar-grid" aria-label="Calendar dates">
        <header>
          <h3>{view === "month" ? monthLabel(selected) : `${rangeLabel.format(new Date(`${from}T12:00:00Z`))} – ${rangeLabel.format(new Date(`${to}T12:00:00Z`))}`}</h3>
          <div className="home-calendar-period-actions">
            <Segmented options={[["week", "Week"], ["month", "Month"]]} selected={view} onSelect={(value) => change({ view: value })} label="Calendar view" />
            <div className="home-calendar-step">
              <button type="button" className="plain-button" aria-label={`Previous ${view}`} onClick={() => step(-1)}>‹</button>
              <button type="button" className="plain-button" aria-label={`Next ${view}`} onClick={() => step(1)}>›</button>
            </div>
          </div>
        </header>
        <div className="home-calendar-dates" onPointerDown={(event) => {
          moved.current = false;
          swipe.current = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
        }} onPointerUp={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start) return;
          const dx = event.clientX - start.x;
          if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(event.clientY - start.y) * 1.5) return;
          moved.current = true;
          step(dx > 0 ? -1 : 1);
        }} onPointerCancel={() => { swipe.current = null; }}>
          {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => <span key={index} className="home-calendar-weekday" aria-hidden="true">{day}</span>)}
          {dates.map((date) => {
            const marks = marksByDate.get(date);
            return <button type="button" key={date} data-date={date} className={view === "month" && date.slice(0, 7) !== selected.slice(0, 7) ? "is-outside" : ""} aria-pressed={date === selected} aria-current={date === today ? "date" : undefined} aria-label={[dayLabel.format(new Date(`${date}T12:00:00Z`)), ...marks.map(({ label }) => label)].join(", ")} onClick={() => { if (!moved.current) change({ selected: date }); moved.current = false; }}>
              {dayNumber(date)}<span className="home-calendar-marks" aria-hidden="true">{marks.map((mark) => <DateMark key={mark.id} mark={mark} size={10} />)}</span>
            </button>;
          })}
        </div>
        {current?.marksError && <p className="home-calendar-mark-status" role="status">Some recorded indicators could not load. <button type="button" className="text-action" onClick={() => setRetry((old) => old + 1)}>Retry indicators</button></p>}
        {legend.length > 0 && <div className="home-calendar-legend" aria-label="Day indicators across all sessions">{legend.map((mark) => <span key={mark.id}><DateMark mark={mark} size={15} />{mark.label}</span>)}</div>}
        {access.load && legend.length > 0 && <p className="home-calendar-mark-status">Icons summarize the day. Open a session for its own data.</p>}
      </section>
      <Agenda key={JSON.stringify([selected, mode, clubId, teamId])} selected={selected} scope={scope} day={current?.days.get(selected) || emptyDay} mode={mode} players={current?.players?.get(selected) || []} athleteImages={athleteImages} dashboard={access.dashboard} onPlan={onPlan} onPlayer={onPlayer} onReports={onReports} loading={!current} error={current?.error} onRetry={() => setRetry((old) => old + 1)} />
    </div>
  </section>;
}
