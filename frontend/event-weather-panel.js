import { athleteHomeWallTimeInstant } from "./athlete-home-events-data.js";
import { escapeAttr, escapeHtml } from "./utils.js";

const mounted = new Map();

export function weatherTime(row = {}) {
  if (Number.isSafeInteger(row.at)) return { at: row.at };
  const day = row.from || row.span?.from || row.day || row.date;
  if (day && row.startTime && row.timezone) {
    try {
      // Invalid zones must not silently pick the device zone.
      new Intl.DateTimeFormat("en", { timeZone: row.timezone });
      const instant = athleteHomeWallTimeInstant(day, row.startTime, row.timezone);
      if (Number.isFinite(instant)) return { at: Math.floor(instant / 1000) };
    } catch { /* Only the local clock is available. */ }
  }
  const localAt = row.localAt || (day && row.startTime && day + " " + row.startTime.slice(0, 5));
  return localAt ? { localAt } : {};
}

export function weatherEventId(row) {
  const id = row.eventId || row.links?.eventId || row.id || row.key;
  return /^(?:event:)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?::\d{4}-\d\d-\d\d)?$/i.exec(id)?.[1] || null;
}

export function eventWeatherPanelHtml(row, { athlete = false, recovery = false } = {}) {
  const id = row.eventId || row.links?.eventId || row.id || row.key;
  if (!id || row.cancelled || row.status === "cancelled" || !["training", "match"].includes(row.eventKind)) return "";
  const day = row.from || row.span?.from || row.day || row.date;
  const endDay = row.to || row.span?.to || row.endDay || day;
  const time = weatherTime(row);
  const start = time.at * 1000;
  const end = row.timezone ? athleteHomeWallTimeInstant(endDay, row.endTime, row.timezone) : null;
  const coordinates = Number.isFinite(row.place?.latitude) && Number.isFinite(row.place?.longitude)
    ? { latitude: row.place.latitude, longitude: row.place.longitude } : null;
  const city = row.place?.address || row.place?.text || (!row.place ? row.location : "") || "";
  const eventId = weatherEventId(row);
  const activity = { ...(eventId ? { eventId } : {}), day, startTime: row.startTime, timezone: row.timezone,
    label: row.title || "Training", coordinates, city, placeKnown: Boolean(row.place?.name), ...time,
    duration: Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 60_000) : null,
  };
  return `<details class="event-weather-disclosure"${recovery ? " data-athlete-recovery" : ""} data-event-weather="${escapeAttr(JSON.stringify({ activity, athlete, recovery }))}">
    <summary>${recovery ? "Recovery" : "Weather and hydration"}${recovery ? ` · ${escapeHtml(activity.label)}` : ""}</summary>
    ${recovery ? '<p>After training, drink gradually with a meal or snack. If your club has given you a personal hydration plan, open it before your next session.</p>' : ""}
    <div data-event-weather-mount></div>
  </details>`;
}

export function bindEventWeatherPanels(content, currentUserId = () => null) {
  content.addEventListener("toggle", async event => {
    const details = event.target;
    if (!details?.matches?.("[data-event-weather]")) return;
    if (!details.open) {
      mounted.get(details)?.unmount();
      mounted.delete(details);
      return;
    }
    if (mounted.has(details)) return;
    const { mountIsland, WeatherHydration } = await import("./react-build/islands.js");
    if (!details.isConnected || !details.open || mounted.has(details)) return;
    const { activity, athlete, recovery } = JSON.parse(details.dataset.eventWeather);
    const target = details.querySelector("[data-event-weather-mount]");
    const viewerId = currentUserId();
    mounted.set(details, mountIsland(target, WeatherHydration, { activity, athlete, recovery, viewerId, athleteId: athlete ? viewerId : null }, { name: "event_weather" }));
  }, true);
  new MutationObserver(() => {
    for (const [element, island] of mounted) {
      if (!element.isConnected) { island.unmount(); mounted.delete(element); }
    }
  }).observe(content, { childList: true, subtree: true });
}
