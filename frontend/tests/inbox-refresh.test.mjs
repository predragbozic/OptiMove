import assert from "node:assert/strict";
import { test } from "node:test";

let tick;
globalThis.window = Object.assign(new EventTarget(), {
  setInterval(fn, delay) { assert.equal(delay, 25000); tick = fn; return 1; },
  clearInterval() { tick = null; },
});
globalThis.document = Object.assign(new EventTarget(), {
  hidden: false, querySelector: () => null, querySelectorAll: () => [],
  body: { classList: { contains: () => false, toggle() {} } },
});
const { state } = await import("../state.js");
const { startInboxRefresh } = await import("../inbox-refresh.js");
const { resetMessagesState } = await import("../messages.js");
const { setReporterForTests } = await import("../app-errors-capture.js");
const settle = () => new Promise(resolve => setImmediate(resolve));
const notify = type => window.dispatchEvent(new Event(type));
const visibility = hidden => {
  document.hidden = hidden;
  document.dispatchEvent(new Event("visibilitychange"));
};
function online(value) {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
  notify(value ? "online" : "offline");
}
function prepare(t, request) {
  state.currentUser = { id: "coach", activeWorkspace: { type: "club", scopeId: "A" } };
  state.notifications = { rows: [], unreadCount: 0 };
  state.workspaceConflict = false;
  state.inboxPaused = false;
  resetMessagesState();
  document.hidden = false;
  online(true);
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push(url);
    const reply = await request?.(url, options);
    return reply || Response.json({ user: state.currentUser, inboxPolling: true, unreadCount: 2 });
  };
  const loop = startInboxRefresh();
  t.after(() => { loop.stop(); setReporterForTests(null); });
  return { calls, loop };
}

test("offline, hidden and pagehide pause both lists, resume checks identity once and keeps drafts", async t => {
  const { calls, loop } = prepare(t);
  await settle();
  assert.deepEqual(calls.splice(0), ["/api/notifications", "/api/messages"]);
  state.messages.draft = "Still typing";
  state.messages.selectedId = "stay-unread";
  state.messages.detail = { conversation: { id: "stay-unread" } };
  state.messages.open = true;
  online(false);
  await tick();
  visibility(true);
  notify("pagehide");
  online(true);
  await tick();
  assert.equal(loop.realtimeSignal(), null);
  assert.deepEqual(calls, []);
  visibility(false);
  notify("pageshow");
  notify("online");
  await tick();
  await settle();
  assert.deepEqual(calls.splice(0), ["/api/auth/me", "/api/notifications", "/api/messages"]);
  assert.equal(state.messages.draft, "Still typing");
  assert.equal(state.messages.selectedId, "stay-unread");
  await tick();
  await settle();
  assert.deepEqual(calls, ["/api/notifications", "/api/messages?refresh=inbox"]);
  loop.stop();
  assert.equal(tick, null);
  notify("online");
  assert.equal(calls.length, 2);
});

