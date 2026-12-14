// The athlete's Calendar (K4a, docs/ai/central-calendar-k4a-contract.md section 2, mockup 04): pure template strings
// over the slice of athlete-calendar-data.js. The head ("12 – 18 Oct" with the arrows and Today), on a phone the strip
// of the week's seven days, then the days that have something, each with its cards. Nothing here talks to the server.
import { eventWeatherPanelHtml } from "./event-weather-panel.js";
import { athleteGpsWeek } from "./athlete-gps-data.js";
import { athleteDayMarks, athleteMarksHtml, athleteMarksLegend } from "./athlete-calendar-marks.js";
import { athleteCalendarDayLabel, athleteCalendarDays, athleteCalendarShortWeekday, athleteCalendarWeek, athleteCalendarWeekLabel } from "./athlete-calendar-data.js";
import { renderCentralCalendarEventPlaceHtml } from "./central-calendar-event-details.js";
import { centralCalendarItemIconKey } from "./central-calendar-view.js";
import { renderIconSvg } from "./icon-render.js";
import { escapeAttr, escapeHtml, localDateIso, weekMondayIso } from "./utils.js";
import { athleteCalendarAnswerFor } from "./athlete-calendar-answers.js";
import { renderRpeAnswerLineHtml } from "./rpe-answer-change.js";

function iconHtml(card) {
  if (card.recordedType === "match" || card.recordedType === "training_session") {
    const key = card.recordedType === "match" ? "football" : "cone";
    return `<span class="ac-card-icon">${renderIconSvg(key, { size: 18 })}</span>`;
  }
  const key = centralCalendarItemIconKey({ kind: card.kind, eventKind: card.eventKind, eventTypeIconKey: card.eventTypeIconKey });
  return `<span class="ac-card-icon">${renderIconSvg(key, { size: 18 })}</span>`;
}

export function sessionsHtml(card) {
  if (!card.sessions.length) return "";
  return `<ul class="ac-sessions" role="list">${card.sessions.map((s) => `<li>${s.slot ? `<span class="ac-session-slot">${escapeHtml(s.slot)}</span> ` : ""}<span class="ac-session-text"><b>${escapeHtml(s.title)}</b>${s.time ? ` <span class="ac-muted">· ${escapeHtml(s.time)}</span>` : ""}</span></li>`).join("")}</ul>`;
}

export function buttonHtml(button, card) {
  const data = [
    `data-action="athlete-calendar-card"`, `data-ac-action="${escapeAttr(button.action)}"`, `data-key="${escapeAttr(card.key)}"`, `data-date="${escapeAttr(card.date)}"`,
    `data-title="${escapeAttr(card.title || "")}"`,
    button.questionId ? `data-question-id="${escapeAttr(button.questionId)}"` : "",
    button.sessionId ? `data-session-id="${escapeAttr(button.sessionId)}"` : "",
    button.assignmentId ? `data-assignment-id="${escapeAttr(button.assignmentId)}"` : "",
    Number.isInteger(button.gpsIndex) ? `data-gps-index="${button.gpsIndex}"` : "",
    button.recording ? `data-recording="${escapeAttr(button.recording)}"` : "",
  ].filter(Boolean).join(" ");
  return `<button type="button" class="plain-button ac-button${button.primary ? " cc-primary ac-button-primary" : ""}" ${data} aria-label="${escapeAttr(`${button.label}: ${card.title}`)}">${escapeHtml(button.label)}</button>`;
}

// K4b's room (contract 3): the "your answer" row, the card's last block. K4a writes "RPE given" (no value). K4b, on her
// own "RPE request" card only (Q-A: the card that holds the answer), writes "Your RPE: 7 · Change" while the question is
// open and "Your RPE: 7 · Answers closed at 22:00." once it closed - only from a row her own weekly read returned for
// that assignment (athlete-calendar-answers.js); without one, K4a's "RPE given" stays.
export function answerHtml(card, weekStart) {
  if (card.answer !== "rpe-given") return `<div class="ac-answer" data-ac-answer hidden></div>`;
  const row = card.kind === "external" && !card.cancelled ? athleteCalendarAnswerFor(card.assignmentId, weekStart) : null;
  const line = row ? renderRpeAnswerLineHtml({ ...row, sessionName: card.title || row.sessionName }, {
    action: "athlete-calendar-rpe-change", extra: ` data-date="${escapeAttr(card.date)}" data-title="${escapeAttr(card.title || "")}"`,
  }) : "";
  if (line) return `<div class="ac-answer ac-answer-rpe" data-ac-answer>${line}</div>`;
  return `<div class="ac-answer" data-ac-answer><span class="ac-answer-mark" aria-hidden="true">✓</span> RPE given</div>`;
}

