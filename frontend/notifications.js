import { isInstalledDisplay, phoneInstallBrowser } from "./phone-install-guide.js";
import { api } from "./api.js";
import { els } from "./dom.js";
import { beginMessageNavigation, cancelMessageNavigation, openMessageConversation } from "./messages.js";
import { fitPanelToViewport } from "./panel-fit.js";
import { state } from "./state.js";
import { beginRpeOpening } from "./rpe-opening.js";
import { escapeAttr, escapeHtml } from "./utils.js";

const weatherPreferencesPath = "/api/notifications/calendar-weather-preferences";
let weatherPanel;

function currentWeatherPanel() {
  return state.notifications?.open && state.currentUser?.activeWorkspace?.type === "athlete" && !state.workspaceConflict
    && !state.workspaceSwitcher?.pending && weatherPanel?.user === state.currentUser
    && weatherPanel?.inbox === state.notifications ? weatherPanel : null;
}

async function readWeatherPreferences() {
  const user = state.currentUser;
  if (!user?.id || user.activeWorkspace?.type !== "athlete" || state.workspaceConflict || state.workspaceSwitcher?.pending) {
    weatherPanel = null;
    return;
  }
  if (currentWeatherPanel()?.saving) return;
  const panel = weatherPanel = { user, inbox: state.notifications };
  try {
    const preferences = await api(weatherPreferencesPath);
    if (panel !== currentWeatherPanel()) return;
    panel.preferences = preferences;
  } catch { /* The server decides whether this profile has active athlete access. */ }
  if (panel === currentWeatherPanel()) renderNotifications();
}

const pushRoute = "/api/notifications/program-push";
let pushKey;
let pushSubscription;
let pushEnabled = false;
let pushBusy = null;
let refreshPushOnReturn = false;
let pushStatus = "";
const shownPushInvites = new Set();
let dismissPushInvite;
let pushSession = 0;
let browserInstallPrompt;
let installedThisPage = false;
const pushReminderInterval = 3 * 24 * 60 * 60 * 1000;
const installReminderInterval = 7 * 24 * 60 * 60 * 1000;
let reminderAccount;
let reminderDismissed = false;
let reminderHost;
let reminderUnmount;

function installReminderKey(account) {
  return `optimove:phone-install-reminder:${account}`;
}

function canRemindAboutInstall() {
  return !installedThisPage && !isInstalledDisplay() && Boolean(phoneInstallBrowser(navigator.userAgent));
}

function installReminderDue(account, now = Date.now()) {
  if (!canRemindAboutInstall()) return false;
  try {
    const stored = window.localStorage.getItem(installReminderKey(account));
    if (stored === null) return true;
    const lastShown = Number(stored);
    return !Number.isFinite(lastShown) || now - lastShown >= installReminderInterval;
  } catch {
    return true;
  }
}

function clearInstallReminder() {
  if (reminderHost) reminderUnmount?.(reminderHost);
  reminderHost?.remove();
  reminderHost = null;
}

export async function renderHomeInstallReminder(container) {
  clearInstallReminder();
  const account = state.currentUser?.id;
  const session = pushSession;
  if (!account || !container || !canRemindAboutInstall()) return;
  if (reminderAccount && reminderAccount !== account) return;
  if (reminderDismissed || (!reminderAccount && !installReminderDue(account))) return;
  const { mountIsland, unmountIsland, InstallHomeReminder } = await import("./react-build/islands.js");
  if (session !== pushSession || state.currentUser?.id !== account || !container.isConnected
      || !canRemindAboutInstall() || reminderDismissed || reminderHost) return;
  const host = document.createElement("div");
  container.prepend(host);
  reminderHost = host;
  reminderUnmount = unmountIsland;
  function remember() {
    try { window.localStorage.setItem(installReminderKey(account), String(Date.now())); } catch {}
  }
  if (!reminderAccount) remember();
  reminderAccount = account;
  mountIsland(host, InstallHomeReminder, {
    onInstall: () => {
      reminderDismissed = true;
      clearInstallReminder();
      void openInstallGuide();
    },
    onSkip: () => {
      reminderDismissed = true;
      remember();
      clearInstallReminder();
    },
  }, { name: "install-home-reminder", onError: clearInstallReminder });
}

function renderInstallButton() {
  if (!els.installAppToggle) return;
  els.installAppToggle.hidden = !state.currentUser || installedThisPage || isInstalledDisplay()
    || !(browserInstallPrompt || phoneInstallBrowser(navigator.userAgent));
}

