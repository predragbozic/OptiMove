import assert from "node:assert/strict";
import { test } from "node:test";

let tick;
globalThis.window = Object.assign(new EventTarget(), {
  setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = null; },
  matchMedia: () => ({ matches: false }),
});
globalThis.document = Object.assign(new EventTarget(), {
  hidden: false, querySelector: () => null, querySelectorAll: () => [],
  body: { classList: { contains: () => false, toggle() {} } },
});
const { state } = await import("../state.js");
const { startInboxRefresh } = await import("../inbox-refresh.js");
const { handleNotificationAction, resetProgramPushSession } = await import("../notifications.js");
const { closeMessagesIfOutside, handleMessageAction, resetMessagesState } = await import("../messages.js");
const settle = () => new Promise(resolve => setImmediate(resolve));
const note = (action, handlers) => handleNotificationAction({ dataset: {
  action, requestId: "request", notificationId: "n", weekStart: "2026-12-21", eventId: "e",
} }, handlers);
const message = action => handleMessageAction({ dataset: { action, conversationId: "C" } });
function hidden(value) {
  document.hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
}
async function start(t, answer) {
  document.hidden = false;
  state.currentUser = { id: "coach", activeWorkspace: { type: "team", scopeId: "one" } };
  state.workspaceConflict = state.inboxPaused = false;
  state.notifications = { open: true, rows: [], unreadCount: 0 };
  resetMessagesState();
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push((options.method || "GET") + " " + url);
    return await answer(url, options) || Response.json({
      user: state.currentUser, notifications: [], inboxPolling: true,
      conversations: [{ id: "C", unread_count: 1 }], conversation: { id: "C" },
    });
  };
  const loop = startInboxRefresh();
  t.after(() => loop.stop());
  await settle();
  calls.length = 0;
  return calls;
}

for (const exit of ["messages-close", "messages-toggle", "outside", "notifications-toggle", "message-back"]) {
  test("closing a loading conversation resumes polling via " + exit, async t => {
    const pending = Promise.withResolvers();
    const calls = await start(t, url => url === "/api/messages/C" ? pending.promise : null);
    state.messages.open = true;
    state.notifications.open = false;
    const old = message("message-open");
    if (exit === "outside") closeMessagesIfOutside({ closest: () => null });
    else if (exit === "notifications-toggle") await note(exit);
    else await message(exit);
    pending.resolve(Response.json({ conversation: { id: "C" } }));
    await old;
    assert.equal(state.messages.detail, null);
    calls.length = 0;
    for (let step = 0; step < 4; step++) await tick();
    assert.equal(calls.filter(call => call === "GET /api/messages?refresh=inbox").length, 4);
    assert.equal(state.messages.loading, false);
    assert.equal(calls.includes("GET /api/messages/C"), false);
  });
}

for (const close of [false, true]) {
  test("a failed full list on return recovers the interrupted thread only while visible, close=" + close, async t => {
    let fail = false;
    const old = Promise.withResolvers();
    let first = true;
    const calls = await start(t, url => {
      if (url === "/api/messages/C" && first) { first = false; return old.promise; }
      if (url === "/api/messages" && fail) { fail = false; throw new TypeError("offline"); }
    });
    state.messages.open = true;
    const opening = message("message-open");
    hidden(true);
    old.resolve(Response.json({ conversation: { id: "C" } }));
    await opening;
    calls.length = 0;
    fail = true;
    hidden(false);
    await settle();
    if (close) await message("messages-close");
    for (let step = 0; step < 6; step++) await tick();
    assert.equal(calls.filter(url => url === "GET /api/messages/C").length, close ? 0 : 1);
    assert.equal(state.messages.detail?.conversation?.id, close ? undefined : "C");
    assert.ok(calls.every(call => call.startsWith("GET ")));
  });
}

for (const type of ["notification-accept-contact", "notification-open-weekly-plan", "notification-open-event-weather"]) {
  for (const timing of ["checking", "same", "space"]) {
    test(type + " cannot continue across a pause or workspace change: " + timing, async t => {
      const held = Promise.withResolvers();
      const me = Promise.withResolvers();
      const calls = await start(t, url => url === "/api/auth/me" ? me.promise
        : url.endsWith("/read") || url.endsWith("/request") ? held.promise.then(reply => reply.clone()) : null);
      const effects = [];
      const handlers = {
        confirmLeave: () => true, discardLeave: () => effects.push("discard"),
        openWeeklyPlanFromNotification: () => effects.push("weekly"),
        openEventWeather: () => held.promise,
      };
      const old = note(type, handlers);
      const initial = calls.slice();
      if (timing === "space") state.currentUser.activeWorkspace.scopeId = "two";
      else {
        hidden(true);
        hidden(false);
        if (timing === "same") {
          me.resolve(Response.json({ user: state.currentUser }));
          await settle();
          assert.equal(state.inboxPaused, false);
        }
      }
      held.resolve(type.endsWith("weather") ? true : Response.json({ conversationId: "C" }));
      await old;
      assert.deepEqual(calls.filter(c => !c.startsWith("GET ")), initial);
      assert.deepEqual(effects, []);
      assert.equal(calls.includes("GET /api/messages/C"), false);
      if (timing === "checking") {
        me.resolve(Response.json({ user: state.currentUser }));
        await settle();
        assert.deepEqual(effects, []);
      }
      if (timing === "same" && type.endsWith("weekly-plan")) {
        await note(type, handlers);
        assert.deepEqual(effects, ["discard", "weekly"]);
      }
    });
  }
}