export function renderAthleteCalendarCardHtml(card, { weekStart = "" } = {}) {
  const top = [
    iconHtml(card),
    card.when ? `<span class="ac-card-when">${escapeHtml(card.when)}</span>` : "",
    `<span class="ac-card-word">${escapeHtml(card.word || "")}</span>`,
    card.gps ? `<span class="athlete-gps-mark">${renderIconSvg("gps", { size: 15, className: "home-calendar-mark is-gps" })}GPS</span>` : "",
    card.cancelled ? `<span class="cc-badge cc-badge-cancelled"><span aria-hidden="true">✕</span> Cancelled</span>` : "",
  ].join("");
  const place = card.place ? renderCentralCalendarEventPlaceHtml({ place: card.place, location: null }) : "";
  return `<article class="ac-card ac-card-${escapeAttr(card.kind)}${card.cancelled ? " is-cancelled" : ""}" data-key="${escapeAttr(card.key)}">
      <span class="ac-card-stripe" aria-hidden="true"></span>
      <div class="ac-card-body">
        <p class="ac-card-top">${top}</p>
        <p class="ac-card-title">${escapeHtml(card.title || "")}</p>
        ${place}
        ${eventWeatherPanelHtml(card, { athlete: true })}
        ${sessionsHtml(card)}
        ${answerHtml(card, weekStart)}
        ${card.buttons.length ? `<div class="ac-card-actions">${card.buttons.map((button) => buttonHtml(button, card)).join("")}</div>` : ""}
      </div>
    </article>`;
}

function headHtml(slice, today) {
  const week = athleteCalendarWeek(slice.weekStart || today);
  const thisWeek = today >= week.from && today <= week.to;
  return `<div class="ac-head">
      <button type="button" class="plain-button ac-nav-arrow" data-action="athlete-calendar-week" data-delta="-1" aria-label="Previous week">&lsaquo;</button>
      <h3 class="ac-period" aria-live="polite">${escapeHtml(athleteCalendarWeekLabel(week.from))}</h3>
      <button type="button" class="plain-button ac-nav-arrow" data-action="athlete-calendar-week" data-delta="1" aria-label="Next week">&rsaquo;</button>
      <button type="button" class="plain-button ac-today" data-action="athlete-calendar-today"${thisWeek ? ' aria-disabled="true"' : ""}>Today</button>
    </div>`;
}

// The same seven selectable days and legend on desktop and mobile.
function stripHtml(slice, days, today, gpsActivities) {
  const week = athleteCalendarWeek(slice.weekStart || today);
  const busy = new Set(days.map((day) => day.date));
  const byDay = new Map(days.map(day => [day.date, athleteDayMarks(day, gpsActivities.filter(row => row.day === day.date))]));
  return `<div class="ac-strip" role="group" aria-label="Days of the week">${week.days.map((date) => {
    const classes = ["ac-strip-day", date === today ? "is-today" : "", date === slice.selectedDate ? "is-selected" : ""].filter(Boolean).join(" ");
    const marks = byDay.get(date) || [];
    const label = `${athleteCalendarDayLabel(date)}${date === today ? ", today" : ""}${busy.has(date) ? "" : ", nothing planned"}${marks.map(mark => ", " + mark.label).join("")}`;
    return `<button type="button" class="${classes}" data-action="athlete-calendar-day" data-date="${escapeAttr(date)}" aria-pressed="${date === slice.selectedDate ? "true" : "false"}"${date === today ? ' aria-current="date"' : ""} aria-label="${escapeAttr(label)}">
        <small>${escapeHtml(athleteCalendarShortWeekday(date))}</small><b>${Number(date.slice(8, 10))}</b>
        <span class="athlete-day-marks ac-strip-dot${busy.has(date) ? " is-busy" : ""}" aria-hidden="true">${athleteMarksHtml(marks)}</span>
      </button>`;
  }).join("")}</div>${athleteMarksLegend(byDay)}`;
}

const SIGN_IN_BUTTON = `<button type="button" class="plain-button ac-button cc-primary ac-button-primary" data-action="athlete-calendar-sign-in">Sign in</button>`;

