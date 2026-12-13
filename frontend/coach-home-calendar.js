import { clubModuleMenuState } from "./club-module-navigation.js";
import { canCreateCalendarEvents } from "./permission-nav.js";
import { centralCalendarUrl } from "./central-calendar-data.js";

export function homeDashboardAccess(user) {
  return Boolean(user?.permissionsUnavailable !== true && user?.permissions?.includes("dashboards.view")
    && user.permissions.includes("load.view.team") && !clubModuleMenuState("training_load", user));
}

export function homeCalendarAccess(user) {
  const type = user?.activeWorkspace?.type;
  if (!["platform", "club", "team"].includes(type)) return null;
  const words = new Set(user.permissionsUnavailable ? [] : user.permissions || []);
  if (!words.has("calendar.view") || clubModuleMenuState("calendar", user)) return null;
  const load = words.has("load.view.team") && !clubModuleMenuState("training_load", user);
  const wellness = load && words.has("tests.view") && words.has("tests.results.view") && !clubModuleMenuState("tests", user);
  const plan = words.has("programs.view") && !clubModuleMenuState("programs", user);
  return {
    plan, players: plan && words.has("athletes.view") && !clubModuleMenuState("athletes", user),
    load, wellness, dashboard: homeDashboardAccess(user),
    create: canCreateCalendarEvents(type, user),
  };
}

export function homeCalendarUrls({ from, to, today, clubId, teamId, mode = "plan", wellness = false, homePhotoDay }) {
  const plan = new URLSearchParams(centralCalendarUrl(from, to, today, { kinds: mode === "players" ? "planned" : mode === "load" ? "planned,external" : "event,planned" }).split("?")[1]);
  const includes = [mode === "players" && "athletes"].filter(Boolean);
  if (mode === "players" && homePhotoDay) plan.set("homePhotoDay", homePhotoDay);
  if (includes.length) plan.set("include", includes.join(","));
  const load = new URLSearchParams({ dateFrom: from, dateTo: to, activityOrganizationOnly: "true" });
  const scope = teamId ? ["teamIds", teamId] : clubId ? ["clubIds", clubId] : null;
  if (scope) {
    plan.set(...scope);
    load.set(...scope);
  }
  const wellnessParams = new URLSearchParams(plan);
  wellnessParams.delete("homePhotoDay");
  wellnessParams.set("include", "homeWellness");
  return { plan: `/api/calendar?${plan}`, load: `/api/training-load/calendar?${load}`,
    wellness: wellness ? `/api/calendar?${wellnessParams}` : null };
}

export function homeCalendarDays(plans, measured) {
  const days = new Map((plans?.days || []).map(({ date, items }) => [date, {
    plan: items.filter((item) => !item.cancelled && (item.kind === "planned" || ["training", "match"].includes(item.eventKind))),
    load: [],
    recordedRpe: items.some((item) => !item.cancelled && item.rpe?.submitted > 0),
  }]));
  for (const { date, items } of measured?.days || []) {
    const day = days.get(date) || { plan: [], load: [] };
    const activities = items.filter((item) => item.kind === "activity" && item.activityId && (item.hasGps || item.metrics?.withData > 0 || item.rpe?.rated > 0));
    day.load = activities;
    days.set(date, day);
  }
  return days;
}

export function homeCalendarPlayers(plans) {
  return new Map((plans?.days || []).map(({ date, items }) => {
    const players = new Map();
    for (const item of items.filter((entry) => entry.kind === "planned" && !entry.cancelled)) {
      for (const athlete of item.athletes || []) {
        const id = athlete.athleteId;
        if (!id || !athlete.name) continue;
        const player = players.get(id) || { id, name: athlete.name, sessions: new Set() };
        if (athlete.imageUrl) player.imageUrl = athlete.imageUrl;
        const session = athlete.sessionId || athlete.logicalSessionId || item.key;
        player.sessions.add(session);
        players.set(id, player);
      }
    }
    return [date, [...players.values()].sort((a, b) => a.name.localeCompare(b.name))];
  }));
}

export const HOME_CALENDAR_MARKS = Object.freeze([
  { id: "training", icon: "cone", label: "Training" },
  { id: "match", icon: "football", label: "Match" },
  { id: "gps", icon: "gps", label: "GPS recorded" },
  { id: "rpe", icon: "gauge", label: "RPE recorded" },
  { id: "wellness", icon: "mood-good", label: "Wellness recorded" },
]);

export function homeCalendarDateMarks(day, { access, mode, wellness }) {
  const plans = mode !== "load" ? day.plan : [];
  const measured = access.load ? day.load : [];
  const present = {
    training: [plans.some((item) => item.kind === "planned" || item.eventKind === "training"),
      measured.some((item) => item.activityTypeKey === "training_session")],
    match: [plans.some((item) => item.eventKind === "match"), measured.some((item) => item.activityTypeKey === "match")],
    gps: access.load && measured.some((item) => item.hasGps === true),
    rpe: access.load && (day.recordedRpe === true || plans.some((item) => item.rpe?.submitted > 0) || measured.some((item) => item.rpe?.rated > 0)),
    wellness: access.wellness && wellness === true,
  };
  return HOME_CALENDAR_MARKS.flatMap((mark) => {
    const value = present[mark.id];
    if (!Array.isArray(value)) return value ? [mark] : [];
    const [planned, recorded] = value;
    if (!planned && !recorded) return [];
    const context = [planned && "planned", recorded && "recorded"].filter(Boolean).join(" and ");
    return [{ ...mark, label: `${mark.label} ${context}` }];
  });
}
