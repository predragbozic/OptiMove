import { api } from "./api.js";
import { els } from "./dom.js";
import { state } from "./state.js";
import { pauseMessageReads, resumeMessageSend, loadMessages, pollMessagesInbox, refreshSelectedConversation } from "./messages.js";
import { loadNotifications, pauseNotificationReads, finishNotificationCheck } from "./notifications.js";
import { conflict, sameWorkspace, verifyWorkspace } from "./workspace-sync.js";

function lockPanels(locked) {
  state.inboxPaused = locked;
  document.body.classList.toggle?.("inbox-paused", locked);
  for (const el of [els.notificationPanel, els.messagePanel, els.notificationToggle, els.messageToggle]) {
    if (el) el.inert = locked;
  }
}

// A stalled background read must not hold the timer indefinitely.
function bounded(signal) {
  return AbortSignal.any && AbortSignal.timeout ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : signal;
}

// Keep polling for sends that produce no realtime event. On a return the
// cookie may belong to another user, even if this tab still has its old state.
export function startInboxRefresh() {
  let stopped = false;
  let away = false;
  let blurred = false;
  let checking = false;
  let needsCheck = false;
  let needsReturnList = false;
  let visible = new AbortController();
  let retry;
  let reading;
  let consecutiveFailures = 0;
  let skipTicks = 0;

  // navigator.onLine can stay true during a real outage. Keep the first
  // retry at 25 s, then wait 50, 100 and at most 125 s between attempts.
  function failedRead() {
    consecutiveFailures = Math.min(4, consecutiveFailures + 1);
    skipTicks = [0, 0, 1, 3, 4][consecutiveFailures];
  }

  function available() {
    return !stopped && !away && !blurred && !document.hidden && navigator.onLine !== false
      && state.currentUser && !state.workspaceConflict && !state.workspaceSwitcher?.pending;
  }
  function pause({ permissionBlur = false } = {}) {
    pauseMessageReads();
    pauseNotificationReads({ permissionBlur });
    needsCheck = true;
    checking = false;
    reading = null;
    visible.abort();
    visible = new AbortController();
    lockPanels(true);
  }
  function offerRetry() {
    if (retry || !document.createElement || state.workspaceConflict) return;
    retry = document.createElement("button");
    retry.className = "plain-button inbox-retry";
    retry.textContent = "Reconnect messages and notifications";
    retry.onclick = event => {
      // The document click listener treats unrelated buttons as closing the inbox.
      event.stopPropagation();
      resume();
    };
    document.body.append(retry);
  }
  async function refresh(initial = false) {
    if (!available() || checking) return;
    const { signal } = visible;
    const user = state.currentUser;
    const workspace = user.activeWorkspace;
    if (needsCheck) {
      checking = true;
      try {
        // Settings already fences writes and checks the active workspace.
        // Share its in-flight verification rather than starting a second one.
        if (state.activeTab === "organization") {
          await verifyWorkspace();
        } else {
          const data = await api("/api/auth/me", { cache: "no-store", signal: bounded(signal) });
          if (signal.aborted || !available() || user !== state.currentUser || workspace !== user.activeWorkspace) return;
          if (!user.id || user.id !== data.user?.id ||
              ((workspace || data.user.activeWorkspace) && !sameWorkspace(workspace, data.user.activeWorkspace))) {
            conflict();
            return;
          }
        }
        if (signal.aborted || !available() || user !== state.currentUser || workspace !== user.activeWorkspace) return;
        needsCheck = false;
        needsReturnList = true;
        retry?.remove();
        retry = null;
        lockPanels(false);
        resumeMessageSend();
      } catch (error) {
        if (!signal.aborted) {
          if (error.status === 401 || error.status === 403 || error.requiresLogin) conflict("unverified");
          else {
            failedRead();
            offerRetry();
          }
        }
        return;
      } finally {
        if (!signal.aborted) {
          checking = false;
          finishNotificationCheck(!needsCheck && available());
        }
      }
    }
    if (reading && !reading.aborted) return;
    // A partial recovery can refresh notifications before messages. Keep
    // the full inbox read pending until it succeeds for the visible tab.
    initial ||= needsReturnList;
    const options = { silent: true, signal: bounded(signal), poll: true };
    reading = options.signal;
    // true = updated, false = no response, undefined = skipped/stale or
    // an HTTP refusal already handled by the list. Never retry a write.
    let results;
    try {
      results = await Promise.all([
        loadNotifications(options),
        initial ? loadMessages(options) : pollMessagesInbox(options),
      ]);
    } finally {
      if (reading === options.signal) reading = null;
    }
    if (signal.aborted || !available() || user !== state.currentUser || workspace !== user.activeWorkspace) return;
    if (results.includes(false) || options.signal.aborted) {
      failedRead();
      if (consecutiveFailures >= 2 && !results.includes(true)) {
        pause();
        offerRetry();
        return;
      }
    } else if (results.includes(true)) {
      consecutiveFailures = skipTicks = 0;
    }
    if (initial && results[1]) {
      needsReturnList = false;
      // Reading a conversation marks it read. Only update a thread the person
      // is still viewing, for an interrupted open or newly unread messages.
      const box = state.messages;
      if (box.open && box.selectedId && (box.pendingDetailId === box.selectedId || box.detail?.conversation?.id !== box.selectedId
          || box.rows.some(row => row.id === box.selectedId && Number(row.unread_count) > 0))) {
        await refreshSelectedConversation({ silent: true, signal: bounded(signal) });
      }
    }
  }
  function resume() {
    if (needsCheck && !document.hidden && !away) {
      if (navigator.onLine === false) offerRetry();
      else {
        skipTicks = 0;
        void refresh();
      }
    }
  }
  function visibility() {
    blurred = false;
    if (document.hidden) pause(); else resume();
  }
  function blur() {
    if (document.hidden || away) return;
    blurred = true;
    pause({ permissionBlur: true });
  }
  function focus() {
    blurred = false;
    resume();
  }
  function hide() { away = true; pause(); }
  function show() { away = false; blurred = false; resume(); }
  const listeners = [[document, "visibilitychange", visibility], [window, "pagehide", hide],
    [window, "blur", blur], [window, "focus", focus],
    [window, "pageshow", show], [window, "offline", pause], [window, "online", resume]];
  for (const [target, type, fn] of listeners) target.addEventListener(type, fn);
  const timer = window.setInterval(() => {
    if (skipTicks > 0) { skipTicks--; return; }
    return refresh();
  }, 25000);
  if (available()) void refresh(true);
  else { pause(); resume(); }
  return {
    realtimeSignal: () => available() && !needsCheck ? bounded(visible.signal) : null,
    stop() {
      stopped = true;
      pauseNotificationReads();
      visible.abort();
      retry?.remove();
      lockPanels(false);
      window.clearInterval(timer);
      for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
    },
  };
}
