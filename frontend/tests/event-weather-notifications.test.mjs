import assert from "node:assert/strict";
import { test } from "node:test";
const toggle = { querySelector: () => null };
const panel = { innerHTML: "" };
globalThis.document = {
  querySelector: s => s === "#notificationToggle" ? toggle : s === "#notificationPanel" ? panel : null,
  querySelectorAll: () => [],
  body: { classList: { contains: () => false } },
};
globalThis.window = { matchMedia: () => ({ matches: true }) };
const { handleNotificationAction, renderNotifications } = await import("../notifications.js");
const { eventWeatherPanelHtml } = await import("../event-weather-panel.js");
const { state } = await import("../state.js");

test("player enables hydration independently and recovery links open the right event before marking read", async () => {
  const id = "12345678-1234-4234-8234-123456789012";
  state.currentUser = { id: "player" };
  state.notifications = { open: false, rows: [], unreadCount: 1 };
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push([url, options.method, options.body]);
    if (url.endsWith("calendar-weather-preferences")) {
      return Response.json(options.method === "PUT" ? JSON.parse(options.body) : { hydration: false, recovery: false });
    }
    return Response.json({ notifications: [], unreadCount: 0 });
  };
  await handleNotificationAction({ dataset: { action: "notifications-toggle" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(panel.innerHTML, /data-weather-preference="hydration" aria-pressed="false"/);
  await handleNotificationAction({ dataset: { action: "calendar-weather-preference", weatherPreference: "hydration" } });
  const body = calls.find(([url, method]) => url.endsWith("calendar-weather-preferences") && method === "PUT")[2];
  assert.deepEqual(JSON.parse(body), { hydration: true, recovery: false });

  const row = { id: "notice", type: "calendar_weather_recovery", entity_type: "calendar_event", entity_id: id,
    title: "Recovery after training", read_at: null, body: "", created_at: new Date().toISOString() };
  state.notifications.rows = [row];
  renderNotifications();
  assert.match(panel.innerHTML, /notification-open-event-weather.*data-recovery="true"/);
  const action = { dataset: { action: "notification-open-event-weather", eventId: id, recovery: "true", notificationId: "notice" } };
  await handleNotificationAction(action, { openEventWeather: async () => false });
  assert.equal(state.notifications.open, true);
  assert.equal(calls.some(([url]) => url.endsWith("notice/read")), false);
  await handleNotificationAction(action, { openEventWeather: async (eventId, recovery) => {
    assert.equal(eventId, id);
    assert.equal(recovery, true);
    const markup = eventWeatherPanelHtml({ id, title: "First team", eventKind: "training" }, { athlete: true, recovery });
    assert.match(markup, /Recovery · First team/);
    return true;
  } });
  assert.equal(state.notifications.open, false);
  assert.equal(calls.some(([url]) => url.endsWith("notice/read")), true);
});