function thread(id) { return { conversation: { id }, messages: [] }; }
function composer(value) {
  const input = { value };
  const button = {};
  return { input, button, querySelector: key => key.startsWith("button") ? button : input };
}
for (const failed of [true, false]) {
  test("a late send cannot replace the other conversation or its draft, failed=" + failed, async t => {
    const { handleMessageAction, submitMessageForm } = await import("../messages.js");
    const pending = Promise.withResolvers();
    const { calls } = prepare(t, url => {
      if (url.endsWith("/A/messages")) return pending.promise;
      if (url.endsWith("/B")) return Response.json(thread("B"));
    });
    await settle();
    Object.assign(state.messages, { open: true, selectedId: "A", detail: thread("A"), draft: "First" });
    const sending = submitMessageForm(composer("First"));
    await handleMessageAction({ dataset: { action: "message-open", conversationId: "B" } });
    state.messages.draft = "For B";
    pending.resolve(Response.json(failed ? { error: "Failed" } : {}, { status: failed ? 503 : 201 }));
    await sending;
    assert.equal(state.messages.draft, "For B");
    assert.equal(state.messages.selectedId, "B");
    assert.equal(state.messages.error, "");
    assert.equal(state.messages.sending, false);
    assert.ok(!calls.includes("/api/messages/A"));
  });
  test("a send never overwrites the next text typed in this conversation, failed=" + failed, async t => {
    const { submitMessageForm } = await import("../messages.js");
    const pending = Promise.withResolvers();
    prepare(t, url => {
      if (url.endsWith("/A/messages")) return pending.promise;
      if (url.endsWith("/A")) return Response.json(thread("A"));
    });
    await settle();
    Object.assign(state.messages, { open: true, selectedId: "A", detail: thread("A"), draft: "First" });
    const form = composer("First");
    const sending = submitMessageForm(form);
    state.messages.draft = form.input.value = "Next";
    pending.resolve(Response.json(failed ? { error: "Failed" } : {}, { status: failed ? 503 : 201 }));
    await sending;
    assert.equal(state.messages.draft, "Next");
    assert.equal(form.input.value, "Next");
    assert.equal(state.messages.sending, false);
  });
}
test("a closed conversation is not read again after a delayed send", async t => {
  const { handleMessageAction, submitMessageForm } = await import("../messages.js");
  const pending = Promise.withResolvers();
  const { calls } = prepare(t, url => url.endsWith("/A/messages") ? pending.promise : undefined);
  await settle();
  Object.assign(state.messages, { open: true, selectedId: "A", detail: thread("A"), draft: "First" });
  const sending = submitMessageForm(composer("First"));
  await handleMessageAction({ dataset: { action: "messages-close" } });
  pending.resolve(Response.json({}, { status: 201 }));
  await sending;
  assert.ok(!calls.includes("/api/messages/A"));
  assert.equal(state.messages.open, false);
});
test("resume completes a silent refresh interrupted after the server marked messages read", async t => {
  const { refreshSelectedConversation } = await import("../messages.js");
  const pending = Promise.withResolvers();
  let reads = 0;
  const { loop } = prepare(t, url => {
    if (url === "/api/messages") return Response.json({ conversations: [{ id: "A", unread_count: 0 }], inboxPolling: true });
    if (url.endsWith("/A")) return ++reads === 1 ? pending.promise : Response.json({ ...thread("A"), messages: [{ body: "New" }] });
  });
  await settle();
  Object.assign(state.messages, { open: true, selectedId: "A", detail: thread("A"), draft: "Draft" });
  const first = refreshSelectedConversation({ silent: true, signal: loop.realtimeSignal() });
  visibility(true);
  visibility(false);
  await settle();
  pending.resolve(Response.json(thread("A")));
  await first;
  assert.equal(reads, 2);
  assert.equal(state.messages.detail.messages[0].body, "New");
  assert.equal(state.messages.draft, "Draft");
});

test("a tab return replaces manual reads even while the earlier answers are pending", async t => {
  const { loadMessages } = await import("../messages.js");
  const { loadNotifications } = await import("../notifications.js");
  const old = Promise.withResolvers();
  let hold = false;
  const { calls } = prepare(t, async url => {
    if (hold && url !== "/api/auth/me") {
      await old.promise;
      return Response.json({ unreadCount: 9 });
    }
  });
  await settle();
  hold = true;
  const previous = Promise.all([loadMessages(), loadNotifications()]);
  calls.length = 0;
  visibility(true);
  hold = false;
  visibility(false);
  await settle();
  old.resolve();
  await previous;
  assert.deepEqual(calls, ["/api/auth/me", "/api/notifications", "/api/messages"]);
  assert.equal(state.messages.unreadCount, 2);
  assert.equal(state.notifications.unreadCount, 2);
});

