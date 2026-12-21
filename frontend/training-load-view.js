import { dashboardOrganizationFilterLabel, dashboardUsesOrganizationFilter } from "./access.js";
import { calendarRpeMissing, scheduleRpeFollowUpOccurrence } from "./training-load-calendar-data.js";
import { canManageExternalSchedules } from "./permission-nav.js";
import { state } from "./state.js";
import { athleteQuestionHoldsAssignment } from "./athlete-questions-data.js";
import { buildWeeklyCalendarMonth } from "./weekly-plan.js";
import { addDaysIso, weekMondayIso, escapeAttr, escapeHtml, formatDate, formatDayMonth, formatWeekday, initialsFor, localDateIso, localDateIsoInTimeZone, localMonthIsoInTimeZone, monthMatrixIso } from "./utils.js";
import { ICON_CHECK, ICON_X } from "./builder-structure.js";
import { renderTrainingLoadAnalysisHtml } from "./training-load-analysis-view.js";
import { renderTrainingLoadCalendarHtml } from "./training-load-calendar-view.js";
import { renderGpexeImportsHtml } from "./gpexe-import-view.js";
import { variablesContext } from "./metric-variables-data.js";
import { renderVariablesHtml } from "./metric-variables-view.js";
import { viewTrainingLoadSections } from "./view-modules.js";
import { renderSourceFieldsHtml } from "./source-fields-view.js";
import { renderMappingsHtml } from "./metric-mappings-view.js";
import { renderBoardHtml } from "./metric-board-view.js";
import { RPE_CHANGE_COACH_SEES, renderRpeAnswerLineHtml, rpeChangeIsUnchanged, rpeChangeTimeText } from "./rpe-answer-change.js";

// Training load (RPE/sRPE), first complete phase. Deliberately its own
// visual language - white surfaces, neutral gray borders, dark text, muted
// secondary text, the accent color reserved for small indicators/focus/
// status only. Never the Tests module's green-heavy calendar CSS, and
// never state.tests - see training-load-data.js's own header comment.

// item 2 correction: same SVG line-icon markup as Tests' own coach tabs
// (TESTS_TAB_ICONS, tests-view.js) - reused verbatim (same path data, same
// 24x24 viewBox, same stroke-based fill:none convention) so Schedule /
// Data & Analysis read as the same icon language across both modules, above each
// tab's own short label. A local copy, not an import, matching this file's
// own "deliberately its own visual language, never state.tests" boundary
// above and this codebase's established mirror-the-pattern-don't-share-the-
// module convention (e.g. trainingLoadAccess.js vs testsAccess.js) - Tests
// can evolve its own icon set independently without silently changing this
// tab strip too.
const TRAINING_LOAD_TAB_ICONS = {
  today: `<rect x="3" y="5" width="18" height="16" rx="3"></rect><path d="M8 3v3"></path><path d="M16 3v3"></path><path d="M3 10h18"></path><rect x="7" y="13" width="4" height="4" rx="1"></rect>`,
  schedule: `<path d="M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"></path><path d="M16 3v4"></path><path d="M8 3v4"></path><path d="M3 11h11"></path><circle cx="18" cy="18" r="4"></circle><path d="M18 16.5V18l1 1"></path>`,
  results: `<circle cx="4" cy="12" r="1.3" fill="currentColor" stroke="none"></circle><circle cx="9" cy="7" r="1.3" fill="currentColor" stroke="none"></circle><circle cx="14" cy="10" r="1.3" fill="currentColor" stroke="none"></circle><circle cx="19" cy="6" r="1.3" fill="currentColor" stroke="none"></circle><path d="M4 12l5-5 5 3 5-4"></path><path d="M4 21v-6"></path><path d="M9 21v-9"></path><path d="M14 21v-7"></path><path d="M19 21v-11"></path>`,
  analysis: `<path d="M4 19V5"></path><path d="M4 19h16"></path><rect x="7" y="11" width="3" height="5" rx="1"></rect><rect x="12" y="8" width="3" height="8" rx="1"></rect><rect x="17" y="6" width="3" height="10" rx="1"></rect>`,
  dataConfig: `<ellipse cx="12" cy="5.5" rx="7" ry="2.5"></ellipse><path d="M5 5.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6"></path><path d="M5 11.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6"></path>`,
};