function bodyHtml(slice, days, today) {
  if (slice.status === "error") {
    // Signed out (401): the sentence and one way back in, the login (the app's entry at "/").
    const action = slice.signedOut
      ? SIGN_IN_BUTTON
      : slice.canRetry ? `<button type="button" class="plain-button ac-button" data-action="athlete-calendar-retry">Try again</button>` : "";
    return `<div class="ac-state" role="alert"><p>${escapeHtml(slice.error || "The calendar could not be read.")}</p>${action}</div>`;
  }
  if (slice.status !== "ready" || !slice.data) return `<p class="muted ac-state" role="status">Loading calendar…</p>`;
  if (!days.length) {
    const week = athleteCalendarWeek(slice.weekStart || today);
    const other = !(today >= week.from && today <= week.to);
    return `<div class="ac-state ac-empty"><p>Nothing planned this week.</p>${other ? `<button type="button" class="plain-button ac-button" data-action="athlete-calendar-today">Today</button>` : ""}</div>`;
  }
  return `<div class="ac-days">${days.map((day) => `<section class="ac-day" data-ac-day="${escapeAttr(day.date)}" aria-labelledby="ac-day-${escapeAttr(day.date)}">
      <h4 class="ac-day-label" id="ac-day-${escapeAttr(day.date)}"><b>${escapeHtml(day.label)}</b>${day.today ? " · today" : ""}</h4>
      ${day.cards.map((card) => renderAthleteCalendarCardHtml(card, { weekStart: slice.weekStart })).join("")}
    </section>`).join("")}</div>`;
}

// The RPE form is a sibling of the calendar. A GPS-only change must leave
// it alone and keep any open weather panel mounted on the same event.
export function repaintAthleteCalendarGps(root, slice, options) {
  const current = root.querySelector(".athlete-calendar");
  if (!current) return;
  const focused = current.ownerDocument.activeElement;
  current.insertAdjacentHTML("beforebegin", renderAthleteCalendarHtml(slice, options));
  const next = current.previousElementSibling;
  for (const panel of current.querySelectorAll("[data-event-weather][open]")) {
    const copy = [...next.querySelectorAll("[data-event-weather]:not([open])")].find(node =>
      node.dataset.eventWeather === panel.dataset.eventWeather &&
      node.closest(".ac-card").dataset.key === panel.closest(".ac-card").dataset.key);
    if (!copy) continue;
    if (copy.parentElement.moveBefore) {
      copy.parentElement.moveBefore(panel, copy);
      copy.remove();
    } else {
      copy.replaceWith(panel);
      if (panel.contains(focused)) focused.focus({ preventScroll: true });
    }
  }
  current.remove();
}

// `questions`: her open question rows; `today`: her local date (tests pass it).
export function renderAthleteCalendarHtml(slice, { questions = [], today = localDateIso() } = {}) {
  const gpsActivities = slice?.signedOut ? [] : athleteGpsWeek(slice?.weekStart || today);
  const days = slice?.status === "ready" ? athleteCalendarDays(slice.data, { from: slice.weekStart, questions, today, gpsActivities }) : [];
  return `<section class="athlete-calendar" aria-label="Calendar">
      ${headHtml(slice, today)}
      ${stripHtml(slice, days, today, gpsActivities)}
      ${slice?.notice ? (slice.notice === "Your answer was saved." || slice.notice === "Your answer was changed."
        ? `<p class="ac-notice is-saved" role="status"><span aria-hidden="true">✓</span> ${escapeHtml(slice.notice)}</p>`
        : slice.signedOut && slice.status === "ready"
          // Signed out over a loaded week: the notice and the same way back in as the empty week's error.
          ? `<div class="ac-notice ac-notice-signed-out" role="status"><p>${escapeHtml(slice.notice)}</p>${SIGN_IN_BUTTON}</div>`
          : `<p class="ac-notice" role="status">${escapeHtml(slice.notice)}</p>`) : ""}
      ${bodyHtml(slice, days, today)}
    </section>`;
}

// The Weekly plan opened by Open training (contract 2.3, mockup 04 step 2): Back to calendar, beside the day and the
// training's title - the title only while the plan shows that day's week (`shownWeekStart`), never over another week.
export function renderAthleteCalendarBackBarHtml(marker, shownWeekStart = "") {
  if (!marker) return "";
  const where = !shownWeekStart || weekMondayIso(marker.date) === shownWeekStart ? [marker.label, marker.title].filter(Boolean).join(" · ") : "";
  return `<div class="ac-backbar">
      <button type="button" class="plain-button ac-button" data-action="athlete-calendar-back"><span aria-hidden="true">‹</span> Back to calendar</button>
      ${where ? `<span class="ac-muted ac-backbar-where">${escapeHtml(where)}</span>` : ""}
    </div>`;
}