test("visible windows pause reads on blur, and recheck the same account once on focus", async t => {
  const { calls } = prepare(t);
  await settle();
  calls.length = 0;
  notify("blur");
  await tick();
  assert.equal(state.inboxPaused, true);
  assert.deepEqual(calls, []);
  notify("focus");
  notify("focus");
  await settle();
  assert.deepEqual(calls, ["/api/auth/me", "/api/notifications", "/api/messages"]);
  assert.equal(state.inboxPaused, false);
});

for (const nextText of ["First", "Second"]) {
  test("a send confirmed during blur updates only its original draft after verification: " + nextText, async t => {
    const { submitMessageForm } = await import("../messages.js");
    const reply = Promise.withResolvers();
    const identity = Promise.withResolvers();
    const { calls } = prepare(t, url => {
      if (url.endsWith("/A/messages")) return reply.promise;
      if (url === "/api/auth/me") return identity.promise;
      if (url.endsWith("/A")) return Response.json({ ...thread("A"), messages: [{ body: "First" }] });
      if (url === "/api/messages") return Response.json({ conversations: [{ id: "A", unread_count: 0 }], inboxPolling: true });
    });
    await settle();
    Object.assign(state.messages, { open: true, selectedId: "A", detail: thread("A"), draft: "First" });
    const sending = submitMessageForm(composer("First"));
    state.messages.draft = nextText;
    notify("blur");
    reply.resolve(Response.json({}, { status: 201 }));
    await sending;
    notify("focus");
    await settle();
    assert.equal(state.inboxPaused, true);
    assert.equal(state.messages.draft, nextText);
    assert.equal(calls.includes("/api/messages/A"), false);
    identity.resolve(Response.json({ user: state.currentUser }));
    await settle();
    assert.equal(state.messages.draft, nextText === "First" ? "" : nextText);
    assert.equal(state.messages.detail.messages[0].body, "First");
    assert.equal(calls.filter(url => url.endsWith("/A/messages")).length, 1);
  });
}

test("Settings and the inbox share one verification on return", async t => {
  const { observeWorkspaceChanges } = await import("../workspace-sync.js");
  const oldTab = state.activeTab;
  state.activeTab = "organization";
  t.after(() => { state.activeTab = oldTab; });
  observeWorkspaceChanges(() => {});
  const { calls } = prepare(t);
  await settle();
  calls.length = 0;
  visibility(true);
  visibility(false);
  await settle();
  notify("focus");
  await settle();
  assert.equal(calls.filter(path => path === "/api/auth/me").length, 1);
  assert.equal(state.inboxPaused, false);
  assert.equal(state.workspaceConflict, false);
});

test("an older notification click cannot take over the selected conversation", async t => {
  const { handleNotificationAction } = await import("../notifications.js");
  const { handleMessageAction } = await import("../messages.js");
  const read = Promise.withResolvers();
  const { calls } = prepare(t, url => {
    if (url.endsWith("/old/read")) return read.promise;
    if (url.endsWith("/B")) return Response.json(thread("B"));
  });
  await settle();
  state.notifications.open = true;
  const old = handleNotificationAction({ dataset: { action: "notification-open-conversation", notificationId: "old", conversationId: "A" } });
  state.messages.open = true;
  await handleMessageAction({ dataset: { action: "message-open", conversationId: "B" } });
  read.resolve(Response.json({}));
  await old;
  assert.equal(state.messages.selectedId, "B");
  assert.ok(!calls.includes("/api/messages/A"));
});

test("slow replies are not duplicated by the timer and late data cannot cross a resume", async t => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const { calls, loop } = prepare(t, async url => {
    if (url === "/api/auth/me") return Response.json({ user: { id: "coach", activeWorkspace: { type: "club", scopeId: "B" } } });
    await pending;
    return Response.json({ unreadCount: 10 });
  });
  await tick();
  await tick();
  assert.equal(calls.length, 2);
  visibility(true);
  visibility(false);
  await settle();
  finish();
  await settle();
  assert.equal(loop.realtimeSignal(), null);
  assert.deepEqual(calls, ["/api/notifications", "/api/messages", "/api/auth/me"]);
  assert.equal(state.notifications.unreadCount, 0);
  assert.equal(state.messages.unreadCount, 0);
});

