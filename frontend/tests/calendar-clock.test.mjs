import test from "node:test";
import assert from "node:assert/strict";
import { calendarTime, calendarDay, localSlot } from "../calendar-clock.js";

test("Schedule counts only requests or saved responses, including after automatic RPE is off", async () => {
  const { scheduleRpeCounts } = await import("../training-load-view.js");
  const { calendarRpeMissing } = await import("../training-load-calendar-data.js");
  assert.deepEqual(calendarRpeMissing([{ rated: true, assignmentStatus: "open" }]), []);
  const off = [{ status: "not_tracked" }, { status: "tracked_rpe_off" }, { status: "workspace_off" }];
  assert.equal(scheduleRpeCounts(off), "No RPE requests");
  const missed = { source: "scheduled_external", scheduleStatus: "active", assignmentStatus: "missed" };
  assert.equal(scheduleRpeCounts([missed]), "RPE 0/1 answered");
  assert.equal(scheduleRpeCounts([{ ...missed, scheduleStatus: "cancelled" }]), "No RPE requests");
  assert.equal(scheduleRpeCounts([...off, { actionable: true }, { status: "workspace_off", rated: true }]), "RPE 1/2 answered");
});

test("display follows the session zone through local midnight, DST and a UTC fallback", () => {
  const instant = "2026-12-10T23:57:00Z";
  assert.equal(calendarDay(instant, "Europe/Belgrade"), "2026-12-11");
  assert.equal(calendarTime(instant, "Europe/Belgrade"), "00:57 Europe/Belgrade");
  assert.equal(calendarTime("2026-07-01T17:30:00Z", "Europe/Belgrade"), "19:30 Europe/Belgrade");
  assert.equal(calendarTime(instant, "invalid"), "23:57 UTC");
  assert.equal(calendarDay("bad"), "");
  assert.equal(localSlot({ startTime: "19:57", endTime: "21:32", timezone: "UTC" }), "19:57–21:32 UTC");
  assert.equal(localSlot({ timezone: "Europe/Belgrade" }), "");
});
