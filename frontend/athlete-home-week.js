import { api } from "./api.js";
import { state } from "./state.js";
import { addDaysIso, localDateIso, weekMondayIso } from "./utils.js";
import { athleteHomeContextKey } from "./athlete-home-data.js";
import { athleteCalendarWeek } from "./athlete-calendar-data.js";
import { athleteGpsLocked, athleteGpsWeek, loadAthleteGps } from "./athlete-gps-data.js";

// Keep the viewed week separate from today's Home payload and its RPE count.
// The date survives a trip to a report, never a change of athlete or workspace.
let selection;
let read, plans;
export function resetHomeWeek() {
  read?.abort();
  read = selection = plans = null;
}

export function homeWeek(data = state.lastAthleteHomeData) {
  const scope = athleteHomeContextKey();
  const today = localDateIso();
  if (!selection || selection.scope !== scope || selection.today !== today) {
    resetHomeWeek();
    selection = { scope, today, from: weekMondayIso(today), selected: "" };
  }
  const { from } = selection;
  const original = data?.week?.days?.[0]?.date === from;
  const days = original ? data.week.days : athleteCalendarWeek(from).days.map(date => ({
    date, isToday: date === today, hasTraining: selection.training?.has(date) || false,
  }));
  return { ...selection, original, days, current: from === weekMondayIso(today) };
}

// A quick tap can beat the plans response. Only decide between the report
// and the list of activities after both sources for that week have settled.
export async function readHomeDay(date, paint) {
  const visible = homeWeek();
  if (athleteGpsLocked() || !visible.days.some(day => day.date === date)) return null;
  const chosen = selection;
  const hadGps = athleteGpsWeek(date).some(row => row.day === date);
  chosen.selected = date;
  paint();
  let rows, failed = false;
  if (!visible.original && !plans) {
    // The tap itself may have restored the session after an offline return.
    // A paused week has neither verified plans nor verified measurements.
    rows = await refreshHomeWeek(paint);
    failed = chosen.gpsFailed;
  } else {
    [rows] = await Promise.all([loadAthleteGps({ date, onError: () => { failed = true; } }), plans]);
  }
  const week = homeWeek();
  if (!rows || selection !== chosen || week.selected !== date || state.activeTab !== "athlete-home" || athleteGpsLocked()) return null;
  chosen.gpsFailed = failed;
  paint();
  const recordings = rows.filter(row => row.day === date);
  const training = week.days.find(day => day.date === date)?.hasTraining;
  if (failed && (hadGps || !training)) return null;
  if (recordings.length === 1 && recordings[0].reportId && !training && !week.failed) return { report: recordings[0] };
  return { calendar: recordings.length > 0 || week.failed };
}

export function moveHomeWeek(delta) {
  const week = homeWeek();
  const from = delta ? addDaysIso(week.from, Math.sign(delta) * 7) : weekMondayIso(week.today);
  resetHomeWeek();
  selection = { scope: week.scope, today: week.today, from, selected: delta ? "" : week.today };
}

// Home is outside the page-level gesture areas.
// Route one horizontal gesture through the very same accessible arrow.
export function bindHomeWeekSwipe(root) {
  let start;
  root.addEventListener("touchstart", event => {
    const strip = event.target.closest(".athlete-home-week-strip");
    const point = event.touches[0];
    start = strip && event.touches.length === 1 ? { strip, x: point.clientX, y: point.clientY } : null;
  }, { passive: true });
  root.addEventListener("touchcancel", () => { start = null; }, { passive: true });
  root.addEventListener("touchend", event => {
    const origin = start;
    start = null;
    const point = event.changedTouches[0];
    if (!origin || !point || !origin.strip.contains(event.target) || !origin.strip.isConnected) return;
    const dx = point.clientX - origin.x;
    if (Math.abs(dx) < 48 || Math.abs(dx) < 2 * Math.abs(point.clientY - origin.y)) return;
    if (event.cancelable) event.preventDefault();
    origin.strip.closest(".athlete-home-week").querySelector(`[data-delta="${dx < 0 ? 1 : -1}"]`)?.click();
  }, { passive: false });
}

// Invalidate in-flight requests when the page goes into the background.
export function pauseHomeWeek() {
  read?.abort();
  read = plans = null;
  if (selection) {
    selection.training = null;
    selection.loading = selection.failed = selection.gpsFailed = false;
  }
}

export async function refreshHomeWeek(paint) {
  const week = homeWeek();
  if (athleteGpsLocked() || state.activeTab !== "athlete-home" || state.currentUser?.activeWorkspace?.type !== "athlete") return;
  read?.abort();
  const controller = read = new AbortController();
  const valid = () => !controller.signal.aborted && state.activeTab === "athlete-home" &&
    week.scope === athleteHomeContextKey() && week.today === localDateIso() && !athleteGpsLocked();
  selection.loading = !week.original;
  selection.failed = false;
  selection.gpsFailed = false;
  const { from } = week;
  const gps = loadAthleteGps({ date: from, onError: () => { if (valid()) selection.gpsFailed = true; } })
    .then(rows => {
      if (rows && valid()) paint();
      return rows;
    });
  async function loadPlans() {
    try {
      const query = new URLSearchParams({ from, to: addDaysIso(from, 6) });
      const result = await api("/api/athletes/training-days?" + query, { cache: "no-store", signal: controller.signal });
      if (!valid()) return;
      if (result?.from !== from || !Array.isArray(result.days)) throw new Error("Unexpected training days");
      selection.training = new Set(result.days.filter(day => day.athleteCount > 0).map(day => day.date));
    } catch {
      if (!valid()) return;
      selection.training = null;
      selection.failed = true;
    }
    selection.loading = false;
    paint();
  }
  plans = week.original ? null : loadPlans();
  const [rows] = await Promise.all([gps, plans]);
  return valid() ? rows : null;
}
