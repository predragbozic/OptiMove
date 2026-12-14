// The self endpoint has already checked the athlete, measured GPS and the exact
// report assignment. Neither an import origin nor a team name proves any of them.
import { api } from "./api.js";
import { currentUserWorkspaceContextParts } from "./access.js";
import { state } from "./state.js";
import { addDaysIso, localDateIso, weekMondayIso } from "./utils.js";

let snapshot;
let pending;
let sessionRead;
let lock = "";
const uuid = value => typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const scope = () => JSON.stringify(currentUserWorkspaceContextParts());
const key = (from, today) => JSON.stringify([scope(), state.activeTab, from, today]);

export function clearAthleteGpsRecordings() {
  pending?.abort();
  pending = null;
  snapshot = null;
}

export function resetAthleteGps() {
  sessionRead?.abort();
  sessionRead = null;
  lock = "";
  clearAthleteGpsRecordings();
}

// All entry points share the same guard, including a tap or a change of tab
// while the foreground identity check is pending.
export function athleteGpsLocked() {
  return Boolean(lock);
}

export function athleteGpsRecovery() {
  return lock === "retry" || lock === "reload" ? lock : "";
}

// A day tap can recover from a lost connection, never from a different
// identity. Do not interrupt another check or unlock a background page.
export async function retryAthleteGpsSession(updateNotice) {
  if (lock !== "retry" || globalThis.document?.hidden) return false;
  const tab = state.activeTab;
  const verified = await verifyAthleteGpsSession(false);
  updateNotice?.();
  return verified && !lock && tab === state.activeTab && !globalThis.document?.hidden;
}

export async function verifyAthleteGpsSession(hidden) {
  resetAthleteGps();
  lock = hidden ? "hidden" : "checking";
  if (hidden) return false;
  const controller = new AbortController();
  sessionRead = controller;
  const context = scope();
  try {
    const me = await api("/api/auth/me", { cache: "no-store", signal: controller.signal });
    if (controller.signal.aborted) return false;
    lock = context === scope() && me?.user?.id && JSON.stringify(currentUserWorkspaceContextParts(me.user)) === context
      ? "" : "reload";
    return !lock;
  } catch (error) {
    if (!controller.signal.aborted) {
      lock = context !== scope() || [401, 403].includes(error?.status) || error?.requiresLogin ? "reload" : "retry";
    }
    return false;
  }
}

export function homeGpsDate(data) {
  return data?.week?.days?.[0]?.date || localDateIso();
}

export function athleteGpsWeek(date = localDateIso()) {
  return snapshot?.get(key(weekMondayIso(date), localDateIso())) || [];
}

export function hasAthleteGpsWeek(date) {
  const start = weekMondayIso(date), today = localDateIso();
  return !lock && (start > today || addDaysIso(start, 6) < addDaysIso(today, -180) ||
    snapshot?.has(key(start, today)) === true);
}

export async function loadAthleteGps({ date = localDateIso(), weeks, render, onError } = {}) {
  if (lock) return null;
  const today = localDateIso();
  const from = weekMondayIso(date);
  const context = key(from, today);
  const starts = state.activeTab === "athlete-calendar" && weeks?.length ? weeks.slice(0, 6) : [from];
  const before = starts.some(start => athleteGpsWeek(start).length);
  clearAthleteGpsRecordings();
  if (!state.currentUser?.id || state.currentUser.activeWorkspace?.type !== "athlete"
      || !["athlete-calendar", "athlete-home"].includes(state.activeTab)) return [];
  const controller = new AbortController();
  pending = controller;
  // The self API always authorizes at most seven days per request. One
  // generation covers the whole grid, including partial network failures.
  const visible = starts.filter(start => start <= today && addDaysIso(start, 6) >= addDaysIso(today, -180));
  const reads = await Promise.allSettled(visible.map(async from => {
    const to = addDaysIso(from, 6);
    const rows = [];
    const query = new URLSearchParams({ from, to, today });
    const result = await api("/api/training-load/athlete-reports/self/gps?" + query, {
      cache: "no-store", signal: controller.signal,
    });
    const seen = new Set();
    for (const item of Array.isArray(result?.activities) ? result.activities : []) {
      if (!uuid(item?.activityId) || seen.has(item.activityId) || typeof item.day !== "string"
          || !/^\d{4}-\d\d-\d\d$/.test(item.day) || item.day < from || item.day > to || item.day > today
          || item.day < addDaysIso(today, -180)) continue;
      seen.add(item.activityId);
      const row = { day: item.day, activityId: item.activityId, reportId: uuid(item.reportId) ? item.reportId : null };
      if (["match", "training_session"].includes(item.activityTypeKey)) row.activityTypeKey = item.activityTypeKey;
      rows.push(row);
    }
    return rows;
  }));
  if (controller.signal.aborted || context !== key(from, localDateIso())) return null;
  pending = null;
  if (reads.some(r => [401, 403].includes(r.reason?.status) || r.reason?.requiresLogin)) {
    lock = "retry";
    onError?.();
    render?.();
    return [];
  }
  snapshot = new Map(visible.map((start, i) => [key(start, today), reads[i].value || []]));
  if (reads.some(r => r.status === "rejected")) onError?.();
  if (before || reads.some(r => r.value?.length)) render?.();
  return athleteGpsWeek(from);
}
