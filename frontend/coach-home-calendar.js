import { clubModuleMenuState } from "./club-module-navigation.js";
import { centralCalendarUrl } from "./central-calendar-data.js";

export function homeCalendarAccess(user) {
  const type = user?.activeWorkspace?.type;
  if (!["platform", "club", "team"].includes(type)) return null;
  const words = new Set(user.permissionsUnavailable ? [] : user.permissions || []);
  if (!words.has("calendar.view") || clubModuleMenuState("calendar", user)) return null;
  const load = words.has("load.view.team") && !clubModuleMenuState("training_load", user);
  return { load, dashboard: load && words.has("dashboards.view") };
}

export function homeCalendarUrls({ from, to, today, clubId, teamId, includeLinks = false }) {
  const plan = new URLSearchParams(centralCalendarUrl(from, to, today, { kinds: includeLinks ? "event,planned,activity" : "event,planned" }).split("?")[1]);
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
    day.load = activities.map((item) => {
      const matches = day.plan.filter((plan) => plan.links?.activityIds?.includes(item.activityId));
      return { ...item, planKey: matches.length === 1 ? matches[0].key : null };
    });
    days.set(date, day);
  }
  return days;
}