function renderTrainingLoadTabIcon(section) {
  const paths = TRAINING_LOAD_TAB_ICONS[section];
  if (!paths) return "";
  return `<svg class="training-load-tab-icon" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
}

const RPE_ANCHORS = [
  { at: 0, label: "Rest" },
  { at: 2, label: "Light" },
  { at: 4, label: "Moderate" },
  { at: 6, label: "Hard" },
  { at: 8, label: "Very hard" },
  { at: 10, label: "Max effort" },
];

function rpeDescriptor(rpe) {
  let best = RPE_ANCHORS[0];
  for (const anchor of RPE_ANCHORS) if (rpe >= anchor.at) best = anchor;
  return best.label;
}

export function formatSrpe(srpe) {
  return `${srpe} AU`;
}

// "RPE 7 - 60 min - sRPE 420 AU" - the exact compact summary format
// required both post-submission on a session and in the Results list.
export function formatFeedbackSummary(feedback) {
  if (!feedback) return "";
  return `RPE ${feedback.rpe} · ${feedback.durationMinutes} min · sRPE ${formatSrpe(feedback.srpe)}`;
}

// The athlete's own words for the same summary (K4 follow-ups): "RPE 7 · 60 min · Load 420" - no sRPE or AU on her
// screens. The coach's screens keep formatFeedbackSummary.
export function formatAthleteFeedbackSummary(feedback) {
  if (!feedback) return "";
  return `RPE ${feedback.rpe} · ${feedback.durationMinutes} min · Load ${feedback.srpe}`;
}

// The RPE forms' live preview, in her words: "Training load (RPE × minutes): 420".
export function athleteLoadPreviewHtml(livePreview) {
  return livePreview != null
    ? `Training load (RPE × minutes): <strong>${escapeHtml(String(livePreview))}</strong>`
    : "Training load: enter the minutes";
}

function sessionLabel(session, withTime = false) {
  const parts = [];
  if (session.sessionName) parts.push(session.sessionName);
  if (withTime && session.sessionTime) parts.push(session.sessionTime.slice(0, 5));
  else if (session.amPm) parts.push(session.amPm);
  if (session.bta) parts.push(session.bta);
  return parts.length ? parts.join(" · ") : "Training session";
}

// A session/assignment's own click-target id - the two sources are
// mutually exclusive (see the XOR identity on training_load.
// session_feedback), so exactly one of these is ever populated.
function sessionRowId(session) {
  return session.sessionId || session.externalAssignmentId || "";
}

// Calendar questions already have an Answer button on Home. Keep unrelated
// sessions, including ones with the same title and time, and fall back to
// Session feedback whenever the questions card is unavailable.
function homeFeedbackRows(today) {
  return (today?.sessions || []).filter(s => s.source !== "scheduled_external"
    || !athleteQuestionHoldsAssignment("rpe", s.externalAssignmentId));
}

function athleteSourceLabel(session) {
  if (session.source !== "scheduled_external") return "Weekly plan";
  return athleteQuestionHoldsAssignment("rpe", session.externalAssignmentId) ? "Calendar event" : "RPE request";
}

function athleteSourceTag(session) {
  return session.source === "scheduled_external"
    ? renderOutsidePlanTagHtml(session, { word: athleteSourceLabel(session) })
    : '<span class="training-load-plan-tag">Weekly plan</span>';
}

// "OUTSIDE PLAN" - a small, neutral tag (no color-coding beyond the
// existing status-pill convention) distinguishing a session scheduled
// outside any Weekly plan from a planned one, wherever the two can appear
// side by side.
// The athlete's screens call it an "RPE request" (the Calendar card's word, K4 follow-ups); the coach's keep
// "Outside plan".
function renderOutsidePlanTagHtml(session, { word = "RPE request" } = {}) {
  return session.source === "scheduled_external" ? `<span class="training-load-outside-plan-tag">${escapeHtml(word)}</span>` : "";
}

// ------------------------------------------------------------
// Athlete Home card ("Session feedback", shown above/alongside Today's
// training - mirrors the exact same "count === 0 renders nothing" /
// "count === 1 deep-links" / "count > 1 opens a list" shape Home's own
// WELLNESS card already established, kept fully independent of it).
// ------------------------------------------------------------

// Composes whichever athlete-side overlay (if any) is currently open - the
// RPE form takes priority (it can be opened while the weekly overlay or
// the "more than one session" list is also open, and must render on top
// of either), then the weekly overlay, then the list. `position: fixed`
// styling means it doesn't matter where in the DOM tree this lands.
export function renderTrainingLoadAthleteOverlaysHtml() {
  if (state.trainingLoad.rpeForm) return renderRpeFormHtml(state.trainingLoad.rpeForm);
  if (state.trainingLoad.athleteWeeklyOpen) return renderTrainingLoadAthleteWeeklyHtml();
  if (state.trainingLoad.showSessionList) return renderTrainingLoadSessionListHtml(state.trainingLoad.athleteToday);
  return "";
}

export function renderTrainingLoadHomeCardHtml(athleteToday) {
  const sessions = homeFeedbackRows(athleteToday);
  const unrated = sessions.filter((s) => !s.rated);
  if (!unrated.length) return "";
  const multiple = unrated.length > 1;
  return `
    <button type="button" class="panel training-load-home-card" data-action="training-load-home-card-open" data-count="${unrated.length}" data-session-id="${escapeAttr(sessionRowId(unrated[0]))}" data-rpe-source="${unrated[0].source === "scheduled_external" ? "scheduled_external" : "planned"}">
      <div class="training-load-home-card-body">
        <p class="eyebrow">${multiple ? "Session feedback" : athleteSourceLabel(unrated[0]) + " · RPE"}</p>
        <p class="muted">${multiple ? `${unrated.length} sessions waiting for RPE` : `Rate today's session: ${escapeHtml(sessionLabel(unrated[0], true))}`}</p>
      </div>
      <span class="training-load-home-card-cta">${multiple ? "View all" : "Rate session"} &rsaquo;</span>
    </button>
  `;
}

// The sessions of the week that wait for her rating: today or earlier, not rated yet - exactly the rows the overlay
// offers "Rate session" on (a future day's session is "Not yet" there).
export function athleteWeekWaitingCount(week, todayIso = localDateIso()) {
  return athleteWaitingDays(week, todayIso).reduce((n, day) => n + day.sessions.filter((s) => !s.rated).length, 0);
}
function athleteWaitingDays(week, todayIso) {
  return (week?.days || []).filter((day) => day.date <= todayIso && (day.sessions || []).some((s) => !s.rated));
}

// Owner, 2026-11-16 (item 2): one week on Home. The overlay is a button in Home's own "This week" row, named for what
// waits there - "Rate your sessions (N)" while sessions of this week wait for her rating, "Your sessions" otherwise. It
// is always there (item 4 correction): a not-yet-rated session from an earlier week is reached through it too.
export function renderTrainingLoadWeekButtonHtml(homeWeek) {
  const todayIso = localDateIso();
  const waiting = athleteWeekWaitingCount(homeWeek?.data, todayIso);
  const first = waiting ? athleteWaitingDays(homeWeek.data, todayIso)[0].date : "";
  const label = waiting ? `Rate your sessions (${waiting})` : "Your sessions";
  return `<button type="button" class="plain-button training-load-week-button${waiting ? " is-waiting" : ""}" data-action="training-load-athlete-weekly-open"${first ? ` data-first-waiting="${escapeAttr(first)}"` : ""}>${escapeHtml(label)} &rsaquo;</button>`;
}

// The "more than one session waiting" list - opened from the Home card,
// each row deep-links straight into the RPE form for that one session. A
// rated row is a plain, non-clickable summary (never re-opens a blank
// form that would only end in a 409 - see training-load-actions.js's own
// openRpeFormForSessionId guard, this is the matching render-side gate).
export function renderTrainingLoadSessionListHtml(athleteToday) {
  const sessions = homeFeedbackRows(athleteToday);
  return `
    <div class="training-load-overlay">
      <button class="training-load-overlay-backdrop" type="button" data-action="training-load-close-list" aria-label="Close"></button>
      <section class="panel training-load-list-panel" role="dialog" aria-modal="true" aria-label="Today's sessions">
        <div class="training-load-list-head">
          <h3>Today's sessions</h3>
          <button class="plain-button icon-button" type="button" data-action="training-load-close-list" aria-label="Close">&times;</button>
        </div>
        <div class="training-load-list-rows">
          ${sessions.map((session) => renderAthleteSessionRowHtml(session)).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderAthleteSessionRowHtml(session) {
  if (session.rated) {
    return `
      <div class="training-load-list-row is-rated">
        <span class="training-load-list-row-name">${escapeHtml(sessionLabel(session, true))}${athleteSourceTag(session)}</span>
        <span class="training-load-status-pill training-load-status-rated">${escapeHtml(formatAthleteFeedbackSummary(session.feedback))}</span>
        ${renderRpeAnswerLineHtml(session)}
      </div>
    `;
  }
  return `
    <button type="button" class="training-load-list-row" data-action="training-load-open-rpe-form" data-session-id="${escapeAttr(sessionRowId(session))}" data-rpe-source="${session.source === "scheduled_external" ? "scheduled_external" : "planned"}">
      <span class="training-load-list-row-name">${escapeHtml(sessionLabel(session, true))}${athleteSourceTag(session)}</span>
      <span class="training-load-status-pill training-load-status-unrated">Rate session &rsaquo;</span>
    </button>
  `;
}

// ------------------------------------------------------------
// Athlete: "This week" weekly overlay (item 4 correction) - a single
// weekly nav (no Schedule / Data & Analysis sections - those are coach
// concepts), same Prev/Next/Today/7-day-strip behavior as the coach side,
// its own markup. Today or an earlier day's session opens the RPE form
// (or shows its rated summary); a future day's sessions are always
// disabled - the backend independently enforces this too (a future-dated
// session 400s), this is just the UI never offering it in the first place.
// ------------------------------------------------------------

export function renderTrainingLoadAthleteWeeklyHtml() {
  const nav = state.trainingLoad.athleteWeekly;
  const todayIso = localDateIso();
  // The title names the week shown: "This week's" only while the shown week holds today (manager, item 3).
  const shownThisWeek = !nav.data || (todayIso >= nav.data.weekStart && todayIso <= nav.data.weekEnd);
  const title = shownThisWeek ? "This week's training load" : "Training load";
  return `
    <div class="training-load-overlay">
      <button class="training-load-overlay-backdrop" type="button" data-action="training-load-athlete-weekly-close" aria-label="Close"></button>
      <section class="panel training-load-athlete-weekly-panel" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
        <div class="training-load-list-head">
          <h3>${escapeHtml(title)}</h3>
          <button class="plain-button icon-button" type="button" data-action="training-load-athlete-weekly-close" aria-label="Close">&times;</button>
        </div>
        ${nav.loading && !nav.data ? `<p class="muted training-load-empty">Loading...</p>` : ""}
        ${nav.error ? `<p class="builder-error">${escapeHtml(nav.error)}</p>` : ""}
        ${nav.data ? renderAthleteWeeklyShellHtml(nav, todayIso) : ""}
      </section>
    </div>
  `;
}

function renderAthleteWeeklyShellHtml(nav, todayIso) {
  const selectedDay = nav.data.days.find((d) => d.date === nav.selectedDate) || nav.data.days[0];
  return `
    <div class="training-load-weekly">
      <div class="training-load-weekly-nav">
        <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-athlete-weekly-prev-week" aria-label="Previous week">&larr;</button>
        <div class="training-load-weekly-range">
          <strong>${escapeHtml(formatDate(nav.data.weekStart))} - ${escapeHtml(formatDate(nav.data.weekEnd))}</strong>
          <button type="button" class="plain-button compact-button training-load-weekly-today-button" data-action="training-load-athlete-weekly-today">Today</button>
        </div>
        <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-athlete-weekly-next-week" aria-label="Next week">&rarr;</button>
      </div>
      <div class="training-load-weekly-strip" role="tablist" aria-label="Select a day">
        ${nav.data.days.map((day) => {
          const isSelected = day.date === selectedDay?.date;
          const isToday = day.date === todayIso;
          const dayNumber = Number(day.date.slice(8, 10));
          const count = day.sessions.length;
          return `
            <button type="button" class="training-load-weekly-day ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" role="tab" aria-selected="${isSelected ? "true" : "false"}" data-action="training-load-athlete-weekly-select-day" data-date="${escapeAttr(day.date)}">
              <span class="training-load-weekly-day-name">${escapeHtml(formatWeekday(day.date))}</span>
              <span class="training-load-weekly-day-number">${dayNumber}</span>
              ${count ? `<span class="training-load-weekly-day-count" aria-hidden="true">${count}</span>` : ""}
            </button>
          `;
        }).join("")}
      </div>
      <div class="training-load-weekly-agenda">
        ${selectedDay && selectedDay.sessions.length
          ? selectedDay.sessions.map((session) => renderAthleteWeeklySessionRowHtml(session, selectedDay.date, todayIso)).join("")
          : `<p class="muted training-load-empty">No training sessions this day.</p>`}
      </div>
    </div>
  `;
}

function renderAthleteWeeklySessionRowHtml(session, date, todayIso) {
  // Future is always disabled (the backend independently enforces this
  // too - see this file's own header comment). A rated session shows its
  // summary but is never clickable again (see renderAthleteSessionRowHtml's
  // own comment on why).
  const isFuture = date > todayIso;
  if (session.rated) {
    return `
      <div class="training-load-session-row">
        <span class="training-load-session-time">${escapeHtml((session.sessionTime || "").slice(0, 5))}</span>
        <span class="training-load-session-main">
          <span class="training-load-session-name">${escapeHtml(sessionLabel(session))}${athleteSourceTag(session)}</span>
        </span>
        <span class="training-load-status-pill training-load-status-rated">${escapeHtml(formatAthleteFeedbackSummary(session.feedback))}</span>
        ${renderRpeAnswerLineHtml(session)}
      </div>
    `;
  }
  if (isFuture) {
    return `
      <div class="training-load-session-row" aria-disabled="true">
        <span class="training-load-session-time">${escapeHtml((session.sessionTime || "").slice(0, 5))}</span>
        <span class="training-load-session-main">
          <span class="training-load-session-name">${escapeHtml(sessionLabel(session))}</span>
        </span>
        <span class="training-load-status-pill training-load-status-unrated">Not yet</span>
      </div>
    `;
  }
  return `
    <button type="button" class="training-load-session-row is-clickable" data-action="training-load-open-rpe-form" data-session-id="${escapeAttr(sessionRowId(session))}" data-rpe-source="${session.source === "scheduled_external" ? "scheduled_external" : "planned"}">
      <span class="training-load-session-time">${escapeHtml((session.sessionTime || "").slice(0, 5))}</span>
      <span class="training-load-session-main">
        <span class="training-load-session-name">${escapeHtml(sessionLabel(session))}${athleteSourceTag(session)}</span>
      </span>
      <span class="training-load-status-pill training-load-status-unrated">Rate session &rsaquo;</span>
    </button>
  `;
}

// ------------------------------------------------------------
// RPE entry form - compact: a discrete 0-10 slider with a clearly shown
// value + anchor descriptor (never 11 giant buttons), a small number
// input for actual duration, a live sRPE preview, and a save button with
// its own loading/double-submit guard.
// ------------------------------------------------------------

export function renderRpeFormHtml(form) {
  if (!form) return "";
  const durationNumber = Number(form.durationMinutes);
  const livePreview = form.durationMinutes !== "" && Number.isFinite(durationNumber) && durationNumber > 0
    ? form.rpe * durationNumber
    : null;
  if (form.mode === "change") return renderRpeChangeFormHtml(form, livePreview);
  if (form.savedFeedback) {
    return `
      <div class="training-load-overlay">
        <button class="training-load-overlay-backdrop" type="button" data-action="training-load-close-rpe-form" aria-label="Close"></button>
        <section class="panel training-load-rpe-panel" role="dialog" aria-modal="true" aria-label="Session rated">
          <p class="eyebrow">Saved</p>
          <h3>${escapeHtml(formatAthleteFeedbackSummary(form.savedFeedback))}</h3>
          <p class="muted">${escapeHtml(sessionLabel(form))}${form.date ? ` · ${escapeHtml(formatDate(form.date))}` : ""}</p>
          <button type="button" class="plain-button compact-button" data-action="training-load-close-rpe-form">Done</button>
        </section>
      </div>
    `;
  }
  return `
    <div class="training-load-overlay">
      <button class="training-load-overlay-backdrop" type="button" data-action="training-load-close-rpe-form" aria-label="Close"></button>
      <section class="panel training-load-rpe-panel" role="dialog" aria-modal="true" aria-label="Rate session">
        <div class="training-load-rpe-head">
          <div>
            <p class="eyebrow">Rate session</p>
            <h3>${escapeHtml(sessionLabel(form, true))}${athleteSourceTag(form)}</h3>
            ${form.date ? `<p class="muted">${escapeHtml(formatDate(form.date))}</p>` : ""}
          </div>
          <button class="plain-button icon-button" type="button" data-action="training-load-close-rpe-form" aria-label="Cancel">&times;</button>
        </div>

        <div class="training-load-rpe-slider-block" data-training-load-slider-block>
          ${renderRpeSliderInnerHtml(form)}
        </div>

        <label class="training-load-rpe-duration-label">
          Actual duration (minutes)
          <input type="number" inputmode="numeric" min="1" max="600" step="1" class="training-load-rpe-duration-input" data-action="training-load-rpe-duration-input" value="${escapeAttr(form.durationMinutes)}" placeholder="e.g. 60">
        </label>

        <p class="training-load-rpe-srpe-preview" data-training-load-srpe-preview>${athleteLoadPreviewHtml(livePreview)}</p>

        <label class="training-load-rpe-note-label">
          Note <span class="muted">(optional)</span>
          <textarea class="training-load-rpe-note-input" data-action="training-load-rpe-note-input" maxlength="500" rows="2" placeholder="How did it feel?">${escapeHtml(form.note)}</textarea>
        </label>

        ${form.error ? `<p class="builder-error">${escapeHtml(form.error)}</p>` : ""}

        <div class="training-load-rpe-actions">
          <button type="button" class="plain-button compact-button" data-action="training-load-close-rpe-form" ${form.saving ? "disabled" : ""}>Cancel</button>
          <button type="button" class="plain-button compact-button training-load-rpe-save" data-action="training-load-rpe-submit" ${form.saving || !isRpeFormValid(form) ? "disabled" : ""}>${form.saving ? "Saving..." : "Save"}</button>
        </div>
      </section>
    </div>
  `;
}

// K4b: the change form (mockup 05, step 3). Filled in with the saved answer;
// one primary action, Save change, off while nothing differs; a result not
// confirmed offers only Check result (the same request again).
function renderRpeChangeFormHtml(form, livePreview) {
  const until = rpeChangeTimeText(form.closesAt);
  if (form.savedFeedback) {
    return `
      <div class="training-load-overlay">
        <button class="training-load-overlay-backdrop" type="button" data-action="training-load-close-rpe-form" aria-label="Close"></button>
        <section class="panel training-load-rpe-panel" role="dialog" aria-modal="true" aria-label="Answer changed">
          <p class="eyebrow">Saved</p>
          <h3>${escapeHtml(`Your RPE: ${form.savedFeedback.rpe} · ${formatAthleteFeedbackSummary(form.savedFeedback).replace(/^RPE \d+ · /, "")}`)}</h3>
          <p class="muted">${escapeHtml(sessionLabel(form))}${form.date ? ` · ${escapeHtml(formatDate(form.date))}` : ""}</p>
          <button type="button" class="plain-button compact-button" data-action="training-load-close-rpe-form">Done</button>
        </section>
      </div>
    `;
  }
  const frozen = form.saving || form.unconfirmed || form.locked;
  const sentAt = form.original?.submittedAt ? rpeChangeTimeText(form.original.submittedAt) : "";
  const primary = form.locked
    ? `<button type="button" class="plain-button compact-button" data-action="training-load-close-rpe-form">Done</button>`
    : form.unconfirmed
      ? `<button type="button" class="plain-button compact-button training-load-rpe-save" data-action="training-load-rpe-submit" ${form.saving ? "disabled" : ""}>${form.saving ? "Checking..." : "Check result"}</button>`
      : `<button type="button" class="plain-button compact-button training-load-rpe-save" data-action="training-load-rpe-submit" ${form.saving || !isRpeFormValid(form) || rpeChangeIsUnchanged(form) ? "disabled" : ""}>${form.saving ? "Saving..." : "Save change"}</button>`;
  return `
    <div class="training-load-overlay">
      <button class="training-load-overlay-backdrop" type="button" data-action="training-load-close-rpe-form" aria-label="Close"></button>
      <section class="panel training-load-rpe-panel" role="dialog" aria-modal="true" aria-label="Change your RPE">
        <div class="training-load-rpe-head">
          <div>
            <h3>${escapeHtml(`Change your RPE · ${sessionLabel(form)}`)}${renderOutsidePlanTagHtml(form)}</h3>
            <p class="muted">${form.dateLabel ? `${escapeHtml(form.dateLabel)} · ` : form.date ? `${escapeHtml(formatDate(form.date))} · ` : ""}Your answer: ${escapeHtml(String(form.original?.rpe ?? ""))}${sentAt ? `, sent at ${escapeHtml(sentAt)}` : ""}.</p>
          </div>
          <button class="plain-button icon-button" type="button" data-action="training-load-close-rpe-form" aria-label="Cancel">&times;</button>
        </div>
        <fieldset class="training-load-rpe-change-fields"${frozen ? " disabled" : ""}>
          <div class="training-load-rpe-slider-block" data-training-load-slider-block>
            ${renderRpeSliderInnerHtml(form)}
          </div>
          <label class="training-load-rpe-duration-label">
            Duration (minutes)
            <input type="number" inputmode="numeric" min="1" max="600" step="1" class="training-load-rpe-duration-input" data-action="training-load-rpe-duration-input" value="${escapeAttr(form.durationMinutes)}">
          </label>
          <p class="training-load-rpe-srpe-preview" data-training-load-srpe-preview>${athleteLoadPreviewHtml(livePreview)}</p>
          <label class="training-load-rpe-note-label">
            Note <span class="muted">(optional)</span>
            <textarea class="training-load-rpe-note-input" data-action="training-load-rpe-note-input" maxlength="500" rows="2">${escapeHtml(form.note)}</textarea>
          </label>
        </fieldset>
        ${form.locked ? "" : `<p class="muted training-load-rpe-change-until">${until ? `You can change it until ${escapeHtml(until)}. ` : ""}${escapeHtml(RPE_CHANGE_COACH_SEES)}</p>`}
        ${form.error ? `<p class="builder-error" role="alert">${escapeHtml(form.error)}</p>` : ""}
        <div class="training-load-rpe-actions">
          ${form.locked ? "" : `<button type="button" class="plain-button compact-button" data-action="training-load-close-rpe-form" ${form.saving ? "disabled" : ""}>Cancel</button>`}
          ${primary}
        </div>
      </section>
    </div>
  `;
}

export function isRpeFormValid(form) {
  const duration = Number(form.durationMinutes);
  return Number.isInteger(form.rpe) && form.rpe >= 0 && form.rpe <= 10
    && form.durationMinutes !== "" && Number.isInteger(duration) && duration >= 1 && duration <= 600;
}

// Targeted-patch inner markup for the slider block, so dragging it never
// re-renders the whole form (losing slider focus/drag state) - mirrors
// this app's existing convention for continuous-input controls (see
// tests-actions.js's own slider-drag handling).
export function renderRpeSliderInnerHtml(form) {
  return `
    <div class="training-load-rpe-slider-value">
      <span class="training-load-rpe-slider-number">${form.rpe}</span>
      <span class="training-load-rpe-slider-descriptor">${escapeHtml(rpeDescriptor(form.rpe))}</span>
    </div>
    <input type="range" min="0" max="10" step="1" value="${form.rpe}" class="training-load-rpe-slider" data-action="training-load-rpe-slider-input" aria-label="RPE (0 to 10)" aria-valuenow="${form.rpe}" aria-valuetext="${escapeAttr(`${form.rpe} - ${rpeDescriptor(form.rpe)}`)}">
    <div class="training-load-rpe-slider-anchors">
      <span>0 Rest</span>
      <span>5 Moderate</span>
      <span>10 Max</span>
    </div>
  `;
}

// ------------------------------------------------------------
// Coach: "Training load" - Schedule + Data & Analysis (Overview /
// Activities / Athletes / Dashboards); the weekly shell below is used by
// Schedule and Athletes (internal section keys "schedule"/"results"), same
// organizational shape as the Tests weekly calendar (Prev/Next/Today, a
// 7-day strip, a selected-day agenda) but its OWN markup/classes - never
// tests-view.js's renderWeeklyShellHtml or its CSS.
// ------------------------------------------------------------

function trainingLoadTodayIso() {
  return localDateIso();
}

function formatWeekRangeLabel(weekStart, weekEnd) {
  return `${formatDate(weekStart)} - ${formatDate(weekEnd)}`;
}

// Shared by the weekly day-strip shell below AND the Athletes overview's
// own per-athlete list (item 3 correction) - both need the exact same
// Prev/Today/Next week navigation, but the overview has no day-strip/
// agenda of its own (it lists athletes, not a single day's sessions).
function renderTrainingLoadWeekNavHeaderHtml(section, weekStart, weekEnd) {
  return `
    <div class="training-load-weekly-nav">
      <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-weekly-prev-week" data-section="${section}" aria-label="Previous week">&larr;</button>
      <div class="training-load-weekly-range">
        <strong>${escapeHtml(formatWeekRangeLabel(weekStart, weekEnd))}</strong>
        <button type="button" class="plain-button compact-button training-load-weekly-today-button" data-action="training-load-weekly-today" data-section="${section}">Today</button>
      </div>
      <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-weekly-next-week" data-section="${section}" aria-label="Next week">&rarr;</button>
      ${section === "schedule" ? '<button type="button" class="plain-button compact-button" data-action="training-load-schedule-toggle-month">Month view</button>' : ""}
    </div>
  `;
}

// Correction round 3 (gap 4): `stale` is true when this section's own
// `nav.loading` AND `nav.data` are BOTH truthy at once - i.e. a cache
// entry was just invalidated (a mutation succeeded, or the coach's own
// TTL-driven background refresh kicked in) and a fresh fetch is now in
// flight, but the LAST successfully-loaded payload is still what's being
// shown underneath. Before this, that window rendered the OLD payload
// with no visual cue at all, actionable RPE toggle/resolve buttons fully
// clickable against data that might already be wrong (e.g. the master
// toggle was just confirmed OFF, but a still-actionable-looking row could
// be clicked before the real, now-inactive state lands). This never
// touches the "genuinely fresh cache hit, TTL not yet expired" path
// (nav.loading stays false there - see loadTrainingLoadWeeklyInto's own
// showLoading, only ever called on a real cache miss) - the existing fast
// section-switching/shared-cache-hit behavior is completely unaffected.
function renderTrainingLoadWeeklyShellHtml({ section, days, weekStart, weekEnd, selectedDate, renderSessionRow, emptyAgendaText, agendaHeaderExtra = "", stale = false }) {
  const todayIso = trainingLoadTodayIso();
  const selectedDay = days.find((d) => d.date === selectedDate) || days[0];
  return `
    <div class="training-load-weekly ${stale ? "is-stale" : ""}">
      ${renderTrainingLoadWeekNavHeaderHtml(section, weekStart, weekEnd)}
      <div class="training-load-weekly-strip" role="tablist" aria-label="Select a day">
        ${days.map((day) => renderTrainingLoadStripDayHtml(section, day, day.date === selectedDay?.date, todayIso)).join("")}
      </div>
      <div class="training-load-weekly-agenda">
        ${stale ? `<p class="muted training-load-stale-banner" role="status">Refreshing&hellip;</p>` : ""}
        ${agendaHeaderExtra}
        ${section === "schedule" && selectedDay?.sessions.length ? `<p class="tl-day-breakdown">${scheduleRpeCounts(selectedDay.sessions)}</p>` : ""}
        ${selectedDay && selectedDay.sessions.length
          ? selectedDay.sessions.map((session) => renderSessionRow(session, selectedDay.date, stale)).join("")
          : `<p class="muted training-load-empty">${escapeHtml(emptyAgendaText)}</p>`}
      </div>
    </div>
  `;
}

function renderTrainingLoadStripDayHtml(section, day, isSelected, todayIso) {
  const isToday = day.date === todayIso;
  const dayNumber = Number(day.date.slice(8, 10));
  const count = day.sessions.length;
  return `
    <button type="button" class="training-load-weekly-day ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" role="tab" aria-selected="${isSelected ? "true" : "false"}" data-action="training-load-weekly-select-day" data-section="${section}" data-date="${escapeAttr(day.date)}" aria-label="${escapeAttr(formatWeekday(day.date))} ${dayNumber}${count ? `, ${count} session${count === 1 ? "" : "s"}` : ""}${section === "schedule" && count ? ", " + scheduleRpeCounts(day.sessions) : ""}">
      <span class="training-load-weekly-day-name">${escapeHtml(formatWeekday(day.date))}</span>
      <span class="training-load-weekly-day-number">${dayNumber}</span>
      ${count ? `<span class="training-load-weekly-day-count" aria-hidden="true">${count}</span>` : ""}
    </button>
  `;
}

// A disabled+unrated session, OR one whose governing workspace(s)
// currently have automatic planned RPE off (v9), was never actually a
// rating request in the first place - each of the two OFF reasons gets
// its own distinct, informational (never pending) label, so a row is
// never left looking actionable while the master switch is off but
// LOOKING like a normal "session-level off" the coach could just
// individually flip back on.
// Training Activity Integration 2A: `session.status` (backend-computed,
// GET /weekly - see routes/trainingLoad.js) is now the single source of
// truth for the 4 non-rated states below - never re-derived here from
// the individual booleans, so this label can never quietly disagree with
// `actionable` (which feeds the rated/expected denominator).
function plannedStatusLabel(session) {
  if (session.rated) return { label: formatFeedbackSummary(session.feedback), cls: "rated" };
  // (correction round 2) A plan whose ownership was never resolved is a
  // DIFFERENT situation from "the workspace switch is off" - the coach
  // needs to explicitly assign a workspace, not just flip the switch (see
  // renderScheduleSessionRowHtml's own "Use current workspace for RPE"
  // control below). Checked first so it's never mislabeled as a plain
  // switch-off - an unresolved plan reads workspacePlannedRpeEnabled=
  // false too (it can never match any real settings row), but that's not
  // the actionable reason here.
  if (session.ownershipUnresolved) return { label: "RPE workspace not assigned", cls: "off" };
  if (session.status === "not_tracked") return { label: "Not tracked", cls: "off" };
  if (session.status === "tracked_rpe_off") return { label: "Tracked · RPE off", cls: "off" };
  if (session.status === "workspace_off") return { label: "Workspace automatic RPE off", cls: "off" };
  return { label: "Not rated", cls: "unrated" };
}

// Schedule: a read-only projection of training sessions from active
// Weekly plans - a click opens the EXISTING Weekly plan/session view
// (data-action="training-load-open-weekly-plan"), never a separate RPE-
// specific schedule screen. A historical (session-deleted) row has no
// live session left to open, so it renders as a plain, non-clickable row.
// Training Activity Integration 2A: the 4 explicit states - NOT TRACKED /
// TRACKED · RPE OFF / TRACKED · RPE ON / WORKSPACE AUTOMATIC RPE OFF -
// driven by the SAME backend-computed `session.status` plannedStatusLabel
// above uses, never a second, independently-derived copy of that logic.
// "OUTSIDE PLAN" (external sessions) is a separate row kind, its own
// badge just below.
function renderScheduleRpeStateBadgeHtml(session) {
  const isOn = session.status === "tracked_rpe_on";
  const label = session.status === "not_tracked" ? "NOT TRACKED"
    : session.status === "tracked_rpe_off" ? "TRACKED &middot; RPE OFF"
    : session.status === "workspace_off" ? "WORKSPACE AUTOMATIC RPE OFF"
    : "TRACKED &middot; RPE ON";
  return `<span class="training-load-rpe-state-badge ${isOn ? "is-on" : "is-off"}">${label}</span>`;
}

function renderOutsidePlanBadgeHtml() {
  return `<span class="training-load-rpe-state-badge is-outside">OUTSIDE PLAN</span>`;
}

// An external row's own status label - explicit, never re-derived from
// row presence (GET /weekly returns a paused/cancelled row to the coach
// unfiltered now, for management visibility - see that route's own
// comment). A completed result always wins, regardless of what later
// happened to its schedule.
function externalStatusLabel(session) {
  if (session.rated) return { label: formatFeedbackSummary(session.feedback), cls: "rated" };
  if (session.scheduleStatus === "paused") return { label: "Paused", cls: "off" };
  if (session.scheduleStatus === "cancelled") return { label: "Cancelled", cls: "off" };
  if (!session.actionable) return { label: "Not rated", cls: "off" };
  return { label: "Not rated", cls: "unrated" };
}

function renderScheduleSessionRowHtml(session, date, stale = false) {
  const isExternal = session.source === "scheduled_external";
  const status = isExternal ? externalStatusLabel(session) : plannedStatusLabel(session);
  // A planned row opens the existing Weekly plan view; an OUTSIDE PLAN row
  // opens this schedule's own detail (Edit/Pause/Resume/Cancel/Schedule
  // again) instead - the two click targets are never interchangeable.
  const clickable = isExternal || !session.historical;
  const attrs = isExternal
    ? `type="button" data-action="training-load-open-external-schedule" data-schedule-id="${escapeAttr(session.scheduleId)}" ${stale ? "disabled" : ""}`
    : clickable
      ? `type="button" data-action="training-load-open-weekly-plan" data-athlete-id="${escapeAttr(session.athleteId)}" data-date="${escapeAttr(date)}" ${stale ? "disabled" : ""}`
      : "";
  const Tag = clickable ? "button" : "div";
  const canToggle = !isExternal && clickable && session.sessionId;
  // (correction round 2) An unresolved plan's own resolution control
  // takes priority over the ordinary per-session RPE on/off toggle - the
  // per-session flag is moot until the plan has a real workspace at all
  // (see plannedStatusLabel's own comment on why this is a different
  // situation from the workspace switch being off). planId, never
  // sessionId - resolution is a PLAN-level action; every session under
  // the same unresolved plan resolves together, in one request.
  const needsOwnershipResolution = !isExternal && !session.historical && session.ownershipUnresolved && session.planId;
  const resolving = state.trainingLoad.resolvingOwnership;
  return `
    <div class="training-load-schedule-row ${stale ? "is-stale" : ""}">
      <${Tag} class="training-load-session-row ${clickable ? "is-clickable" : ""}" ${attrs}>
        <span class="training-load-session-time">${escapeHtml((session.sessionTime || "").slice(0, 5))}</span>
        <span class="training-load-session-main">
          <span class="training-load-session-name">${escapeHtml(session.athleteName)}</span>
          <span class="training-load-session-subtitle">${escapeHtml(sessionLabel(session))}${session.historical ? " · from a since-changed plan" : ""}</span>
        </span>
        <span class="training-load-status-pill training-load-status-${status.cls}">${escapeHtml(status.label)}</span>
      </${Tag}>
      ${needsOwnershipResolution ? `
        <div class="training-load-schedule-row-toggle">
          <span class="training-load-rpe-state-badge is-off">RPE WORKSPACE NOT ASSIGNED</span>
          ${session.canResolveOwnership ? `
            <button type="button" class="plain-button compact-button" data-action="training-load-resolve-plan-ownership" data-plan-id="${escapeAttr(session.planId)}" ${resolving || stale ? "disabled" : ""}>
              Use current workspace for RPE
            </button>
          ` : `
            <span class="muted training-load-master-toggle-off-note">Ask the plan creator or administrator to assign its RPE workspace</span>
          `}
        </div>
      ` : canToggle ? `
        <div class="training-load-schedule-row-toggle">
          ${renderScheduleRpeStateBadgeHtml(session)}
          <button type="button" class="plain-button compact-button" data-action="training-load-toggle-session-tracking" data-session-id="${escapeAttr(session.sessionId)}" data-currently-enabled="${session.trainingLoadEnabled === true ? "true" : "false"}" ${stale ? "disabled" : ""}>
            ${session.trainingLoadEnabled === true ? "Turn tracking off" : "Turn tracking on"}
          </button>
          <button type="button" class="plain-button compact-button" data-action="training-load-toggle-session-rpe" data-session-id="${escapeAttr(session.sessionId)}" data-currently-enabled="${(session.actionable ?? session.rpeEnabled) !== false ? "true" : "false"}" ${stale || session.trainingLoadEnabled !== true ? "disabled" : ""} title="${session.trainingLoadEnabled === true ? "" : "Turn tracking on first"}">
            ${(session.actionable ?? session.rpeEnabled) !== false ? "Turn RPE off" : "Request RPE"}
          </button>
        </div>
      ` : ""}
      ${isExternal ? `<div class="training-load-schedule-row-toggle">${renderOutsidePlanBadgeHtml()}</div>` : ""}
    </div>
  `;
}

export function scheduleRpeCounts(sessions) {
  const requested = sessions.filter(row => row.rated || row.actionable ||
    (row.source === "scheduled_external" && row.scheduleStatus === "active" && row.assignmentStatus === "missed")).length;
  const rated = sessions.filter(row => row.rated).length;
  return requested ? "RPE " + rated + "/" + requested + " answered" : "No RPE requests";
}

function renderScheduleMonthHtml(nav) {
  const month = nav.month;
  const grid = buildWeeklyCalendarMonth(month.cursor, new Map());
  const today = trainingLoadTodayIso();
  const days = new Map([...month.weeks.values()].flat().map((day) => [day.date, day.sessions]));
  const date = nav.selectedDate || month.cursor;
  const sessions = days.get(date) || [];
  const selectedWeekReady = month.weeks.has(weekMondayIso(date));
  return `
    <div class="training-load-weekly">
      <div class="training-load-weekly-nav tl-calendar-nav">
        <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-schedule-prev-month" aria-label="Previous month">&larr;</button>
        <div class="training-load-weekly-range">
          <strong>${escapeHtml(grid.label)}</strong>
          <button type="button" class="plain-button compact-button" data-action="training-load-weekly-today" data-section="schedule">Today</button>
        </div>
        <button type="button" class="plain-button icon-button training-load-weekly-arrow" data-action="training-load-schedule-next-month" aria-label="Next month">&rarr;</button>
        <button type="button" class="plain-button compact-button" data-action="training-load-schedule-toggle-month">Week view</button>
      </div>
      <div class="tl-calendar-month-grid">
        <div class="tl-calendar-month-weekday-row" aria-hidden="true">${CALENDAR_WEEKDAY_LABELS.map((day) => `<span>${day}</span>`).join("")}</div>
        <div class="tl-calendar-month-days" aria-label="Select a day">
          ${grid.days.map((day) => {
            const count = days.get(day.date)?.length || 0;
            return `<button type="button" class="tl-calendar-month-day${day.isOutside ? " is-outside" : ""}${day.date === date ? " is-selected" : ""}${day.date === today ? " is-today" : ""}" data-action="training-load-weekly-select-day" data-section="schedule" data-date="${day.date}" aria-pressed="${day.date === date}" aria-label="${escapeAttr(formatDate(day.date))}${count ? `, ${count} ${count === 1 ? "entry" : "entries"}, ${scheduleRpeCounts(days.get(day.date))}` : ""}">
              <span class="tl-calendar-month-day-number">${day.dayNumber}</span>
              ${count ? `<span class="tl-calendar-month-badge">${count} ${count === 1 ? "entry" : "entries"}</span><span class="tl-month-count tl-month-count--schedule" aria-hidden="true">${count}</span>` : ""}
            </button>`;
          }).join("")}
        </div>
      </div>
      <div class="training-load-weekly-agenda">
        ${month.loading ? '<p class="muted" role="status">Loading RPE schedule&hellip;</p>' : ""}
        ${month.incomplete ? '<p role="status">Some dates could not be loaded. <button type="button" class="plain-button compact-button" data-action="training-load-schedule-retry-month">Try again</button></p>' : ""}
        ${sessions.length ? `<p class="tl-day-breakdown">${scheduleRpeCounts(sessions)}</p>` : ""}
        ${sessions.length ? sessions.map((session) => renderScheduleSessionRowHtml(session, date, month.loading)).join("")
          : selectedWeekReady ? '<p class="muted training-load-empty">No RPE entries for this day.</p>' : ""}
      </div>
    </div>`;
}

function renderScheduleWeeklyCalendarHtml() {
  const nav = state.trainingLoad.weekly.schedule;
  if (nav.month) return renderScheduleMonthHtml(nav);
  const weekStart = nav.weekStart || nav.data?.weekStart || weekMondayIso(trainingLoadTodayIso());
  const weekEnd = addDaysIso(weekStart, 6);
  const byDate = new Map((nav.data?.days || []).map((day) => [day.date, day]));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDaysIso(weekStart, index);
    return byDate.get(date) || { date, sessions: [] };
  });
  return renderTrainingLoadWeeklyShellHtml({
    section: "schedule",
    days,
    weekStart,
    weekEnd,
    selectedDate: nav.selectedDate || trainingLoadTodayIso(),
    emptyAgendaText: nav.error || (nav.loading || !nav.data || nav.data.weekStart !== weekStart
      ? "Loading RPE schedule…" : "No RPE entries for this day."),
    renderSessionRow: renderScheduleSessionRowHtml,
    stale: Boolean(nav.loading && nav.data),
  });
}

