import test from "node:test";
import assert from "node:assert/strict";
import { observeImportReviews } from "../gpexe-visibility.js";

const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const doc = new EventTarget(), win = new EventTarget(), calls = [];
  const candidate = { id: "x", status: "pending", previewHash: "h", preview: {
    athletes: [{ athleteId: "a", gpexeAthleteId: "1" }], session: { activityTypeKey: "training_session" },
  } };
  const user = { id: "A", activeWorkspace: { type: "club", scopeId: "a" } };
  const detail = { id: "x", candidate, playerTypes: { eligibleIds: ["a"] }, subset: { status: "ready", playerTypes: {} },
    playerChoices: new Map([["a", { athleteId: "a", activityTypeKey: "other" }]]) };
  const status = { viewer: { canApprove: true } };
  const gx = { detail, teamId: "T", generation: 1, status, sessionTypes: { types: [{ key: "other", active: true }] } };
  const f = { doc, win, gx, calls, me: { user }, fresh: { candidate, playerTypes: { eligibleIds: ["a"], suggestions: [] } }, status };
  const state = { activeTab: "training-load", currentUser: user, trainingLoad: { section: "imports", gpexe: gx } };
  observeImportReviews({ state, doc, win, render() { f.visible = !gx.reviewLocked; }, api(path, opts) {
    calls.push([path, opts?.method || "GET"]);
    return path.endsWith("/me") ? f.me : path.endsWith("/status") ? f.status : f.fresh;
  } });
  f.visit = hidden => { doc.hidden = hidden; doc.dispatchEvent(new Event("visibilitychange")); };
  return f;
}

test("A review stays private until the same user, workspace and permissions are verified", async () => {
  for (const mode of ["other", "scope", "401", "offline", "rights", "role", "ok"]) {
    const f = fixture(), fresh = f.me;
    f.visit(true);
    assert.equal(f.visible, false);
    assert.equal(f.gx.detail.subset, null);
    const pending = Promise.withResolvers();
    f.me = pending.promise;
    f.visit(false);
    await flush();
    assert.equal(f.visible, false);
    assert.equal(f.calls.length, 1);
    if (mode === "rights") delete f.fresh.playerTypes;
    if (mode === "role") f.status = { viewer: { canApprove: false } };
    if (mode === "401" || mode === "offline") pending.reject(Object.assign(new Error(), { status: mode === "401" ? 401 : 0 }));
    else pending.resolve(mode === "other" ? { user: { ...fresh.user, id: "B" } }
      : mode === "scope" ? { user: { id: "A", activeWorkspace: { type: "team", scopeId: "a" } } } : fresh);
    await flush();
    assert.equal(f.visible, mode === "ok", mode);
    assert.ok(f.calls.every(([, method]) => method === "GET"));
    if (mode === "ok") {
      assert.equal(f.gx.detail.playerChoices.size, 1);
      assert.equal(f.gx.detail.playerTypes, f.fresh.playerTypes);
    }
    if (["401", "offline", "other", "scope"].includes(mode)) assert.equal(f.calls.length, 1);
  }
});

test("Late cached reads never unlock a different return", async () => {
  const f = fixture(), late = Promise.withResolvers(), old = f.me;
  f.me = late.promise;
  f.win.dispatchEvent(new Event("pagehide"));
  f.win.dispatchEvent(new Event("pageshow"));
  await flush();
  f.me = { user: { ...old.user, id: "B" } };
  f.visit(true);
  f.visit(false);
  await flush();
  late.resolve(old);
  await flush();
  assert.equal(f.visible, false);
  assert.equal(f.calls.length, 2);
});
