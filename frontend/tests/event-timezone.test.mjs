import assert from "node:assert/strict";
import { test } from "node:test";
import { moveEventWallTimes, eventEndFromDuration } from "../event-timezone.js";
import { newCentralCalendarCreateForm, newCentralCalendarEditForm, centralCalendarEditFormFromEvent,
  buildCentralCalendarEventRequest, setCentralCalendarFormField } from "../central-calendar-event-form.js";

test("A date-only event can be saved, but adding a start needs a real zone", () => {
  const types = [{ id: "training", label: "Training" }];
  const form = newCentralCalendarCreateForm({ day: "2026-12-20", types, targets: [{ kind: "team", id: "t1" }] });
  const { body } = buildCentralCalendarEventRequest(form);
  assert.equal(body.timezone, "UTC");
  const edit = newCentralCalendarEditForm({});
  centralCalendarEditFormFromEvent(edit, { ...body, revision: 2, ownerScope: "team", ownerTeamId: "t1" }, { types });
  setCentralCalendarFormField(edit, "startTime", "01:00");
  assert.ok(buildCentralCalendarEventRequest(edit).errors.timezone);
  setCentralCalendarFormField(edit, "timezone", "Asia/Jakarta");
  assert.equal(buildCentralCalendarEventRequest(edit).body.timezone, "Asia/Jakarta");
});

test("Changing a timed event needs a visible clock choice and preserves the selected interpretation", () => {
  const form = newCentralCalendarEditForm({});
  const event = { revision: 3, ownerScope: "team", ownerTeamId: "t1", eventTypeId: "training", title: "Evening",
    targets: [{ kind: "team", id: "t1" }], day: "2026-12-20", startTime: "01:00", endTime: "02:30", timezone: "Asia/Jakarta" };
  centralCalendarEditFormFromEvent(form, event, { types: [{ id: "training", label: "Training" }] });
  setCentralCalendarFormField(form, "timezone", "");
  const missing = buildCentralCalendarEventRequest(form);
  assert.ok(missing.errors.timezone);
  assert.equal(missing.errors.timezoneMode, undefined);
  setCentralCalendarFormField(form, "timezone", "Europe/Belgrade");
  assert.ok(buildCentralCalendarEventRequest(form).errors.timezoneMode);
  setCentralCalendarFormField(form, "timezoneMode", "wall");
  assert.deepEqual(buildCentralCalendarEventRequest(form).body, { expectedRevision: 3, timezone: "Europe/Belgrade" });
  setCentralCalendarFormField(form, "timezoneMode", "instant");
  assert.deepEqual(buildCentralCalendarEventRequest(form).body, { expectedRevision: 3, timezone: "Europe/Belgrade",
    day: "2026-12-19", startTime: "19:00", endTime: "20:30" });
  setCentralCalendarFormField(form, "day", "2026-12-21");
  assert.ok(buildCentralCalendarEventRequest(form).errors.timezoneMode);
});

test("retains the instant when changing from Jakarta to Belgrade across midnight", () => {
  assert.deepEqual(moveEventWallTimes({ day: "2026-12-20", endDay: "", startTime: "01:00", endTime: "02:30" },
    "Asia/Jakarta", "Europe/Belgrade"), {
    day: "2026-12-19", endDay: "2026-12-19", startTime: "19:00", endTime: "20:30",
  });
});

test("duration uses elapsed minutes through DST and across midnight", () => {
  assert.deepEqual(eventEndFromDuration("2026-03-29", "01:30", "Europe/Belgrade", 90), { day: "2026-03-29", time: "04:00" });
  assert.deepEqual(eventEndFromDuration("2026-12-20", "23:30", "Asia/Jakarta", 90), { day: "2026-12-21", time: "01:00" });
  assert.equal(eventEndFromDuration("2026-12-20", "23:30", "bad/zone", 90), null);
});