// (v9) Workspace-level master toggle - compact, no large colored surface
// (matches the existing Notifications switch row this reuses the exact
// CSS classes of - tests-notification-row/-switch/-switch-knob/-row-
// label, already this module's own "compact Training Load control"
// convention). Renders disabled (never clickable) until the real current
// value has actually loaded, so a coach can never flip it against an
// unknown starting state - see this control's own action handler.
// (correction round 2/4) Every plan currently visible in the Schedule
// tab's own loaded week whose ownership is unresolved AND that THIS
// account could actually resolve (canResolveOwnership - the plan's own
// original creator, or a platform override; see routes/trainingLoad.js's
// own canResolvePlanOwnership) - deduplicated by planId (several
// sessions can share one plan). Drives both the master toggle's own
// "still N unassigned" note below (so ON never looks like a silently
// broken switch while real sessions stay inactive) and the bulk-resolve
// action - always an explicit, currently-VISIBLE, ACTUALLY-RESOLVABLE
// set, never "every unresolved plan this coach could ever reach" and
// never one this account isn't the creator of. This is a display/
// convenience filter only - the backend re-authorizes every plan id
// itself regardless of what the frontend sends (see resolvePlanOwnership's
// own comment in training-load-data.js).
function collectVisibleUnresolvedPlanIds() {
  const data = state.trainingLoad.weekly.schedule.data;
  if (!data) return [];
  const ids = [];
  const seen = new Set();
  for (const day of data.days) {
    for (const session of day.sessions) {
      if (session.ownershipUnresolved && session.canResolveOwnership && session.planId && !seen.has(session.planId)) {
        seen.add(session.planId);
        ids.push(session.planId);
      }
    }
  }
  return ids;
}

