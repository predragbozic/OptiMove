import assert from "node:assert/strict";
import { test } from "node:test";
import { previewWeatherReminders } from "../src/weatherReminderPreview.js";

const startsAt = Date.parse("2026-12-20T11:00:00Z");
const event = { id: "event:2026-12-20", startsAt, endsAt: startsAt + 90 * 60_000, forecast: { temperature: 26 } };
const player = { id: "one", canView: true, preferences: { hydration: true, recovery: true } };

test("plans per occurrence and recipient, and leaves forecast out without a confirmed venue", () => {
  const rows = previewWeatherReminders(event, [player, player, { ...player, id: "two", canView: false }]);
  assert.deepEqual(rows.map(row => row.sendAt), [startsAt - 60 * 60_000, event.endsAt + 15 * 60_000]);
  assert.equal(rows[0].forecast, null);
  assert.deepEqual(previewWeatherReminders({ ...event, trainingPlace: { confirmed: true } }, [player])[0].forecast, event.forecast);
  assert.equal(previewWeatherReminders({ ...event, endsAt: null }, [player]).length, 1);
  assert.equal(previewWeatherReminders({ ...event, startsAt: null }, [player]).length, 0);
});

test("rescheduling changes delivery keys only when the reminder time moves, cancellation and preference changes remove pending reminders", () => {
  const [before, after] = previewWeatherReminders(event, [player]);
  const rescheduled = { ...event, startsAt: startsAt + 60_000, endsAt: event.endsAt + 60_000 };
  const rows = previewWeatherReminders(rescheduled, [player], { delivered: new Set([before.key]) });
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].key, before.key);
  assert.notEqual(rows[1].key, after.key);
  assert.equal(rows[1].sendAt, after.sendAt + 60_000);
  assert.deepEqual(previewWeatherReminders(event, [player], { delivered: new Set([before.key, after.key]) }), []);
  assert.deepEqual(previewWeatherReminders({ ...event, cancelled: true }, [player]), []);
  assert.deepEqual(previewWeatherReminders(event, [{ ...player, preferences: {} }]), []);
});
