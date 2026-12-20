import { calendarTime } from "./calendar-clock.js";
import { currentUserWorkspaceContextParts } from "./access.js";
import { viewTrainingLoadSections } from "./view-modules.js";
import { estimateLabelText } from "./activity-estimate.js";
import { state } from "./state.js";
import { trainingLoadFilterQuery } from "./training-load-data.js";
import { viewModuleOpen } from "./view-modules.js";
import { escapeAttr, escapeHtml, formatDate, formatDayMonth, formatWeekday, monthLabel } from "./utils.js";
import { renderIconSvg, renderMetricIconHtml } from "./icon-render.js";
import { renderOpenInCalendarHtml } from "./open-in-calendar.js";
import { buildWeeklyCalendarMonth } from "./weekly-plan.js";
import { formatSrpe } from "./training-load-view.js";
import { canSelectForGroup, bulkLocked, matchesRecordedAttendanceFilter, pickBoxHtml, rosterCounts, renderRecordedAttendanceMode, viewerCanDecide, renderActivityAttendanceCell, renderActivityAttendanceFeedback, renderActivityAttendanceTools, renderActivitySessionType } from "./activity-roster-view.js";
import { pickable, pickerName } from "./metric-picker-visibility.js";
import { renderSessionImportUndoHtml } from "./training-load-import-undo.js";
import { sessionTypeLabelOf } from "./activity-session-type.js";
import { CALCULATED_TEXT, isCalculatedFact } from "./calculated-text.js";

// Training Load Frontend 3A — Activities → activity detail → results table. Deliberately
// its own module, imported by training-load-view.js's own coach root
// (renderTrainingLoadCoachHtml) in place of the old renderTrainingLoadTodayHtml
// — same neutral white/gray visual language as the rest of Training Load
// (see that file's own header), teal reserved for the active selection
// only, never a green block. Not yet the configurable Analysis dashboard —
// this is a fixed Calendar → Activity Detail → Results layout.

