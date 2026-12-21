import { renderAthleteHomeEventsHtml } from "./athlete-home-events-view.js";
import { athleteDayMarks, athleteMarksHtml, athleteMarksLegend } from "./athlete-calendar-marks.js";
import { athleteCalendarWeekLabel } from "./athlete-calendar-data.js";
import { athleteQuestionHoldsAssignment } from "./athlete-questions-data.js";
import { renderAthleteQuestionsCardHtml } from "./athlete-questions-view.js";
import { renderImage } from "./media.js";
import { state } from "./state.js";
import { renderRpeAnswerChangeHomeHtml } from "./rpe-answer-change.js";
import { renderTrainingLoadAthleteOverlaysHtml, renderTrainingLoadHomeCardHtml, renderTrainingLoadWeekButtonHtml } from "./training-load-view.js";
import { escapeAttr, escapeHtml, formatDate, formatWeekday, programInitials } from "./utils.js";

// Same small local formatter tests-view.js already keeps for itself (not
// exported from utils.js) - duplicated here rather than importing the much
// larger tests-view.js module just for one date/time string.
function formatWellnessClosesAt(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return String(value);
  }
}

// hotfix/athlete-home-mobile-layout: the exact same icon paths as the
// athlete sidebar's own nav buttons (see data-athlete-tab="calendar" /
// "programs" / "athlete-library" / "athlete-settings" in athlete.html) -
// quick actions must look like larger versions of the real menu items they
// open, not a separate icon set.
// ui/athlete-program-navigation-icons: exported so the athlete toolbar's
// Weekly plans / Specific programs tabs (renderAthleteHeaderToolbarHtml in
// athlete-view.js) can reuse the exact same icon markup instead of a second
// copy of the same SVG paths - same convention as ICON_ADD_ATHLETE being
// exported from organization-view.js and reused in athlete-view.js.
export const ICON_CALENDAR = `<svg class="athlete-home-quick-action-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"></rect><path d="M8 3v4"></path><path d="M16 3v4"></path><path d="M4 10h16"></path><path d="M8 14h.01"></path><path d="M12 14h.01"></path><path d="M16 14h.01"></path><path d="M8 17h.01"></path><path d="M12 17h.01"></path><path d="M16 17h.01"></path></svg>`;
export const ICON_SPECIFIC_PROGRAMS = `<svg class="athlete-home-quick-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h7l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z"></path><path d="M14 3.5v4h4"></path><path d="M9 13h6"></path><path d="M9 16.5h6"></path></svg>`;
const ICON_PROGRAM_LIBRARY = `<svg class="athlete-home-quick-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 8.5l9.5-6 9.5 6"></path><path d="M3.5 9h17"></path><path d="M5.8 9.6v8.4"></path><path d="M18.2 9.6v8.4"></path><path d="M9 10c1.2-.7 2-.7 3 0 1-.7 1.8-.7 3 0v7.4c-1.2-.7-2-.7-3 0-1-.7-1.8-.7-3 0z"></path><path d="M3 20h18"></path></svg>`;
// hotfix/athlete-mobile-navigation: a person/profile icon, not the settings
// gear - this quick action opens the athlete's own Account page (personal
// data/login/password), not app configuration, so the icon now matches
// what it actually is. Reused as-is (not "larger versions of the real menu
// items" convention above) by athlete.html's own Account sidebar button.
const ICON_ACCOUNT = `<svg class="athlete-home-quick-action-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4.4 3.6-7 8-7s8 2.6 8 7"></path></svg>`;

export function renderAthleteHomeHtml({ data, error, gpsActivities = [], viewedWeek }) {
  if (error) {
    return `
      <section class="content-section athlete-home">
        <p class="builder-error">${escapeHtml(error)}</p>
      </section>
    `;
  }
  if (!data) {
    return `<section class="content-section athlete-home"><div class="empty">Loading your home...</div></section>`;
  }
  const athlete = data.athlete || {};
  const today = data.today || {};
  const week = viewedWeek || data.week || { days: [] };
  const wellness = data.wellness || { count: 0 };
  // hotfix/athlete-home-mobile-layout: Active specific programs was removed
  // from Home entirely - an athlete already reaches every assigned program
  // through the Specific programs quick action/tab, and a growing card list
  // here only lengthened the page and scaled badly. The backend response
  // still includes `programs` (other consumers may exist, and removing the
  // query would only be safe/obvious if nothing else read it - out of scope
  // for this UI-only change), it is just never rendered here.
  return `
    <section class="content-section athlete-home">
      ${renderAthleteHomeHeader(athlete, today)}
      ${renderAthleteQuestionsCardHtml(state.athleteQuestions)}
      ${renderWellnessCard(wellness)}
      <div data-home-rpe aria-live="polite" style="display:contents">${renderTrainingLoadHomeCardHtml(state.trainingLoad.athleteToday)}</div>
      ${renderRpeAnswerChangeHomeHtml(state.trainingLoad.athleteToday)}
      ${renderTodayCard(today)}
      ${renderWeekStrip(week, gpsActivities)}
      ${renderAthleteHomeEventsHtml(state.athleteHomeEvents)}
      ${state.athleteReportAvailable ? "<div data-athlete-report-entry></div>" : ""}
      ${renderQuickActions()}
    </section>
    ${renderTrainingLoadAthleteOverlaysHtml()}
  `;
}

