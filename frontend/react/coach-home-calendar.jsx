import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { homeCalendarDays, homeCalendarUrls } from "../coach-home-calendar.js";
import { centralCalendarRange } from "../central-calendar-data.js";
import { addDaysIso, localDateIso, monthLabel } from "../utils.js";

const rangeLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const clock = (item) => {
  if (!item.startedAt) return "";
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: item.timezoneSnapshot || "UTC" }).format(new Date(item.startedAt));
};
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

function Segmented({ options, selected, onSelect, label }) {
  return <div className="home-calendar-segments" role="group" aria-label={label}>{options.map(([key, text]) =>
    <button type="button" key={key} aria-pressed={key === selected} onClick={() => onSelect(key)}>{text}</button>
  )}</div>;
}

function Agenda({ selected, day, mode, dashboard, onPlan, onReports, scope, loading, error, onRetry }) {
  const planned = mode !== "load" ? day.plan : [];
  const measured = mode !== "plan" ? day.load : [];
  const visibleKeys = new Set(planned.map((item) => item.key));
  const separate = measured.filter((item) => !visibleKeys.has(item.planKey));
  const count = planned.length + separate.length;
  const renderLoad = (item) => <div className="home-calendar-lane is-measured" key={item.activityId}>
    <span className="home-calendar-kicker">Recorded · {loadType(item)}</span>
    <strong>{item.name || loadType(item)}</strong>
    <span className="muted">{[clock(item), Number.isFinite(item.participantCount) ? `${item.participantCount} athletes` : null].filter(Boolean).join(" · ")}</span>
    {dashboard && <button className="plain-button" type="button" onClick={() => onReports({ scope, date: selected, activityId: item.activityId })}>Open in dashboard</button>}
  </div>;
  return <section className="coach-home-panel home-calendar-agenda" aria-label="Selected day">
    <header><h3>{dayLabel.format(new Date(`${selected}T12:00:00Z`))}</h3>{!loading && !error && <span className="muted">{count} {count === 1 ? "session" : "sessions"}</span>}</header>
    {loading && <p role="status" className="muted">Loading sessions…</p>}
    {error && <p role="status" className="muted">{error} <button type="button" className="text-action" onClick={onRetry}>Try again</button></p>}
    {!loading && !error && !planned.length && !measured.length && <p className="muted">No sessions for this day.</p>}
    {planned.map((item) => {
      const linked = measured.filter((activity) => activity.planKey === item.key);

      const matchingTeams = scope.requiresPlanTeam ? scope.teamIds.filter((teamId) => item.teamIds?.includes(teamId)) : [];
      const planScope = scope.requiresPlanTeam ? (matchingTeams.length === 1 ? { ...scope, teamIds: matchingTeams } : null) : scope;
      return <article className={linked.length ? "home-calendar-entry is-linked" : "home-calendar-entry"} key={item.key}>
        {linked.length > 0 && <span className="home-calendar-linked">Linked session</span>}
        <div className="home-calendar-lane is-planned">
          <span className="home-calendar-kicker">Planned · {planType(item)}</span>
          <strong>{item.title || planType(item)}</strong>
          {item.startTime && <span className="muted">{item.startTime.slice(0, 5)}</span>}
          {planScope ? <button className="plain-button" type="button" onClick={() => onPlan({ date: selected, key: item.key, scope: planScope })}>View plan</button> : <span className="muted">Choose a team to open the plan.</span>}
        </div>
        {linked.map(renderLoad)}
      </article>;
    })}
    {separate.map((item) => <article key={item.activityId} className="home-calendar-entry">{renderLoad(item)}</article>)}
  </section>;
}