function calendarTodayIso() {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function formatWeekRangeLabel(weekStart, weekEnd) {
  return `${formatDate(weekStart)} - ${formatDate(weekEnd)}`;
}

// A short, per-item label for a summarized (month-cell / strip-badge)
// context — never a made-up/heuristic name, always the item's OWN real
// field.
function itemShortLabel(item) {
  if (item.kind === "activity") return item.name || "Activity";
  if (item.kind === "planned") return item.plans ? "Planned training (" + item.plans.length + ")" : item.athleteName || item.sessionName || "Session";
  return item.eventName || "RPE request";
}
function itemTime(item) {
  if (item.kind === "planned") return (item.sessionTime || "").slice(0, 5);
  return calendarTime(item.kind === "activity" ? item.startedAt : item.opensAt, item.timezoneSnapshot);
}
function itemKey(item) {
  return item.kind === "activity" ? `a:${item.activityId}` : item.kind === "planned" ? `p:${item.logicalSessionId}` : `e:${item.externalAssignmentId}`;
}

// ------------------------------------------------------------
// Week strip / month grid nav (item 4).
// ------------------------------------------------------------

function calendarRangeLabel(nav) {
  return nav.monthMode ? monthLabel(nav.monthCursor || nav.weekStart) : formatWeekRangeLabel(nav.weekStart, nav.data ? nav.data.dateTo : nav.weekStart);
}

function renderCalendarNavHeaderHtml(nav) {
  const mode = nav.monthMode ? "month" : "week";
  return `
    <div class="training-load-weekly-nav tl-calendar-nav" data-activity-calendar-navigation>
      <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-calendar-prev" aria-label="${nav.monthMode ? "Previous month" : "Previous week"}">&larr;</button>
      <div class="training-load-weekly-range">
        <strong>${escapeHtml(calendarRangeLabel(nav))}</strong>
        <button type="button" class="plain-button compact-button training-load-weekly-today-button" data-action="training-load-calendar-today">Today</button>
      </div>
      <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-calendar-next" aria-label="${nav.monthMode ? "Next month" : "Next week"}">&rarr;</button>
      <div class="tl-calendar-view-switch" role="group" aria-label="Calendar view">
        ${["week","month"].map(view=>`<button type="button" class="plain-button compact-button" data-action="training-load-calendar-toggle-month" data-calendar-view="${view}" aria-pressed="${view===mode}">${view==="week"?"Week":"Month"}</button>`).join("")}
      </div>
    </div>
  `;
}

function itemHasRpe(item) {
  if (item.plans) return item.plans.some(itemHasRpe);
  if (item.kind === "planned") return item.rated === true || item.actionable === true;
  return item.rpe?.requested > 0;
}

function planStatus(item) {
  if (item.rated) return "RPE received";
  if (item.actionable) return "RPE requested";
  if (item.ownershipUnresolved) return "RPE workspace not assigned";
  if (item.status === "not_tracked") return "Not tracked";
  if (item.status === "tracked_rpe_off") return "Tracked · RPE off";
  if (item.status === "workspace_off") return "Workspace automatic RPE off";
  return "No data yet";
}

function calendarDisplayItems(items, nav) {
  const requests = new Map();
  const display = [];
  const plans = [];
  for (const item of items) {
    if (state.trainingLoad.analysis.pickingActivity) {
      if (item.kind === "activity") display.push(item);
      continue;
    }
    if (nav.rpeOnly && !itemHasRpe(item)) continue;
    if (item.kind === "planned") plans.push(item);
    else if (item.kind === "external" && item.scheduleId) {
      let group = requests.get(item.scheduleId);
      if (!group) {
        group = { ...item, requests: [] };
        requests.set(item.scheduleId, group);
        display.push(group);
      }
      group.requests.push(item);
    } else display.push(item);
  }
  if (plans.length) display.push({ kind: "planned", logicalSessionId: "day", plans });
  return display;
}

function dayTotals(items) {
  const activities = items.filter(item => item.kind === "activity").length;
  const plans = items.find(item => item.plans)?.plans.length || 0;
  const schedules = items.filter(item => item.kind === "external").length;
  return { activities, plans, schedules };
}

function dayCounts(items) {
  const { activities, plans, schedules } = dayTotals(items);
  return [activities && activities + (activities === 1 ? " activity" : " activities"),
    plans && plans + " planned", schedules && schedules + (schedules === 1 ? " RPE schedule" : " RPE schedules")]
    .filter(Boolean).join(" · ");
}

function compactDayCounts(items) {
  if (!items.length) return "";
  const { activities, plans, schedules } = dayTotals(items);
  return `<span class="tl-compact-counts" aria-hidden="true">
    ${activities ? `<span class="tl-month-count tl-month-count--activity">A ${activities}</span>` : ""}
    ${plans ? `<span class="tl-month-count tl-month-count--planned">P ${plans}</span>` : ""}
    ${schedules ? `<span class="tl-month-count tl-month-count--external">R ${schedules}</span>` : ""}
  </span>`;
}

function renderPlannedTraining(plans) {
  const requested = plans.filter(itemHasRpe).length;
  const received = plans.filter(item => item.rated).length;
  const summary = requested ? `RPE ${received}/${requested} answered` : "No RPE requests";
  return `<details class="tl-planned-day">
    <summary><strong>Planned training (${plans.length})</strong><span>${summary}</span></summary>
    <div class="tl-agenda-list">${plans.map(item => renderAgendaCardHtml(item)).join("")}</div>
  </details>`;
}

function gpsMarkHtml() {
  return '<span class="tl-rpe-day-mark" role="img" aria-label="GPS data recorded" title="GPS data recorded">◎</span>';
}

function rpeMarkHtml() {
  return `<span class="tl-rpe-day-mark" role="img" aria-label="RPE requested" title="RPE requested">${renderIconSvg("gauge", { size: 13 })}</span>`;
}

function renderCalendarStripHtml(nav) {
  const todayIso = calendarTodayIso();
  const days = nav.data ? nav.data.days : [];
  return `
    <div class="training-load-weekly-strip tl-activity-week" role="tablist" aria-label="Select a day">
      ${days.map((day) => {
        const isSelected = day.date === nav.selectedDate;
        const isToday = day.date === todayIso;
        const dayNumber = Number(day.date.slice(8, 10));
        const items = calendarDisplayItems(day.items, nav);
        const count = items.length;
        const first = items[0];
        const icon = first?.kind === "activity"
          ? ({ match: "trophy", training_session: "run", recovery_session: "bed", testing_session: "clipboard" }[first.activityTypeKey] || "activity")
          : first?.kind === "planned" ? "barbell" : "gauge";
        return `
          <button type="button" class="training-load-weekly-day ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" role="tab" aria-selected="${isSelected ? "true" : "false"}" data-action="training-load-calendar-select-day" data-date="${escapeAttr(day.date)}" aria-label="${escapeAttr(formatWeekday(day.date))} ${dayNumber}${count ? `, ${dayCounts(items)}, ${escapeAttr(itemShortLabel(first))}` : ""}">
            <span class="training-load-weekly-day-name">${escapeHtml(formatWeekday(day.date))}</span>
            <span class="training-load-weekly-day-number">${dayNumber}${items.some(itemHasRpe) ? rpeMarkHtml() : ""}${items.some((item) => item.hasGps) ? gpsMarkHtml() : ""}</span>
            ${first ? `<span class="tl-activity-week-preview" title="${escapeAttr(itemShortLabel(first))}">${renderIconSvg(icon, { size: 14 })}<span>${escapeHtml(itemShortLabel(first))}</span></span>` : ""}
            ${items.some(item => item.plans || item.kind === "external") ? `<span class="tl-day-counts">${dayCounts(items)}</span>` : count > 1 ? `<span class="training-load-weekly-day-count" aria-hidden="true">+${count - 1}</span>` : ""}
            ${compactDayCounts(items)}
          </button>
        `;
      }).join("")}
    </div>
  `;
}

// Month grid (item 4) — reuses buildWeeklyCalendarMonth's own pure date-
// math (the SAME local-date grid logic the Weekly plan's own month picker
// already relies on, never re-implemented here) with a dayMap built from
// the calendar's own already-loaded items, not a separate fetch per cell.
function renderCalendarMonthGridHtml(nav) {
  const dayMap = new Map();
  if (nav.monthData) {
    for (const day of nav.monthData.days) {
      const items = calendarDisplayItems(day.items, nav);
      dayMap.set(day.date, { itemCount: items.length, hasItems: items.length > 0, items });
    }
  }
  const monthCursor = nav.monthCursor || nav.weekStart;
  const month = buildWeeklyCalendarMonth(monthCursor, dayMap);
  const todayIso = calendarTodayIso();
  return `
    <div class="tl-calendar-month-grid" role="tablist" aria-label="Select a day">
      <div class="tl-calendar-month-weekday-row" aria-hidden="true">
        ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<span>${d}</span>`).join("")}
      </div>
      <div class="tl-calendar-month-days">
        ${month.days.map((day) => {
          const isSelected = day.date === nav.selectedDate;
          const isToday = day.date === todayIso;
          const meta = dayMap.get(day.date);
          const items = meta?.items || [];
          const visible = items.slice(0, 2);
          const extra = items.length - visible.length;
          return `
            <button type="button" class="tl-calendar-month-day ${day.isOutside ? "is-outside" : ""} ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" role="tab" aria-selected="${isSelected ? "true" : "false"}" data-action="training-load-calendar-select-day" data-date="${escapeAttr(day.date)}" aria-label="${escapeAttr(formatWeekday(day.date))} ${day.dayNumber}${items.length ? `, ${dayCounts(items)}` : ""}">
              <span class="tl-calendar-month-day-number">${day.dayNumber}${items.some(itemHasRpe) ? rpeMarkHtml() : ""}${items.some((item) => item.hasGps) ? gpsMarkHtml() : ""}</span>
              <span class="tl-calendar-month-day-badges">
                ${visible.map((item) => `<span class="tl-calendar-month-badge tl-calendar-month-badge-${item.kind}">${escapeHtml(itemShortLabel(item))}</span>`).join("")}
                ${extra > 0 ? `<span class="tl-calendar-month-badge-more">+${extra}</span>` : ""}
              </span>
              ${compactDayCounts(items)}
            </button>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

// ------------------------------------------------------------
// Context bar (item 6) — "9 Sep 2026 › Morning Training › Whole session".
// Always canonical ids, never a name, for the underlying selection state —
// the breadcrumb TEXT is the only place a name is shown.
// ------------------------------------------------------------

function renderContextBarHtml(nav, selectedActivity) {
  const parts = [`<span class="tl-context-part">${escapeHtml(formatDate(nav.selectedDate))}</span>`];
  if (selectedActivity) {
    parts.push(`<span class="tl-context-sep">&rsaquo;</span>`);
    parts.push(`<span class="tl-context-part">${escapeHtml(selectedActivity.name && !/^GPEXE\b/i.test(selectedActivity.name) ? selectedActivity.name : sessionTypeLabelOf(selectedActivity.activityTypeKey) || "Activity")}</span>`);
    const component = nav.selectedComponentId ? findComponentById(state.trainingLoad.calendar.activityDetail.data, nav.selectedComponentId) : null;
    parts.push(`<span class="tl-context-sep">&rsaquo;</span>`);
    parts.push(`<span class="tl-context-part">${component ? escapeHtml(component.name) : "Whole session"}</span>`);
  }
  // Phase F: "Analyze this activity" is an intra-space hand-off - Activities
  // and Dashboards are two sub-views of the same Data & Analysis space now,
  // so it is available whenever an activity's own detail (components
  // included) has actually loaded, no longer only while Dashboards' own
  // "Choose activity" picking mode (state.trainingLoad.analysis.
  // pickingActivity) is in progress. Picking mode still works exactly as
  // before (its banner/Cancel stay), it just isn't a precondition anymore.
  // The hand-off transfers ONLY the runtime activity/component filter
  // (training-load-analysis-open-in-analysis in training-load-actions.js) -
  // never a dashboard's persisted default_filter.
  const canOpenInAnalysis = !state.trainingLoad.analysis.pickingActivity && (!viewModuleOpen("load_team") || viewModuleOpen("dashboards")) && nav.selectedActivityId
    && nav.activityDetail.data
    && nav.activityDetail.activityId === nav.selectedActivityId;
  if (state.trainingLoad.analysis.pickingActivity) return `<div class="tl-context-bar"><div class="tl-context-breadcrumb">${parts.join("")}</div></div>`;
  const label = sessionTypeLabelOf(selectedActivity.activityTypeKey) || "Activity";
  const name = selectedActivity.name && !/^GPEXE\b/i.test(selectedActivity.name) ? selectedActivity.name : label;
  const canEdit = nav.roster?.applicable && nav.roster.activityId === nav.selectedActivityId
    && Boolean(nav.roster.data?.viewer?.basis) && !nav.roster.writeLock;
  return `
    <section class="tl-activity-hero" aria-label="Current activity">
      <div class="tl-activity-hero-top">
        <span class="tl-activity-kicker">Activities · Session</span>
        <button type="button" class="plain-button tl-activity-switch-primary" data-action="training-load-calendar-switch-open">${renderIconSvg("calendar", { size: 17 })} Change activity</button>
      </div>
      <div class="tl-activity-hero-name"><h3>${escapeHtml(name)}</h3>${name !== label ? `<span>${escapeHtml(label)}</span>` : ""}</div>
      <p class="muted">${escapeHtml([formatDate(nav.selectedDate), itemTime(selectedActivity)].filter(Boolean).join(" · "))}</p>
      <div class="tl-activity-hero-actions">
        ${canOpenInAnalysis ? `<button type="button" class="plain-button compact-button tl-analysis-primary" data-action="training-load-analysis-open-in-analysis">Show in reports</button>` : ""}
        ${canEdit ? `<button type="button" class="plain-button compact-button" data-action="training-load-calendar-edit-activity"
          aria-expanded="${nav.editActivityOpen}" aria-controls="tl-activity-editor">${nav.editActivityOpen ? "Close activity settings" : "Edit activity"}</button>` : ""}
        <button type="button" class="plain-button compact-button" data-action="training-load-calendar-clear-activity">‹ All activities that day</button>
      </div>
    </section>`;
}

function findComponentById(detail, componentId) {
  if (!detail) return null;
  return (detail.components || []).find((c) => c.id === componentId) || null;
}

// ------------------------------------------------------------
// Agenda (item 5) — cards for the selected day, sorted by time. Only
// facts we actually know; "No data yet" only for a TRACKED session with
// nothing yet — never a fabricated "GPS missing" without an explicit
// expectation configured.
// ------------------------------------------------------------

function renderAgendaCardHtml(item) {
  if (item.plans) return renderPlannedTraining(item.plans);
  const time = itemTime(item);
  if (item.kind === "activity") {
    const badges = [];
    if (item.hasGps) badges.push('<span class="tl-agenda-badge">GPS</span>');
    if (item.attendance?.needsState > 0) badges.push(`<span class="tl-agenda-badge tl-agenda-badge-warn">Check attendance · ${Number(item.attendance.needsState)}</span>`);
    if (item.rpe) badges.push(`<span class="tl-agenda-badge">RPE ${item.rpe.rated}/${item.rpe.requested}</span>`);
    if (item.metrics) badges.push(`<span class="tl-agenda-badge">Metrics ${item.metrics.withData}/${item.metrics.total}</span>`);
    if (item.conflictCount > 0) badges.push(`<span class="tl-agenda-badge tl-agenda-badge-warn">${item.conflictCount} conflict${item.conflictCount === 1 ? "" : "s"}</span>`);
    if (item.openSuggestionCount > 0) badges.push(`<span class="tl-agenda-badge tl-agenda-badge-warn">${item.openSuggestionCount} to review</span>`);
    if (!badges.length) badges.push(`<span class="tl-agenda-badge tl-agenda-badge-muted">No data yet</span>`);
    const countsOnly = viewModuleOpen("load_team") && !(viewModuleOpen("load_athlete") && viewModuleOpen("athletes"));
    const a = state.trainingLoad.analysis;
    const selected = a.pickingActivity && a.activityCandidateId === item.activityId;
    const type = sessionTypeLabelOf(item.activityTypeKey);
    const name = item.name && !/^GPEXE\b/i.test(item.name) ? item.name : type || "Activity";
    const openingTag = countsOnly ? '<div class="tl-agenda-card tl-agenda-card-static">'
      : `<button type="button" class="tl-agenda-card" data-action="training-load-calendar-select-activity" data-activity-id="${escapeAttr(item.activityId)}"${a.pickingActivity ? ` aria-pressed="${selected}"` : ""}>`;
    return `
      ${openingTag}
        <span class="tl-agenda-time">${escapeHtml(time)}</span>
        <span class="tl-agenda-main">
          <span class="tl-agenda-name">${escapeHtml(name)}${item.lifecycleState === "provisional" ? ` <span class="tl-agenda-provisional-tag">Needs review</span>` : ""}</span>
          <span class="tl-agenda-subtitle">${type ? `<span class="tl-agenda-type ${item.activityTypeKey === "match" ? "is-match" : ""}">${escapeHtml(type)}</span>` : ""}${item.participantCount} athlete${item.participantCount === 1 ? "" : "s"}</span>
        </span>
        <span class="tl-agenda-badges">${badges.join("")}</span>
      ${countsOnly ? "</div>" : "</button>"}
    `;
  }
  if (item.kind === "external" && item.requests) {
    const actionable = !state.trainingLoad.analysis.pickingActivity && viewTrainingLoadSections() === null;
    const asked = item.rpe?.requested || 0;
    const rated = item.rpe?.rated || 0;
    const tag = actionable ? "button" : "div";
    return `<${tag} class="tl-agenda-card${actionable ? "" : " tl-agenda-card-static"}" ${actionable ? `type="button" data-action="training-load-open-external-schedule" data-from-activities="true" data-schedule-id="${escapeAttr(item.scheduleId)}"` : ""}>
      <span class="tl-agenda-time">${escapeHtml(time)}</span>
      <span class="tl-agenda-main"><span class="tl-agenda-name">${escapeHtml(itemShortLabel(item))}</span><span class="tl-agenda-subtitle">${asked ? "RPE request" : "RPE schedule"}${item.scheduleStatus !== "active" ? ` · ${escapeHtml(item.scheduleStatus)}` : ""}</span></span>
      <span class="tl-agenda-badges"><span class="tl-agenda-badge">${asked ? `${Number(rated)}/${Number(asked)} answered` : "No RPE requests"}</span></span>
    </${tag}>`;
  }
  if (item.kind === "planned") {
    return `
      <div class="tl-agenda-card tl-agenda-card-static">
        <span class="tl-agenda-time">${escapeHtml(time)}</span>
        <span class="tl-agenda-main">
          <span class="tl-agenda-name">${escapeHtml(item.athleteName)}</span>
          <span class="tl-agenda-subtitle">${escapeHtml(item.sessionName || "Training session")}</span>
        </span>
        <span class="tl-agenda-badges"><span class="tl-agenda-badge tl-agenda-badge-muted">${planStatus(item)}</span></span>
      </div>
    `;
  }
  return `
    <div class="tl-agenda-card tl-agenda-card-static">
      <span class="tl-agenda-time">${escapeHtml(time)}</span>
      <span class="tl-agenda-main">
        <span class="tl-agenda-name">${escapeHtml(item.athleteName)}</span>
        <span class="tl-agenda-subtitle">${escapeHtml(item.eventName || "Outside plan")}${item.scheduleStatus !== "active" ? ` &middot; ${escapeHtml(item.scheduleStatus)}` : ""}</span>
      </span>
      <span class="tl-agenda-badges"><span class="tl-agenda-badge tl-agenda-badge-muted">No data yet</span></span>
    </div>
  `;
}

// ------------------------------------------------------------
// Day summary (item 9) — no activity selected. Lists each activity's OWN
// separate summary; never sums metrics across activities/sources that
// aren't safe to sum (no ad-hoc daily aggregate in this phase — see this
// function's own header in the backend route).
// ------------------------------------------------------------

function renderDaySummaryHtml(nav) {
  const bucket = nav.data ? nav.data.days.find((d) => d.date === nav.selectedDate) : null;
  const items = calendarDisplayItems(bucket?.items || [], nav).filter(item => !state.trainingLoad.analysis.pickingActivity || item.kind === "activity");
  if (!items.length) return `<p class="muted training-load-empty">No matching activities on this day.</p>`;
  return `
    <p class="tl-day-breakdown">${dayCounts(items)}</p>
    <div class="tl-agenda-list">
      ${items.map((item) => `<div key="${escapeAttr(itemKey(item))}">${renderAgendaCardHtml(item)}</div>`).join("")}
    </div>
  `;
}

// ------------------------------------------------------------
// Activity Detail (item 7) — Overview / Athletes / Components / Sources.
// Derived entirely from the canonical read contract
// (GET /api/training-activity/:activityId) — never re-derived by name.
// ------------------------------------------------------------

function activityFactsByKind(detail) {
  const byKind = { rpe: [], metric_value: [], component_performance: [], metric_event_link: [], component_metric_segment_link: [] };
  for (const f of detail.facts) (byKind[f.factKind] || (byKind[f.factKind] = [])).push(f);
  return byKind;
}

function renderOverviewTabHtml(nav, activitySummary, detail) {
  const facts = activityFactsByKind(detail);
  const athleteIds = new Set();
  for (const f of facts.rpe) if (f.athleteId) athleteIds.add(f.athleteId);
  for (const f of facts.metric_value) if (f.athleteId) athleteIds.add(f.athleteId);
  for (const f of facts.component_performance) if (f.athleteId) athleteIds.add(f.athleteId);
  const originLabel = activitySummary.origin === "planned_session" ? "Planned session"
    : activitySummary.origin === "external_assignment" ? "External / outside plan"
    : activitySummary.origin === "manual" ? "Manual entry"
    : "Source import";
  const stateLabel = activitySummary.lifecycleState === "confirmed" ? "Confirmed"
    : activitySummary.lifecycleState === "provisional" ? "Needs review" : activitySummary.lifecycleState;
  return `
    <div class="tl-activity-overview">
      <div class="tl-overview-grid">
        <div class="tl-overview-tile"><span class="tl-overview-label">Type</span><span class="tl-overview-value">${escapeHtml((activitySummary.activityTypeKey || "-").replace(/_/g, " "))}</span></div>
        <div class="tl-overview-tile"><span class="tl-overview-label">Date &amp; time</span><span class="tl-overview-value">${escapeHtml(formatDate(activitySummary.occurredLocalDate))}${activitySummary.startedAt ? ` &middot; ${escapeHtml(calendarTime(activitySummary.startedAt, activitySummary.timezoneSnapshot))}` : ""}</span></div>
        <div class="tl-overview-tile"><span class="tl-overview-label">Athletes</span><span class="tl-overview-value">${activitySummary.participantCount}</span></div>
        <div class="tl-overview-tile"><span class="tl-overview-label">Origin</span><span class="tl-overview-value">${escapeHtml(originLabel)}</span></div>
        <div class="tl-overview-tile"><span class="tl-overview-label">Status</span><span class="tl-overview-value tl-status-${activitySummary.lifecycleState}">${escapeHtml(stateLabel)}</span></div>
        <div class="tl-overview-tile"><span class="tl-overview-label">RPE coverage</span><span class="tl-overview-value">${activitySummary.rpe ? `${activitySummary.rpe.rated}/${activitySummary.rpe.requested}` : "Not requested"}</span></div>
        <div class="tl-overview-tile"><span class="tl-overview-label">Metric coverage</span><span class="tl-overview-value">${activitySummary.metrics ? `${activitySummary.metrics.withData}/${activitySummary.metrics.total}` : "No metrics linked"}</span></div>
      </div>
      ${activitySummary.openSuggestionCount > 0 ? `<p class="tl-overview-suggestion-note">${activitySummary.openSuggestionCount} candidate match${activitySummary.openSuggestionCount === 1 ? "" : "es"} still need${activitySummary.openSuggestionCount === 1 ? "s" : ""} review.</p>` : ""}
    </div>
  `;
}

function renderAthletesTabHtml(detail, athleteNamesById) {
  const ids = new Set();
  for (const f of detail.facts) if (f.athleteId) ids.add(f.athleteId);
  if (!ids.size) return `<p class="muted training-load-empty">No athletes linked yet.</p>`;
  return `
    <div class="tl-athletes-list">
      ${[...ids].map((id) => `
        <button type="button" class="tl-athlete-row" data-action="training-load-calendar-select-athlete" data-athlete-id="${escapeAttr(id)}">
          <span>${escapeHtml(athleteNamesById.get(id) || "Athlete")}</span>
          <span class="muted">View details</span>
        </button>
      `).join("")}
    </div>
  `;
}

function buildComponentTree(detail) {
  // The activity's own component hierarchy (name/order/duration) comes
  // straight from `detail.components` (training.activity_components,
  // fetched regardless of performance/link facts — see the backend
  // comment in trainingActivityResults.js). Performance/segment-link facts
  // only annotate an existing component; they never invent one.
  const linkedIds = new Set(detail.facts.filter((f) => f.factKind === "component_metric_segment_link").map((f) => f.detail.componentId));
  return (detail.components || []).map((c) => ({ ...c, linked: linkedIds.has(c.id) }));
}

function renderComponentsTabHtml(nav, detail) {
  const components = buildComponentTree(detail);
  return `
    <div class="tl-components-list">
      <button type="button" class="tl-component-row ${!nav.selectedComponentId ? "is-selected" : ""}" data-action="training-load-calendar-select-component" data-component-id="">
        <span>Whole session</span>
      </button>
      ${components.map((c) => {
        const durationSeconds = c.actualDurationSeconds ?? c.plannedDurationSeconds;
        const durationLabel = durationSeconds ? `${Math.round(durationSeconds / 60)} min` : null;
        return `
        <button type="button" class="tl-component-row ${nav.selectedComponentId === c.id ? "is-selected" : ""}" data-action="training-load-calendar-select-component" data-component-id="${escapeAttr(c.id)}">
          <span>${escapeHtml(c.name || "Component")}</span>
          <span class="muted">${[c.componentTypeKey ? escapeHtml(c.componentTypeKey.replace(/_/g, " ")) : "", durationLabel].filter(Boolean).join(" &middot; ")}</span>
        </button>
      `;
      }).join("")}
      ${!components.length ? `<p class="muted training-load-empty">No components recorded for this activity.</p>` : ""}
    </div>
  `;
}

function renderSourcesTabHtml(detail) {
  const values = detail.facts.filter((f) => f.factKind === "metric_value");
  const rpeFacts = detail.facts.filter((f) => f.factKind === "rpe");
  if (!values.length && !rpeFacts.length) return `<p class="muted training-load-empty">No source data recorded yet.</p>`;
  return `
    <div class="tl-sources-list">
      ${rpeFacts.map((f) => `
        <div class="tl-source-row">
          <span class="tl-source-kind tl-source-kind-rpe">RPE</span>
          <span class="tl-source-detail">${escapeHtml(f.detail.source || "planned")}</span>
        </div>
      `).join("")}
      ${values.map((f) => `
        <div class="tl-source-row">
          <span class="tl-source-kind tl-source-kind-${escapeAttr(f.detail.entryMethod || "manual")}">${escapeHtml((f.detail.entryMethod || "manual").replace(/_/g, " "))}</span>
          <span class="tl-source-detail">${f.detail.entryMethod === "estimate" ? escapeHtml(estimateLabelText(f.estimate)) : f.detail.isDerived ? "Derived" : f.detail.sourceIdentityId ? "Imported" : "Direct"}${f.detail.aggregationRole && f.detail.aggregationRole !== "standalone" ? ` &middot; ${escapeHtml(f.detail.aggregationRole.replace(/_/g, " "))}` : ""}</span>
        </div>
      `).join("")}
    </div>
  `;
}

// Results table (item 8) — desktop/tablet: rows = athletes, columns =
// RPE/sRPE/duration + picked metrics; sticky athlete column; conflict
// never silently collapsed to one value.
// ------------------------------------------------------------

function rpeFeedbackKey({ sessionFeedbackId, rpe, durationMinutes, srpe }) {
  return sessionFeedbackId ?? JSON.stringify([rpe, durationMinutes, srpe]);
}

function collectResultsRows(detail, nav) {
  const facts = detail.facts.filter((f) => {
    if (nav.selectedComponentId) {
      if (f.factKind === "metric_value") return f.detail.segmentId && findSegmentComponent(detail, f.detail.segmentId) === nav.selectedComponentId;
      return false; // RPE/component-performance facts are session-level or a different shape — component view shows metrics only
    }
    // Whole session: session-level values only. A value with a segmentId
    // belongs to one part of the session (a GPEXE drill, say) and is shown
    // when that part is selected. Mixing the parts in here put a session
    // total and its own drill values in one cell, which read as "N values"
    // in conflict when nothing conflicted; they are never summed either.
    if (f.factKind === "metric_value") return !f.detail.segmentId;
    return f.factKind === "rpe";
  });

  const byAthlete = new Map();
  for (const f of facts) {
    const id = f.athleteId;
    if (!id) continue;
    if (!byAthlete.has(id)) byAthlete.set(id, { athleteId: id, rpe: null, srpe: null, duration: null, metrics: new Map() });
    const row = byAthlete.get(id);
    if (f.factKind === "rpe") {
      const key = rpeFeedbackKey(f.detail);
      if (row.feedbackKey != null && row.feedbackKey !== key) row.rpeConflict = true;
      row.feedbackKey = key;
      row.rpe = row.rpeConflict ? null : f.detail.rpe;
      row.srpe = row.rpeConflict ? null : f.detail.srpe;
      row.duration = row.rpeConflict ? null : f.detail.durationMinutes;
    } else if (f.factKind === "metric_value") {
      const key = f.detail.metricDefinitionId;
      if (!row.metrics.has(key)) row.metrics.set(key, []);
      // 6b-C1: an estimate keeps its label beside its value (rule 10).
      row.metrics.get(key).push(f.estimate ? { ...f.detail, estimate: f.estimate } : f.detail);
    }
  }
  return byAthlete;
}
// segment -> component, built once per loaded activity detail. Every value is
// resolved through it, so scanning all facts per value (quadratic in the
// number of facts) never happens on a render.
const segmentComponentMaps = new WeakMap();
function findSegmentComponent(detail, segmentId) {
  let map = segmentComponentMaps.get(detail);
  if (!map) {
    map = new Map();
    for (const f of detail.facts) {
      if (f.factKind === "component_metric_segment_link" && !map.has(f.detail.metricEventSegmentId)) {
        map.set(f.detail.metricEventSegmentId, f.detail.componentId);
      }
    }
    segmentComponentMaps.set(detail, map);
  }
  return map.get(segmentId) ?? null;
}

// 7h-V (C127): the variables a result can be named by. The picker's catalog
// first; then, for an id the catalog lacks, this activity's own
// `variableNamesById` - the name and unit of the team's club variables that
// the server gives the team's coach for the results of this activity only.
// Never written into the catalog list (metricPicker.definitions), so no other
// activity, picker or dashboard ever sees it.
function resultDefinitionList(definitions, detail) {
  const list = [...(definitions || [])];
  const known = new Set(list.map((d) => d.id));
  const names = detail?.variableNamesById;
  if (names && typeof names === "object") {
    for (const [id, v] of Object.entries(names)) {
      if (known.has(id) || !v || typeof v.label !== "string" || !v.label) continue;
      list.push({
        id,
        label: v.label,
        shortLabel: typeof v.shortLabel === "string" && v.shortLabel ? v.shortLabel : null,
        unit: typeof v.unit === "string" ? v.unit : "",
        iconUrl: null,
        domainLabel: null,
      });
      known.add(id);
    }
  }
  return list;
}

function metricColumnsFromRows(rows, definitions) {
  const ids = new Set();
  for (const row of rows.values()) for (const id of row.metrics.keys()) ids.add(id);
  const known = definitions ? new Map(definitions.map((d) => [d.id, d])) : new Map();
  return [...ids].map((id) => known.get(id) || { id, label: "Metric", unit: "" });
}

function pickedMetricColumns(nav, rows, definitions) {
  const all = metricColumnsFromRows(rows, definitions);
  if (nav.metricPicker.selectedIds === null) {
    // Smart default (item 8): every available activity metric when there
    // are only a few; otherwise the picker starts empty and the coach
    // narrows explicitly — never a hardcoded provider-specific name.
    return all.length <= 4 ? all : [];
  }
  const selected = new Set(nav.metricPicker.selectedIds);
  return all.filter((c) => selected.has(c.id));
}

function formatMetricCell(values, { calculated = false } = {}) {
  // J21: an empty cell of a calculated variable says why (the Rukovodilac's condition: never an unexplained blank).
  if (calculated && (!values || !values.length)) return `<span class="tl-cell-empty" aria-label="${escapeAttr(CALCULATED_TEXT.emptyCell)}" title="${escapeAttr(CALCULATED_TEXT.emptyCell)}">&ndash;</span>`;
  if (!values || !values.length) return `<span class="tl-cell-empty" aria-label="No data">&ndash;</span>`;
  const shown = values[0];
  const value = shown.valueNumeric ?? (shown.valueBoolean != null ? (shown.valueBoolean ? "Yes" : "No") : shown.valueText);
  if (value === null || value === undefined) return `<span class="tl-cell-empty" aria-label="No data">&ndash;</span>`;
  const conflict = values.length > 1;
  const formatted = typeof value === "number" ? (Number.isInteger(value) ? String(value) : value.toFixed(1)) : String(value);
  const est = shown.entryMethod === "estimate";
  if (!conflict) return `<span class="tl-cell-value${est ? " is-estimate" : ""}"${est ? ` title="${escapeAttr(estimateLabelText(shown.estimate))}"` : ""}>${escapeHtml(formatted)}${shown.unitAtCapture ? ` <span class="tl-cell-unit">${escapeHtml(shown.unitAtCapture)}</span>` : ""}${est ? ` <small class="tl-roster-est">est.</small>` : ""}</span>`;
  return `
    <button type="button" class="tl-cell-conflict" data-action="training-load-calendar-view-conflict" data-values='${escapeAttr(JSON.stringify(values))}'>
      <span class="tl-conflict-dot" aria-hidden="true"></span>${values.length} values
    </button>
  `;
}

function sortRows(rowsArray, sort, athleteNamesById) {
  const dir = sort.direction === "desc" ? -1 : 1;
  return [...rowsArray].sort((a, b) => {
    if (sort.column === "athlete") return dir * (athleteNamesById.get(a.athleteId) || "").localeCompare(athleteNamesById.get(b.athleteId) || "");
    if (sort.column === "rpe") return dir * ((a.rpe ?? -1) - (b.rpe ?? -1));
    if (sort.column === "srpe") return dir * ((a.srpe ?? -1) - (b.srpe ?? -1));
    if (sort.column === "duration") return dir * ((a.duration ?? -1) - (b.duration ?? -1));
    const av = a.metrics.get(sort.column)?.[0]?.valueNumeric ?? -Infinity;
    const bv = b.metrics.get(sort.column)?.[0]?.valueNumeric ?? -Infinity;
    return dir * (av - bv);
  });
}

function sortIndicator(nav, column) {
  if (nav.resultsSort.column !== column) return "";
  return nav.resultsSort.direction === "asc" ? " &uarr;" : " &darr;";
}

// Parts of the session that carry their own values, in component order —
// only components some metric value actually points at.
function componentsWithValues(detail) {
  const ids = new Set();
  for (const f of detail.facts) {
    if (f.factKind !== "metric_value" || !f.detail.segmentId) continue;
    const componentId = findSegmentComponent(detail, f.detail.segmentId);
    if (componentId) ids.add(componentId);
  }
  return (detail.components || []).filter((c) => ids.has(c.id)).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

function renderPartValuesHintHtml(nav, detail) {
  if (nav.selectedComponentId) return "";
  const parts = componentsWithValues(detail);
  if (!parts.length) return "";
  return `
    <p class="muted tl-results-parts-hint">
      ${parts.length === 1 ? "1 part of this session has its own values" : `${parts.length} parts of this session have their own values`} (${escapeHtml(parts.map((c) => c.name || "Component").join(", "))}). Choose one under Session part to see them; they are not included here.
    </p>
  `;
}

function renderResultsTableHtml(nav, detail, athleteNamesById) {
  const rowsMap = collectResultsRows(detail, nav);
  const sameRoster = nav.roster?.activityId === nav.selectedActivityId && nav.roster.applicable === true;
  const attendance = sameRoster
    ? new Map((nav.roster.data?.athletes || []).filter((person) => person?.athleteId).map((person) => [person.athleteId, person])) : new Map();
  const attendanceFeedback = sameRoster ? renderActivityAttendanceFeedback(nav.roster) : "";
  for (const athleteId of attendance.keys()) {
    if (!rowsMap.has(athleteId)) rowsMap.set(athleteId, { athleteId, rpe: null, srpe: null, duration: null, metrics: new Map() });
  }
  if (!rowsMap.size) {
    return `
      <p class="muted training-load-empty">No ${nav.selectedComponentId ? "values recorded yet for this part of the session" : "whole-session values recorded yet"}.</p>
      ${attendanceFeedback}
      ${renderPartValuesHintHtml(nav, detail)}
    `;
  }
  const columns = pickedMetricColumns(nav, rowsMap, resultDefinitionList(nav.metricPicker.definitions, detail));
  const group = sameRoster && nav.roster.groupAttendance && viewerCanDecide(nav.roster.data) && !nav.roster.writeLock;
  const filter = group ? nav.roster.tableAttendanceFilter : "all";
  const rows = sortRows([...rowsMap.values()].filter((row) => matchesRecordedAttendanceFilter(attendance.get(row.athleteId), filter)), nav.resultsSort, athleteNamesById);
  const groupControls = group ? renderRecordedAttendanceMode(nav.roster, rows.map((row) => row.athleteId)) : "";
  const athleteCell = (row) => {
    const person = attendance.get(row.athleteId);
    const id = escapeAttr(row.athleteId);
    const name = escapeHtml(athleteNamesById.get(row.athleteId) || person?.name || "Athlete");
    if (!group) return `<button type="button" class="plain-button tl-results-athlete-link" data-action="training-load-calendar-select-athlete" data-athlete-id="${id}">${name}</button>`;
    if (!canSelectForGroup(nav.roster, person)) return `<span class="tl-recorded-athlete-name">${name}</span>`;
    const selected = nav.roster.selected.includes(row.athleteId);
    return `${pickBoxHtml(nav.roster, person, true)}<button type="button" class="plain-button tl-results-athlete-link" data-action="training-load-roster-group-name" data-athlete-id="${id}" aria-pressed="${selected}" ${bulkLocked(nav.roster) ? "disabled" : ""}>${name}</button>`;
  };
  // J21: the columns of OptiMove's calculated variables (only a coach's read carries them).
  const calculatedIds = new Set((detail?.facts || []).filter(isCalculatedFact).map((f) => f.detail.metricDefinitionId));
  const calculatedShown = columns.filter((c) => calculatedIds.has(c.id));
  const showRpe = (key) => !nav.selectedComponentId && !(nav.metricPicker.hiddenBuiltIns || []).includes(key); // session-level RPE never falsely attributed to a component
  return `
    ${groupControls}
    ${group && !rows.length ? '<p class="muted">No athletes match this filter.</p>' : ""}
    <div class="tl-results-table-wrap">
      <table class="tl-results-table">
        <thead>
          <tr>
            <th class="tl-sticky-col" scope="col"><button type="button" class="tl-sort-button" data-action="training-load-calendar-sort" data-column="athlete">Athlete${sortIndicator(nav, "athlete")}</button></th>
            ${attendance.size ? '<th scope="col" data-recorded-column="attendance">Attendance</th>' : ""}
            ${showRpe("rpe") ? `<th scope="col" data-recorded-column="rpe"><button type="button" class="tl-sort-button" data-action="training-load-calendar-sort" data-column="rpe" title="Athlete-reported effort, 0 to 10">RPE${sortIndicator(nav, "rpe")}</button></th>` : ""}
            ${showRpe("srpe") ? `<th scope="col" data-recorded-column="srpe"><button type="button" class="tl-sort-button" data-action="training-load-calendar-sort" data-column="srpe" title="RPE multiplied by reported minutes">sRPE${sortIndicator(nav, "srpe")}</button></th>` : ""}
            ${showRpe("duration") ? `<th scope="col" data-recorded-column="duration"><button type="button" class="tl-sort-button" data-action="training-load-calendar-sort" data-column="duration">RPE duration${sortIndicator(nav, "duration")}</button></th>` : ""}
            ${columns.map((c) => `<th scope="col" data-recorded-column="${escapeAttr(c.id)}"><button type="button" class="tl-sort-button" data-action="training-load-calendar-sort" data-column="${escapeAttr(c.id)}">${renderMetricIconHtml(c.iconUrl, { className: "tl-metric-icon" })}${escapeHtml(c.shortLabel || c.label)}${c.unit ? ` <span class="tl-col-unit">(${escapeHtml(c.unit)})</span>` : ""}${sortIndicator(nav, c.id)}</button></th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => `
            <tr data-recorded-athlete="${escapeAttr(row.athleteId)}">
              <th class="tl-sticky-col" scope="row"><div class="tl-recorded-athlete">${athleteCell(row)}</div></th>
              ${attendance.size ? `<td class="tl-results-attendance">${attendance.has(row.athleteId) ? renderActivityAttendanceCell(nav.roster, attendance.get(row.athleteId)) : "—"}</td>` : ""}
              ${showRpe("rpe") ? `<td>${row.rpeConflict ? `<span class="tl-cell-empty" title="More than one RPE response">Multiple</span>` : row.rpe != null ? row.rpe : `<span class="tl-cell-empty" aria-label="No RPE response">&ndash;</span>`}</td>` : ""}
              ${showRpe("srpe") ? `<td>${!row.rpeConflict && row.srpe != null ? escapeHtml(formatSrpe(row.srpe)) : `<span class="tl-cell-empty" aria-label="No data">&ndash;</span>`}</td>` : ""}
              ${showRpe("duration") ? `<td>${!row.rpeConflict && row.duration != null ? `${row.duration} min` : `<span class="tl-cell-empty" aria-label="No data">&ndash;</span>`}</td>` : ""}
              ${columns.map((c) => `<td>${formatMetricCell(row.metrics.get(c.id), { calculated: calculatedIds.has(c.id) })}</td>`).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
    ${attendanceFeedback}
    ${["rpe", "srpe", "duration"].some(showRpe) && rows.some((row) => row.feedbackKey != null) ? '<p class="muted tl-calculated-note">RPE is the athlete’s reported effort. sRPE uses the duration reported with that response.</p>' : ""}
    ${calculatedShown.length ? `<p class="muted tl-calculated-note">${escapeHtml(calculatedShown.map((c) => c.shortLabel || c.label).join(", "))} ${calculatedShown.length === 1 ? "is" : "are"} calculated by OptiMove from other variables. ${escapeHtml(CALCULATED_TEXT.fromNow)} An empty cell means the session was imported before it was made and not corrected or imported again since, or one of the variables it adds up has no value or is not switched on for this team.</p>` : ""}
    ${renderPartValuesHintHtml(nav, detail)}
  `;
}

// ------------------------------------------------------------
// Metric picker (item 8).
// ------------------------------------------------------------

function groupDefinitions(definitions, search) {
  const q = search.trim().toLowerCase();
  const filtered = q ? definitions.filter((d) => (d.label || "").toLowerCase().includes(q) || (d.shortLabel || "").toLowerCase().includes(q)) : definitions;
  const groups = new Map();
  for (const d of filtered) {
    const key = d.domainLabel || "Other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  return groups;
}

function metricPickerModel(nav, detail) {
  const picker = nav.metricPicker;
  // The results keep every name (resultDefinitionList); the picker leaves out
  // what the club hides, unless it is checked (so it can still be unchecked).
  const all = resultDefinitionList(picker.definitions, detail);
  // Before the coach picks anything the few default columns (pickedMetricColumns) are shown, hidden ones included: they count as chosen.
  const shownIds = new Set();
  if (picker.selectedIds === null && detail) for (const f of detail.facts || []) if (f.factKind === "metric_value") shownIds.add(f.detail.metricDefinitionId);
  const shownByDefault = shownIds.size <= 4 ? [...shownIds] : [];
  const selected = new Set(picker.selectedIds ?? shownByDefault);
  const definitions = pickable(all, { chosen: [...selected] });
  const groups = groupDefinitions(definitions, picker.search);
  const builtIns = nav.selectedComponentId ? [] : [["rpe", "RPE"], ["srpe", "sRPE"], ["duration", "RPE duration"]]
    .filter(([, label]) => label.toLowerCase().includes(picker.search.trim().toLowerCase()));
  return { selected, all, definitions, groups, builtIns };
}

function renderMetricPickerHtml(nav, detail) {
  const picker = nav.metricPicker;
  if (!picker.open) return "";
  const { selected, all, definitions, groups, builtIns } = metricPickerModel(nav, detail);
  return `
    <div class="builder-athlete-overlay tl-metric-picker-overlay">
      <button class="builder-athlete-backdrop" type="button" data-action="training-load-calendar-metric-picker-close" aria-label="Close metric picker"></button>
      <section class="panel builder-athlete-picker tl-metric-picker" role="dialog" aria-modal="true" aria-label="Choose metrics">
        <div class="tl-metric-picker-header">
          <input type="text" class="tl-metric-picker-search" placeholder="Search metrics&hellip;" value="${escapeAttr(picker.search)}" data-tl-calendar-metric-search aria-label="Search metrics">
          <button type="button" class="plain-button compact-button tl-metric-picker-done" data-action="training-load-calendar-metric-picker-close" aria-label="Done" title="Done">Done</button>
        </div>
        <div class="tl-metric-picker-body">
          ${picker.loading ? `<p class="muted tl-calendar-loading" aria-live="polite">Loading metrics&hellip;</p>` : ""}
          ${!picker.loading && !definitions.length && !builtIns.length ? `<p class="muted">No metrics available.</p>` : ""}
          <div data-activity-metric-choices>
          ${builtIns.length ? `<div class="tl-metric-picker-group"><h4 class="tl-metric-picker-group-label">Session</h4>${builtIns.map(([id, label]) => `<label class="tl-metric-picker-option"><input type="checkbox" data-action="training-load-calendar-builtin-metric-toggle" data-metric-id="${id}" ${(picker.hiddenBuiltIns || []).includes(id) ? "" : "checked"}><span></span><span class="tl-metric-picker-option-label">${label}</span></label>`).join("")}</div>` : ""}
          ${[...groups.entries()].map(([group, defs]) => `
            <div class="tl-metric-picker-group">
              <h4 class="tl-metric-picker-group-label">${escapeHtml(group)}</h4>
              ${defs.map((d) => `
                <label class="tl-metric-picker-option">
                  <input type="checkbox" data-action="training-load-calendar-metric-toggle" data-metric-id="${escapeAttr(d.id)}" ${selected.has(d.id) ? "checked" : ""}>
                  ${renderMetricIconHtml(d.iconUrl, { className: "tl-metric-icon", fallback: `<span class="tl-metric-icon-fallback" aria-hidden="true">&#9679;</span>` })}
                  <span class="tl-metric-picker-option-label">${escapeHtml(pickerName(d, all))}</span>
                  ${d.unit ? `<span class="tl-metric-picker-option-unit">${escapeHtml(d.unit)}</span>` : ""}
                </label>
              `).join("")}
            </div>
          `).join("")}
          </div>
        </div>
      </section>
    </div>
  `;
}

// ------------------------------------------------------------
// Conflict detail (a lightweight inline panel, opened from a conflict
// cell — never auto-picks a winner).
// ------------------------------------------------------------

function renderConflictPanelHtml() {
  const values = state.trainingLoad.calendar.conflictValues;
  if (!values) return "";
  return `
    <div class="builder-athlete-overlay tl-conflict-overlay">
      <button class="builder-athlete-backdrop" type="button" data-action="training-load-calendar-conflict-close" aria-label="Close"></button>
      <section class="panel tl-conflict-panel" role="dialog" aria-modal="true" aria-label="Conflicting values">
        <h4>Conflicting values</h4>
        <p class="muted">More than one source reported this metric. Nothing is chosen automatically.</p>
        ${values.map((v) => `
          <div class="tl-conflict-row">
            <span class="tl-source-kind tl-source-kind-${escapeAttr(v.entryMethod || "manual")}">${escapeHtml((v.entryMethod || "manual").replace(/_/g, " "))}</span>
            <span class="tl-cell-value">${escapeHtml(String(v.valueNumeric ?? v.valueText ?? (v.valueBoolean ? "Yes" : "No")))}${v.unitAtCapture ? ` ${escapeHtml(v.unitAtCapture)}` : ""}</span>
            ${v.entryMethod === "estimate" ? `<span class="tl-roster-est-label">${escapeHtml(estimateLabelText(v.estimate))}</span>` : ""}
          </div>
        `).join("")}
        <button type="button" class="plain-button compact-button" data-action="training-load-calendar-conflict-close">Close</button>
      </section>
    </div>
  `;
}

// ------------------------------------------------------------
// Athlete drawer (item 6, "izabran sportista") — opened from Athletes tab;
// never loses the current date/activity/component context (it's an
// overlay on top of it, not a navigation away). Reads facts already
// present in the loaded activity detail — no second fetch.
// ------------------------------------------------------------

// One athlete's values grouped the way the table separates them: the whole
// session first, then each part of it in component order. Each value carries
// its metric's own name from the catalog, never a bare number.
function athleteMetricGroups(detail, metrics, definitions) {
  const known = new Map((definitions || []).map((d) => [d.id, d]));
  const formatValue = (m) => {
    const raw = m.detail.valueNumeric ?? (m.detail.valueBoolean != null ? (m.detail.valueBoolean ? "Yes" : "No") : m.detail.valueText);
    return typeof raw === "number" ? (Number.isInteger(raw) ? String(raw) : raw.toFixed(1)) : String(raw ?? "");
  };
  // One row per metric within a group. Two values for the same metric at the
  // same level are a conflict, marked exactly as the results table marks it,
  // never shown as two unrelated rows. The unit is the captured one, as in
  // the table.
  const rowsFor = (values) => {
    const byMetric = new Map();
    for (const m of values) {
      const id = m.detail.metricDefinitionId;
      if (!byMetric.has(id)) byMetric.set(id, []);
      byMetric.get(id).push(m);
    }
    return [...byMetric.entries()].map(([id, list]) => {
      const def = known.get(id);
      return {
        name: def?.shortLabel || def?.label || "Metric",
        values: list.map((m) => ({ value: formatValue(m), unit: m.detail.unitAtCapture || "", ...(m.detail.entryMethod === "estimate" ? { estimate: m.estimate ?? null } : {}) })),
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
  };
  const groups = [];
  const whole = metrics.filter((m) => !m.detail.segmentId);
  if (whole.length) groups.push({ label: "Whole session", rows: rowsFor(whole) });
  const components = [...(detail.components || [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const c of components) {
    const values = metrics.filter((m) => m.detail.segmentId && findSegmentComponent(detail, m.detail.segmentId) === c.id);
    if (values.length) groups.push({ componentId: c.id, label: c.name || "Component", rows: rowsFor(values) });
  }
  return groups;
}

// When every metric in a group comes from the same estimate, show
// provenance once. Keep the individual label for mixed or conflicting data.
function commonEstimateLabel(rows) {
  if (rows.length < 2 || !rows.every(row => row.values.length === 1 && row.values[0].estimate?.method === "copy_session")) return "";
  const labels = new Set(rows.map(row => estimateLabelText(row.values[0].estimate)));
  return labels.size === 1 ? [...labels][0] : "";
}

function renderDrawerValueHtml(row, grouped) {
  const one = (v) => `${escapeHtml(v.value)}${v.unit ? ` <span class="tl-cell-unit">${escapeHtml(v.unit)}</span>` : ""}${"estimate" in v ? ` <small class="tl-roster-est">est.</small>${grouped ? "" : `<span class="tl-roster-est-label">${escapeHtml(estimateLabelText(v.estimate))}</span>`}` : ""}`;
  if (row.values.length === 1) return one(row.values[0]);
  return `<span class="tl-conflict-dot" aria-hidden="true"></span>${row.values.length} values: ${row.values.map(one).join(" · ")}`;
}

function renderAthleteDrawerHtml(nav, detail, athleteNamesById) {
  const athleteId = nav.selectedResultsAthleteId;
  if (!athleteId || !detail) return "";
  const facts = detail.facts.filter((f) => f.athleteId === athleteId);
  const feedback = new Map(facts.filter((f) => f.factKind === "rpe").map((f) => [rpeFeedbackKey(f.detail), f]));
  const rpe = feedback.values().next().value;
  const metrics = facts.filter((f) => f.factKind === "metric_value");
  const allGroups = athleteMetricGroups(detail, metrics, resultDefinitionList(nav.metricPicker.definitions, detail));
  const part = findComponentById(detail, nav.selectedComponentId);
  const groups = part ? allGroups.filter((group) => group.componentId === part.id) : allGroups;
  return `
    <div class="builder-athlete-overlay tl-athlete-drawer-overlay">
      <button class="builder-athlete-backdrop" type="button" data-action="training-load-calendar-close-athlete" aria-label="Close"></button>
      <section class="panel builder-athlete-picker tl-athlete-drawer" role="dialog" aria-modal="true" aria-label="Athlete details">
        <div class="builder-section-panel-head">
          <strong>${escapeHtml(athleteNamesById.get(athleteId) || "Athlete")}</strong>
          <button class="plain-button icon-button builder-athlete-picker-cancel" type="button" data-action="training-load-calendar-close-athlete" aria-label="Close" title="Close">&times;</button>
        </div>
        ${part ? "" : feedback.size > 1 ? `<p class="muted">Multiple RPE responses recorded.</p>` : rpe ? `<p>RPE ${rpe.detail.rpe} &middot; sRPE ${escapeHtml(formatSrpe(rpe.detail.srpe))} &middot; ${rpe.detail.durationMinutes} reported min</p>` : `<p class="muted">No RPE recorded.</p>`}
        ${groups.length ? groups.map(g => ({ ...g, sourceLabel: commonEstimateLabel(g.rows) })).map((g) => `
          <div class="tl-athlete-drawer-group">
            <h5 class="tl-athlete-drawer-group-label">${escapeHtml(g.label)}</h5>
            ${g.sourceLabel ? `<p class="tl-roster-est-label">${escapeHtml(g.sourceLabel)}</p>` : ""}
            <dl class="tl-athlete-drawer-metrics">
              ${g.rows.map((row) => `
                <div class="tl-athlete-drawer-metric${row.values.length > 1 ? " is-conflict" : ""}">
                  <dt>${escapeHtml(row.name)}</dt>
                  <dd>${renderDrawerValueHtml(row, g.sourceLabel)}</dd>
                </div>
              `).join("")}
            </dl>
          </div>
        `).join("") : `<p class="muted">No metric values recorded.</p>`}
      </section>
    </div>
  `;
}

// ------------------------------------------------------------
// Top-level entry point.
// ------------------------------------------------------------

export function renderTrainingLoadCalendarHtml() {
  const load = state.trainingLoad;
  const gx = load.gpexe;
  const target = gx?.activityReturn;
  // Keep the way back visible even while loading, or if access changed after the review.
  const back = target && load.section === "today" && viewTrainingLoadSections() === null
    && target.teamId === gx.teamId && target.generation === gx.generation
    && target.activityId === load.calendar.selectedActivityId
    ? '<button type="button" class="plain-button compact-button" data-action="training-load-back-to-imports">‹ Back to Imports</button>'
    : "";
  return back + renderActivitiesCalendarContent();
}

function renderActivitiesCalendarContent() {
  const nav = state.trainingLoad.calendar;
  if (nav.loading && !nav.data) return `<p class="muted training-load-empty tl-calendar-loading" aria-live="polite">Loading calendar&hellip;</p>`;
  if (nav.error) return `<p class="builder-error" role="alert">${escapeHtml(nav.error)}</p>`;
  if (!nav.data) return "";

  const bucket = nav.data.days.find((d) => d.date === nav.selectedDate);
  const selectedActivityItem = nav.selectedActivityId
    ? (bucket?.items.find((i) => i.kind === "activity" && i.activityId === nav.selectedActivityId) || (nav.activityDetail.data ? { activityId: nav.selectedActivityId, name: null } : null))
    : null;
  const detail = nav.selectedActivityId && nav.activityDetail.activityId === nav.selectedActivityId ? nav.activityDetail.data : null;
  const athleteNamesById = buildAthleteNameMap(nav, bucket);
  const analysis = state.trainingLoad.analysis;
  const current = analysis.selectedActivity;
  const candidate = bucket?.items.find(item => item.kind === "activity" && item.activityId === analysis.activityCandidateId);

  return `
    <div class="tl-calendar">
      ${analysis.pickingActivity ? `
        <header class="tl-analysis-picker-banner">
          <div><strong>Choose activity</strong><small>${escapeHtml(analysis.dashboard?.name || "Dashboard")} · Current activity</small>
            <span>${current ? escapeHtml([current.typeLabel || current.name, formatDate(current.date)].filter(Boolean).join(" · ")) : "No activity selected"}</span></div>
          <button type="button" class="plain-button compact-button" data-action="training-load-analysis-cancel-choose-activity">Back to report</button>
        </header>` : ""}
      ${!analysis.pickingActivity && !selectedActivityItem ? `<p class="tl-calendar-subtitle muted">Training sessions recorded each day.</p>` : ""}
      <div class="tl-calendar-layout${selectedActivityItem && !analysis.pickingActivity ? " is-detail" : ""}">
      ${!selectedActivityItem || analysis.pickingActivity ? `<section class="tl-calendar-selector" aria-label="Activity calendar"><div class="tl-calendar-navigation-area">${renderCalendarNavHeaderHtml(nav)}${!analysis.pickingActivity ? renderOpenInCalendarHtml(nav.selectedDate || nav.weekStart) : ""}</div>
      ${viewTrainingLoadSections() === null && !state.trainingLoad.analysis.pickingActivity ? `<div class="tl-rpe-calendar-controls">
        <button type="button" class="plain-button compact-button" data-action="training-load-calendar-rpe-filter" aria-pressed="${nav.rpeOnly}">RPE requests</button>
      </div>` : ""}
      ${nav.monthMode ? renderCalendarMonthGridHtml(nav) : renderCalendarStripHtml(nav)}
      <div class="tl-count-key" aria-hidden="true"><span><b>A</b> Activities</span><span><b>P</b> Planned</span><span><b>R</b> RPE schedules</span></div>
      ${nav.monthMode && nav.monthLoading ? `<p class="muted training-load-stale-banner tl-calendar-loading" role="status">Loading month&hellip;</p>` : ""}
      </section>` : ""}
      ${selectedActivityItem ? renderContextBarHtml(nav, selectedActivityItem) : ""}
      <div class="tl-calendar-body">
        ${!nav.selectedActivityId ? `<h3 class="tl-calendar-agenda-title">${escapeHtml(formatDate(nav.selectedDate))}</h3>${renderDaySummaryHtml(nav)}` : renderActivitySectionHtml(nav, detail, athleteNamesById)}
        ${analysis.pickingActivity ? `<div class="tl-calendar-picker-actions">
          ${nav.activityDetail.error ? `<p role="alert">${escapeHtml(nav.activityDetail.error)}</p>` : ""}
          <button type="button" class="plain-button tl-analysis-primary" data-action="training-load-analysis-apply-activity" ${!candidate || nav.activityDetail.loading ? "disabled" : ""}>${nav.activityDetail.loading ? "Loading activity…" : "Use this activity"}</button>
        </div>` : ""}
      </div>
      </div>
      ${nav.activitySwitchDraft && selectedActivityItem && !analysis.pickingActivity ? "<div data-activity-switch-calendar></div>" : ""}
      ${renderMetricPickerHtml(nav, detail)}
      ${renderConflictPanelHtml()}
      ${renderAthleteDrawerHtml(nav, detail, athleteNamesById)}
    </div>
  `;
}

// Athlete display names come from the canonical read contract's own
// additive athleteNamesById (GET /api/training-activity/:activityId — see
// trainingActivityResults.js's own header for why this is a real, backend-
// resolved name, never guessed/derived client-side) for anyone WITH a fact
// on the open activity; the calendar's own already-loaded agenda item
// covers a not-yet-opened activity's participants (e.g. the "planned, no
// data yet" case, which has no activity detail to read from at all).
function buildAthleteNameMap(nav, bucket) {
  const map = new Map();
  for (const item of bucket?.items || []) {
    if (item.athleteId && item.athleteName) map.set(item.athleteId, item.athleteName);
  }
  const detail = nav.activityDetail.data;
  if (detail?.athleteNamesById) {
    for (const [id, name] of Object.entries(detail.athleteNamesById)) map.set(id, name);
  }
  return map;
}

// "Session results"/"Component results" renamed to "Recorded metrics" with
// a real scope qualifier (the actual component name, once one's selected,
// rather than the generic old label that never named it) - and the whole
// area gets an "Activity data" eyebrow, so it reads as this activity's own
// canonical data, distinct from the Athletes sub-view's own "Results".
function recordedMetricsScopeLabel(nav, detail) {
  if (!nav.selectedComponentId) return "Whole session";
  return (detail.components || []).find((c) => c.id === nav.selectedComponentId)?.name || "Component";
}

let activityControlsHost;
let activityNavigationHost;
let activityControlsIsland;
let activityMetricChoicesHost;
let activitySwitchHost;
let attendanceHosts = [];

export function disposeActivityMetricsControls() {
  for (const host of attendanceHosts) activityControlsIsland.unmountIsland(host);
  attendanceHosts = [];
  if (activityControlsHost && activityControlsIsland) activityControlsIsland.unmountIsland(activityControlsHost);
  if (activityMetricChoicesHost && activityControlsIsland) activityControlsIsland.unmountIsland(activityMetricChoicesHost);
  if (activityNavigationHost && activityControlsIsland) activityControlsIsland.unmountIsland(activityNavigationHost);
  if (activitySwitchHost && activityControlsIsland) activityControlsIsland.unmountIsland(activitySwitchHost);
  activitySwitchHost = null;
  activityNavigationHost = null;
  activityControlsHost = null;
  activityMetricChoicesHost = null;
}

export async function mountActivityMetricsControls(container) {
  const groupDialog = container.querySelector(".tl-recorded-group-dialog");
  if (groupDialog && !groupDialog.open) {
    groupDialog.showModal();
    groupDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      groupDialog.querySelector('[data-action="training-load-roster-picker-cancel"]')?.click();
    });
  }
  const host = container.querySelector("[data-activity-metrics-controls]");
  const navigation = container.querySelector("[data-activity-calendar-navigation]");
  const switcher = container.querySelector("[data-activity-switch-calendar]");
  if (!host && !navigation && !switcher) return;
  activitySwitchHost = switcher;
  activityNavigationHost = navigation;
  activityControlsHost = host;
  activityControlsIsland ??= await import("./react-build/islands.js");
  const nav = state.trainingLoad.calendar;
  if (switcher?.isConnected && activitySwitchHost === switcher && nav.activitySwitchDraft) {
    activityControlsIsland.mountIsland(switcher, activityControlsIsland.ActivitySwitchCalendar, {
      activityId: nav.selectedActivityId, draft: nav.activitySwitchDraft, filterQuery: trainingLoadFilterQuery(),
    }, { name: "activity_switch_calendar" });
  }
  if (navigation?.isConnected && activityNavigationHost === navigation) {
    const focus = activityCalendarFocus(container);
    activityControlsIsland.mountIsland(navigation, activityControlsIsland.ActivityCalendarNavigation, {
      mode: nav.monthMode ? "month" : "week", range: calendarRangeLabel(nav),
    }, { name: "activity_calendar_navigation" });
    restoreActivityCalendarFocus(container, focus);
  }
  if (!host?.isConnected || activityControlsHost !== host) return;
  const detail = nav.activityDetail.data;
  if (!detail) return;
  const parts = buildComponentTree(detail).map((part) => ({ id: part.id, name: part.name || "Component" }));
  const metricsFocus = activityCalendarFocus(container);
  activityControlsIsland.mountIsland(host, activityControlsIsland.ActivityMetricsControls, {
    parts, selectedPart: nav.selectedComponentId || "",
  }, { name: "activity_metrics_controls" });
  restoreActivityCalendarFocus(container, metricsFocus);

  attendanceHosts = [...container.querySelectorAll("[data-activity-attendance-control]")];
  for (const attendanceHost of attendanceHosts) {
    const details = attendanceHost.firstElementChild;
    const summary = details.querySelector("summary");
    activityControlsIsland.mountIsland(attendanceHost, activityControlsIsland.ActivityAttendanceControl, {
      label: summary.querySelector("[data-attendance-label]")?.textContent ?? summary.textContent,
      reason: summary.querySelector("[data-attendance-reason]")?.textContent,
      pending: details.dataset.pending === "true",
      open: details.open,
      optionsHtml: details.querySelector(".tl-attendance-options").innerHTML,
    }, { name: "activity_attendance_control" });
  }

  const choicesHost = container.querySelector("[data-activity-metric-choices]");
  if (!choicesHost) return;
  const { selected, all, groups, builtIns } = metricPickerModel(nav, detail);
  const options = [];
  if (builtIns.length) options.push({ title: "Session", options: builtIns.map(([id, name]) => ({
    id, name, icon: "", action: "training-load-calendar-builtin-metric-toggle", checked: !(nav.metricPicker.hiddenBuiltIns || []).includes(id),
  })) });
  for (const [title, definitions] of groups) options.push({ title, options: definitions.map((d) => ({
    id: d.id, name: pickerName(d, all), unit: d.unit, checked: selected.has(d.id),
    icon: renderMetricIconHtml(d.iconUrl, { className: "tl-metric-icon", fallback: '<span class="tl-metric-icon-fallback" aria-hidden="true">●</span>' }), action: "training-load-calendar-metric-toggle",
  })) });
  activityMetricChoicesHost = choicesHost;
  activityControlsIsland.mountIsland(choicesHost, activityControlsIsland.ActivityMetricChoices, { groups: options }, { name: "activity_metric_choices" });
}

function renderActivitySectionHtml(nav, detail, athleteNamesById) {
  if (nav.activityDetail.loading && !detail) return `<p class="muted training-load-empty tl-calendar-loading" aria-live="polite">Loading activity&hellip;</p>`;
  if (nav.activityDetail.error) return `<p class="builder-error" role="alert">${escapeHtml(nav.activityDetail.error)}</p>`;
  if (!detail) return "";
  const activitySummary = findActivitySummary(nav) || { origin: "manual", lifecycleState: "confirmed", participantCount: 0, activityTypeKey: "", occurredLocalDate: nav.selectedDate, startedAt: null, rpe: null, metrics: null, openSuggestionCount: 0 };
  const canEdit = nav.roster?.applicable && nav.roster.activityId === nav.selectedActivityId
    && Boolean(nav.roster?.data?.viewer?.basis) && !nav.roster.writeLock;
  const editing = canEdit && nav.editActivityOpen;
  const canGroup = canEdit && viewerCanDecide(nav.roster.data);
  const needStatus = canGroup ? rosterCounts(nav.roster.data).needsState : 0;
  const activityName = activitySummary.name && !/^GPEXE\b/i.test(activitySummary.name)
    ? activitySummary.name : sessionTypeLabelOf(activitySummary.activityTypeKey) || "Activity";
  return `
    <div class="tl-activity-detail">
      ${editing ? `<section id="tl-activity-editor" class="tl-activity-editor" aria-label="Activity settings">
        <h4>Activity settings</h4>
        ${renderActivitySessionType(nav.roster)}
        <section><h5>Roster</h5>${renderActivityAttendanceTools(nav.roster, activitySummary,{includeSessionType:false,showGroup:!nav.roster.groupAttendance})}</section>
        <section><h5>Components</h5>${renderComponentsTabHtml(nav, detail)}</section>
        ${state.currentUser?.activeWorkspace?.type === "platform" ? `<section><h5>Sources</h5>${renderSourcesTabHtml(detail)}</section>` : ""}
      </section>` : ""}
      <details class="tl-session-summary">
        <summary>Session details</summary>
        ${renderOverviewTabHtml(nav, activitySummary, detail)}
        ${state.currentUser?.activeWorkspace?.type === "platform" ? renderSourcesTabHtml(detail) : ""}
      </details>
      <div class="tl-results-section" data-recorded-activity="${escapeAttr(nav.selectedActivityId)}" data-recorded-part="${escapeAttr(nav.selectedComponentId || "")}" data-recorded-workspace="${escapeAttr(JSON.stringify(currentUserWorkspaceContextParts().slice(1)))}">
        <div class="tl-results-header"><div><h4>Recorded metrics</h4>${needStatus ? `<p class="muted">${needStatus} ${needStatus === 1 ? "athlete needs" : "athletes need"} a status</p>` : ""}</div>${canGroup ? `<button type="button" class="plain-button compact-button" data-action="training-load-roster-group-toggle" aria-pressed="${nav.roster.groupAttendance}" ${bulkLocked(nav.roster) ? "disabled" : ""}>${nav.roster.groupAttendance ? "Done" : "Group attendance"}</button>` : ""}</div>
        ${editing ? "" : renderActivityAttendanceTools(nav.roster, activitySummary,{includeSessionType:!canEdit,showGroup:false})}
        <div class="tl-recorded-context">
          <strong class="tl-recorded-identity" title="${escapeAttr(activityName)}"><span>${escapeHtml(activityName)}</span><time>${escapeHtml(formatDayMonth(activitySummary.occurredLocalDate || nav.selectedDate))}</time></strong>
          <div data-activity-metrics-controls>
            ${(detail.components || []).length ? `<details class="tl-session-parts"><summary>Session part · ${escapeHtml(recordedMetricsScopeLabel(nav, detail))}</summary>${renderComponentsTabHtml(nav, detail)}</details>` : ""}
            <button type="button" class="plain-button compact-button" data-action="training-load-calendar-metric-picker-open">Choose metrics</button>
          </div>
        </div>
        ${renderResultsTableHtml(nav, detail, athleteNamesById)}
      </div>
      ${renderSessionImportUndoHtml(nav.selectedActivityId)}
    </div>
  `;
}

function findActivitySummary(nav) {
  const bucket = nav.data?.days.find((d) => d.date === nav.selectedDate);
  return bucket?.items.find((i) => i.kind === "activity" && i.activityId === nav.selectedActivityId) || null;
}

const activityCalendarFocusSelector = [
  ".tl-calendar-selector button[data-action]",
  ".tl-activity-metrics-controls [data-action]",
  ".tl-results-table thead button[data-column]",
  ".tl-recorded-athlete [data-action], .tl-recorded-group-mode [data-action], .tl-recorded-selection [data-action]",
  ".tl-results-header [data-action], .tl-activity-hero [data-action], .tl-recorded-group-dialog [data-action]",
  ".tl-agenda-card[aria-pressed]",
  ".tl-activity-editor button[data-action]",
  ".tl-calendar button[data-action='training-load-calendar-edit-activity']",
  ".tl-calendar button[data-action='training-load-roster-reason']",
].join(",");

export function activityCalendarFocus(container) {
  const focused = container.ownerDocument.activeElement;
  const control = focused?.closest(activityCalendarFocusSelector);
  return control && container.contains(control) ? { ...control.dataset } : null;
}

export function restoreActivityCalendarFocus(container, target) {
  if (!target) return;
  const controls = container.querySelectorAll(activityCalendarFocusSelector);
  const control = [...controls].find(item => item.dataset.action === target.action
    && item.dataset.calendarView === target.calendarView && item.dataset.date === target.date
    && item.dataset.activityId === target.activityId && item.dataset.componentId === target.componentId
    && item.dataset.reasonKey === target.reasonKey && item.dataset.column === target.column
    && item.dataset.athleteId === target.athleteId && item.dataset.kind === target.kind);
  control?.focus({ preventScroll: true });
}

export function bindActivityCalendarSwipe(container) {
  const calendar = container.querySelector(".tl-calendar");
  const grid = calendar?.querySelector(".tl-activity-week, .tl-calendar-month-grid");
  if (!grid) return;
  let start;
  grid.addEventListener("touchstart", (event) => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  grid.addEventListener("touchcancel", () => { start = null; });
  grid.addEventListener("touchend", (event) => {
    const initial = start;
    start = null;
    const touch = event.changedTouches[0];
    if (!initial || !touch || event.touches.length) return;
    const dx = touch.clientX - initial.clientX;
    const dy = touch.clientY - initial.clientY;
    if (Math.abs(dx) < 48 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    calendar.querySelector(dx < 0 ? '[data-action="training-load-calendar-next"]' : '[data-action="training-load-calendar-prev"]')?.click();
  }, { passive: false });
}
