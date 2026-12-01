import { api } from "./api.js";
import { centralCalendarCatalogChanged } from "./central-calendar-data.js";
import { state } from "./state.js";

const endpoint = "/api/calendar/settings/event-defaults";
const selector = "[data-calendar-defaults]";
const load = () => api(endpoint);
const save = eventTypeId => api(endpoint, { method: "PUT", body: JSON.stringify({ eventTypeId }) });
const mounted = new WeakSet();

export function platformCalendarDefaultsAvailable(data = state.organization.data) {
  return data?.isPlatformAdmin === true && state.currentUser?.activeWorkspace?.type === "platform";
}

export function syncCalendarDefaults(root, previous) {
  const host = root.querySelector(selector);
  if (previous && host?.dataset.calendarDefaults === previous.dataset.calendarDefaults) {
    host.replaceWith(previous);
    if (mounted.has(previous)) return;
  }
  const live = root.querySelector(selector);
  if (!live || mounted.has(live)) return;
  void import("./react-build/islands.js").then(({ mountIsland, CalendarDefaults }) => {
    if (!live.isConnected || mounted.has(live)) return;
    mountIsland(live, CalendarDefaults, {
      platform: live.dataset.calendarDefaults === "platform", load, save, onSaved: centralCalendarCatalogChanged,
    }, { name: "calendar-defaults" });
    mounted.add(live);
  });
}
