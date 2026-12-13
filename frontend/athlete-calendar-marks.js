import { HOME_CALENDAR_MARKS } from "./coach-home-calendar.js";
import { renderIconSvg } from "./icon-render.js";
import { escapeHtml } from "./utils.js";

const marks = [...HOME_CALENDAR_MARKS, { id: "other", icon: "calendar", label: "Other entries" }];

// Same symbols and vocabulary as the club. Only the athlete's own confirmed
// data contributes, never a guess from an activity's title or import origin.
export function athleteDayMarks({ hasTraining = false, cards = [] }, recordings = []) {
  const present = new Set();
  if (hasTraining) present.add("training");
  for (const card of cards) {
    if (card.cancelled) continue;
    if (card.kind === "planned" || card.eventKind === "training") present.add("training");
    if (card.eventKind === "match") present.add("match");
    if (card.answer === "rpe-given" || card.sessions?.some(s => s.rpe === "submitted")) present.add("rpe");
  }
  for (const row of recordings) {
    present.add("gps");
    if (row.activityTypeKey === "match") present.add("match");
    if (row.activityTypeKey === "training_session") present.add("training");
  }
  if (!present.size && cards.length) present.add("other");
  return marks.filter(mark => present.has(mark.id));
}

const icon = (mark, size) => renderIconSvg(mark.icon, { size, className: "home-calendar-mark is-" + mark.id });

export function athleteMarksHtml(marks) {
  return marks.map(mark => mark.id === "gps"
    ? `<span class="athlete-gps-mark">${icon(mark, 15)}</span>`
    : icon(mark, 15)).join("");
}

export function athleteMarksLegend(byDay) {
  const used = new Set([...byDay.values()].flat());
  const shown = marks.filter(mark => used.has(mark));
  if (!shown.length) return "";
  return `<div class="home-calendar-legend athlete-day-legend" role="group" aria-label="Day indicators">${shown.map(mark =>
    `<span>${icon(mark, 15)}${escapeHtml(mark.label)}</span>`).join("")}</div>`;
}
