import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><body><button id='installAppToggle' hidden></button></body>", { url: "https://example.test/" });
for (const key of ["window", "document", "navigator", "MouseEvent"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? window : window[key], configurable: true });
}
Object.defineProperty(window, "isSecureContext", { value: true });
window.PushManager = function PushManager() {};
let prompts = 0;
globalThis.Notification = window.Notification = {
  permission: "default",
  requestPermission: async () => { prompts++; return "denied"; },
};
Object.defineProperty(navigator, "serviceWorker", { value: { getRegistration: async () => activePushRegistration } });
let configured = true;
let activePushRegistration;
globalThis.fetch = async (path) => {
  assert.equal(path, "/api/notifications/program-push");
  return { ok: true, json: async () => ({ publicKey: configured ? "configured" : null, enabled: Boolean(activePushRegistration) }) };
};
const { handleNotificationAction, offerPhoneOnboarding, renderHomeInstallReminder, renderNotifications, resetProgramPushSession } = await import("../notifications.js");
const { state } = await import("../state.js");
const invite = () => document.querySelector(".program-push-invite");
const usePhone = (userAgent, standalone = false) => {
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
  Object.defineProperty(navigator, "standalone", { value: standalone, configurable: true });
};
test("the first offer asks permission only on Enable and postpones for three days", async () => {
  usePhone("Android Chrome Safari", true);
  state.currentUser = { id: "first" };
  await offerPhoneOnboarding();
  assert.ok(invite());
  assert.doesNotMatch(invite().textContent, /Home screen/);
  assert.equal(prompts, 0);
  assert.equal(window.localStorage.getItem("optimove:program-push-reminder:first"), null);
  resetProgramPushSession();
  assert.equal(invite(), null);
  await offerPhoneOnboarding();
  assert.ok(invite());
  await offerPhoneOnboarding();
  assert.equal(document.querySelectorAll(".program-push-invite").length, 1);
  invite().querySelector("button").click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(prompts, 1);
  assert.match(invite().querySelector('[role="status"]').textContent, /could not be enabled/);
  [...invite().querySelectorAll("button")].find((button) => button.textContent === "Not now").click();
  assert.equal(invite(), null);
  await offerPhoneOnboarding();
  assert.equal(invite(), null);
  assert.ok(Number(window.localStorage.getItem("optimove:program-push-reminder:first")) > 0);
});

test("a different account can see an offer after the server enables push", async () => {
  configured = false;
  state.currentUser = { id: "second" };
  await offerPhoneOnboarding();
  assert.equal(invite(), null);
  assert.equal(window.localStorage.getItem("optimove:program-push-reminder:second"), null);
  configured = true;
  await offerPhoneOnboarding();
  assert.ok(invite());
  assert.equal(prompts, 1);
  [...invite().querySelectorAll("button")].find((button) => button.textContent === "Not now").click();
});

test("a late permission response after logout cannot enroll the next account", async () => {
  let resolvePermission;
  Notification.requestPermission = () => new Promise((resolve) => { resolvePermission = resolve; });
  let registrations = 0;
  navigator.serviceWorker.register = async () => { registrations++; };
  state.currentUser = { id: "old-session" };
  await offerPhoneOnboarding();
  invite().querySelector("button").click();
  assert.equal(typeof resolvePermission, "function");
  resetProgramPushSession();
  assert.equal(invite(), null);
  state.currentUser = { id: "new-session" };
  await offerPhoneOnboarding();
  resolvePermission("granted");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(registrations, 0);
  assert.equal(document.querySelectorAll(".program-push-invite").length, 1);
  resetProgramPushSession();
});

test("first iPhone Home entry offers installation without a second automatic invite", async () => {
  resetProgramPushSession();
  configured = false;
  state.currentUser = { id: "iphone-guide" };
  usePhone("iPhone Safari");
  const home = document.createElement("section");
  document.body.append(home);
  await offerPhoneOnboarding();
  assert.equal(invite(), null);
  await renderHomeInstallReminder(home);
  assert.equal(home.querySelectorAll(".install-home-reminder").length, 1);
  await renderHomeInstallReminder(home);
  assert.equal(home.querySelectorAll(".install-home-reminder").length, 1);
  resetProgramPushSession();
  home.remove();
});

test("iPhone opened from its icon offers alerts without installation instructions", async () => {
  resetProgramPushSession();
  configured = true;
  usePhone("iPhone", true);
  state.currentUser = { id: "ios-installed" };
  await offerPhoneOnboarding();
  assert.equal(invite().querySelector("button").textContent, "Enable notifications");
  assert.doesNotMatch(invite().textContent, /Home screen/);
  resetProgramPushSession();
});

test("Home reminder repeats after seven days per account and stops in installed mode", async () => {
  resetProgramPushSession();
  configured = true;
  usePhone("Android SamsungBrowser Chrome");
  const account = "samsung-reminder";
  const key = "optimove:phone-install-reminder:" + account;
  state.currentUser = { id: account };
  const home = document.createElement("section");
  document.body.append(home);
  await renderHomeInstallReminder(home);
  assert.ok(home.querySelector(".install-home-reminder"));
  home.querySelector(".text-action").click();
  assert.equal(home.querySelector(".install-home-reminder"), null);
  await renderHomeInstallReminder(home);
  assert.equal(home.querySelector(".install-home-reminder"), null);
  resetProgramPushSession();
  await renderHomeInstallReminder(home);
  assert.equal(home.querySelector(".install-home-reminder"), null);
  window.localStorage.setItem(key, String(Date.now() - 7 * 24 * 60 * 60 * 1000));
  await renderHomeInstallReminder(home);
  assert.ok(home.querySelector(".install-home-reminder"));
  resetProgramPushSession();
  usePhone("Android SamsungBrowser Chrome", true);
  window.localStorage.removeItem(key);
  await renderHomeInstallReminder(home);
  assert.equal(home.querySelector(".install-home-reminder"), null);
  resetProgramPushSession();
  home.remove();
});