export function renderPlannedRpeMasterToggleHtml() {
  const setting = state.trainingLoad.plannedRpeSetting;
  const checked = setting.enabled === true;
  const disabled = setting.saving || !setting.loaded;
  const unresolvedPlanIds = checked ? collectVisibleUnresolvedPlanIds() : [];
  const resolving = state.trainingLoad.resolvingOwnership;
  return `
    <div class="training-load-master-toggle">
      <div class="tests-notification-row">
        <button type="button" class="tests-notification-switch ${checked ? "is-on" : ""}" role="switch" aria-checked="${checked ? "true" : "false"}" aria-label="Automatically collect RPE for planned sessions" data-action="training-load-toggle-planned-rpe-master" ${disabled ? "disabled" : ""}>
          <span class="tests-notification-switch-knob" aria-hidden="true"></span>
        </button>
        <span class="tests-notification-row-label">
          Automatically collect RPE for planned sessions
          <span class="muted training-load-master-toggle-hint">Individual requests still work when automatic collection is off.</span>
        </span>
      </div>
      ${setting.error ? `<p class="builder-error">${escapeHtml(setting.error)}</p>` : ""}
      ${state.trainingLoad.resolveOwnershipError ? `<p class="builder-error">${escapeHtml(state.trainingLoad.resolveOwnershipError)}</p>` : ""}
      ${setting.loaded && !checked ? `<p class="muted training-load-master-toggle-off-note">Automatic planned RPE is off</p>` : ""}
      ${setting.loaded && checked && unresolvedPlanIds.length ? `
        <div class="training-load-unresolved-banner">
          <p class="muted training-load-master-toggle-off-note">${unresolvedPlanIds.length === 1 ? "1 plan" : `${unresolvedPlanIds.length} plans`} in this view ${unresolvedPlanIds.length === 1 ? "has" : "have"} no RPE workspace assigned yet, so automatic RPE stays off for ${unresolvedPlanIds.length === 1 ? "it" : "them"}.</p>
          <button type="button" class="plain-button compact-button" data-action="training-load-resolve-all-unresolved" data-plan-ids="${escapeAttr(unresolvedPlanIds.join(","))}" ${resolving ? "disabled" : ""}>
            Assign current workspace to ${unresolvedPlanIds.length === 1 ? "this plan" : `all ${unresolvedPlanIds.length} plans`}
          </button>
        </div>
      ` : ""}
    </div>
  `;
}

// Phase D: the rated/expected collection-status count moved HERE from
// Athletes (it's "how much have I collected", not a value/trend) - reuses
// computeWeeklyAggregates unchanged against Schedule's own already-loaded
// weekly payload (state.trainingLoad.weekly.schedule.data), never a new
// endpoint or a second copy of that math.
function renderScheduleCollectionStatusHtml() {
  const nav = state.trainingLoad.weekly.schedule;
  if (nav.month || !nav.data || (nav.weekStart && nav.data.weekStart !== nav.weekStart)) return "";
  const agg = computeWeeklyAggregates(nav.data);
  if (!agg.plannedCount) return "";
  return `<p class="training-load-collection-status">${agg.ratedCount}/${agg.plannedCount} <span class="muted">sessions rated this week</span></p>`;
}

export function renderTrainingLoadScheduleHtml() {
  const canManage = canManageExternalSchedules();
  const formOpen = canManage && state.trainingLoad.scheduleForm;
  const overlayOpen = Boolean(formOpen || state.trainingLoad.scheduleDetail);
  return `
    ${!overlayOpen ? renderPlannedRpeMasterToggleHtml() : ""}
    ${!overlayOpen ? renderScheduleCollectionStatusHtml() : ""}
    ${canManage && !formOpen ? `<div class="training-load-schedule-toolbar">
      <button type="button" class="plain-button" data-action="training-load-open-schedule-form">New RPE session</button>
    </div>` : ""}
    ${formOpen ? renderExternalScheduleFormHtml() : ""}
    ${!formOpen && state.trainingLoad.scheduleDetail ? renderExternalScheduleDetailHtml() : ""}
    ${!overlayOpen ? renderScheduleWeeklyCalendarHtml() : ""}
  `;
}

// Results: only SUBMITTED entries - computed entirely client-side from the
// same weekly payload (no extra aggregate endpoint - see backend/src/
// routes/trainingLoad.js's own header comment on why one weekly GET is
// enough). No new charting library - the 7-day load bar is plain CSS.
function computeWeeklyAggregates(data) {
  const allSessions = data.days.flatMap((day) => day.sessions);
  const rated = allSessions.filter((s) => s.rated);
  const totalSrpe = rated.reduce((sum, s) => sum + s.feedback.srpe, 0);
  const totalDuration = rated.reduce((sum, s) => sum + s.feedback.durationMinutes, 0);
  const avgRpe = rated.length ? rated.reduce((sum, s) => sum + s.feedback.rpe, 0) / rated.length : null;
  const dailySrpe = data.days.map((day) => ({
    date: day.date,
    srpe: day.sessions.filter((s) => s.rated).reduce((sum, s) => sum + s.feedback.srpe, 0),
  }));
  // Per-session RPE opt-out, AND (v9) the workspace-level master toggle -
  // a disabled session, or one whose governing workspace(s) currently
  // have automatic planned RPE off, was never actually asking to be
  // rated, so it must never count toward the "rated/planned" completion
  // denominator. One that already has a result still counts - it's
  // already in `rated` above either way. Same rule for a paused/
  // cancelled external row that was never rated - GET /weekly returns it
  // to the coach unfiltered (Schedule needs it for management), but it
  // was never a real pending request. Both sources now carry their own
  // real, backend-computed `actionable` field (never re-derived here),
  // so this is a single uniform check across planned and external rows.
  const countedTowardPlanned = allSessions.filter((s) => s.rated || s.actionable);
  return { totalSrpe, totalDuration, avgRpe, ratedCount: rated.length, plannedCount: countedTowardPlanned.length, dailySrpe };
}

