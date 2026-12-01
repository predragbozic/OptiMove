import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const worker = readFileSync(new URL("../public/push-worker.js", import.meta.url), "utf8");
const noticeId = "d59044a8-85ff-4b17-af16-c11b01cbbc2a";

function fixture({ allowed = true } = {}) {
  const listeners = {};
  const notices = [];
  const windows = [];
  const self = {
    addEventListener: (name, handler) => { listeners[name] = handler; },
    registration: { showNotification: async (title, options) => { notices.push({ title, ...options }); } },
    clients: { openWindow: async (url) => { windows.push(url); } },
    location: { origin: "https://example.test" },
  };
  runInNewContext(worker, { self, URL, fetch: async (path, options) => {
    assert.equal(path, "/api/notifications/program-push/" + noticeId);
    assert.equal(options.method, "HEAD");
    assert.equal(options.credentials, "same-origin");
    return { ok: allowed };
  } });
  async function dispatch(name, event) {
    let work;
    listeners[name]({ ...event, waitUntil: (promise) => { work = promise; } });
    await work;
  }
  return { dispatch, notices, windows };
}

test("program pushes show a generic notice under a stable per-notification tag", async () => {
  const { dispatch, notices } = fixture();
  for (const type of ["weekly_plan_assigned", "specific_program_assigned", "weekly_plan_training_added",
    "assigned_program_day_added", "assigned_program_block_added"]) {
    await dispatch("push", { data: { json: () => ({ type, id: noticeId, body: "Private plan details" }) } });
  }
  assert.deepEqual(notices.map(({ title }) => title), ["New weekly plan", "New program assigned",
    "Training added to your weekly plan", "New day in your program", "New block in your program"]);
  assert.ok(notices.every((notice) => notice.tag === "optimove-notice:" + noticeId));
  assert.ok(notices.every((notice) => !JSON.stringify(notice).includes("Private plan details")));
});

test("unsupported push types, invalid IDs and malformed data are ignored", async () => {
  const { dispatch, notices } = fixture();
  await dispatch("push", { data: { json: () => { throw new SyntaxError(); } } });
  for (const payload of [
    { type: "scoped_message_received", id: noticeId },
    { type: "weekly_plan_assigned", id: "../other" },
    { type: { toString: null }, id: noticeId },
  ]) {
    await dispatch("push", { data: { json: () => payload } });
  }
  assert.equal(notices.length, 0);
});

test("a queued push for a previous user is suppressed", async () => {
  const { dispatch, notices } = fixture({ allowed: false });
  await dispatch("push", { data: { json: () => ({ type: "weekly_plan_assigned", id: noticeId }) } });
  assert.equal(notices.length, 0);
});

test("tapping a notice opens only OptiMove with the validated notice ID", async () => {
  const { dispatch, windows } = fixture();
  let closed = false;
  await dispatch("notificationclick", { notification: { data: { id: noticeId, url: "https://wrong.test/" }, close: () => { closed = true; } } });
  await dispatch("notificationclick", { notification: { data: { id: "https://wrong.test/" }, close: () => {} } });
  assert.equal(closed, true);
  assert.deepEqual(windows, ["https://example.test/?notification=" + noticeId]);
});
