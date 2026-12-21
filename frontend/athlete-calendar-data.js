// The athlete's Calendar (K4a, docs/ai/central-calendar-k4a-contract.md section 2): her own week by days. One read of the
// K1a calendar API per shown week in her athlete workspace - GET /api/calendar for Monday to Sunday with
// include=athletes and no kinds (her events, her planned sessions, her RPE and test assignments, her activities) - plus
// her open questions (GET /api/calendar/questions/mine, the reader Home already uses, athlete-questions-data.js).
//
// What reaches the screen is an explicit card model (athleteCalendarCard): a field the server may add to a card later
// never reaches the page. A slower, older answer is dropped by a generation counter and by view-cache.js' context key
// (account + workspace + the week + her local date). The slice lives here, not in state.js. Nothing here writes.
import { api } from "./api.js";
import { clearAthleteGpsRecordings, loadAthleteGps, resetAthleteGps } from "./athlete-gps-data.js";
import { currentUserWorkspaceContextParts } from "./access.js";
import { pickAthleteEventPlace } from "./athlete-home-events-data.js";
import { athleteOpenQuestionRows } from "./athlete-questions-data.js";
import { loadAthleteCalendarAnswers, resetAthleteCalendarAnswers } from "./athlete-calendar-answers.js";
import { addDaysIso, localDateIso, monthWeeksIso, weekMondayIso } from "./utils.js";
import { buildContextKey, invalidateCacheNamespace, loadCachedView } from "./view-cache.js";

export const ATHLETE_CALENDAR_NAMESPACE = "athlete-calendar";

const EVENT_KIND_WORDS = Object.freeze({ training: "Training", match: "Match", test: "Test", travel: "Travel", meeting: "Meeting", day_off: "Day off", camp: "Camp" });
// A session's place in the day (B/T/A), in the Weekly plan's words.
const BTA_WORDS = Object.freeze({ B: "Before", T: "Training", A: "After" });
const WEEKDAYS = Object.freeze(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);

export function emptyAthleteCalendarState() {
  return { weekStart: "", selectedDate: "", mode: "week", detailKey: "", changes: new Map(), status: "idle", data: null, error: "", canRetry: true, notice: "", pendingScrollY: null };
}

let slice = emptyAthleteCalendarState();
let generation = 0;

export function athleteCalendarState() {
  return slice;
}

// A workspace switch or a sign-out: nothing of the old week stays, an answer on its way is dropped.
export function discardAthleteCalendar() {
  generation += 1;
  slice = emptyAthleteCalendarState();
  returnMarker = null;
  invalidateAthleteCalendarCache();
  resetAthleteCalendarAnswers();
  clearAthleteGpsRecordings();
}

export function resetAthleteCalendar() {
  discardAthleteCalendar();
  resetAthleteGps();
}

// K4a (contract 2.4): the Calendar's place for a history step - its week, the selected day and the page's scroll - so
// Back (the phone's, the browser's or Back to calendar) returns there, never to defaults.
export function athleteCalendarPlace(scrollY = Number(globalThis.scrollY) || 0) {
  return { weekStart: slice.weekStart, selectedDate: slice.selectedDate, scrollY: Math.max(0, Math.round(scrollY)),
    ...(slice.mode === "month" ? { mode: "month" } : {}), ...(slice.detailKey ? { detailKey: slice.detailKey } : {}) };
}

// Back to a remembered place: the week and the day now; the scroll once the week is drawn (athlete-calendar-actions.js).
export function restoreAthleteCalendarPlace(place) {
  if (!place || !/^\d{4}-\d{2}-\d{2}$/.test(place.weekStart || "")) return;
  const week = athleteCalendarWeek(place.weekStart);
  slice.weekStart = week.from;
  slice.mode = place.mode === "month" ? "month" : "week";
  slice.detailKey = typeof place.detailKey === "string" ? place.detailKey : "";
  slice.selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(place.selectedDate || "") && place.selectedDate >= week.from && place.selectedDate <= week.to ? place.selectedDate : "";
  slice.notice = "";
  slice.pendingScrollY = Number.isFinite(place.scrollY) ? place.scrollY : null;
}