// Item 5: a compact card, directly above "Today's training", for an open
// not-yet-completed WELLNESS assignment - backend/src/routes/athleteHome.js
// already resolves `wellness` from the exact same shared occurrence/
// assignment logic GET /api/tests/athlete/today uses (never a duplicate),
// already scoped to the logged-in athlete's own assignment(s) only, and
// already excludes anything completed/cancelled/outside its own open
// window - this renders nothing when count is 0, so there is no separate
// client-side eligibility check to keep in sync with the backend's.
function renderWellnessCard(wellness) {
  if (!wellness.count) return "";
  // K2b-2a-3 (GO decision 5): one WELLNESS check-in that is an event's question is already on the questions' card.
  if (wellness.count === 1 && athleteQuestionHoldsAssignment("wellness", wellness.assignmentId)) return "";
  const multiple = wellness.count > 1;
  return `
    <button type="button" class="panel athlete-home-wellness" data-action="athlete-home-open-wellness" data-count="${wellness.count}" data-assignment-id="${escapeAttr(wellness.assignmentId || "")}">
      <div class="athlete-home-wellness-body">
        <p class="eyebrow">WELLNESS questionnaire</p>
        <p class="muted">${multiple ? `${wellness.count} check-ins waiting` : `Available until ${escapeHtml(formatWellnessClosesAt(wellness.closesAt))}`}</p>
      </div>
      <span class="athlete-home-wellness-cta">${multiple ? "View all" : "Complete now"} &rsaquo;</span>
    </button>
  `;
}

function renderAthleteHomeHeader(athlete, today) {
  const image = athlete.imageUrl || "";
  return `
    <header class="athlete-home-header">
      ${image ? renderImage(image, "athlete-home-avatar") : `<span class="athlete-home-avatar athlete-home-avatar-fallback">${escapeHtml(programInitials(athlete.name || "Athlete"))}</span>`}
      <div class="athlete-home-header-body">
        <p class="athlete-home-greeting">Welcome back</p>
        <h3 tabindex="-1">${escapeHtml(athlete.name || "Athlete")}</h3>
        <p class="muted">${escapeHtml(formatDate(today.date))}</p>
      </div>
    </header>
  `;
}

function renderTodayCard(today) {
  if (!today.hasTraining) {
    return `
      <section class="panel athlete-home-today">
        <p class="eyebrow">Today's training</p>
        <div class="empty-state">No training plan is assigned for today.</div>
      </section>
    `;
  }
  const parts = [];
  if (Number(today.sessionCount) > 0) parts.push(`${today.sessionCount} ${today.sessionCount === 1 ? "session" : "sessions"}`);
  if (Number(today.itemCount) > 0) parts.push(`${today.itemCount} ${today.itemCount === 1 ? "exercise" : "exercises"}`);
  return `
    <section class="panel athlete-home-today has-training">
      <p class="eyebrow">Today's training</p>
      <h3>${escapeHtml(today.planName || "Today's training")}</h3>
      ${parts.length ? `<p class="muted">${escapeHtml(parts.join(" - "))}</p>` : ""}
      <button class="plain-button compact-button athlete-home-today-button" type="button" data-action="athlete-home-open-today" data-date="${escapeAttr(today.date || "")}">Open today's training</button>
    </section>
  `;
}

function weekMarks(days, recordings) {
  return new Map(days.map(day => [day.date, athleteDayMarks(day, recordings.filter(item => item.day === day.date))]));
}

function weekDayLabel(day, marks) {
  return formatDate(day.date) + marks.map(mark => ", " + (day.hasTraining && mark.id === "training" ? "training scheduled" : mark.label)).join("");
}

// GPS can arrive after the user has already focused a day or opened a form.
// Keep the navigation and React hosts. Replace day buttons only on a new week.
export function repaintAthleteHomeGps(root, week, recordings = []) {
  const section = root.querySelector(".athlete-home-week");
  if (!section || !week?.days) return;
  const marks = weekMarks(week.days, recordings);
  const strip = section.querySelector(".athlete-home-week-strip");
  if (strip.querySelector("button")?.dataset.date !== week.days[0]?.date) {
    strip.innerHTML = week.days.map(day => renderWeekDay(day, marks.get(day.date), week.selected)).join("");
    section.querySelector("[data-home-range]").textContent = weekRange(week);
  }
  const sessions = section.querySelector("[data-home-sessions]");
  sessions.hidden = week.current === false;
  section.querySelector("[data-home-range]").setAttribute("aria-label", rangeLabel(week));
  section.querySelector("[data-action='athlete-home-week-today']").disabled = todayDisabled(week);
  section.querySelector("[data-home-week-status]").innerHTML = weekStatus(week);
  for (const button of section.querySelectorAll(".athlete-home-day")) {
    const day = week.days.find(item => item.date === button.dataset.date);
    if (!day) continue;
    const icons = marks.get(day.date);
    button.classList.toggle("has-training", !!day.hasTraining);
    button.setAttribute("aria-pressed", String(day.date === week.selected));
    button.setAttribute("aria-label", weekDayLabel(day, icons));
    button.querySelector(".athlete-day-marks").innerHTML = athleteMarksHtml(icons);
  }
  section.querySelector(".athlete-day-legend")?.remove();
  section.insertAdjacentHTML("beforeend", athleteMarksLegend(marks));
}