for (const transition of ["hidden", "permission blur", "another workspace", "during subscribe"]) {
  test("push permission and session verification: " + transition, async t => {
    resetProgramPushSession();
    const permission = Promise.withResolvers();
    const me = Promise.withResolvers();
    const subscription = Promise.withResolvers();
    const changes = [];
    const sub = { toJSON: () => ({}), unsubscribe: async () => changes.push("unsubscribe") };
    const registration = { pushManager: {
      getSubscription: async () => null,
      subscribe: async () => { changes.push("subscribe"); return subscription.promise; },
    } };
    window.Notification = globalThis.Notification = { requestPermission: () => permission.promise };
    window.PushManager = function() {};
    window.isSecureContext = true;
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      getRegistration: async () => registration, register: async () => {}, ready: Promise.resolve(registration),
    } });
    t.after(() => {
      delete navigator.serviceWorker;
      delete window.PushManager;
      delete window.Notification;
      delete globalThis.Notification;
      window.isSecureContext = false;
      resetProgramPushSession();
    });
    const calls = await start(t, url => url === "/api/auth/me" ? me.promise :
      url.endsWith("/program-push") ? Response.json({ publicKey: "test", enabled: false }) : null);
    state.notifications.open = false;
    await note("notifications-toggle");
    await settle();
    const old = note("program-push-toggle");
    if (transition === "during subscribe") {
      permission.resolve("granted");
      await settle();
      assert.deepEqual(changes, ["subscribe"]);
    }
    if (transition === "permission blur") {
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
    } else if (transition === "another workspace") state.currentUser.activeWorkspace.scopeId = "two";
    else { hidden(true); hidden(false); }
    permission.resolve("granted");
    subscription.resolve(sub);
    await settle();
    const writes = () => calls.filter(c => c.startsWith("PUT "));
    assert.deepEqual(writes(), []);
    assert.deepEqual(changes, transition === "during subscribe" ? ["subscribe"] : []);
    me.resolve(Response.json({ user: state.currentUser }));
    await old;
    await settle();
    assert.equal(writes().length, transition === "permission blur" ? 1 : 0);
    if (transition === "permission blur") assert.deepEqual(changes, ["subscribe"]);
  });
}

for (const close of [false, true]) {
  test("athlete choices are read after verification only while the bell stays open, close=" + close, async t => {
    const me = Promise.withResolvers();
    const calls = await start(t, url => {
      if (url === "/api/auth/me") return me.promise;
      if (url.endsWith("calendar-weather-preferences")) return Response.json({ hydration: true, recovery: false });
    });
    state.currentUser.activeWorkspace = { type: "athlete", scopeId: "one" };
    state.notifications.open = false;
    await note("notifications-toggle");
    await settle();
    calls.length = 0;
    hidden(true);
    hidden(false);
    await settle();
    assert.deepEqual(calls, ["GET /api/auth/me"]);
    if (close) state.notifications.open = false;
    me.resolve(Response.json({ user: state.currentUser }));
    await settle();
    assert.equal(calls.filter(call => call.endsWith("calendar-weather-preferences")).length, close ? 0 : 1);
    assert.ok(calls.every(call => call.startsWith("GET ")));
  });
}

test("a late push PUT only refreshes the verified panel, without a second write", async t => {
  const { els } = await import("../dom.js");
  const panel = els.notificationPanel = { innerHTML: "" };
  els.notificationToggle = { querySelector: () => null };
  resetProgramPushSession();
  const saving = Promise.withResolvers();
  const done = Promise.withResolvers();
  let enabled = false;
  let subscription = null;
  const registration = { pushManager: {
    getSubscription: async () => subscription,
    subscribe: async () => (subscription = { toJSON: () => ({}), unsubscribe: () => assert.fail("undo") }),
  } };
  window.isSecureContext = true;
  window.Notification = globalThis.Notification = { requestPermission: async () => "granted" };
  window.PushManager = function() {};
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
    getRegistration: async () => registration, register: async () => {}, ready: Promise.resolve(registration),
  } });
  t.after(() => {
    els.notificationPanel = els.notificationToggle = null;
    delete navigator.serviceWorker;
    delete window.PushManager;
    delete window.Notification;
    delete globalThis.Notification;
    window.isSecureContext = false;
    resetProgramPushSession();
  });
  const calls = await start(t, (url, options) => {
    if (!url.endsWith("/program-push")) return;
    if (options.method === "PUT") { saving.resolve(); return done.promise; }
    return Response.json({ publicKey: "test", enabled });
  });
  state.notifications.open = false;
  await note("notifications-toggle");
  await settle();
  const old = note("program-push-toggle");
  await saving.promise;
  hidden(true);
  hidden(false);
  await settle();
  assert.equal(state.inboxPaused, false);
  enabled = true;
  done.resolve(Response.json({}));
  await old;
  await settle();
  assert.equal(calls.filter(call => call.startsWith("PUT ")).length, 1);
  assert.match(panel.innerHTML, />Disable program alerts/);
  assert.doesNotMatch(panel.innerHTML, /program-push-toggle" type="button" disabled/);
});

// A confirmed conflict fences all further writes for this page. Run this last.
test("a refused return never lets an older read discard the user draft", async t => {
  const held = Promise.withResolvers();
  const calls = await start(t, url => url === "/api/auth/me" ? Response.json({}, { status: 401 })
    : url.endsWith("/read") ? held.promise : null);
  const effects = [];
  const old = note("notification-open-weekly-plan", {
    discardLeave: () => effects.push("discard"), openWeeklyPlanFromNotification: () => effects.push("weekly"),
  });
  hidden(true);
  hidden(false);
  await settle();
  held.resolve(Response.json({}));
  await old;
  assert.equal(state.workspaceConflict, true);
  assert.deepEqual(effects, []);
  assert.equal(calls.filter(c => c.startsWith("POST ")).length, 1);
});