window.addEventListener?.("beforeinstallprompt", (event) => {
  event.preventDefault();
  browserInstallPrompt = event;
  renderInstallButton();
});
window.addEventListener?.("appinstalled", () => {
  installedThisPage = true;
  clearInstallReminder();
  browserInstallPrompt = undefined;
  dismissPushInvite?.();
  renderInstallButton();
});
window.matchMedia?.("(display-mode: standalone)").addEventListener?.("change", () => {
  if (isInstalledDisplay()) clearInstallReminder();
  renderInstallButton();
});

async function openInstallGuide() {
  if (!state.currentUser || installedThisPage || isInstalledDisplay()) return;
  const account = state.currentUser.id;
  const session = pushSession;
  const prompt = browserInstallPrompt;
  if (prompt) {
    browserInstallPrompt = undefined;
    try {
      await prompt.prompt();
      renderInstallButton();
      return;
    } catch {
      renderInstallButton();
    }
  }
  const browser = phoneInstallBrowser(navigator.userAgent);
  if (!browser) return;
  const { mountIsland, unmountIsland, ProgramPushInvite } = await import("./react-build/islands.js");
  if (pushSession !== session || state.currentUser?.id !== account || installedThisPage || isInstalledDisplay()) return;
  shownPushInvites.add(account);
  dismissPushInvite?.();
  const host = document.createElement("div");
  document.body.append(host);
  const dismiss = () => {
    if (dismissPushInvite === dismiss) dismissPushInvite = undefined;
    unmountIsland(host);
    host.remove();
  };
  dismissPushInvite = dismiss;
  mountIsland(host, ProgramPushInvite, {
    installBrowser: browser,
    manualInstall: true,
    onDismiss: () => {
      dismiss();
      if (!els.installAppToggle?.hidden) els.installAppToggle?.focus();
    },
  }, { name: "install-optimove-guide", onError: dismiss });
}

export async function closeProgramPushAlerts() {
  const registration = await navigator.serviceWorker?.getRegistration("/");
  const alerts = await registration?.getNotifications();
  for (const alert of alerts || []) {
    if (alert.tag.startsWith("optimove-notice:")) alert.close();
  }
}

export function resetProgramPushSession() {
  pushSession++;
  permissionPrompt?.resolve?.(false);
  permissionPrompt = null;
  pushBusy = null;
  refreshPushOnReturn = false;
  shownPushInvites.clear();
  clearInstallReminder();
  reminderAccount = undefined;
  reminderDismissed = false;
  dismissPushInvite?.();
  pushKey = null;
  pushSubscription = null;
  pushEnabled = false;
  pushStatus = "";
}

async function loadProgramPushControl() {
  if (!window.isSecureContext || !("PushManager" in window) || !("Notification" in window)
      || !navigator.serviceWorker) return;
  const session = pushSession;
  const account = state.currentUser?.id;
  const current = notificationActionGuard();
  if (!current()) return;
  const [config, registration] = await Promise.all([api(pushRoute), navigator.serviceWorker.getRegistration("/")]);
  if (!current()) return;
  const subscription = await registration?.pushManager.getSubscription();
  if (!current() || session !== pushSession || state.currentUser?.id !== account) return;
  pushKey = config.publicKey;
  pushSubscription = subscription;
  pushEnabled = Boolean(config.enabled && pushSubscription);
  renderNotifications();
}