// Back to calendar on the Weekly plan (contract 2.3): shown only on the very history step Open training pushed - the
// step's own entry (app-history.js), claimed by the next push after Open training, so another step with the same depth
// (the rail, after a Back) never shows it. The day and the card's title name it.
let returnMarker = null;
export function setAthleteCalendarReturn({ date, title }) {
  returnMarker = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? { date, title: String(title || ""), entry: null } : null;
}
// pushAppHistory hands every new entry here: the first one after Open training is its step.
export function claimAthleteCalendarReturn(entry) {
  if (returnMarker && !returnMarker.entry && entry) returnMarker.entry = entry;
}
export function athleteCalendarReturnFor(topEntry) {
  return returnMarker && returnMarker.entry && returnMarker.entry === topEntry
    ? { date: returnMarker.date, title: returnMarker.title, label: athleteCalendarDayLabel(returnMarker.date) } : null;
}

export function invalidateAthleteCalendarCache() {
  invalidateCacheNamespace(ATHLETE_CALENDAR_NAMESPACE);
}

// ---------------------------------------------------------------------------
// The week
// ---------------------------------------------------------------------------

export function athleteCalendarWeek(weekStart) {
  const from = weekMondayIso(weekStart || localDateIso());
  return { from, to: addDaysIso(from, 6), days: Array.from({ length: 7 }, (_, index) => addDaysIso(from, index)) };
}

export function athleteCalendarContextKey(from, today) {
  return buildContextKey([...currentUserWorkspaceContextParts(), from, today]);
}

export function calendarRange(view, today = localDateIso()) {
  const week = athleteCalendarWeek(view.weekStart || today);
  const weeks = view.mode === "month" ? monthWeeksIso(view.selectedDate || week.from) : [week.days];
  return { from: weeks[0][0], to: weeks.at(-1)[6], weeks };
}

export function refreshCalendarGps(render) {
  const mine = slice;
  if (mine.gpsError) {
    mine.gpsError = false;
    render?.("gps");
  }
  const weeks = calendarRange(mine).weeks.map(days => days[0]);
  return loadAthleteGps({ date: mine.weekStart, weeks, render: () => render?.("gps"),
    onError: () => {
      if (mine === slice) { mine.gpsError = true; render?.("gps"); }
    } });
}

// Keep just the last confirmed display values. Never infer a move from a
// different event, a cached response, a removed location or another account.
function knownEvents(answer) {
  const rows = new Map();
  for (const day of answer?.days || []) for (const item of day.items || []) {
    if (item.kind !== "event" || !item.links?.eventId || item.cancelled || item.status === "cancelled") continue;
    const place = pickAthleteEventPlace(item.place, item.location);
    const timing = timeRange(item.startTime, item.endTime, item.timezone);
    const span = item.span || { from: item.date, to: item.date };
    rows.set(item.links.eventId, {
      time: timing ? [span.from, span.to !== span.from && span.to, timing].filter(Boolean).join(" · ") : "",
      place: [place?.name, place?.address, place?.text].filter(Boolean).join(", "),
    });
  }
  return rows;
}

function trackChanges(view, answer) {
  const scope = buildContextKey(currentUserWorkspaceContextParts());
  const next = knownEvents(answer);
  const changes = new Map();
  if (view.eventScope === scope) for (const [id, current] of next) {
    const last = view.known?.get(id);
    if (!last) continue;
    const change = {};
    for (const field of ["time", "place"]) {
      if (last[field] && current[field] && last[field] !== current[field]) change[field] = last[field];
      else if (current[field] && view.changes.get(id)?.[field]) change[field] = view.changes.get(id)[field];
    }
    if (change.time || change.place) changes.set(id, change);
  }
  Object.assign(view, { eventScope: scope, known: next, changes });
}

export function athleteCalendarUrl(from, to, today) {
  return `/api/calendar?${new URLSearchParams({ from, to, today, include: "athletes" }).toString()}`;
}

const dayParts = (iso) => {
  const [year, month, day] = String(iso).split("-").map(Number);
  return { year, month, day };
};

// "12 – 18 Oct"; across months "28 Sep – 4 Oct"; across years "29 Dec 2026 – 4 Jan 2027".
export function athleteCalendarWeekLabel(from) {
  const to = addDaysIso(from, 6);
  const a = dayParts(from);
  const b = dayParts(to);
  if (a.year !== b.year) return `${a.day} ${MONTHS[a.month - 1]} ${a.year} – ${b.day} ${MONTHS[b.month - 1]} ${b.year}`;
  if (a.month !== b.month) return `${a.day} ${MONTHS[a.month - 1]} – ${b.day} ${MONTHS[b.month - 1]}`;
  return `${a.day} – ${b.day} ${MONTHS[b.month - 1]}`;
}

// "Monday 12.10"; the screen adds "· today".
export function athleteCalendarDayLabel(iso) {
  const { month, day } = dayParts(iso);
  const index = (new Date(`${iso}T12:00:00`).getDay() + 6) % 7;
  return `${WEEKDAYS[index]} ${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}`;
}

