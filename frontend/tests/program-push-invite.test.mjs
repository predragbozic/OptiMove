import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><body></body>", { url: "https://example.test/" });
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
Object.defineProperty(navigator, "serviceWorker", { value: { getRegistration: async () => undefined } });
let configured = true;
globalThis.fetch = async (path) => {
  assert.equal(path, "/api/notifications/program-push");
  return { ok: true, json: async () => ({ publicKey: configured ? "configured" : null, enabled: false }) };
};
const { offerProgramPushOnFirstSignIn, resetProgramPushSession } = await import("../notifications.js");
const { state } = await import("../state.js");
const invite = () => document.querySelector(".program-push-invite");

test("the first offer asks permission only on Enable and skips permanently on this browser", async () => {
  state.currentUser = { id: "first" };
  await offerProgramPushOnFirstSignIn();
  assert.ok(invite());
  assert.equal(prompts, 0);
  assert.equal(window.localStorage.getItem("optimove:program-push-invite:first"), null);
  resetProgramPushSession();
  assert.equal(invite(), null);
  await offerProgramPushOnFirstSignIn();
  assert.ok(invite());
  await offerProgramPushOnFirstSignIn();
  assert.equal(document.querySelectorAll(".program-push-invite").length, 1);
  invite().querySelector("button").click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(prompts, 1);
  assert.match(invite().querySelector('[role="status"]').textContent, /could not be enabled/);
  [...invite().querySelectorAll("button")].find((button) => button.textContent === "Skip").click();
  assert.equal(invite(), null);
  await offerProgramPushOnFirstSignIn();
  assert.equal(invite(), null);
  assert.equal(window.localStorage.getItem("optimove:program-push-invite:first"), "1");
});

test("a different account can see an offer after the server enables push", async () => {
  configured = false;
  state.currentUser = { id: "second" };
  await offerProgramPushOnFirstSignIn();
  assert.equal(invite(), null);
  assert.equal(window.localStorage.getItem("optimove:program-push-invite:second"), null);
  configured = true;
  await offerProgramPushOnFirstSignIn();
  assert.ok(invite());
  assert.equal(prompts, 1);
  [...invite().querySelectorAll("button")].find((button) => button.textContent === "Skip").click();
});

test("a late permission response after logout cannot enroll the next account", async () => {
  let resolvePermission;
  Notification.requestPermission = () => new Promise((resolve) => { resolvePermission = resolve; });
  let registrations = 0;
  navigator.serviceWorker.register = async () => { registrations++; };
  state.currentUser = { id: "old-session" };
  await offerProgramPushOnFirstSignIn();
  invite().querySelector("button").click();
  assert.equal(typeof resolvePermission, "function");
  resetProgramPushSession();
  assert.equal(invite(), null);
  state.currentUser = { id: "new-session" };
  await offerProgramPushOnFirstSignIn();
  resolvePermission("granted");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(registrations, 0);
  assert.equal(document.querySelectorAll(".program-push-invite").length, 1);
  resetProgramPushSession();
});

test("iPhone installation guide appears once even when push is unavailable", async () => {
  resetProgramPushSession();
  configured = false;
  state.currentUser = { id: "iphone-guide" };
  Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
  await offerProgramPushOnFirstSignIn();
  assert.match(invite().textContent, /Safari.*Add to Home Screen/);
  assert.equal(invite().querySelector("button").textContent, "Got it");
  resetProgramPushSession();
  await offerProgramPushOnFirstSignIn();
  assert.ok(invite());
  invite().querySelector("button").click();
  resetProgramPushSession();
  await offerProgramPushOnFirstSignIn();
  assert.equal(invite(), null);
});
