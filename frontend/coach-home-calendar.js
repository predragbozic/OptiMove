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
  const plan = words.has("programs.view") && !clubModuleMenuState("programs", user);
  return {
    plan, players: plan && words.has("athletes.view") && !clubModuleMenuState("athletes", user),
    load, dashboard: homeDashboardAccess(user),
    create: canCreateCalendarEvents(type, user),
  };
}

export function homeCalendarUrls({ from, to, today, clubId, teamId, mode = "plan" }) {
  const plan = new URLSearchParams(centralCalendarUrl(from, to, today, { kinds: mode === "players" ? "planned" : mode === "load" ? "activity" : "event,planned" }).split("?")[1]);
  if (mode === "players") plan.set("include", "athletes");
  const load = new URLSearchParams({ dateFrom: from, dateTo: to, activityOrganizationOnly: "true" });
  const scope = teamId ? ["teamIds", teamId] : clubId ? ["clubIds", clubId] : null;
  if (scope) {
    plan.set(...scope);
    load.set(...scope);
  }
  return { plan: `/api/calendar?${plan}`, load: `/api/training-load/calendar?${load}` };
}

export function homeCalendarDays(plans, measured) {
  const days = new Map((plans?.days || []).map(({ date, items }) => [date, {
    plan: items.filter((item) => !item.cancelled && (item.kind === "planned" || ["training", "match"].includes(item.eventKind))),
    load: [],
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
        const session = athlete.sessionId || athlete.logicalSessionId || item.key;
        player.sessions.add(session);
        players.set(id, player);
      }
    }
    return [date, [...players.values()].sort((a, b) => a.name.localeCompare(b.name))];
  }));
}