export async function offerPhoneOnboarding() {
  const account = state.currentUser?.id;
  const session = pushSession;
  const isCurrent = () => session === pushSession && state.currentUser?.id === account;
  if (!account || shownPushInvites.has(account)) return;
  const userAgent = navigator.userAgent;
  const browser = phoneInstallBrowser(userAgent);
  const standalone = isInstalledDisplay();
  const key = `optimove:program-push-reminder:${account}`;
  let pushDecided = false;
  try {
    const preference = window.localStorage.getItem(key);
    pushDecided = preference === "never" || (preference !== null && Date.now() - Number(preference) < pushReminderInterval);
  } catch {}

  const windows = /Windows/i.test(userAgent);
  const canOfferPush = (standalone || windows || browser === "samsung" || browser === "chrome")
    && reminderAccount !== account && !installReminderDue(account);
  if (window.Notification?.permission === "denied") return;
  try {
    if (canOfferPush && !pushDecided) await loadProgramPushControl().catch(() => {});
    const offerPush = Boolean(canOfferPush && !pushDecided && pushKey && !pushEnabled && window.Notification?.permission !== "denied");
    if (!isCurrent() || !offerPush) return;
    const { mountIsland, unmountIsland, ProgramPushInvite } = await import("./react-build/islands.js");
    if (!isCurrent() || shownPushInvites.has(account)) return;
    const host = document.createElement("div");
    document.body.append(host);
    const dismiss = () => {
      if (dismissPushInvite === dismiss) dismissPushInvite = undefined;
      unmountIsland(host);
      host.remove();
    };
    dismissPushInvite?.();
    dismissPushInvite = dismiss;
    mountIsland(host, ProgramPushInvite, {
      offerPush: offerPush && !pushEnabled,
      onDismiss: () => {
        if (isCurrent()) {
          try {
            if (offerPush) window.localStorage.setItem(key, String(Date.now()));
          } catch {}
        }
        dismiss();
      },
      onDecline: () => {
        if (isCurrent()) {
          try { window.localStorage.setItem(key, "never"); } catch {}
        }
        dismiss();
      },
      onEnable: async () => {
        if (!isCurrent()) return false;
        if (!pushEnabled) await toggleProgramPush();
        return isCurrent() && pushEnabled;
      },
    }, { name: "program-push-invite", onError: dismiss });
    shownPushInvites.add(account);
  } catch {
    // Push availability must not affect sign-in.
  }
}

async function toggleProgramPush() {
  const prompt = { current: notificationActionGuard() };
  const session = pushSession;
  const isCurrent = () => session === pushSession && prompt.current();
  if (pushBusy || !isCurrent()) return;
  let finish;
  pushBusy = new Promise(resolve => { finish = resolve; });
  pushStatus = "";
  try {
    const enabled = !pushEnabled;
    if (enabled) {
      const key = pushKey;
      if (!key) return;
      permissionPrompt = prompt;
      const permission = await Notification.requestPermission();
      if (prompt.verified && !await prompt.verified) return;
      if (permissionPrompt === prompt) permissionPrompt = null;
      if (!isCurrent()) return;
      if (permission !== "granted") {
        pushStatus = "Allow notifications in your device settings to continue.";
        return;
      }
      await navigator.serviceWorker.register("/push-worker.js");
      if (!isCurrent()) return;
      const registration = await navigator.serviceWorker.ready;
      if (!isCurrent()) return;
      const staleSubscription = await registration.pushManager.getSubscription();
      if (!isCurrent()) return;
      if (staleSubscription) await staleSubscription.unsubscribe();
      if (!isCurrent()) return;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      if (!isCurrent()) return;
      try {
        await api(pushRoute, { method: "PUT", body: JSON.stringify({ ...subscription.toJSON(), enabled }) });
      } catch (error) {
        if (isCurrent() && error.status !== 409) await subscription.unsubscribe();
        throw error;
      }
      if (!isCurrent()) return;
      pushSubscription = subscription;
    } else {
      const subscription = pushSubscription;
      await api(pushRoute, { method: "PUT", body: JSON.stringify({ endpoint: subscription.endpoint, enabled }) });
      if (!isCurrent()) return;
      await subscription.unsubscribe();
      if (!isCurrent()) return;
      pushSubscription = null;
    }
    pushEnabled = enabled;
    pushStatus = enabled ? "Program alerts enabled on this device." : "Program alerts disabled on this device.";
  } catch {
    if (isCurrent()) pushStatus = "Could not change program alerts on this device.";
  } finally {
    if (permissionPrompt === prompt) permissionPrompt = null;
    if (session === pushSession) pushBusy = null;
    finish();
    if (isCurrent()) renderNotifications();
  }
}

export async function openProgramPushNotice(id) {
  const current = notificationActionGuard();
  if (!current()) return;
  try {
    const { notification } = await api(`${pushRoute}/${encodeURIComponent(id)}`);
    if (!current()) return;
    await loadNotifications({ silent: true });
    if (!current()) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("notification");
    window.history.replaceState(window.history.state, "", url);
    state.notifications.rows = [notification, ...state.notifications.rows.filter((row) => row.id !== id)];
    state.notifications.open = true;
    renderNotifications();
    els.notificationPanel.querySelector(`[data-notification-id="${id}"]`)?.click();
  } catch {
    if (!current()) return;
    state.notifications.open = true;
    renderNotifications();
  }
}

let plannedRpeChanged;
export function onPlannedRpeChange(listener) {
  plannedRpeChanged = listener;
}
const requestIds = rows => (rows || []).filter(n =>
  (n.type === "training_load_planned_reminder" && n.metadata?.explicitRequest)
  || (["calendar_question_asked", "calendar_question_moved"].includes(n.type) && n.metadata?.kind === "rpe"))
  .map(n => [n.type, n.id, n.metadata?.questionId, n.body].join(":")).sort().join("|");