export function athleteCalendarShortWeekday(iso) {
  return WEEKDAYS[(new Date(`${iso}T12:00:00`).getDay() + 6) % 7].slice(0, 3);
}

// ---------------------------------------------------------------------------
// The card model
// ---------------------------------------------------------------------------

const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);
const hhmm = (value) => (typeof value === "string" && /^\d{2}:\d{2}/.test(value) ? value.slice(0, 5) : null);
const id = (value) => (value === null || value === undefined || value === "" ? null : String(value));

// "10:00–11:30", "10:00", or null.
function timeRange(start, end, zone) {
  const a = hhmm(start);
  if (!a) return null;
  const b = hhmm(end);
  return (b ? `${a}–${b}` : a) + (text(zone) ? " " + text(zone) : "");
}

function slotWord(slot) {
  return BTA_WORDS[slot?.bta] || (slot?.amPm === "AM" || slot?.amPm === "PM" ? slot.amPm : null);
}

// Her own row of a card (the athlete's answer carries only hers).
const ownRow = (item) => (Array.isArray(item?.athletes) ? item.athletes[0] || null : null);

// Rate RPE for a planned session (contract Q3): only on today or a past day, while her answer is missing.
const rateable = (date, today, rpe) => rpe === "missing" && Boolean(date) && date <= today;

// The buttons, primary first (contract 2.2): Rate RPE when an open RPE question of the event exists, or a session's
// RPE is missing on today or a past day; then Open training; a wellness question is Wellness. One primary per card.
function buttons({ rpe, wellness, training, test }) {
  const list = [];
  if (Array.isArray(rpe)) list.push(...rpe);
  else if (rpe) list.push(rpe);
  if (wellness) list.push(wellness);
  if (training) list.push(training);
  if (test) list.push(test);
  return list.map((button, index) => ({ ...button, primary: index === 0 }));
}

