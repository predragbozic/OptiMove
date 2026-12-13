import { athleteHomeVisibleEventRows, athleteHomeWallTimeInstant, weatherActivityRows } from "./athlete-home-events-data.js";
import { weatherEventId, weatherTime } from "./event-weather-panel.js";
import { centralCalendarUrl } from "./central-calendar-data.js";
import { athleteWeatherRowId } from "./athlete-home-events-view.js";
import { api } from "./api.js";
import { localDateIso } from "./utils.js";

let panel;
let island;
let options;
let feed;
let slots = [];

export function mountWeatherHome(root, next) {
  if (!root) return;
  if (!panel || panel.dataset.scope !== next.scope) {
    dispose();
    panel = document.createElement("div");
    panel.dataset.scope = next.scope;
    panel.className = "weather-home";
  }
  const header = root.querySelector(".coach-home-header, .athlete-home-header");
  if (!header && root.matches(".athlete-home")) return;
  if (header) header.insertBefore(panel, header.querySelector("[data-action=home-add-athlete]"));
  else root.append(panel);
  options = { ...options, ...next, root, compact: Boolean(header) };
  if (next.privateDay) updateWeatherActivities(next.scope, { selected: next.privateDay });
  refreshSlots(true);
}

// Players and Training load intentionally read different calendar kinds. A
// separate small event read leaves their counts and photo permissions intact.
export function updateWeatherActivities(scope, { selected, teamId, clubId, plan, error } = {}) {
  const current = panel;
  if (current?.dataset.scope !== scope || !current.isConnected) return;
  const today = localDateIso();
  const days = [...new Set([today, selected].filter(Boolean))];
  const usePlan = day => plan && plan.days?.some(d => d.date === day);
  const missing = days.filter(day => !usePlan(day));
  const key = JSON.stringify([scope, teamId, clubId, days, Boolean(plan), error]);
  if (feed?.key === key && !plan && !error) return;
  feed?.controller.abort();
  const controller = new AbortController();
  feed = { key, controller };
  options.teamId = teamId;
  options.clubId = clubId;
  const finish = (answers, failed) => {
    if (controller.signal.aborted || current !== panel || !current.isConnected) return;
    const all = [...(plan ? [plan] : []), ...answers].flatMap(weatherActivityRows);
    options.rows = [...new Map(all.map(row => [row.eventId, row])).values()];
    options.locationReady = true;
    options.failed = failed;
    renderWeatherPanel();
  };
  if (!missing.length || error) return finish([], Boolean(error));
  options.locationReady = false;
  options.rows = [];
  renderWeatherPanel();
  void Promise.all(missing.map(day => readSchedule(day, options, controller.signal)))
    .then(answers => finish(answers, false), () => finish([], true));
}

function readSchedule(day, { teamId, clubId, privateDay, athlete }, signal) {
  const kinds = privateDay || athlete ? "event,planned" : "event";
  const params = new URLSearchParams(centralCalendarUrl(day, day, localDateIso(), { kinds }).split("?")[1]);
  if (teamId) params.set("teamIds", teamId);
  else if (clubId) params.set("clubIds", clubId);
  return api("/api/calendar?" + params, { signal, cache: "no-store" });
}

function refreshSlots(force = false) {
  if (!panel?.isConnected) return;
  const targets = [...options.root.querySelectorAll("[data-home-forecast]")];
  if (!force && targets.length === slots.length && targets.every((el, i) => el === slots[i].element)) return;
  slots = targets.map(element => ({ element, id: options.athlete ? athleteWeatherRowId(element) : element.dataset.homeForecast }));
  renderWeatherPanel();
}

function sessionForecasts(rows) {
  return athleteHomeVisibleEventRows(rows).flatMap(row => {
    const coordinates = Number.isFinite(row.place?.latitude) && Number.isFinite(row.place?.longitude)
      ? { latitude: row.place.latitude, longitude: row.place.longitude } : null;
    const city = row.place?.address || row.place?.text || (!row.place && row.location) || undefined;
    if (row.cancelled || row.status === "cancelled" || !row.startTime) return [];
    if (row.eventKind && !["training", "match"].includes(row.eventKind)) return [];
    const planned = row.kind === "planned";
    const eventId = planned ? null : weatherEventId(row);
    const day = row.from || row.day;
    const time = weatherTime(row);
    const end = row.timezone ? athleteHomeWallTimeInstant(row.to || row.endDay || day, row.endTime, row.timezone) : null;
    const duration = Number.isFinite(end) && end > time.at * 1000 ? Math.round((end - time.at * 1000) / 60_000) : null;
    return [{ id: row.eventId, eventId, planned, day, startTime: row.startTime, timezone: row.timezone, title: row.title, duration,
      label: [row.title, day, row.startTime.slice(0, 5), row.timezone].filter(Boolean).join(" · "),
      city, coordinates, placeKnown: Boolean(row.place?.name), ...time }];
  }).sort((a, b) => (a.day + a.startTime).localeCompare(b.day + b.startTime));
}

function renderWeatherPanel() {
  const container = panel;
  const context = options;
  const { rows, athlete, locationReady, compact } = options;
  const events = sessionForecasts(rows);
  const refreshSchedule = async signal => sessionForecasts(weatherActivityRows(await readSchedule(localDateIso(), context, signal)));
  const upcoming = athlete && locationReady ? events.find(event => event.eventId &&
    (event.at != null ? event.at * 1000 > Date.now() : event.localAt)) : null;
  const props = { ...options, slots, events, upcoming, refreshSchedule };
  void import("./react-build/islands.js").then(({ mountIsland, HomeWeather, WeatherHydration }) => {
    if (container.isConnected && container === panel && props.root === options.root)
      island = mountIsland(container, compact ? HomeWeather : WeatherHydration, props, { name: "weather_hydration" });
  });
}

function dispose() {
  feed?.controller.abort();
  feed = null;
  island?.unmount();
  island = null;
  panel = null;
  options = null;
  slots = [];
}

export function observeWeatherHome(content) {
  new MutationObserver(() => {
    if (panel && !panel.isConnected) dispose();
    else refreshSlots();
  }).observe(content, { childList: true, subtree: true });
}