let notificationsRead;

// A successful recheck reopens the panel, never a previous click.
let actionRevision = 0;
let permissionPrompt;

export function notificationActionGuard() {
  const revision = actionRevision;
  const inbox = state.notifications;
  const user = state.currentUser;
  const id = user?.id;
  const { type, scopeId } = user?.activeWorkspace || {};
  return () => revision === actionRevision && !state.inboxPaused && !state.workspaceConflict
    && !state.workspaceSwitcher?.pending && state.notifications === inbox && user === state.currentUser
    && user?.id === id && user?.activeWorkspace?.type === type && user?.activeWorkspace?.scopeId === scopeId;
}

export function finishNotificationCheck(verified) {
  permissionPrompt?.resolve?.(verified);
  if (verified && refreshPushOnReturn) {
    refreshPushOnReturn = false;
    // A PUT already on the wire may settle after verification. Read its
    // result from the server for the current panel. Never repeat the PUT.
    if (state.notifications?.open) {
      const current = notificationActionGuard();
      void Promise.resolve(pushBusy).then(() => {
        if (current() && state.notifications.open) return loadProgramPushControl();
      }).catch(() => { if (current() && state.notifications.open) renderNotifications(); });
    }
  }
  // Re-read the two choices for an open panel. A pending PUT from the
  // previous view must neither supply these values nor run a second time.
  if (verified && state.notifications?.open && state.currentUser?.activeWorkspace?.type === "athlete") {
    void readWeatherPreferences();
  }
}

export function pauseNotificationReads({ permissionBlur = false } = {}) {
  // A native permission prompt can blur a still-visible window. Only this
  // prompt may continue, once, after the same account is verified. A real
  // hide, offline transition, second pause or failed check cancels it.
  if (pushBusy) refreshPushOnReturn = true;
  const prompt = permissionPrompt;
  const allow = permissionBlur && prompt && !prompt.verified && prompt.current();
  actionRevision++;
  if (allow) {
    prompt.current = notificationActionGuard();
    prompt.verified = new Promise(resolve => { prompt.resolve = resolve; });
  } else prompt?.resolve?.(false);
  notificationsRead = null;
  weatherPanel = null;
  if (state.notifications) state.notifications.loading = false;
}

export async function loadNotifications({ silent = false, signal, poll = false } = {}) {
  if (!state.currentUser || signal?.aborted || state.inboxPaused) return;
  if (poll && notificationsRead?.current()) return;
  const user = state.currentUser;
  const workspace = user.activeWorkspace;
  const inbox = state.notifications;
  const current = () => notificationsRead?.current === current && !signal?.aborted
    && user === state.currentUser && workspace === user.activeWorkspace && inbox === state.notifications
    && !state.workspaceConflict;
  notificationsRead = { current };
  inbox.loading = !silent;
  try {
    const data = await api("/api/notifications", { signal });
    if (!current()) return;
    const previous = requestIds(inbox.rows);
    inbox.rows = data.notifications || [];
    if (previous !== requestIds(inbox.rows)) plannedRpeChanged?.();
    inbox.unreadCount = data.unreadCount || 0;
    inbox.error = "";
    return true;
  } catch (error) {
    if (current()) {
      inbox.error = error.message || "Could not load notifications.";
      if (!error.status) return false;
    }
  } finally {
    if (current()) {
      inbox.loading = false;
      renderNotifications();
    }
    if (notificationsRead?.current === current) notificationsRead = null;
  }
}

export function renderNotifications() {
  renderInstallButton();
  if (!els.notificationToggle || !els.notificationPanel) return;
  const isSignedIn = Boolean(state.currentUser);
  els.notificationToggle.hidden = !isSignedIn;
  els.notificationPanel.hidden = !isSignedIn || !state.notifications.open;
  const count = els.notificationToggle.querySelector("[data-notification-count]");
  if (count) {
    count.textContent = String(state.notifications.unreadCount || 0);
    count.hidden = !state.notifications.unreadCount;
  }
  els.notificationPanel.innerHTML = renderNotificationPanelHtml();
  fitPanelToViewport(els.notificationPanel);
}