// One card of the answer, as the screen shows it; null for a card she has nothing to see on (an unknown kind).
// `questions`: her open question rows (athlete-questions-data.js), matched to an event by its id.
export function athleteCalendarCard(item, { questions = [], today = localDateIso() } = {}) {
  const kind = item?.kind;
  const date = text(item?.date);
  const key = text(item?.key);
  if (!key || !date) return null;
  const cancelled = item.cancelled === true || item.status === "cancelled";
  const base = { key, date, cancelled, title: text(item.title), when: null, word: null, iconKind: kind, eventKind: null, eventTypeIconKey: null, eventTypeColorKey: null, place: null, sessions: [], buttons: [], answer: null };

  if (kind === "event") {
    const eventId = id(item.links?.eventId);
    const word = text(item.eventTypeLabel) || EVENT_KIND_WORDS[item.eventKind] || "Event";
    const sessions = cancelled ? [] : (Array.isArray(item.sessions) ? item.sessions : []).map((s) => ({
      slot: slotWord(s?.slot),
      title: text(s?.title) || "Training",
      // The time alone: "from the event" is never written (contract 2.2).
      time: hhmm(s?.time),
      sessionId: id(s?.sessionId),
      rpe: s?.rpe === "missing" || s?.rpe === "submitted" ? s.rpe : "not_asked",
    }));
    const open = cancelled || !eventId ? [] : athleteOpenQuestionRows(questions).filter((q) => q.eventId === eventId);
    const rpeQuestion = open.find((q) => q.kind === "rpe");
    const wellnessQuestion = open.find((q) => q.kind === "wellness");
    const missing = sessions.filter((s) => s.sessionId && rateable(date, today, s.rpe));
    const firstSession = sessions.find((s) => s.sessionId);
    const rpe = rpeQuestion
      ? { action: "rate-question", label: "Rate RPE", questionId: rpeQuestion.questionId }
      : missing.length ? missing.map((s, i) => ({
          action: "rate-session", sessionId: s.sessionId,
          label: missing.length === 1 ? "Rate RPE" : ["Rate RPE " + (i + 1), s.time || s.slot, s.title].filter(Boolean).join(" · "),
        })) : null;
    return {
      ...base,
      kind: "event",
      eventId,
      word,
      title: base.title || word,
      when: timeRange(item.startTime, item.endTime, item.timezone),
      from: item.span?.from || date, to: item.span?.to || date, startTime: item.startTime, endTime: item.endTime, timezone: item.timezone,
      eventKind: text(item.eventKind),
      eventTypeIconKey: text(item.eventTypeIconKey),
      eventTypeColorKey: text(item.eventTypeColorKey),
      place: cancelled ? null : pickAthleteEventPlace(item.place, item.location),
      sessions,
      buttons: cancelled ? [] : buttons({
        rpe,
        wellness: wellnessQuestion ? { action: "rate-question", label: "Wellness", questionId: wellnessQuestion.questionId } : null,
        training: firstSession ? { action: "open-training", label: "Open training", sessionId: firstSession.sessionId } : null,
      }),
      // K4b's room (contract 3): only "RPE given" until K4b, never the value.
      answer: !cancelled && !rpe && sessions.some((s) => s.rpe === "submitted") ? "rpe-given" : null,
    };
  }

  if (kind === "planned") {
    const own = ownRow(item);
    const sessionId = id(own?.sessionId);
    const rpeState = own?.rpe === "missing" || own?.rpe === "submitted" ? own.rpe : "not_asked";
    const rpe = sessionId && rateable(date, today, rpeState) ? { action: "rate-session", label: "Rate RPE", sessionId } : null;
    return {
      ...base,
      kind: "planned",
      slot: slotWord(item.slot),
      word: "My training",
      when: hhmm(item.startTime) || (item.slot?.amPm === "AM" || item.slot?.amPm === "PM" ? item.slot.amPm : null),
      title: base.title || "Training",
      buttons: cancelled ? [] : buttons({ rpe, training: sessionId ? { action: "open-training", label: "Open training", sessionId } : null }),
      answer: !rpe && rpeState === "submitted" ? "rpe-given" : null,
    };
  }

  if (kind === "external") {
    const own = ownRow(item);
    const assignmentId = id(own?.assignmentId);
    const rpe = !cancelled && assignmentId && own?.rpe === "missing" && date <= today
      ? { action: "rate-assignment", label: "Rate RPE", assignmentId } : null;
    return {
      ...base,
      kind: "external",
      // K4b: her own answer's line (athlete-calendar-answers.js) is matched by this id.
      assignmentId,
      word: "RPE request",
      when: hhmm(item.startTime),
      title: base.title || "RPE request",
      buttons: buttons({ rpe }),
      answer: !rpe && own?.rpe === "submitted" ? "rpe-given" : null,
    };
  }

  if (kind === "test") {
    const own = ownRow(item);
    const assignmentId = id(own?.assignmentId);
    return {
      ...base,
      kind: "test",
      word: "Test",
      when: hhmm(item.startTime),
      title: base.title || "Test",
      buttons: buttons({ test: !cancelled && assignmentId && date <= today ? { action: "open-test", label: "Open test", assignmentId } : null }),
    };
  }

  if (kind === "activity") {
    return { ...base, kind: "activity", word: "Recorded session", timezone: text(item.timezone), when: timeRange(item.startTime, null, item.timezone), title: base.title || "Recorded session" };
  }
  return null;
}

// The week by days: only days that have a card, in the week's order; the cards keep the server's order inside a day.
export function athleteCalendarDays(answer, { from, questions = [], today = localDateIso(), gpsActivities = [] } = {}) {
  const byDate = new Map();
  const attached = new Set();
  const numberFor = row => {
    const recordings = gpsActivities.filter(item => item.day === row.day);
    return recordings.length > 1 ? " · GPS " + (recordings.indexOf(row) + 1) : "";
  };
  function markGps(card, row, index) {
    attached.add(row.activityId);
    card.gps = true;
    if (card.kind === "activity") card.recordedType = row.activityTypeKey;
    if (row.reportId) card.buttons.push({
      action: "open-gps", label: "Open Training Load" + numberFor(row), gpsIndex: index, recording: row.activityId, primary: !card.buttons.length,
    });
  }
  for (const day of Array.isArray(answer?.days) ? answer.days : []) {
    for (const item of Array.isArray(day?.items) ? day.items : []) {
      const card = athleteCalendarCard(item, { questions, today });
      if (!card) continue;
      if (!card.cancelled && Array.isArray(item.links?.activityIds)) {
        gpsActivities.forEach((row, index) => {
          if (card.date === row.day && item.links.activityIds.includes(row.activityId)
              && !attached.has(row.activityId)) markGps(card, row, index);
        });
      }
      if (!byDate.has(card.date)) byDate.set(card.date, []);
      byDate.get(card.date).push(card);
    }
  }
  // An athlete's reduced event card deliberately omits folded activity IDs.
  // Never guess the event by date, team or title. Keep an unmatched recording separate.
  gpsActivities.forEach((row, index) => {
    if (attached.has(row.activityId)) return;
    const card = athleteCalendarCard({ kind: "activity", key: "gps-" + index, date: row.day, title: numberFor(row) ? "Recording" + numberFor(row) : "GPS recording" });
    markGps(card, row, index);
    if (!byDate.has(row.day)) byDate.set(row.day, []);
    byDate.get(row.day).push(card);
  });
  return athleteCalendarWeek(from).days
    .filter((date) => byDate.get(date)?.length)
    .map((date) => ({ date, label: athleteCalendarDayLabel(date), today: date === today, cards: byDate.get(date) }));
}