test("permanent Account guide has an exclusive selector and accessible steps for each browser", async () => {
  const { renderAccountGuidesHtml } = await import("../phone-install-guide.js");
  const guide = document.createElement("div");
  guide.innerHTML = renderAccountGuidesHtml();
  const browsers = [...guide.querySelectorAll('details[name="optimove-install-browser"]')];
  assert.equal(browsers.length, 3);
  assert.deepEqual(browsers.map((item) => item.querySelectorAll(".phone-install-illustration[aria-hidden=true]").length), [4, 4, 3]);
  assert.match(browsers[0].textContent, /Share.*page menu, tap Share.*Add to Home Screen.*Open as Web App.*Tap Add/s);
  assert.equal(browsers[0].querySelector(".phone-install-share-target").textContent.trim(), "↑ Share");
  assert.match(browsers[0].querySelector("a").href, /^https:\/\/support[.]apple[.]com\//);
  assert.match(browsers[1].textContent, /Install and create shortcut.*Install page as app/s);
  assert.match(browsers[2].textContent, /bottom toolbar.*Add page to.*Home screen/s);
});

test("unsupported Android browsers do not open the automatic push invitation", async () => {
  resetProgramPushSession();
  configured = true;
  usePhone("Android Firefox");
  state.currentUser = { id: "android-firefox" };
  await offerPhoneOnboarding();
  assert.equal(invite(), null);
});

test("Install OptiMove is available after Skip, and is hidden in installed mode", async () => {
  resetProgramPushSession();
  usePhone("iPhone Safari");
  state.currentUser = { id: "manual-install" };
  window.localStorage.setItem("optimove:phone-install-guide:manual-install", "1");
  const button = document.querySelector("#installAppToggle");
  renderNotifications();
  assert.equal(button.hidden, false);
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  const startPrompts = prompts;
  await handleNotificationAction({ dataset: { action: "install-app" } });
  const dialog = document.querySelector("dialog[open]");
  assert.ok(dialog.querySelector(".phone-install-steps--safari"));
  assert.equal(prompts, startPrompts);
  dialog.querySelector("button").click();
  assert.equal(document.querySelector("dialog"), null);
  assert.equal(document.activeElement, button);
  usePhone("iPhone Safari", true);
  renderNotifications();
  assert.equal(button.hidden, true);
  await handleNotificationAction({ dataset: { action: "install-app" } });
  assert.equal(document.querySelector("dialog"), null);
});

test("Windows push reoffers at three days and No, thanks persists on this device", async () => {
  resetProgramPushSession();
  usePhone("Windows Chrome");
  state.currentUser = { id: "windows-push-reminder" };
  const key = "optimove:program-push-reminder:windows-push-reminder";
  const start = Date.UTC(2026, 11, 1, 9);
  const actualNow = Date.now;
  try {
    Date.now = () => start;
    await offerPhoneOnboarding();
    assert.ok(invite());
    [...invite().querySelectorAll("button")].find((button) => button.textContent === "Not now").click();
    assert.equal(window.localStorage.getItem(key), String(start));
    resetProgramPushSession();
    Date.now = () => start + 3 * 86_400_000 - 1;
    await offerPhoneOnboarding();
    assert.equal(invite(), null);
    Date.now = () => start + 3 * 86_400_000;
    await offerPhoneOnboarding();
    assert.ok(invite());
    [...invite().querySelectorAll("button")].find((button) => button.textContent === "No, thanks").click();
    assert.equal(window.localStorage.getItem(key), "never");
    resetProgramPushSession();
    Date.now = () => start + 30 * 86_400_000;
    await offerPhoneOnboarding();
    assert.equal(invite(), null);
  } finally {
    Date.now = actualNow;
    resetProgramPushSession();
  }
});

test("already-enabled and browser-denied push suppress the invitation", async () => {
  resetProgramPushSession();
  usePhone("Windows Chrome");
  state.currentUser = { id: "windows-push-enabled" };
  activePushRegistration = { pushManager: { getSubscription: async () => ({}) } };
  await offerPhoneOnboarding();
  assert.equal(invite(), null);
  activePushRegistration = undefined;
  resetProgramPushSession();
  state.currentUser = { id: "windows-push-denied" };
  Notification.permission = "denied";
  await offerPhoneOnboarding();
  assert.equal(invite(), null);
  Notification.permission = "default";
});

test("the install button invokes the browser install prompt only on click", async () => {
  usePhone("Desktop Chrome");
  state.currentUser = { id: "native-install" };
  const button = document.querySelector("#installAppToggle");
  let installPrompts = 0;
  const event = new window.Event("beforeinstallprompt", { cancelable: true });
  event.prompt = async () => { installPrompts++; };
  window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(button.hidden, false);
  assert.equal(installPrompts, 0);
  await handleNotificationAction({ dataset: { action: "install-app" } });
  assert.equal(installPrompts, 1);
  window.dispatchEvent(new window.Event("appinstalled"));
  assert.equal(button.hidden, true);
});