test("a failed initial messages read recovers on the next tick and real failures still reach App Health", async t => {
  const errors = [];
  setReporterForTests(report => errors.push(report));
  let offline = true;
  const { calls } = prepare(t, url => {
    if (offline && url === "/api/messages") throw new TypeError("Network failure");
    if (offline) return Response.json({ error: "unavailable" }, { status: 503 });
  });
  await settle();
  assert.equal(errors.length, 2);
  assert.ok(errors.some(error => error.status === 503));
  assert.ok(errors.some(error => error.code === "no_response"));
  offline = false;
  await tick();
  await settle();
  assert.equal(calls.filter(url => url === "/api/messages").length, 2);
  assert.equal(state.notifications.unreadCount, 2);
  assert.equal(state.messages.unreadCount, 2);
  assert.equal(state.messages.error, "");
  state.workspaceConflict = true;
  await tick();
  assert.equal(calls.length, 4);
});

test("a held identity check or 401 blocks the old notification settings and message actions", async t => {
  const { handleNotificationAction } = await import("../notifications.js");
  const { handleMessageAction } = await import("../messages.js");
  const pending = Promise.withResolvers();
  const { calls } = prepare(t, url => url === "/api/auth/me" ? pending.promise : undefined);
  await settle();
  calls.length = 0;
  const attempt = async () => {
    await handleNotificationAction({ dataset: { action: "notifications-toggle" } });
    await handleNotificationAction({ dataset: { action: "calendar-weather-preference", weatherPreference: "hydration" } });
    await handleMessageAction({ dataset: { action: "messages-toggle" } });
    assert.equal(state.inboxPaused, true);
    assert.deepEqual(calls, ["/api/auth/me"]);
  };
  visibility(true);
  visibility(false);
  await attempt();
  pending.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
  await settle();
  await attempt();
  assert.equal(state.workspaceConflict, true);
});

test("temporary identity failure recovers and an earlier silent conversation response cannot overwrite it", async t => {
  const { refreshSelectedConversation } = await import("../messages.js");
  const pending = Promise.withResolvers();
  let failures = 1;
  let attempts = 0;
  const { calls, loop } = prepare(t, url => {
    if (url === "/api/auth/me" && failures-- > 0) throw new TypeError("No connection");
    if (url === "/api/messages/abc") return ++attempts === 1 ? pending.promise : Response.json(thread("abc"));
  });
  await settle();
  Object.assign(state.messages, { open: true, draft: "Writing", selectedId: "abc", detail: { conversation: { id: "abc" } } });
  const old = refreshSelectedConversation({ silent: true, signal: loop.realtimeSignal() });
  visibility(true);
  visibility(false);
  await settle();
  assert.equal(state.inboxPaused, true);
  await tick();
  await settle();
  assert.equal(state.inboxPaused, false);
  pending.resolve(Response.json({ messages: [{ body: "stale" }] }));
  await old;
  assert.deepEqual(state.messages.detail, thread("abc"));
  assert.equal(attempts, 2);
  assert.equal(state.messages.draft, "Writing");
  assert.equal(calls.filter(url => url === "/api/auth/me").length, 2);
});

test("a thread interrupted by hiding the tab reopens even when the server already marked it read", async t => {
  const { handleMessageAction } = await import("../messages.js");
  const pending = Promise.withResolvers();
  let requests = 0;
  prepare(t, url => {
    if (url === "/api/messages") return Response.json({ conversations: [{ id: "B", unread_count: 0 }], inboxPolling: true });
    if (url === "/api/messages/B") return ++requests === 1 ? pending.promise
      : Response.json({ conversation: { id: "B" }, messages: [{ body: "new" }] });
  });
  await settle();
  Object.assign(state.messages, { open: true, selectedId: "A", detail: { conversation: { id: "A" } } });
  const old = handleMessageAction({ dataset: { action: "message-open", conversationId: "B" } });
  assert.equal(state.messages.detail, null);
  visibility(true);
  visibility(false);
  await settle();
  await settle();
  assert.equal(requests, 2);
  pending.resolve(Response.json({ conversation: { id: "B" }, messages: [{ body: "stale" }] }));
  await old;
  assert.equal(state.messages.detail.messages[0].body, "new");
  assert.equal(state.messages.loading, false);
});

