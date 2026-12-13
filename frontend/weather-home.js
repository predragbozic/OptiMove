import { athleteHomeVisibleEventRows, athleteHomeWallTimeInstant } from "./athlete-home-events-data.js";
import { weatherEventId, weatherTime } from "./event-weather-panel.js";

let panel;
let island;
let options;

export function mountWeatherHome(root, next) {
  const { scope, clubCity } = next;
  if (!root) return;
  if (!panel || panel.dataset.scope !== scope) {
    island?.unmount();
    island = null;
    options = null;
    panel = document.createElement("div");
    panel.dataset.scope = scope;
    panel.className = "weather-home";
  }
  root.append(panel);
  options = { ...options, ...next };
  renderWeatherPanel(clubCity);
}

export function updateWeatherActivities(scope, rows) {
  if (panel?.dataset.scope !== scope || !panel.isConnected) return;
  options.rows = rows;
  renderWeatherPanel(options.clubCity);
}

function renderWeatherPanel(clubCity) {
  const container = panel;
  const { rows, athlete, athleteId, viewerId, locationReady } = options;
  const events = athleteHomeVisibleEventRows(rows).flatMap(row => {
    const coordinates = Number.isFinite(row.place?.latitude) && Number.isFinite(row.place?.longitude)
      ? { latitude: row.place.latitude, longitude: row.place.longitude } : null;
    const city = row.place?.address || row.place?.text || (!row.place && row.location) || (!athlete ? clubCity : undefined);
    if (row.cancelled || row.status === "cancelled" || !row.startTime) return [];
    if (athlete && row.eventKind && !["training", "match"].includes(row.eventKind)) return [];
    const eventId = row.kind === "planned" ? null : weatherEventId(row);
    const day = row.from || row.day;
    const time = weatherTime(row);
    const end = row.timezone ? athleteHomeWallTimeInstant(row.to || row.endDay || day, row.endTime, row.timezone) : null;
    const duration = Number.isFinite(end) && end > time.at * 1000 ? Math.round((end - time.at * 1000) / 60_000) : null;
    return [{ id: row.eventId, eventId, day, startTime: row.startTime, timezone: row.timezone, title: row.title, duration,
      label: [row.title, row.day, row.startTime, row.timezone].filter(Boolean).join(" · "),
      city, coordinates, placeKnown: Boolean(row.place?.name), ...time }];
  });
  // Only a real, upcoming event has a personal place to resolve.
  const upcoming = athlete && locationReady ? events.filter(event => event.eventId &&
    (event.at != null ? event.at * 1000 > Date.now() : event.localAt))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || (a.localAt || "").localeCompare(b.localAt || ""))[0] : null;
  void import("./react-build/islands.js").then(({ mountIsland, WeatherHydration }) => {
    if (container.isConnected && container === panel) island = mountIsland(container, WeatherHydration, { events, clubCity, athlete, athleteId, viewerId, locationReady, upcoming }, { name: "weather_hydration" });
  });
}

function releaseWeatherHome() {
  if (!panel || panel.isConnected) return;
  island?.unmount();
  island = null;
  panel = null;
  options = null;
}

export function observeWeatherHome(content) {
  new MutationObserver(releaseWeatherHome).observe(content, { childList: true });
}