// Dashboards UX H4: notification rows that open another screen. Before any of
// them marks the row read, closes the panel or navigates, handlers.confirmLeave
// (app.js -> confirmLeaveTrainingLoad, ask only) may keep an unsaved Dashboards
// layout or widget draft - false leaves everything as it was. The draft is
// discarded (handlers.discardLeave) only after the row was marked read, so a
// failed request loses nothing. Opening a conversation only opens the Messages
// panel over the current screen, so it is not listed.
const NAVIGATING_NOTIFICATION_ACTIONS = new Set([
  "notification-open-event-weather",
  "notification-open-calendar-question",
  "notification-open-program-requests",
  "notification-open-test-assignment",
  "notification-open-training-load-assignment",
  "notification-open-planned-rpe",
  "notification-open-training-load-results",
  "notification-open-tests-today",
  "notification-open-tests-results",
  "notification-open-weekly-plan",
  "notification-open-specific-program",
]);

export async function handleNotificationAction(action, handlers = {}) {
  const type = action?.dataset?.action || "";
  if (!/^(notifications?-|calendar-weather-preference|program-push-toggle|install-app)/.test(type)) return false;
  const valid = notificationActionGuard();
  if (!valid() && type !== "install-app") return true;
  if (type === "install-app") {
    await openInstallGuide();
    return true;
  }
  if (type === "program-push-toggle") {
    await toggleProgramPush();
    return true;
  }
  if (NAVIGATING_NOTIFICATION_ACTIONS.has(type) && handlers.confirmLeave && !handlers.confirmLeave()) return true;
  if (type === "calendar-weather-preference") {
    const key = action.dataset.weatherPreference;
    const panel = currentWeatherPanel();
    if (!panel?.preferences || panel.saving || !["hydration", "recovery"].includes(key)) return true;
    panel.saving = true;
    panel.error = "";
    renderNotifications();
    try {
      const preferences = await api(weatherPreferencesPath, { method: "PUT", body: JSON.stringify({ ...panel.preferences, [key]: !panel.preferences[key] }) });
      if (valid()) panel.preferences = preferences;
    } catch { if (valid()) panel.error = "Could not save the notification preference."; }
    finally {
      panel.saving = false;
      if (valid() && panel === currentWeatherPanel()) renderNotifications();
    }
    return true;
  }
  function leave() {
    if (!valid()) return false;
    handlers.discardLeave?.();
    return valid();
  }
  if (type === "notification-open-event-weather") {
    const { eventId, notificationId, recovery } = action.dataset;
    if (await handlers.openEventWeather?.(eventId, recovery === "true") === false || !valid()) return true;
    if (notificationId) await markNotificationRead(notificationId, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    return true;
  }
  if (type === "notifications-toggle") {
    cancelMessageNavigation();
    state.notifications.open = !state.notifications.open;
    if (state.notifications.open && state.messages) state.messages.open = false;
    if (state.notifications.open) {
      void loadProgramPushControl().catch(() => {});
      void readWeatherPreferences();
      await loadNotifications({ silent: true });
    }
    else renderNotifications();
    return true;
  }
  if (type === "notifications-read-all") {
    await api("/api/notifications/read-all", { method: "POST", body: JSON.stringify({}) });
    if (!valid()) return true;
    state.notifications.rows = state.notifications.rows.map((row) => ({ ...row, read_at: row.read_at || new Date().toISOString() }));
    state.notifications.unreadCount = 0;
    renderNotifications();
    return true;
  }
  if (type === "notification-read") {
    const id = action.dataset.notificationId;
    if (!id) return true;
    await markNotificationRead(id, valid);
    if (valid()) renderNotifications();
    return true;
  }
  if (type === "notification-open-program-requests") {
    const id = action.dataset.notificationId;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    await handlers.openProgramRequests?.();
    return true;
  }
  if (type === "notification-open-conversation") {
    const id = action.dataset.notificationId;
    const conversationId = action.dataset.conversationId;
    const current = beginMessageNavigation();
    if (id) await markNotificationRead(id, valid);
    if (!valid() || !current() || !state.notifications.open) return true;
    state.notifications.open = false;
    renderNotifications();
    if (conversationId) await openMessageConversation(conversationId);
    return true;
  }
  // WELLNESS invitation/reminder (athlete side) - deep-links straight to the
  // athlete's OWN assignment, never anyone else's (assignmentId comes from
  // this exact notification row, which the worker only ever wrote for its
  // real recipient - see testsNotificationWorker.js).
  if (type === "notification-open-test-assignment") {
    const id = action.dataset.notificationId;
    const assignmentId = action.dataset.assignmentId;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    if (assignmentId) await handlers.openTestAssignment?.(assignmentId);
    return true;
  }
  // training_load external invitation/reminder (automatic worker) and
  // manual reminder (coach-triggered, POST /external-schedules/:id/remind)
  // - same deep-link, all three: straight to the athlete's own external
  // RPE form (see trainingLoadNotificationWorker.js and trainingLoad.js's
  // own remind route, both write entity_type: 'training_load_external_
  // assignment').
  if (type === "notification-open-planned-rpe" || type === "notification-open-training-load-assignment"
      || type === "notification-open-calendar-question") {
    // Order belongs to the click, even if marking a notification read is slow.
    const current = beginRpeOpening();
    const { notificationId, logicalSessionId, scheduledDate, assignmentId, questionId } = action.dataset;
    if (notificationId) await markNotificationRead(notificationId, valid);
    if (!valid() || !current()) return true;
    handlers.discardLeave?.();
    if (!valid()) return true;
    state.notifications.open = false;
    renderNotifications();
    if (type === "notification-open-planned-rpe") {
      if (logicalSessionId) await handlers.openPlannedRpe?.(logicalSessionId, scheduledDate);
    } else if (type === "notification-open-training-load-assignment") {
      if (assignmentId) await handlers.openTrainingLoadAssignment?.(assignmentId);
    } else if (questionId) {
      await handlers.openCalendarQuestion?.(questionId);
    }
    return true;
  }
  // Final digest (training_load_external_final_digest, coach side) - opens
  // Training load -> Results, on the occurrence's own scheduled date.
  if (type === "notification-open-training-load-results") {
    const id = action.dataset.notificationId;
    const scheduledDate = action.dataset.scheduledDate;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    await handlers.openTrainingLoadResults?.(scheduledDate);
    return true;
  }
  // Coach live digest - opens Tests -> Today (coach side).
  if (type === "notification-open-tests-today") {
    const id = action.dataset.notificationId;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    await handlers.openTestsToday?.();
    return true;
  }
  // Final coach digest - opens Tests -> Results (coach side).
  if (type === "notification-open-tests-results") {
    const id = action.dataset.notificationId;
    const scheduleId = action.dataset.scheduleId;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    await handlers.openTestsResults?.(scheduleId);
    return true;
  }
  // Weekly plan just published (draft -> active, Builder's own "Save and
  // finish") - opens the athlete's own Weekly view, selecting the exact
  // week from metadata.weekStart (see backend/src/routes/builder.js's
  // notifyPlanAssignments).
  if (type === "notification-open-weekly-plan") {
    const id = action.dataset.notificationId;
    const weekStart = action.dataset.weekStart;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    if (weekStart) await handlers.openWeeklyPlanFromNotification?.(weekStart, valid);
    return true;
  }
  // Specific Program just published/assigned - opens the athlete's own
  // Specific Programs view, resolving the exact plan by id (never by name -
  // two programs can share a name).
  if (type === "notification-open-specific-program") {
    const id = action.dataset.notificationId;
    const planId = action.dataset.planId;
    if (id) await markNotificationRead(id, valid);
    if (!leave()) return true;
    state.notifications.open = false;
    renderNotifications();
    if (planId) await handlers.openSpecificProgramFromNotification?.(planId);
    return true;
  }
  if (type === "notification-accept-contact") {
    const requestId = action.dataset.requestId;
    const notificationId = action.dataset.notificationId;
    if (!requestId) return true;
    state.notifications.loading = true;
    renderNotifications();
    try {
      const data = await api(`/api/coaches/contact-requests/${encodeURIComponent(requestId)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "accepted" }),
      });
      if (!valid()) return true;
      if (notificationId) {
        await api(`/api/notifications/${encodeURIComponent(notificationId)}/read`, { method: "POST", body: JSON.stringify({}) });
      }
      if (!valid()) return true;
      await loadNotifications({ silent: true });
      if (valid() && data.conversationId) await openMessageConversation(data.conversationId);
    } catch (error) {
      if (!valid()) return true;
      state.notifications.error = error.message || "Could not accept contact request.";
      renderNotifications();
    } finally {
      if (valid()) state.notifications.loading = false;
    }
    return true;
  }
  return false;
}

export function closeNotificationsIfOutside(target) {
  if (!state.notifications.open) return;
  if (target.closest(".notification-menu")) return;
  state.notifications.open = false;
  renderNotifications();
}

function renderNotificationPanelHtml() {
  const weather = currentWeatherPanel();
  if (!state.currentUser) return "";
  const rows = state.notifications.rows || [];
  const content = state.notifications.loading
    ? `<p class="empty-note">Loading notifications...</p>`
    : state.notifications.error
      ? `<p class="form-error">${escapeHtml(state.notifications.error)}</p>`
      : rows.length
        ? rows.map(renderNotificationRow).join("")
        : `<p class="empty-note">No notifications yet.</p>`;
  return `
    <div class="notification-panel-head">
      <strong>Notifications</strong>
      <button class="plain-button compact-button" data-action="notifications-read-all" type="button" ${state.notifications.unreadCount ? "" : "disabled"}>Mark all read</button>
    </div>
    ${pushKey || pushEnabled ? `<button class="plain-button compact-button" data-action="program-push-toggle" type="button" ${pushBusy ? "disabled" : ""}>${pushEnabled ? "Disable" : "Enable"} program alerts on this device</button>` : ""}
    ${pushStatus ? `<p class="empty-note" role="status">${escapeHtml(pushStatus)}</p>` : ""}
    ${weather?.preferences ? `<div aria-label="Training notification preferences">
      ${[["hydration", "Hydration before training"], ["recovery", "Recovery after training"]].map(([key, label]) => `<button type="button" class="plain-button compact-button" data-action="calendar-weather-preference" data-weather-preference="${key}" aria-pressed="${weather.preferences[key]}" ${weather.saving ? "disabled" : ""}>${label}</button>`).join("")}
      ${weather.error ? `<p role="status">${escapeHtml(weather.error)}</p>` : ""}
    </div>` : ""}
    <div class="notification-list">${content}</div>
  `;
}

function renderNotificationRow(row) {
  const unreadClass = row.read_at ? "" : " is-unread";
  const date = row.created_at ? new Date(row.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const isCoachContact = row.type === "coach_contact_requested" && row.entity_type === "coach_contact_request" && row.entity_id;
  const isProgramAccessRequest = row.type === "program_access_requested" && row.entity_type === "program_access";
  const isConversationNotification = row.entity_type === "message_conversation" && row.entity_id;
  // Phase 3A: WELLNESS notifications (testsNotificationWorker.js). Invitation
  // and reminder both deep-link to the athlete's own assignment; the two
  // coach digests both open Tests, but to different sections. test_manual_reminder
  // (backend/src/routes/tests.js's POST /schedules/:scheduleId/remind, a
  // coach-triggered nudge independent of the automated worker rule) reuses
  // the exact same deep-link - same entity shape, same destination.
  const isTestAssignmentNotification = (row.type === "test_athlete_invitation" || row.type === "test_athlete_reminder" || row.type === "test_manual_reminder") && row.entity_type === "test_assignment" && row.entity_id;
  const isCoachDigestNotification = row.type === "test_coach_digest" && row.entity_type === "test_occurrence";
  const isFinalDigestNotification = row.type === "test_final_digest" && row.entity_type === "test_occurrence";
  // training_load external scheduling (trainingLoadNotificationWorker.js +
  // trainingLoad.js's own manual /remind route) - same three-kind shape as
  // WELLNESS's own assignment notifications above, a fully independent
  // entity type/deep-link (never reuses test_assignment's own route).
  const isTrainingLoadAssignmentNotification = (row.type === "training_load_external_invitation" || row.type === "training_load_external_reminder" || row.type === "training_load_manual_reminder") && row.entity_type === "training_load_external_assignment" && row.entity_id;
  const isPlannedRpe = row.type === "training_load_planned_reminder" && row.entity_type === "training_load_planned_session" && row.entity_id;
  const isTrainingLoadFinalDigestNotification = row.type === "training_load_external_final_digest" && row.entity_type === "training_load_external_occurrence";
  // Builder plan-assignment notifications (backend/src/routes/builder.js's
  // notifyPlanAssignments) - athlete side, one of the two plan_type kinds.
  const isWeeklyPlanAssigned = ["weekly_plan_assigned", "weekly_plan_training_added"].includes(row.type) && row.entity_type === "plan" && row.entity_id;
  const isSpecificProgramAssigned = ["specific_program_assigned", "assigned_program_day_added", "assigned_program_block_added"].includes(row.type) && row.entity_type === "plan" && row.entity_id;
  // K2b-2a-3: a calendar question asked of her (or moved), backend/src/calendarQuestions.js notifyQuestion.
  const calendarQuestionId = (row.type === "calendar_question_asked" || row.type === "calendar_question_moved") && row.entity_type === "calendar_event"
    ? String(row.metadata?.questionId || "")
    : "";
  const isCalendarQuestion = Boolean(calendarQuestionId);
  const isEventWeather = row.entity_type === "calendar_event" && ["calendar_weather_hydration", "calendar_weather_recovery"].includes(row.type);
  const rowAction = isEventWeather ? "notification-open-event-weather" : isPlannedRpe ? "notification-open-planned-rpe" : isProgramAccessRequest
    ? "notification-open-program-requests"
    : isConversationNotification
      ? "notification-open-conversation"
      : isTestAssignmentNotification
        ? "notification-open-test-assignment"
        : isCoachDigestNotification
          ? "notification-open-tests-today"
          : isFinalDigestNotification
            ? "notification-open-tests-results"
            : isTrainingLoadAssignmentNotification
              ? "notification-open-training-load-assignment"
              : isTrainingLoadFinalDigestNotification
                ? "notification-open-training-load-results"
                : isWeeklyPlanAssigned
                  ? "notification-open-weekly-plan"
                  : isSpecificProgramAssigned
                    ? "notification-open-specific-program"
                    : isCalendarQuestion
                      ? "notification-open-calendar-question"
                      : "notification-read";
  return `
    <article class="notification-row${unreadClass}">
      <button class="notification-row-hit" data-action="${rowAction}" data-event-id="${escapeAttr(isEventWeather ? row.entity_id : "")}" data-recovery="${row.type === "calendar_weather_recovery"}" data-notification-id="${escapeAttr(row.id)}" data-conversation-id="${escapeAttr(isConversationNotification ? row.entity_id : "")}" data-assignment-id="${escapeAttr(isTestAssignmentNotification ? row.entity_id : isTrainingLoadAssignmentNotification ? row.entity_id : "")}" data-schedule-id="${escapeAttr(isFinalDigestNotification ? row.metadata?.scheduleId || "" : "")}" data-logical-session-id="${escapeAttr(isPlannedRpe ? row.entity_id : "")}" data-scheduled-date="${escapeAttr(isPlannedRpe ? row.metadata.sessionDate || "" : isTrainingLoadFinalDigestNotification ? row.metadata?.scheduledDate || "" : "")}" data-week-start="${escapeAttr(isWeeklyPlanAssigned ? row.metadata?.weekStart || "" : "")}" data-plan-id="${escapeAttr(isSpecificProgramAssigned ? row.entity_id : "")}" data-question-id="${escapeAttr(calendarQuestionId)}" type="button">
        <span>
          <strong>${escapeHtml(row.title || "Notification")}</strong>
          ${row.body ? `<small>${escapeHtml(row.body)}</small>` : ""}
          ${isProgramAccessRequest ? `<small class="notification-hint">Open requests</small>` : ""}
          ${isConversationNotification ? `<small class="notification-hint">Open conversation</small>` : ""}
          ${isTestAssignmentNotification ? `<small class="notification-hint">Open check-in</small>` : ""}
          ${isCoachDigestNotification ? `<small class="notification-hint">Open Today</small>` : ""}
          ${isFinalDigestNotification ? `<small class="notification-hint">Open Results</small>` : ""}
          ${isTrainingLoadAssignmentNotification || isPlannedRpe ? `<small class="notification-hint">Open RPE</small>` : ""}
          ${isTrainingLoadFinalDigestNotification ? `<small class="notification-hint">Open Athletes</small>` : ""}
          ${isWeeklyPlanAssigned ? `<small class="notification-hint">Open weekly plan</small>` : ""}
          ${isSpecificProgramAssigned ? `<small class="notification-hint">Open program</small>` : ""}
          ${isCalendarQuestion ? `<small class="notification-hint">Answer</small>` : ""}
        </span>
        <time>${escapeHtml(date)}</time>
      </button>
      ${isCoachContact
        ? `<div class="notification-actions">
            <button class="plain-button compact-button" data-action="notification-accept-contact" data-request-id="${escapeAttr(row.entity_id)}" data-notification-id="${escapeAttr(row.id)}" type="button">Accept and open chat</button>
          </div>`
        : ""}
    </article>
  `;
}

async function markNotificationRead(id, valid) {
  if (!valid()) return;
  await api(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "POST", body: JSON.stringify({}) });
  if (!valid()) return;
  const row = state.notifications.rows.find((item) => item.id === id);
  if (row && !row.read_at) {
    row.read_at = new Date().toISOString();
    state.notifications.unreadCount = Math.max(0, (state.notifications.unreadCount || 0) - 1);
  }
}