test("leaving a still-loading thread does not block inbox refresh", async t => {
  const { handleMessageAction } = await import("../messages.js");
  const pending = Promise.withResolvers();
  const { calls } = prepare(t, url => url === "/api/messages/B" ? pending.promise : undefined);
  await settle();
  state.messages.open = true;
  const old = handleMessageAction({ dataset: { action: "message-open", conversationId: "B" } });
  await handleMessageAction({ dataset: { action: "message-back" } });
  pending.resolve(Response.json({ conversation: { id: "B" } }));
  await old;
  assert.equal(state.messages.detail, null);
  assert.equal(state.messages.loading, false);
  await tick();
  await settle();
  assert.equal(calls.at(-1), "/api/messages?refresh=inbox");
});

for (const switched of [false, true]) {
  test("health: online=true while polling fails, bounded retry and identity before recovery, switch=" + switched, async t => {
    let down = false;
    const { calls, loop } = prepare(t, url => {
      if (down) throw new TypeError("No response");
      if (switched && url === "/api/auth/me") return Response.json({ user: { id: "different" } });
    });
    await settle();
    state.messages.draft = "Unsent";
    calls.length = 0;
    down = true;
    for (let i = 0; i < 8; i++) { await tick(); await settle(); }
    assert.equal(navigator.onLine, true);
    assert.deepEqual(calls, [
      "/api/notifications", "/api/messages?refresh=inbox",
      "/api/notifications", "/api/messages?refresh=inbox",
      "/api/auth/me", "/api/auth/me",
    ]);
    assert.equal(loop.realtimeSignal(), null);
    down = false;
    calls.length = 0;
    notify("online");
    await settle();
    assert.equal(state.workspaceConflict, switched);
    assert.equal(state.inboxPaused, switched);
    assert.equal(state.messages.draft, "Unsent");
    assert.deepEqual(calls, switched ? ["/api/auth/me"] : ["/api/auth/me", "/api/notifications", "/api/messages"]);
    if (!switched) {
      await tick();
      await settle();
      assert.equal(calls.length, 5, "normal cadence is restored");
    }
  });
}

for (const status of [0, 401, 403]) {
  test("health: Weekly session check on return handles " + (status || "network rejection"), async t => {
    const prior = state.activeTab;
    state.activeTab = "weekly";
    t.after(() => { state.activeTab = prior; });
    const { calls } = prepare(t, url => {
      if (url !== "/api/auth/me") return;
      if (!status) throw new TypeError("Network lost");
      return Response.json({ error: "Access denied" }, { status });
    });
    await settle();
    calls.length = 0;
    visibility(true);
    visibility(false);
    await settle();
    assert.deepEqual(calls, ["/api/auth/me"]);
    assert.equal(state.inboxPaused, true);
    assert.equal(state.workspaceConflict, Boolean(status));
  });
}

test("health: a prolonged outage recovers on the timer without a browser online event", async t => {
  let down = true;
  const { calls } = prepare(t, () => {
    if (down) throw new TypeError("No response");
  });
  await settle();
  const counts = [];
  for (let i = 0; i < 12; i++) {
    await tick();
    await settle();
    counts.push(calls.length);
  }
  assert.deepEqual(counts, [4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 6, 7]);
  assert.equal(state.inboxPaused, true);
  down = false;
  calls.length = 0;
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(calls, ["/api/auth/me", "/api/notifications", "/api/messages"]);
  assert.equal(state.inboxPaused, false);
  await tick();
  assert.deepEqual(calls.slice(-2), ["/api/notifications", "/api/messages?refresh=inbox"]);
});