function weekRange(week) {
  const from = week.days?.[0]?.date;
  return /^\d{4}-\d\d-\d\d$/.test(from) ? athleteCalendarWeekLabel(from) : "";
}

function rangeLabel(week) {
  return (week.current === false ? "Week of " : "This week, ") + weekRange(week);
}

function todayDisabled(week) {
  return week.current !== false && (!week.selected || week.selected === week.today);
}

function weekStatus(week) {
  if (week.failed || week.gpsFailed) {
    const missing = week.failed && week.gpsFailed ? "Week" : week.failed ? "Training plan" : "GPS";
    return `${missing} unavailable. <button class="plain-button compact-button" type="button" data-action="athlete-home-week-retry">Retry</button>`;
  }
  return week.loading ? "Loading week…" : "";
}

function renderWeekStrip(week, gpsActivities) {
  const days = week.days || [];
  const marks = weekMarks(days, gpsActivities);
  return `
    <section class="athlete-home-week">
      <div class="athlete-home-week-head">
        <div class="athlete-home-week-nav">
          <button type="button" class="plain-button" data-action="athlete-home-week" data-delta="-1" aria-label="Previous week">&lsaquo;</button>
          <strong data-home-range aria-live="polite" aria-label="${rangeLabel(week)}">${weekRange(week)}</strong>
          <button type="button" class="plain-button" data-action="athlete-home-week" data-delta="1" aria-label="Next week">&rsaquo;</button>
          <button type="button" class="plain-button" data-action="athlete-home-week-today"${todayDisabled(week) ? " disabled" : ""}>Today</button>
        </div>
        <div data-home-sessions${week.current === false ? " hidden" : ""}>${renderTrainingLoadWeekButtonHtml(state.trainingLoad.athleteHomeWeek)}</div>
      </div>
      <div class="athlete-home-week-strip">
        ${days.map(day => renderWeekDay(day, marks.get(day.date), week.selected)).join("")}
      </div>
      <div role="status" data-home-week-status>${weekStatus(week)}</div>
      ${athleteMarksLegend(marks)}
    </section>
  `;
}

function renderWeekDay(day, marks, selected) {
  const classes = ["athlete-home-day"];
  if (day.isToday) classes.push("is-today");
  if (day.hasTraining) classes.push("has-training");
  const dayNumber = Number(String(day.date || "").slice(8, 10)) || "";
  return `
    <button class="${classes.join(" ")}" type="button" data-action="athlete-home-open-day" data-date="${escapeAttr(day.date)}" aria-pressed="${day.date === selected}" aria-label="${escapeAttr(weekDayLabel(day, marks))}">
      <span class="athlete-home-day-name">${escapeHtml(formatWeekday(day.date))}</span>
      <span class="athlete-home-day-number">${escapeHtml(String(dayNumber))}</span>
      <span class="athlete-day-marks" aria-hidden="true">${athleteMarksHtml(marks)}</span>
    </button>
  `;
}

// hotfix/athlete-home-mobile-layout: exactly the 4 required quick actions,
// in this exact order - Home is deliberately NOT one of them (the athlete
// is already on Home when looking at this list; a Home action here would
// be a no-op button). Each targets the same tab id the sidebar's own
// data-athlete-tab button for that view uses, so this reuses the existing
// data-athlete-tab click handling in app.js - no new API call, no
// duplicated navigation logic.
function renderQuickActions() {
  const actions = [
    ["calendar", "Weekly plan", ICON_CALENDAR],
    ["programs", "Specific programs", ICON_SPECIFIC_PROGRAMS],
    ["athlete-library", "Programs", ICON_PROGRAM_LIBRARY],
    ["athlete-settings", "Account", ICON_ACCOUNT],
  ];
  return `
    <section class="athlete-home-quick-actions">
      <p class="eyebrow">Quick actions</p>
      <div class="athlete-home-quick-actions-grid">
        ${actions.map(([tab, label, icon]) => `
          <button class="athlete-home-quick-action" type="button" data-action="athlete-home-quick-tab" data-target-tab="${escapeAttr(tab)}">
            ${icon}
            <span class="athlete-home-quick-action-label">${escapeHtml(label)}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
}