export function CoachHomeCalendar({ identity, workspace, access, clubs, onPlan, onReports }) {
  const today = localDateIso();
  const [selection, setSelection] = useState(() => remembered?.identity === identity ? remembered.selection :
    { selected: today, view: "week", mode: access.load ? "all" : "plan", clubId: "", teamId: workspace.type.startsWith("team") ? workspace.scopeId : "" });
  const { selected, view, clubId, teamId } = selection;
  const mode = access.load ? selection.mode : "plan";

  const { from, to } = centralCalendarRange(view, selected);
  const [answer, setAnswer] = useState(null);
  const [retry, setRetry] = useState(0);
  const token = JSON.stringify([identity, from, to, clubId, teamId, access.load, mode, retry]);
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
    const abort = new AbortController();
    const urls = homeCalendarUrls({ from, to, today, clubId, teamId, includeLinks: access.load && mode === "all" });
    const requests = [api(urls.plan, { signal: abort.signal }), access.load && mode !== "plan" ? api(urls.load, { signal: abort.signal }) : Promise.resolve(null)];
    Promise.allSettled(requests).then(([plan, load]) => {
      if (abort.signal.aborted) return;
      if (plan.status === "fulfilled") setTeams(plan.value.teams || []);
      setAnswer({
        token,
        days: homeCalendarDays(plan.value, load.value),
        error: plan.status === "rejected" ? "Plans could not be loaded." : load.status === "rejected" ? "Recorded sessions could not be loaded." : "",
      });
    });
    return () => abort.abort();
  }, [token, today]);
  const available = teams.filter((team) => !clubId || team.clubId === clubId || workspace.type !== "platform");
  const scope = { clubId, teamId, requiresPlanTeam: workspace.type === "platform" && Boolean(clubId) && !teamId, teamIds: teamId ? [teamId] : clubId ? available.map((team) => team.teamId) : [] };
  const availableClubs = clubs?.length ? clubs : [...new Map(teams.map((team) => [team.clubId, { id: team.clubId, name: team.clubName }])).values()].filter((club) => club.id);
  const hasScopeControl = !workspace.type.startsWith("team");
  const dates = [];
  for (let date = from; date <= to; date = addDaysIso(date, 1)) dates.push(date);
  return <section className="home-calendar" aria-label="Team calendar">
    <header className="home-calendar-header">
      <h2>Team calendar</h2>
      {access.dashboard && <button className="primary-button" type="button" onClick={() => onReports({ scope, date: selected })}>Open dashboard</button>}
    </header>
    <div className="home-calendar-filters">
      {workspace.type === "platform" && <label>Club <select aria-label="Club" value={clubId} onChange={(event) => change({ clubId: event.target.value, teamId: "" })}><option value="">All clubs</option>{availableClubs.map((club) => <option value={club.id} key={club.id}>{club.name}</option>)}</select></label>}
      {hasScopeControl && <label>Team <select aria-label="Team" value={teamId} onChange={(event) => change({ teamId: event.target.value })}><option value="">All teams</option>{available.map((team) => <option value={team.teamId} key={team.teamId}>{!clubId && workspace.type === "platform" ? `${team.name} · ${team.clubName}` : team.name}</option>)}</select></label>}
      {access.load && <Segmented options={[["all", "All"], ["plan", "Training plan"], ["load", "Training load"]]} selected={mode} onSelect={(value) => change({ mode: value })} label="Session visibility" />}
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
            const sessions = current?.days.get(date) || emptyDay;
            const plan = mode !== "load" && sessions.plan.length > 0;
            const load = mode !== "plan" && sessions.load.length > 0;
            return <button type="button" key={date} data-date={date} className={view === "month" && date.slice(0, 7) !== selected.slice(0, 7) ? "is-outside" : ""} aria-pressed={date === selected} aria-current={date === today ? "date" : undefined} aria-label={[dayLabel.format(new Date(`${date}T12:00:00Z`)), plan && "planned sessions", load && "recorded sessions"].filter(Boolean).join(", ")} onClick={() => { if (!moved.current) change({ selected: date }); moved.current = false; }}>
              {dayNumber(date)}<span className="home-calendar-dots" aria-hidden="true">{plan && <i className="is-planned" />}{load && <i className="is-measured" />}</span>
            </button>;
          })}
        </div>
        {access.load && <div className="home-calendar-legend">{mode !== "load" && <span><i className="is-planned" /> Training plan</span>}{mode !== "plan" && <span><i className="is-measured" /> Training load</span>}</div>}
      </section>
      <Agenda selected={selected} scope={scope} day={current?.days.get(selected) || emptyDay} mode={mode} dashboard={access.dashboard} onPlan={onPlan} onReports={onReports} loading={!current} error={current?.error} onRetry={() => setRetry((old) => old + 1)} />
    </div>
  </section>;
}