// ---------------------------------------------------------------------------
// The read
// ---------------------------------------------------------------------------

function describeError(error) {
  const status = Number(error?.status) || 0;
  if (status === 401 || error?.requiresLogin) return { message: "Please sign in again.", canRetry: false, signedOut: true };
  return { message: "The calendar could not be read.", canRetry: true, signedOut: false };
}

// Reads the week of `weekStart` (her local today by default). `render` paints at every change of what is shown.
export async function loadAthleteCalendar({ render, weekStart, forceRefresh = false } = {}) {
  const today = localDateIso();
  const week = athleteCalendarWeek(weekStart || slice.weekStart || today);
  // An answer of another week is never "the last loaded calendar" of this one (its error shows the error state).
  slice.weekStart = week.from;
  if (!week.days.includes(slice.selectedDate)) {
    slice.selectedDate = week.days.includes(today) ? today : week.from;
    slice.detailKey = "";
  }
  const range = calendarRange(slice, today);
  if (slice.data && (slice.data.from !== range.from || (slice.data.to && slice.data.to !== range.to))) {
    slice.data = null;
    slice.status = "idle";
  }
  slice.error = "";
  const run = ++generation;
  const mine = slice;
  const current = () => run === generation && slice === mine;
  const context = () => {
    const visible = calendarRange(mine);
    return athleteCalendarContextKey(mine.mode === "month" ? visible.from + "/" + visible.to : visible.from, localDateIso());
  };
  const contextKey = context();
  // K4b: her own RPE answers of the week (the line "Your RPE: 7 · Change"), read beside the calendar; its failure
  // hides only that line (athlete-calendar-answers.js). Not awaited here: the calendar's own read finishes (and the
  // scroll comes back) whatever that read does; it paints its line itself. athleteCalendarAnswersSettled() awaits it.
  loadAthleteCalendarAnswers({ weekStart: week.from, render });
  void refreshCalendarGps(render);
  const read = loadCachedView({
    namespace: ATHLETE_CALENDAR_NAMESPACE,
    contextKey,
    forceRefresh,
    fetcher: async () => {
      try {
        return await api(athleteCalendarUrl(range.from, range.to, today));
      } catch (error) {
        // view-cache keeps a successful response after a network fault. An
        // access refusal must instead invalidate even a cached month and any
        // same-key consumers sharing the in-flight read.
        if ((error?.requiresLogin || [401, 403].includes(error?.status)) && mine === slice && context() === contextKey) {
          invalidateAthleteCalendarCache();
          resetAthleteCalendarAnswers();
          clearAthleteGpsRecordings();
          const described = describeError(error);
          Object.assign(mine, { status: "error", data: null, detailKey: "", notice: "", known: null,
            changes: new Map(), gpsError: false, error: described.message, canRetry: described.canRetry, signedOut: described.signedOut });
          render?.();
        }
        throw error;
      }
    },
    showLoading: () => {
      if (!current()) return;
      slice.status = "loading";
      render?.();
    },
    applyData: (data, { fromCache }) => {
      if (!current()) return;
      if (!fromCache) {
        trackChanges(mine, data);
        mine.confirmedAt = Date.now();
      }
      Object.assign(slice, { status: "ready", data, error: "", signedOut: false });
      render?.();
    },
    applyError: (error) => {
      if (!current()) return;
      const described = describeError(error);
      // The week already on screen stays; only a week with nothing to show gets the error.
      // Signed out offers Sign in in both views: the empty week's error and the loaded week's notice.
      // The loaded week stays on screen (status back to ready: showLoading set it to loading).
      if (slice.data) Object.assign(slice, { status: "ready", notice: `${described.message} Showing the last loaded calendar.`, signedOut: described.signedOut });
      else Object.assign(slice, { status: "error", error: described.message, canRetry: described.canRetry, signedOut: described.signedOut });
      render?.();
    },
    getCurrentContextKey: () => (current() ? context() : ""),
  });
  return read;
}