function renderTrainingLoadBarChartHtml(dailySrpe) {
  const max = Math.max(1, ...dailySrpe.map((d) => d.srpe));
  return `
    <div class="training-load-bar-chart" role="img" aria-label="Daily training load for the week">
      ${dailySrpe.map((d) => {
        const heightPct = d.srpe ? Math.max(6, Math.round((d.srpe / max) * 100)) : 0;
        return `
          <div class="training-load-bar-col" title="${escapeAttr(formatDayMonth(d.date))}: ${escapeAttr(formatSrpe(d.srpe))}">
            <div class="training-load-bar-track"><div class="training-load-bar-fill" style="height:${heightPct}%"></div></div>
            <span class="training-load-bar-label">${escapeHtml(formatWeekday(d.date).slice(0, 1))}</span>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderResultsSessionRowHtml(session) {
  return `
    <div class="training-load-session-row">
      <span class="training-load-session-time">${escapeHtml((session.sessionTime || "").slice(0, 5))}</span>
      <span class="training-load-session-main">
        <span class="training-load-session-name">${escapeHtml(session.athleteName)}${renderOutsidePlanTagHtml(session, { word: "Outside plan" })}</span>
        <span class="training-load-session-subtitle">${escapeHtml(sessionLabel(session))}${session.historical ? " · from a since-changed plan" : ""}</span>
      </span>
      <span class="training-load-status-pill training-load-status-rated">${escapeHtml(formatFeedbackSummary(session.feedback))}</span>
    </div>
  `;
}

// ------------------------------------------------------------
// External (outside-plan) RPE scheduling - "New RPE session" on the
// Schedule tab. Same visual language as the rest of this module (white/
// grey surfaces, neutral borders, the accent color only for a small
// indicator/active state - explicitly NEVER a large green surface), and
// the same Dates/Daily calendar + Builder-style Clubs/Teams/Athletes
// recipient picker shape WELLNESS's own schedule form already established
// (tests-view.js), rebuilt here against this module's own state/actions -
// never importing from tests-view.js/state.tests (see this file's own
// header comment on why the two features stay fully independent).
//
// The calendar here is deliberately click-only (no drag-select) - a real,
// working three-mode picker (multi/range/single, exactly WELLNESS's own
// modes), just without replicating its lower-level mousedown/mouseover/
// mouseup drag-tracking machinery, which the spec never actually required
// ("same calendar picker" as a concept, not byte-for-byte the same
// interaction). Range mode uses a two-click anchor: the first click starts
// a fresh range (start=end=that day), the second confirms start..end
// (sorted) and clears the anchor - the next click after that starts over.
// ------------------------------------------------------------

const EXTERNAL_EVENT_TYPES = [
  { value: "team_training", label: "Team training" },
  { value: "individual", label: "Individual" },
  { value: "gym", label: "Gym" },
  { value: "rehabilitation", label: "Rehabilitation" },
  { value: "match", label: "Match" },
  { value: "other", label: "Other" },
];

export function externalCalendarMode(form) {
  if (form.scheduleKind === "specific_dates") return "multi";
  if (form.scheduleKind === "daily") return "range";
  return "single";
}

function externalRangeDateSet(start, end) {
  if (!start || !end) return new Set();
  const [from, to] = start <= end ? [start, end] : [end, start];
  const result = new Set();
  const cursor = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  while (cursor <= last) {
    result.add(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

export function externalCalendarSelectedSet(form) {
  const mode = externalCalendarMode(form);
  if (mode === "multi") return new Set(form.selectedDates);
  return externalRangeDateSet(form.startDate, form.endDate);
}

function formatShortDate(iso) {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function externalCalendarToggleLabel(form) {
  const mode = externalCalendarMode(form);
  if (mode === "multi") {
    const count = form.selectedDates.length;
    return count ? `${count} date${count === 1 ? "" : "s"} selected` : "Pick dates";
  }
  if (!form.startDate || !form.endDate) return mode === "range" ? "Pick start and end dates" : "Pick a date";
  if (mode === "range") {
    return form.startDate === form.endDate
      ? `Daily · ${formatShortDate(form.startDate)}`
      : `Daily · ${formatShortDate(form.startDate)} – ${formatShortDate(form.endDate)}`;
  }
  return formatShortDate(form.startDate);
}

const CALENDAR_WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function renderExternalCalendarSelectedHtml(form) {
  const mode = externalCalendarMode(form);
  if (mode !== "multi") {
    if (!form.startDate || !form.endDate) {
      return `<p class="muted">${mode === "range" ? "Click a day, then click again to set the end." : "Click a day to pick the date."}</p>`;
    }
    return `<p class="muted training-load-calendar-count">${escapeHtml(externalCalendarToggleLabel(form))}</p>`;
  }
  const dates = form.selectedDates.slice().sort();
  if (!dates.length) return `<p class="muted">No dates selected yet - click a day to add it.</p>`;
  return `
    <p class="muted training-load-calendar-count">${dates.length} date${dates.length === 1 ? "" : "s"} selected</p>
    <div class="training-load-calendar-chips">
      ${dates.map((iso) => `
        <button type="button" class="training-load-calendar-chip" data-action="training-load-calendar-remove-date" data-date="${escapeAttr(iso)}" title="Remove ${escapeAttr(iso)}">
          ${escapeHtml(iso)} &times;
        </button>
      `).join("")}
    </div>
  `;
}

function renderExternalCalendarHtml(form) {
  const timezone = form.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const monthIso = form.calendarMonth || localMonthIsoInTimeZone(timezone);
  const cells = monthMatrixIso(monthIso);
  const [year, month] = monthIso.split("-").map(Number);
  const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const todayIso = localDateIsoInTimeZone(timezone);
  const selected = externalCalendarSelectedSet(form);
  return `
    <div class="training-load-calendar" data-training-load-calendar>
      <div class="training-load-calendar-head">
        <div class="training-load-calendar-head-nav">
          <button type="button" class="plain-button icon-button" data-action="training-load-calendar-prev-month" aria-label="Previous month">&larr;</button>
          <strong>${escapeHtml(monthLabel)}</strong>
          <button type="button" class="plain-button icon-button" data-action="training-load-calendar-next-month" aria-label="Next month">&rarr;</button>
        </div>
      </div>
      <div class="training-load-calendar-weekdays tl-calendar-month-weekday-row" aria-hidden="true">${CALENDAR_WEEKDAY_LABELS.map((label) => `<span>${label}</span>`).join("")}</div>
      <div class="training-load-calendar-grid tl-calendar-month-days" data-training-load-calendar-grid>
        ${cells.map((iso) => {
          if (!iso) return `<span class="training-load-calendar-day-blank" aria-hidden="true"></span>`;
          const isPast = iso < todayIso;
          const isSelected = selected.has(iso);
          const dayNumber = Number(iso.slice(8, 10));
          return `<button type="button" class="training-load-calendar-day tl-calendar-month-day${isSelected ? " is-selected" : ""}${iso === todayIso ? " is-today" : ""}" data-action="training-load-calendar-day-click" data-date="${escapeAttr(iso)}" aria-label="${escapeAttr(formatDate(iso))}" aria-pressed="${isSelected}"${iso === todayIso ? ' aria-current="date"' : ""}${isPast ? " disabled" : ""}><span class="tl-calendar-month-day-number">${dayNumber}</span></button>`;
        }).join("")}
      </div>
      <div class="training-load-calendar-selected" data-training-load-calendar-selected>
        ${renderExternalCalendarSelectedHtml(form)}
      </div>
    </div>
  `;
}

function renderExternalCalendarSectionHtml(form) {
  return `
    <div class="training-load-calendar-section">
      ${form.calendarOpen ? renderExternalCalendarHtml(form) : `<p class="training-load-calendar-closed-summary muted" data-training-load-calendar-toggle-label>${escapeHtml(externalCalendarToggleLabel(form))}</p>`}
    </div>
  `;
}

// Hardening correction (item 10): editing an existing schedule used to
// still render the full click-to-pick calendar, but submit silently
// stripped dates/startDate/scheduleKind before sending the PATCH - a
// control that looked fully functional while the backend quietly
// ignored whatever it was clicked to. None of these three kinds accept
// a genuinely new date/date-set through Edit (only Schedule again
// does, via the real interactive calendar above) - a recurring
// schedule's own END date is the one exception, since PATCH really
// does apply it, so that's a real editable input, not a display value.
function renderExternalScheduleReadOnlyDatesHtml(form) {
  if (form.scheduleKind === "daily") {
    return `
      <div class="training-load-dates-readonly">
        <p class="muted">Starts <strong>${escapeHtml(formatShortDate(form.startDate))}</strong> (fixed - use Schedule again for a different start date)</p>
        <label class="search-field">
          <span>Ends</span>
          <input type="date" name="endDate" value="${escapeAttr(form.endDate)}" min="${escapeAttr(form.startDate)}" data-action="training-load-schedule-form-field" required>
        </label>
      </div>
    `;
  }
  if (form.scheduleKind === "specific_dates") {
    const dates = (form.datesList.length ? form.datesList : [form.startDate].filter(Boolean)).slice().sort();
    return `
      <div class="training-load-dates-readonly">
        <p class="muted training-load-calendar-count">${dates.length} date${dates.length === 1 ? "" : "s"} - fixed after creation</p>
        <div class="training-load-calendar-chips">
          ${dates.map((iso) => `<span class="training-load-calendar-chip training-load-calendar-chip-static">${escapeHtml(iso)}</span>`).join("")}
        </div>
        <p class="muted">Use Schedule again to run this on different dates.</p>
      </div>
    `;
  }
  return `<p class="muted">Date: <strong>${escapeHtml(formatShortDate(form.startDate))}</strong> (fixed - use Schedule again for a different date)</p>`;
}

// ------------------------------------------------------------
// Recipient picker - identical shape/CSS to the coach filter picker above
// (Builder-style Clubs/Teams/Athletes tabs), just backed by the schedule
// form's own clubIds/teamIds/athleteIds instead of state.trainingLoad.filter.
// ------------------------------------------------------------

function externalRecipientsTotalSelected(form) {
  return form.clubIds.length + form.teamIds.length + form.athleteIds.length;
}

function renderExternalRecipientsTriggerHtml(form) {
  const total = externalRecipientsTotalSelected(form);
  return `
    <div class="builder-assignment-row training-load-recipients-row">
      <span class="builder-field-label">Recipients</span>
      <button class="builder-athlete-trigger" type="button" data-action="training-load-open-recipient-picker" aria-haspopup="dialog">
        <span><strong>${total ? `Recipients · ${total} selected` : "Choose recipients"}</strong></span>
        <span class="button-icon">&gt;</span>
      </button>
    </div>
  `;
}

function externalRecipientVisibleAthletes(form) {
  const roster = state.trainingLoad.orgPickerData?.athletes || [];
  const search = form.athleteSearch.trim().toLowerCase();
  return search ? roster.filter((a) => (a.name || "").toLowerCase().includes(search)) : roster;
}

function renderExternalRecipientSelectAllHtml({ items, selectedIds, kind }) {
  const selected = new Set(selectedIds);
  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id));
  return `
    <button type="button" class="checkbox-toggle-all ${allSelected ? "is-checked" : ""}" data-action="training-load-recipient-picker-select-all" data-kind="${kind}" aria-label="${allSelected ? "Uncheck all" : "Check all"}" ${items.length ? "" : "disabled"}>
      <span aria-hidden="true">${allSelected ? "&#10003;" : ""}</span>
    </button>
    <span class="muted">Select all</span>
    <button type="button" class="plain-button compact-button" data-action="training-load-recipient-picker-clear" data-kind="${kind}" ${selectedIds.length ? "" : "disabled"}>Clear all</button>
  `;
}

function renderExternalRecipientOptionsHtml({ items, selectedIds, kind, emptyLabel }) {
  if (!items.length) return `<p class="muted">${escapeHtml(emptyLabel)}</p>`;
  const selected = new Set(selectedIds);
  return items.map((item) => {
    const isSelected = selected.has(item.id);
    return `
      <button type="button" class="builder-athlete-option ${isSelected ? "is-selected" : ""}" data-action="training-load-recipient-picker-toggle" data-kind="${kind}" data-id="${escapeAttr(item.id)}">
        <span class="builder-athlete-trigger-icon">${escapeHtml(initialsFor(item.name))}</span>
        <span><strong>${escapeHtml(item.name)}</strong>${item.subtitle ? `<small>${escapeHtml(item.subtitle)}</small>` : ""}</span>
        <span class="builder-checkmark" aria-hidden="true">${isSelected ? "&#10003;" : ""}</span>
      </button>
    `;
  }).join("");
}

const RECIPIENT_PICKER_TABS = [
  { id: "clubs", label: "Clubs" },
  { id: "teams", label: "Teams" },
  { id: "athletes", label: "Athletes" },
];

function externalRecipientTabCount(form, tabId) {
  if (tabId === "clubs") return form.clubIds.length;
  if (tabId === "teams") return form.teamIds.length;
  return form.athleteIds.length;
}

function renderExternalRecipientPickerTabsHtml(form) {
  return `
    <div class="tests-recipient-picker-tabs" role="tablist">
      ${RECIPIENT_PICKER_TABS.map((tab) => {
        const count = externalRecipientTabCount(form, tab.id);
        return `
          <button type="button" class="tests-recipient-picker-tab ${form.recipientPickerTab === tab.id ? "is-active" : ""}" role="tab" aria-selected="${form.recipientPickerTab === tab.id ? "true" : "false"}" data-action="training-load-recipient-picker-set-tab" data-recipient-tab="${tab.id}">
            ${tab.label}${count ? ` <span class="tests-recipient-picker-tab-count">${count}</span>` : ""}
          </button>
        `;
      }).join("")}
    </div>
  `;
}

function renderExternalRecipientPickerPanelHtml(form) {
  const orgData = state.trainingLoad.orgPickerData;
  if (form.recipientPickerTab === "clubs") {
    const clubs = orgData?.clubs || [];
    return `
      <div class="builder-athlete-select-all">${renderExternalRecipientSelectAllHtml({ items: clubs, selectedIds: form.clubIds, kind: "club" })}</div>
      <div class="builder-athlete-options tests-athlete-options">${renderExternalRecipientOptionsHtml({ items: clubs.map((c) => ({ id: c.id, name: c.name })), selectedIds: form.clubIds, kind: "club", emptyLabel: "No clubs available." })}</div>
    `;
  }
  if (form.recipientPickerTab === "teams") {
    const teams = orgData?.teams || [];
    return `
      <div class="builder-athlete-select-all">${renderExternalRecipientSelectAllHtml({ items: teams, selectedIds: form.teamIds, kind: "team" })}</div>
      <div class="builder-athlete-options tests-athlete-options">${renderExternalRecipientOptionsHtml({ items: teams.map((t) => ({ id: t.id, name: t.name, subtitle: t.club_name || "" })), selectedIds: form.teamIds, kind: "team", emptyLabel: "No teams available." })}</div>
    `;
  }
  const visible = externalRecipientVisibleAthletes(form);
  return `
    <label class="search-field">
      <span>Search athletes</span>
      <input type="search" placeholder="Search athletes by name" value="${escapeAttr(form.athleteSearch)}" data-action="training-load-recipient-athlete-search">
    </label>
    <div class="builder-athlete-select-all">${renderExternalRecipientSelectAllHtml({ items: visible.map((a) => ({ id: a.id })), selectedIds: form.athleteIds, kind: "athlete" })}</div>
    <div class="builder-athlete-options tests-athlete-options">${renderExternalRecipientOptionsHtml({ items: visible.map((a) => ({ id: a.id, name: a.name, subtitle: a.athlete_id ? `ID ${a.athlete_id}` : "" })), selectedIds: form.athleteIds, kind: "athlete", emptyLabel: "No athletes match." })}</div>
  `;
}

function renderExternalRecipientPickerHtml(form) {
  return `
    <div class="builder-athlete-overlay tests-recipient-picker-overlay">
      <button class="builder-athlete-backdrop" type="button" data-action="training-load-recipient-picker-cancel" aria-label="Close recipients picker"></button>
      <section class="panel builder-athlete-picker tests-recipient-picker" role="dialog" aria-modal="true" aria-label="Choose recipients">
        <div class="builder-section-panel-head">
          <div>
            <strong>Recipients</strong>
            <p class="muted">Any mix of clubs, teams and individual athletes.</p>
          </div>
          <div class="builder-athlete-picker-head-actions">
            <button class="plain-button icon-button builder-athlete-picker-cancel" type="button" data-action="training-load-recipient-picker-cancel" aria-label="Cancel" title="Cancel">${ICON_X}</button>
            <button class="plain-button icon-button builder-athlete-picker-continue" type="button" data-action="training-load-recipient-picker-confirm" aria-label="Confirm" title="Confirm">${ICON_CHECK}</button>
          </div>
        </div>
        ${renderExternalRecipientPickerTabsHtml(form)}
        ${renderExternalRecipientPickerPanelHtml(form)}
        <div class="builder-copy-plan-footer">
          <span class="muted">${externalRecipientsTotalSelected(form)} selected total</span>
        </div>
      </section>
    </div>
  `;
}

// ------------------------------------------------------------
// Notifications (per-schedule config the worker itself reads - see
// migrations_v2/202609020900_training_load_v7...). No coach "live digest"
// kind here - unlike WELLNESS, training_load's own GET /weekly already
// shows an occurrence's current state live, so a redundant live-digest
// notification was never part of this feature's design.
// ------------------------------------------------------------

function notificationRuleFor(form, kind) {
  return form.notificationRules.find((r) => r.kind === kind) || { kind, enabled: false, reminderOffsetMinutes: null };
}

function notificationsSummary(form) {
  const on = ["athlete_invitation", "athlete_reminder", "final_digest"].filter((k) => notificationRuleFor(form, k).enabled).length;
  return on === 3 ? "All on" : on === 0 ? "All off" : `${on}/3 on`;
}

function renderNotificationSwitchRowHtml({ kind, label, checked }) {
  return `
    <div class="tests-notification-row">
      <button type="button" class="tests-notification-switch ${checked ? "is-on" : ""}" role="switch" aria-checked="${checked ? "true" : "false"}" aria-label="${escapeAttr(label)}" data-action="training-load-notification-rule-toggle" data-kind="${kind}">
        <span class="tests-notification-switch-knob" aria-hidden="true"></span>
      </button>
      <span class="tests-notification-row-label">${escapeHtml(label)}</span>
    </div>
  `;
}

function renderExternalNotificationsSectionHtml(form) {
  const invitation = notificationRuleFor(form, "athlete_invitation");
  const reminder = notificationRuleFor(form, "athlete_reminder");
  const finalDigest = notificationRuleFor(form, "final_digest");
  return `
    <div class="tests-collapsible-section">
      <button type="button" class="tests-calendar-open-toggle tests-collapsible-toggle" data-action="training-load-toggle-notifications-section" aria-expanded="${form.notificationsSectionOpen ? "true" : "false"}">
        <span class="tests-collapsible-label">Notifications <span class="tests-collapsible-summary">&middot; ${escapeHtml(notificationsSummary(form))}</span></span>
        <span class="tests-calendar-toggle-caret">${form.notificationsSectionOpen ? "&#9650;" : "&#9660;"}</span>
      </button>
      ${form.notificationsSectionOpen ? `
        ${renderNotificationSwitchRowHtml({ kind: "athlete_invitation", label: "Notify when open", checked: invitation.enabled })}
        ${renderNotificationSwitchRowHtml({ kind: "athlete_reminder", label: "Remind incomplete", checked: reminder.enabled })}
        ${reminder.enabled ? `
        <div class="tests-notification-inline-control">
          <span>Remind</span>
          <input type="number" min="1" step="1" class="tests-notification-offset-input" value="${escapeAttr(reminder.reminderOffsetMinutes || 60)}" data-action="training-load-notification-offset-input" aria-label="Minutes before closes_at">
          <span>min before close</span>
        </div>
        ` : ""}
        ${renderNotificationSwitchRowHtml({ kind: "final_digest", label: "Final summary when it closes", checked: finalDigest.enabled })}
      ` : ""}
    </div>
  `;
}

// ------------------------------------------------------------
// The create/edit/schedule-again form itself.
// ------------------------------------------------------------

export function externalScheduleSubmitDisabled(form) {
  if (form.submitting || !form.eventName.trim()) return true;
  if (form.editingScheduleId) {
    // Dates are fixed once created (see the read-only summary this form
    // renders instead of a calendar) - only Daily's real end-date input
    // can still block submit here, exactly like the calendar itself
    // could before this correction.
    if (form.scheduleKind === "daily") return !form.endDate;
    return false;
  }
  if (form.scheduleKind === "specific_dates") return !form.selectedDates.length;
  if (form.scheduleKind === "daily") return !form.startDate || !form.endDate;
  return !form.startDate;
}

export function externalScheduleSubmitLabel(form) {
  if (form.submitting) return "Saving...";
  if (form.scheduleKind === "specific_dates" && !form.editingScheduleId) return `Schedule ${form.selectedDates.length} date${form.selectedDates.length === 1 ? "" : "s"}`;
  return form.editingScheduleId ? "Save changes" : "Create schedule";
}

export function renderExternalScheduleFormHtml() {
  const form = state.trainingLoad.scheduleForm;
  const isEdit = Boolean(form.editingScheduleId);
  const isScheduleAgain = Boolean(form.scheduleAgainFromId);
  const isSpecificDates = form.scheduleKind === "specific_dates";
  return `
    <section class="panel training-load-schedule-form">
      <button type="button" class="plain-button icon-button wellness-back" data-action="training-load-close-schedule-form" aria-label="Close">&times;</button>
      <h3>${isEdit ? "Edit RPE session" : isScheduleAgain ? "Schedule again" : "New RPE session"}${renderOutsidePlanBadgeHtml()}</h3>
      ${isScheduleAgain ? `<p class="muted">Settings copied from the original - pick new dates below to create an independent new schedule. The original and its results are unaffected.</p>` : ""}
      ${form.error ? `<p class="builder-error">${escapeHtml(form.error)}</p>` : ""}
      <div class="training-load-schedule-form-scroll">
        <label class="search-field">
          <span>Name</span>
          <input type="text" name="eventName" value="${escapeAttr(form.eventName)}" data-action="training-load-schedule-form-field" placeholder="e.g. National team camp" required>
        </label>
        <div class="training-load-event-type-field">
          <span class="builder-field-label">Type (optional)</span>
          <div class="training-load-event-type-pills" role="group" aria-label="Type">
            ${EXTERNAL_EVENT_TYPES.map((t) => `
              <button type="button" class="training-load-event-type-pill ${form.eventType === t.value ? "is-active" : ""}" data-action="training-load-schedule-set-event-type" data-event-type="${t.value}">${t.label}</button>
            `).join("")}
          </div>
        </div>
        ${isEdit ? "" : `
        <div class="training-load-recurrence-toggle" role="group" aria-label="Recurrence">
          <button type="button" class="training-load-recurrence-pill ${isSpecificDates ? "is-active" : ""}" data-action="training-load-schedule-set-recurrence" data-daily="false">Dates</button>
          <button type="button" class="training-load-recurrence-pill ${form.scheduleKind === "daily" ? "is-active" : ""}" data-action="training-load-schedule-set-recurrence" data-daily="true">Daily</button>
        </div>
        `}
        ${isEdit ? renderExternalScheduleReadOnlyDatesHtml(form) : renderExternalCalendarSectionHtml(form)}
        <div class="tests-time-row">
          <label class="search-field">
            <span>Opens</span>
            <input type="time" name="opensTime" value="${escapeAttr(form.opensTime)}" data-action="training-load-schedule-form-field" required>
          </label>
          <label class="search-field">
            <span>Closes</span>
            <input type="time" name="closesTime" value="${escapeAttr(form.closesTime)}" data-action="training-load-schedule-form-field" required>
          </label>
        </div>
        <p class="muted training-load-timezone-info">Times follow each athlete's own device timezone.</p>
        ${renderExternalRecipientsTriggerHtml(form)}
        <label class="search-field">
          <span>Note (optional)</span>
          <textarea name="eventNote" data-action="training-load-schedule-form-field" placeholder="Anything athletes should know">${escapeHtml(form.eventNote)}</textarea>
        </label>
        ${renderExternalNotificationsSectionHtml(form)}
        <div class="tests-collapsible-section">
          <button type="button" class="tests-calendar-open-toggle tests-collapsible-toggle" data-action="training-load-toggle-advanced-settings" aria-expanded="${form.advancedSettingsOpen ? "true" : "false"}">
            <span class="tests-collapsible-label">Advanced settings</span>
            <span class="tests-calendar-toggle-caret">${form.advancedSettingsOpen ? "&#9650;" : "&#9660;"}</span>
          </button>
          ${form.advancedSettingsOpen ? `
            <label class="search-field">
              <span>Fallback timezone</span>
              <input type="text" name="timezone" value="${escapeAttr(form.timezone)}" data-action="training-load-schedule-form-field" required>
            </label>
            <p class="muted">Used only for an athlete whose own device timezone isn't known yet.</p>
          ` : ""}
        </div>
      </div>
      <div class="tests-schedule-form-actions">
        <button type="button" class="plain-button" data-action="training-load-schedule-submit" data-training-load-schedule-submit ${externalScheduleSubmitDisabled(form) ? "disabled" : ""}>${externalScheduleSubmitLabel(form)}</button>
      </div>
      ${form.recipientPickerOpen ? renderExternalRecipientPickerHtml(form) : ""}
    </section>
  `;
}

// ------------------------------------------------------------
// Schedule detail (Edit/Pause/Resume/Cancel/Schedule again).
// ------------------------------------------------------------

function externalEventTypeLabel(value) {
  return EXTERNAL_EVENT_TYPES.find((t) => t.value === value)?.label || "";
}

export function renderExternalScheduleDetailHtml() {
  const detail = state.trainingLoad.scheduleDetail;
  if (detail.loading) return `<p class="muted training-load-empty">Loading...</p>`;
  if (detail.error) return `<p class="builder-error">${escapeHtml(detail.error)}</p>`;
  const { schedule, targets } = detail;
  if (!schedule) return "";
  const canManage = canManageExternalSchedules();
  const fromActivities = detail.fromActivities === true;
  const occurrence = scheduleRpeFollowUpOccurrence(state.trainingLoad, detail);
  const answered = occurrence.filter((entry) => entry.assignmentStatus === "completed");
  const missing = calendarRpeMissing(occurrence);
  const remindable = missing.filter((entry) => entry.assignmentId).length;
  return `
    <section class="panel training-load-schedule-detail">
      <button type="button" class="plain-button compact-button" data-action="training-load-close-external-schedule">&larr; ${fromActivities ? "Back to activities" : "Back to schedule"}</button>
      <h3>${escapeHtml(schedule.eventName)}${renderOutsidePlanBadgeHtml()}</h3>
      <p class="muted">${schedule.eventType ? `${escapeHtml(externalEventTypeLabel(schedule.eventType))} · ` : ""}${schedule.scheduleKind === "recurring" ? "Daily" : schedule.scheduleKind === "dates" ? `Dates (${(schedule.dates || []).length})` : "One-time"}</p>
      <p class="muted">${escapeHtml((schedule.opensTime || "").slice(0, 5))}&ndash;${escapeHtml((schedule.closesTime || "").slice(0, 5))} (fallback timezone: ${escapeHtml(schedule.timezone)})</p>
      ${schedule.scheduleKind === "dates" && (schedule.dates || []).length ? `<p class="muted">Dates: ${schedule.dates.map((d) => escapeHtml(d)).join(", ")}</p>` : ""}
      ${schedule.eventNote ? `<p>${escapeHtml(schedule.eventNote)}</p>` : ""}
      <p>Targets: ${targets.map((t) => escapeHtml(t.name || t.athleteId || t.teamId || t.clubId)).join(", ") || "none"}</p>
      ${answered.length ? `<details class="cc-rpe-follow-up">
        <summary>RPE responses received (${answered.length})</summary>
        <ul>${answered.map((entry) => `<li>${escapeHtml(entry.athleteName || "Athlete")}</li>`).join("")}</ul>
      </details>` : ""}
      ${missing.length ? `<details class="cc-rpe-follow-up"${detail.followUp ? " open" : ""}>
        <summary>RPE responses missing (${missing.length})</summary>
        <ul>${missing.map((entry) => `<li>${escapeHtml(entry.name)}${entry.closed ? " · Window closed" : ""}</li>`).join("")}</ul>
        <div class="cc-rpe-follow-up-actions">
          <button type="button" class="plain-button" data-action="training-load-calendar-rpe-copy">Copy names</button>
          ${canManage && remindable ? `<button type="button" class="plain-button" data-action="training-load-calendar-rpe-remind"${detail.followUp?.sending ? " disabled" : ""}>Send reminder (${remindable})</button>` : ""}
        </div>
        ${detail.followUp?.feedback ? `<p role="status">${escapeHtml(detail.followUp.feedback)}</p>` : ""}
      </details>` : ""}
      ${schedule.status === "cancelled"
        ? `
        <p class="muted">Cancelled - read-only. Historical results, if any, remain available in Athletes.</p>
        ${canManage ? `<div class="tests-schedule-actions">
          <button type="button" class="plain-button compact-button" data-action="training-load-external-schedule-again" data-schedule-id="${escapeAttr(schedule.id)}">Schedule again</button>
        </div>` : ""}
      `
        : canManage ? `
        <div class="tests-schedule-actions">
          <button type="button" class="plain-button compact-button" data-action="training-load-open-edit-external-schedule" data-schedule-id="${escapeAttr(schedule.id)}">Edit</button>
          ${schedule.status === "active"
            ? `<button type="button" class="plain-button compact-button" data-action="training-load-set-external-schedule-status" data-schedule-id="${escapeAttr(schedule.id)}" data-status="pause">Pause</button>`
            : `<button type="button" class="plain-button compact-button" data-action="training-load-set-external-schedule-status" data-schedule-id="${escapeAttr(schedule.id)}" data-status="resume">Resume</button>`}
          <button type="button" class="plain-button compact-button" data-action="training-load-external-schedule-again" data-schedule-id="${escapeAttr(schedule.id)}">Schedule again</button>
          <button type="button" class="plain-button compact-button training-load-cancel-button" data-action="training-load-set-external-schedule-status" data-schedule-id="${escapeAttr(schedule.id)}" data-status="cancel">Cancel</button>
        </div>
      ` : ""}
    </section>
  `;
}

// item 3 correction: `data`, narrowed to ONE athlete's own sessions (both
// rated and not-yet-rated, so computeWeeklyAggregates' own rated/expected
// denominator still works correctly - see that function's own comment on
// why a disabled/opted-out/non-actionable row must never count). A plain
// client-side filter of the ALREADY-LOADED weekly payload, never a second
// fetch and never a change to state.trainingLoad.filter.athleteIds - the
// server-side filter stays exactly what the coach chose (a whole club/
// team, or several explicit athletes), so drilling into one athlete here
// can only ever narrow what's already on screen, never silently widen it
// back out the way appending to that filter's own OR clause would (see
// K4g's own coverage of that union behavior in the backend suite).
function filterWeeklyDataToAthlete(data, athleteId) {
  return { ...data, days: data.days.map((day) => ({ ...day, sessions: day.sessions.filter((s) => s.athleteId === athleteId) })) };
}

function findAthleteNameInWeeklyData(data, athleteId) {
  for (const day of data.days) {
    const match = day.sessions.find((s) => s.athleteId === athleteId);
    if (match) return match.athleteName;
  }
  return "";
}

// Primary Results view groups by athleteId (never by name - two athletes
// can share a display name), one summary per athlete who has at least one
// session (rated or expected) in the currently-loaded week/filter. Reuses
// computeWeeklyAggregates unchanged, just pre-scoped per athlete via
// filterWeeklyDataToAthlete - the exact same rated/expected rules, missing-
// rating-is-never-0 behavior, and non-actionable exclusion apply per
// athlete as they did for the old combined total, never re-implemented.
function computeAthleteWeeklySummaries(data) {
  const seen = new Map();
  for (const day of data.days) {
    for (const s of day.sessions) {
      if (!seen.has(s.athleteId)) seen.set(s.athleteId, s.athleteName);
    }
  }
  return [...seen.entries()]
    .map(([athleteId, athleteName]) => ({ athleteId, athleteName, ...computeWeeklyAggregates(filterWeeklyDataToAthlete(data, athleteId)) }))
    .sort((a, b) => a.athleteName.localeCompare(b.athleteName) || a.athleteId.localeCompare(b.athleteId));
}

// Phase D: the rated/expected count moved OUT of Athletes (a collection-
// status concept, now shown in Schedule instead - see
// renderScheduleCollectionStatusHtml) - Athletes keeps only value/trend
// numbers: what was actually recorded, never whether enough was collected.
function renderResultsAthleteCardHtml(summary) {
  return `
    <button type="button" class="training-load-results-athlete-card" data-action="training-load-results-open-athlete" data-athlete-id="${escapeAttr(summary.athleteId)}">
      <span class="training-load-results-athlete-name">${escapeHtml(summary.athleteName)}</span>
      <span class="training-load-results-athlete-stats">
        <span><strong>${escapeHtml(formatSrpe(summary.totalSrpe))}</strong><em>weekly sRPE</em></span>
        <span><strong>${summary.avgRpe != null ? summary.avgRpe.toFixed(1) : "-"}</strong><em>avg RPE</em></span>
        <span><strong>${summary.totalDuration} min</strong><em>total duration</em></span>
      </span>
    </button>
  `;
}

// Primary view: one card per athlete, identified by athleteId - no combined
// club/team total anywhere on this screen, so there is never a multi-
// athlete sum a coach could mistake for one individual's load (item 3's
// own explicit requirement). Click -> renderResultsAthleteDetailHtml below.
function renderResultsOverviewHtml(nav) {
  const summaries = computeAthleteWeeklySummaries(nav.data);
  return `
    <div class="training-load-results-overview">
      ${renderTrainingLoadWeekNavHeaderHtml("results", nav.data.weekStart, nav.data.weekEnd)}
      ${summaries.length
        ? `<div class="training-load-results-athlete-list">${summaries.map(renderResultsAthleteCardHtml).join("")}</div>`
        : `<p class="muted training-load-empty">No submitted or expected results this week.</p>`}
    </div>
  `;
}

// Drilldown: one athlete's own sessions/days for the selected week - the
// individual chart and summary tiles are scoped to this athlete alone and
// explicitly carry their name + the week's own date range in the heading
// (item 3's own requirement that an individual chart must never be
// ambiguous about whose load, or which period, it shows).
// Phase D: "canonical activities this week" - a lean list, deep-linking
// into Activities for full raw values, rather than duplicating per-
// activity RPE/metric coverage here (those numbers are activity-level,
// not this-athlete-specific, in the /calendar response - showing them here
// next to this athlete's own name would misattribute a whole-group number
// as if it were theirs alone). One batched fetch already scoped server-
// side to this athlete (loadResultsAthleteActivities) - never N+1.
function renderResultsAthleteActivitiesHtml(athleteId, weekStart) {
  const sections = viewTrainingLoadSections();
  if (sections && !sections.includes("today")) return "";
  const nav = state.trainingLoad.resultsAthleteActivities;
  if (nav.athleteId !== athleteId) return "";
  if (nav.loading && !nav.data) return `<p class="muted training-load-empty tl-calendar-loading" aria-live="polite">Loading activities&hellip;</p>`;
  if (nav.error) return `<p class="builder-error" role="alert">${escapeHtml(nav.error)}</p>`;
  // code-reviewer finding (Phase D): a week change (Prev/Next/Today) while
  // this athlete's detail is open must re-fetch this section too (see the
  // week-nav handlers in training-load-actions.js) - this is the render-
  // side half of that fix: even if a re-fetch were ever missed, a week
  // mismatch here hides the stale list rather than showing last week's
  // activities under a "this week" heading.
  if (nav.weekStart !== weekStart) return "";
  if (!nav.data?.days) return "";
  const activities = nav.data.days.flatMap((day) => (day.items || []).filter((i) => i.kind === "activity").map((i) => ({ ...i, date: day.date })));
  return `
    <div class="training-load-results-activities">
      <p class="eyebrow">Sessions this week</p>
      ${activities.length ? `
        <div class="training-load-results-activity-list">
          ${activities.map((item) => `
            <button type="button" class="training-load-results-activity-row" data-action="training-load-results-view-activity-in-calendar" data-activity-id="${escapeAttr(item.activityId)}" data-date="${escapeAttr(item.date)}" aria-label="View ${escapeAttr(item.name || "Activity")} (${escapeAttr(formatDate(item.date))}) in Activities">
              <span class="training-load-results-activity-main">
                <span class="training-load-results-activity-name">${escapeHtml(item.name || "Activity")}</span>
                <span class="muted">${escapeHtml(formatDate(item.date))}</span>
              </span>
              <span class="training-load-results-activity-cta">View &rsaquo;</span>
            </button>
          `).join("")}
        </div>
      ` : `<p class="muted">No sessions recorded for this athlete this week.</p>`}
    </div>
  `;
}

function renderResultsAthleteDetailHtml(nav, athleteId) {
  const athleteData = filterWeeklyDataToAthlete(nav.data, athleteId);
  const athleteName = findAthleteNameInWeeklyData(athleteData, athleteId);
  const agg = computeWeeklyAggregates(athleteData);
  const ratedDays = athleteData.days.map((day) => ({ ...day, sessions: day.sessions.filter((s) => s.rated) }));
  const selectedDate = nav.selectedDate || nav.data.weekStart;
  const selectedDaySrpe = agg.dailySrpe.find((d) => d.date === selectedDate)?.srpe || 0;
  return `
    <div class="training-load-results-athlete-detail">
      <button type="button" class="plain-button compact-button" data-action="training-load-results-close-athlete">&larr; Back to all athletes</button>
      <h3 class="training-load-results-athlete-detail-heading">${escapeHtml(athleteName)}<span class="muted"> &middot; ${escapeHtml(formatWeekRangeLabel(nav.data.weekStart, nav.data.weekEnd))}</span></h3>
      <div class="training-load-results-summary">
        <div class="training-load-summary-grid">
          <div class="training-load-summary-tile"><span class="training-load-summary-value">${escapeHtml(formatSrpe(agg.totalSrpe))}</span><span class="training-load-summary-label">Weekly sRPE</span></div>
          <div class="training-load-summary-tile"><span class="training-load-summary-value">${agg.avgRpe != null ? agg.avgRpe.toFixed(1) : "-"}</span><span class="training-load-summary-label">Avg RPE</span></div>
          <div class="training-load-summary-tile"><span class="training-load-summary-value">${agg.totalDuration} min</span><span class="training-load-summary-label">Total duration</span></div>
        </div>
        ${renderTrainingLoadBarChartHtml(agg.dailySrpe)}
      </div>
      ${renderResultsAthleteActivitiesHtml(athleteId, nav.data.weekStart)}
      ${renderTrainingLoadWeeklyShellHtml({
        section: "results",
        days: ratedDays,
        weekStart: nav.data.weekStart,
        weekEnd: nav.data.weekEnd,
        selectedDate: nav.selectedDate,
        emptyAgendaText: "No submitted results this day.",
        renderSessionRow: renderResultsSessionRowHtml,
        agendaHeaderExtra: `<p class="muted training-load-daily-total">Day total: <strong>${escapeHtml(formatSrpe(selectedDaySrpe))}</strong></p>`,
      })}
    </div>
  `;
}

export function renderTrainingLoadResultsHtml() {
  const nav = state.trainingLoad.weekly.results;
  if (nav.loading && !nav.data) return `<p class="muted training-load-empty">Loading results...</p>`;
  if (nav.error) return `<p class="builder-error">${escapeHtml(nav.error)}</p>`;
  if (!nav.data) return "";
  const athleteId = state.trainingLoad.resultsAthleteId;
  // Self-healing: if the drilled-into athlete no longer has any session in
  // a freshly-loaded payload (a workspace switch, a narrowed filter, or a
  // week with nothing for them), fall back to the overview instead of
  // rendering a blank-named detail page - mirrors this module's own
  // "never show a stale/invalid selection as if it were real" convention.
  if (athleteId && findAthleteNameInWeeklyData(nav.data, athleteId)) return renderResultsAthleteDetailHtml(nav, athleteId);
  return renderResultsOverviewHtml(nav);
}

// ------------------------------------------------------------
// Coach root: top-level space switcher (Schedule / Data & Analysis) +
// Club/Team/Athletes filter button.
//
// IA shell (Phase A - Training Load IA v1): two top-level spaces instead of
// the previous four flat tabs. `state.trainingLoad.section` keeps its
// existing four values ("today"/"schedule"/"results"/"analysis") as the
// single source of truth for WHICH content renders - see state.js's own
// header comment - trainingLoadTopLevelSpace() below is the one place that
// groups "today"/"results"/"analysis" under the "Data & Analysis" space,
// "schedule" under its own. This is a routing/shell reorganization only:
// every render function below (renderTrainingLoadCalendarHtml/
// renderTrainingLoadResultsHtml/renderTrainingLoadAnalysisHtml/
// renderTrainingLoadScheduleHtml) is unchanged, just reachable from a new
// location - their own data-fetch contracts, and everything below them,
// are untouched.
// ------------------------------------------------------------

function trainingLoadFilterCount() {
  const filter = state.trainingLoad.section === "analysis" && dashboardUsesOrganizationFilter()
    ? state.trainingLoad.analysis.organizationFilter : state.trainingLoad.filter;
  const { clubIds, teamIds, athleteIds } = filter;
  return clubIds.length + teamIds.length + athleteIds.length;
}

// Pure, exported so both the render side and tests can assert space
// membership directly instead of re-deriving it from markup.
export function trainingLoadTopLevelSpace(section) {
  if (section === "references" || section === "variables" || section === "source-fields" || section === "mappings" || section === "board") return "dataConfig";
  return section === "schedule" ? "schedule" : "dataAnalysis";
}

// Phase E: Overview is the FIRST Data & Analysis sub-view - a real
// two-block summary, never a placeholder. Block 1 (below) reuses the
// EXISTING computeWeeklyAggregates() against state.trainingLoad.weekly.
// overview (its own weekly-cache nav slot, same GET /api/training-load/
// weekly contract as Schedule/Athletes) - training load/RPE feedback:
// avg RPE, total sRPE, total duration, daily sRPE, rated/expected. Block
// 2 (further below) reads state.trainingLoad.overviewCoverage (its own,
// wholly separate nav slot, same GET /api/training-load/calendar contract
// Activities already uses) - activity & data COVERAGE: activity count,
// RPE coverage, metric coverage, conflicts, open suggestions. These are
// two genuinely different models (a value athletes report vs. how much
// data coaches have actually collected) and must never be merged into
// one KPI/aggregate, one cache entry, or one fetch - each block owns its
// own loading/error/empty state and is labeled distinctly in the markup
// below so neither reads as if it were the other.
function computeOverviewCoverage(data) {
  const activities = data.days.flatMap((day) => day.items || []).filter((item) => item.kind === "activity");
  const withRpe = activities.filter((a) => a.rpe);
  const withMetrics = activities.filter((a) => a.metrics);
  return {
    activityCount: activities.length,
    rpeRequested: withRpe.reduce((sum, a) => sum + a.rpe.requested, 0),
    rpeRated: withRpe.reduce((sum, a) => sum + a.rpe.rated, 0),
    metricsTotal: withMetrics.reduce((sum, a) => sum + a.metrics.total, 0),
    metricsWithData: withMetrics.reduce((sum, a) => sum + a.metrics.withData, 0),
    conflictCount: activities.reduce((sum, a) => sum + (a.conflictCount || 0), 0),
    openSuggestionCount: activities.reduce((sum, a) => sum + (a.openSuggestionCount || 0), 0),
  };
}

function renderOverviewFeedbackBlockHtml(nav) {
  if (nav.loading && !nav.data) return `<section class="training-load-overview-block"><p class="eyebrow">Training load &amp; RPE feedback</p><p class="muted training-load-empty tl-calendar-loading" aria-live="polite">Loading&hellip;</p></section>`;
  if (nav.error) return `<section class="training-load-overview-block"><p class="eyebrow">Training load &amp; RPE feedback</p><p class="builder-error" role="alert">${escapeHtml(nav.error)}</p></section>`;
  if (!nav.data) return "";
  const agg = computeWeeklyAggregates(nav.data);
  return `
    <section class="training-load-overview-block">
      <p class="eyebrow">Training load &amp; RPE feedback</p>
      <p class="muted training-load-overview-block-note">What athletes actually reported this week - values, never a coverage count.</p>
      <div class="training-load-summary-grid">
        <div class="training-load-summary-tile"><span class="training-load-summary-value">${escapeHtml(formatSrpe(agg.totalSrpe))}</span><span class="training-load-summary-label">Weekly sRPE</span></div>
        <div class="training-load-summary-tile"><span class="training-load-summary-value">${agg.avgRpe != null ? agg.avgRpe.toFixed(1) : "&ndash;"}</span><span class="training-load-summary-label">Avg RPE</span></div>
        <div class="training-load-summary-tile"><span class="training-load-summary-value">${agg.totalDuration} min</span><span class="training-load-summary-label">Total duration</span></div>
      </div>
      ${renderTrainingLoadBarChartHtml(agg.dailySrpe)}
      ${agg.plannedCount ? `<p class="training-load-collection-status">${agg.ratedCount}/${agg.plannedCount} <span class="muted">sessions rated this week</span></p>` : ""}
    </section>
  `;
}

function renderOverviewCoverageBlockHtml(nav) {
  if (nav.loading && !nav.data) return `<section class="training-load-overview-block"><p class="eyebrow">Activity &amp; data coverage</p><p class="muted training-load-empty tl-calendar-loading" aria-live="polite">Loading&hellip;</p></section>`;
  if (nav.error) return `<section class="training-load-overview-block"><p class="eyebrow">Activity &amp; data coverage</p><p class="builder-error" role="alert">${escapeHtml(nav.error)}</p></section>`;
  if (!nav.data) return "";
  const cov = computeOverviewCoverage(nav.data);
  return `
    <section class="training-load-overview-block">
      <p class="eyebrow">Activity &amp; data coverage</p>
      <p class="muted training-load-overview-block-note">Sessions recorded and how much of their data has been collected - not a training-load value.</p>
      <div class="training-load-summary-grid">
        <div class="training-load-summary-tile"><span class="training-load-summary-value">${cov.activityCount}</span><span class="training-load-summary-label">Activities recorded</span></div>
        <div class="training-load-summary-tile">${cov.rpeRequested ? `<span class="training-load-summary-value">${cov.rpeRated}/${cov.rpeRequested}</span>` : `<span class="training-load-summary-value training-load-summary-value-text">Not requested</span>`}<span class="training-load-summary-label">RPE coverage</span></div>
        <div class="training-load-summary-tile">${cov.metricsTotal ? `<span class="training-load-summary-value">${cov.metricsWithData}/${cov.metricsTotal}</span>` : `<span class="training-load-summary-value training-load-summary-value-text">No metrics linked</span>`}<span class="training-load-summary-label">Metric coverage</span></div>
      </div>
      ${cov.conflictCount > 0 ? `<p class="training-load-collection-status tl-overview-warn">${cov.conflictCount} conflict${cov.conflictCount === 1 ? "" : "s"} to resolve</p>` : ""}
      ${cov.openSuggestionCount > 0 ? `<p class="training-load-collection-status tl-overview-warn">${cov.openSuggestionCount} candidate match${cov.openSuggestionCount === 1 ? "" : "es"} to review</p>` : ""}
    </section>
  `;
}

export function renderTrainingLoadOverviewHtml() {
  const nav = state.trainingLoad.weekly.overview;
  const coverageNav = state.trainingLoad.overviewCoverage;
  const weekStart = nav.data?.weekStart || coverageNav.data?.dateFrom || nav.weekStart || coverageNav.weekStart;
  if (!weekStart) return "";
  const weekEnd = nav.data?.weekEnd || coverageNav.data?.dateTo || addDaysIso(weekStart, 6);
  return `
    <div class="training-load-overview">
      ${renderTrainingLoadWeekNavHeaderHtml("overview", weekStart, weekEnd)}
      ${renderOverviewFeedbackBlockHtml(nav)}
      ${renderOverviewCoverageBlockHtml(coverageNav)}
    </div>
  `;
}

const DATA_ANALYSIS_SUBVIEWS = [
  { section: "today", label: "Activities" },
  { section: "analysis", label: "Dashboards" },
  { section: "imports", label: "Imports" },
  { section: "schedule", label: "Schedule RPE" },
];

function renderDataAnalysisSubNavHtml(section, viewSections = null) {
  // Roles V-6: a view workspace lists only the views its open modules give (today Dashboards).
  const views = viewSections ? DATA_ANALYSIS_SUBVIEWS.filter((v) => viewSections.includes(v.section)) : DATA_ANALYSIS_SUBVIEWS;
  return `
    <div class="training-load-subnav" role="tablist" aria-label="Data & Analysis views">
      ${views.map((v) => `
        <button type="button" class="training-load-subnav-tab ${section === v.section ? "is-active" : ""}" role="tab" aria-selected="${section === v.section ? "true" : "false"}" data-action="training-load-section" data-section="${v.section}">${v.section === "today" && viewSections ? "Calendar" : v.label}</button>
      `).join("")}
    </div>
  `;
}

export function renderTrainingLoadCoachHtml() {
  const section = state.trainingLoad.section;
  const viewSections = viewTrainingLoadSections();
  const viewOnly = viewSections !== null;
  const space = section === "schedule" && !viewOnly ? "dataAnalysis" : trainingLoadTopLevelSpace(section);
  const count = trainingLoadFilterCount();
  // Clicking the "Data & Analysis" space tab itself (as opposed to one of
  // its own sub-nav buttons) restores whichever sub-view was last active -
  // see state.js's own header comment and setTrainingLoadSection() in
  // training-load-actions.js, the only place that value is written.
  // Roles V-1 / V-6: a view workspace shows only the spaces and views of its open modules (Data configuration, and Data
  // & Analysis with Dashboards only); Schedule, the other views and the filter open with their own V steps.
  const viewAnalysisSections = viewOnly ? DATA_ANALYSIS_SUBVIEWS.map((v) => v.section).filter((s) => s !== "schedule" && viewSections.includes(s)) : null;
  const dataAnalysisTargetSection = viewOnly
    ? (viewAnalysisSections.includes(state.trainingLoad.lastDataAnalysisSection) ? state.trainingLoad.lastDataAnalysisSection : viewAnalysisSections[0])
    : section === "schedule" ? section
      : (DATA_ANALYSIS_SUBVIEWS.some((view) => view.section === state.trainingLoad.lastDataAnalysisSection) ? state.trainingLoad.lastDataAnalysisSection : "today");
  const dataAnalysisTab = `<button type="button" class="training-load-tab ${space === "dataAnalysis" ? "is-active" : ""}" role="tab" aria-selected="${space === "dataAnalysis" ? "true" : "false"}" data-action="training-load-section" data-section="${dataAnalysisTargetSection}">${renderTrainingLoadTabIcon("analysis")}<span>Data &amp; Analysis</span></button>`;
  return `
    <div class="training-load-root">
      <div class="training-load-toolbar">
        <div class="training-load-tabs" role="tablist" aria-label="Training Load spaces">
          ${viewOnly && viewSections.includes("schedule") ? `<button type="button" class="training-load-tab ${space === "schedule" ? "is-active" : ""}" role="tab" aria-selected="${space === "schedule" ? "true" : "false"}" data-action="training-load-section" data-section="schedule">${renderTrainingLoadTabIcon("schedule")}<span>External schedules</span></button>` : ""}
          ${!viewOnly || viewAnalysisSections.length ? dataAnalysisTab : ""}
          ${variablesContext()
            // C80: an administrator's item in the platform or a club workspace;
            // R2 (C99): also a team workspace of a club, for its coach - the
            // Variables view only, never Source fields or Mappings. The server
            // answers anyone else with 404.
            ? `<button type="button" class="training-load-tab ${space === "dataConfig" ? "is-active" : ""}" role="tab" aria-selected="${space === "dataConfig" ? "true" : "false"}" data-action="training-load-section" data-section="${space === "dataConfig" ? section : "variables"}">${renderTrainingLoadTabIcon("dataConfig")}<span>Data configuration</span></button>`
            : ""}
        </div>
        ${space === "dataConfig" || section === "imports" || viewOnly || state.trainingLoad.analysis.pickingActivity || (section === "analysis" && dashboardUsesOrganizationFilter()) ? ""
          // Imports (manager, 2026-11-15): the filter does nothing there, so there is no control and no line about it.
          : `<button type="button" class="plain-button compact-button training-load-filter-button ${count ? "is-active" : ""}" data-action="training-load-filter-open">Filter${count ? ` (${count})` : ""}</button>`}
      </div>

      ${space === "dataAnalysis" ? renderDataAnalysisSubNavHtml(state.trainingLoad.analysis.pickingActivity ? "analysis" : section, viewAnalysisSections) : ""}
      ${section === "overview" ? renderTrainingLoadOverviewHtml() : ""}
      ${section === "today" ? (!viewOnly && state.trainingLoad.scheduleForm?.fromActivities && canManageExternalSchedules() ? renderExternalScheduleFormHtml()
        : !viewOnly && state.trainingLoad.scheduleDetail?.fromActivities ? renderExternalScheduleDetailHtml() : renderTrainingLoadCalendarHtml()) : ""}
      ${section === "schedule" ? (viewOnly ? '<section data-training-load-view-schedules></section>' : renderTrainingLoadScheduleHtml()) : ""}
      ${section === "results" ? renderTrainingLoadResultsHtml() : ""}
      ${section === "analysis" ? renderTrainingLoadAnalysisHtml() : ""}
      ${section === "imports" ? renderGpexeImportsHtml() : ""}
      ${section === "variables" ? renderVariablesHtml() : ""}
      ${section === "references" ? '<div data-reference-island="workspace"></div>' : ""}
      ${section === "source-fields" ? renderSourceFieldsHtml() : ""}
      ${section === "mappings" ? renderMappingsHtml() : ""}
      ${section === "board" ? renderBoardHtml() : ""}
      ${state.trainingLoad.filterPicker.open ? renderTrainingLoadFilterPickerHtml() : ""}
    </div>
  `;
}

// ------------------------------------------------------------
// Coach filter picker - Builder-style (reuses the exact same .builder-
// athlete-overlay/-picker/-option/checkbox-toggle-all CSS the Tests
// recipient picker and Builder's own athlete picker already share), own
// action namespace, own state (state.trainingLoad.filterPicker/.filter -
// never state.tests).
// ------------------------------------------------------------

const FILTER_PICKER_TABS = [
  { id: "clubs", label: "Clubs" },
  { id: "teams", label: "Teams" },
  { id: "athletes", label: "Athletes" },
];

function renderFilterSelectAllHtml({ items, selectedIds, kind }) {
  const selected = new Set(selectedIds);
  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id));
  return `
    <button type="button" class="checkbox-toggle-all ${allSelected ? "is-checked" : ""}" data-action="training-load-filter-select-all" data-kind="${kind}" aria-label="${allSelected ? "Uncheck all" : "Check all"}" ${items.length ? "" : "disabled"}>
      <span aria-hidden="true">${allSelected ? "&#10003;" : ""}</span>
    </button>
    <span class="muted">Select all</span>
    <button type="button" class="plain-button compact-button" data-action="training-load-filter-clear" data-kind="${kind}" ${selectedIds.length ? "" : "disabled"}>Clear all</button>
  `;
}

function renderFilterOptionsHtml({ items, selectedIds, kind, emptyLabel }) {
  if (!items.length) return `<p class="muted">${escapeHtml(emptyLabel)}</p>`;
  const selected = new Set(selectedIds);
  return items.map((item) => {
    const isSelected = selected.has(item.id);
    return `
      <button type="button" class="builder-athlete-option ${isSelected ? "is-selected" : ""}" data-action="training-load-filter-toggle" data-kind="${kind}" data-id="${escapeAttr(item.id)}">
        <span class="builder-athlete-trigger-icon">${escapeHtml(initialsFor(item.name))}</span>
        <span><strong>${escapeHtml(item.name)}</strong>${item.subtitle ? `<small>${escapeHtml(item.subtitle)}</small>` : ""}</span>
        <span class="builder-checkmark" aria-hidden="true">${isSelected ? "&#10003;" : ""}</span>
      </button>
    `;
  }).join("");
}

// Correction: the athlete roster for this picker must come from
// state.trainingLoad.orgPickerData (GET /api/organization - already
// scoped to the CURRENT active workspace, exactly like the Clubs/Teams
// tabs right above), never the global state.athletes roster (GET /api/
// admin/athletes - the union of every athlete this account can reach
// through ANY of its roles, regardless of which workspace is active
// right now). Using the wrong roster let a Club A picker show Club B's
// athletes too - the backend's own mandatory workspace scope already
// rejected them, so picking one just produced a silently-empty result,
// but the picker itself was showing options that could never actually
// match anything.
export function trainingLoadFilterVisibleAthletes() {
  const roster = state.trainingLoad.orgPickerData?.athletes || [];
  const search = state.trainingLoad.filterPicker.search.trim().toLowerCase();
  return search ? roster.filter((athlete) => (athlete.name || "").toLowerCase().includes(search)) : roster;
}

function renderFilterTabPanelHtml() {
  const orgData = state.trainingLoad.orgPickerData;
  const picker = state.trainingLoad.filterPicker;
  const filter = state.trainingLoad.filter;
  // perf: the panel itself now opens before this data has necessarily
  // loaded (see the training-load-filter-open action) - an explicit
  // loading message here, never a silently-empty "No clubs/teams/
  // athletes available" that would look like a real, final answer.
  if (!orgData) return `<p class="muted">Loading filter options...</p>`;
  if (picker.tab === "clubs") {
    const clubs = orgData?.clubs || [];
    return `
      <div class="builder-athlete-select-all">${renderFilterSelectAllHtml({ items: clubs, selectedIds: filter.clubIds, kind: "club" })}</div>
      <div class="builder-athlete-options">${renderFilterOptionsHtml({ items: clubs.map((c) => ({ id: c.id, name: c.name })), selectedIds: filter.clubIds, kind: "club", emptyLabel: "No clubs available." })}</div>
    `;
  }
  if (picker.tab === "teams") {
    const teams = orgData?.teams || [];
    return `
      <div class="builder-athlete-select-all">${renderFilterSelectAllHtml({ items: teams, selectedIds: filter.teamIds, kind: "team" })}</div>
      <div class="builder-athlete-options">${renderFilterOptionsHtml({ items: teams.map((t) => ({ id: t.id, name: t.name, subtitle: t.club_name || "" })), selectedIds: filter.teamIds, kind: "team", emptyLabel: "No teams available." })}</div>
    `;
  }
  const visible = trainingLoadFilterVisibleAthletes();
  return `
    <label class="search-field">
      <span>Search athletes</span>
      <input type="search" placeholder="Search athletes by name" value="${escapeAttr(picker.search)}" data-action="training-load-filter-athlete-search">
    </label>
    <div class="builder-athlete-select-all">${renderFilterSelectAllHtml({ items: visible.map((a) => ({ id: a.id })), selectedIds: filter.athleteIds, kind: "athlete" })}</div>
    <div class="builder-athlete-options">${renderFilterOptionsHtml({ items: visible.map((a) => ({ id: a.id, name: a.name, subtitle: a.athlete_id ? `ID ${a.athlete_id}` : "" })), selectedIds: filter.athleteIds, kind: "athlete", emptyLabel: "No athletes match." })}</div>
  `;
}

export function renderTrainingLoadFilterPickerHtml() {
  const picker = state.trainingLoad.filterPicker;
  const dashboardOrganization = state.trainingLoad.section === "analysis" && dashboardUsesOrganizationFilter();
  const title = dashboardOrganization ? dashboardOrganizationFilterLabel() : "Filter";
  return `
    <div class="builder-athlete-overlay training-load-filter-overlay">
      <button class="builder-athlete-backdrop" type="button" data-action="training-load-filter-cancel" aria-label="Close filter"></button>
      <section class="panel builder-athlete-picker training-load-filter-picker" role="dialog" aria-modal="true" aria-label="${dashboardOrganization ? escapeAttr(title) : "Filter by Club, Team, or Athletes"}">
        <div class="builder-section-panel-head">
          <div>
            <strong>${escapeHtml(title)}</strong>
            ${dashboardOrganization ? "" : '<p class="muted">Any mix of clubs, teams and individual athletes.</p>'}
          </div>
          <div class="builder-athlete-picker-head-actions">
            <button class="plain-button icon-button builder-athlete-picker-cancel" type="button" data-action="training-load-filter-cancel" aria-label="Cancel" title="Cancel">&times;</button>
            <button class="plain-button icon-button builder-athlete-picker-continue" type="button" data-action="training-load-filter-confirm" aria-label="Apply" title="Apply">&#10003;</button>
          </div>
        </div>
        ${dashboardOrganization ? '<div data-dashboard-controls="organization-filter"></div>' : `
        <div class="training-load-filter-tabs" role="tablist">
          ${FILTER_PICKER_TABS.map((tab) => `
            <button type="button" class="tests-recipient-picker-tab ${picker.tab === tab.id ? "is-active" : ""}" role="tab" aria-selected="${picker.tab === tab.id ? "true" : "false"}" data-action="training-load-filter-set-tab" data-filter-tab="${tab.id}">${tab.label}</button>
          `).join("")}
        </div>
        ${renderFilterTabPanelHtml()}`}
      </section>
    </div>
  `;
}
