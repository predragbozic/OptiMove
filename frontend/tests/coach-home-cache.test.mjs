import { after, test } from "node:test";
import assert from "node:assert/strict";

// perf/home-specific-programs-cache: loadCoachHome() (coach-home-data.js) is
// Home's loader - state.activeTab === "coach-home". GET /api/athletes/today
// is filtered per-viewer/workspace only (athleteListAccessFilter in
// backend/src/access.js); the backend always computes "today" from its own
// clock, so no date/athlete/filter parameter of any kind reaches it -
// account+workspace is therefore the complete context key, same shape as
// Coaches (coach-profile-actions.js). These tests exercise the same cache
// mechanics view-cache.test.mjs already covers generically, applied to this
// specific loader/context-key/invalidation shape.

const { loadCoachHome, coachHomeContextKey, invalidateCoachHomeCache } = await import("../coach-home-data.js");
const { state } = await import("../state.js");
const { clearAllViewCache, getCacheEntry, hasCachedData, VIEW_CACHE_FRESHNESS_MS } = await import("../view-cache.js");

const originalFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = originalFetch;
});

function resetState(user = { id: "u1", activeWorkspace: { type: "private_coach", scopeId: null } }) {
  clearAllViewCache();
  state.currentUser = user;
}

function handlers() {
  const loadingCalls = [];
  const renderCalls = [];
  return {
    setLoading: (text) => loadingCalls.push(text),
    renderCoachHome: (payload) => renderCalls.push(payload),
    loadingCalls,
    renderCalls,
  };
}

function todayPayload(rows) {
  return { rows };
}

function mockFetchOnce(rows) {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => todayPayload(rows) };
  };
  return () => calls;
}

test("coachHomeContextKey includes the account+workspace parts, never a filter", () => {
  state.currentUser = { id: "u1", activeWorkspace: { type: "club", scopeId: "club-9" } };
  assert.equal(coachHomeContextKey(), "u1|club|club-9");
  state.currentUser = { id: "u1", activeWorkspace: { type: "private_coach", scopeId: null } };
  assert.equal(coachHomeContextKey(), "u1|private_coach|");
});

test("1. a genuine first entry shows loading and fetches exactly once", async () => {
  resetState();
  const callCount = mockFetchOnce([{ athleteId: "a1", hasTrainingToday: true }]);
  const h = handlers();
  await loadCoachHome(h);
  assert.equal(callCount(), 1);
  assert.equal(h.loadingCalls.length, 1);
  assert.equal(h.renderCalls.length, 1);
  assert.equal(h.renderCalls[0].rows.length, 1);
  assert.equal(h.renderCalls[0].error, "");
});

test("2. a repeat entry with fresh cached data makes no request and shows no loading screen", async () => {
  resetState();
  const callCount = mockFetchOnce([{ athleteId: "a1" }]);
  await loadCoachHome(handlers());
  assert.equal(callCount(), 1);

  const h2 = handlers();
  await loadCoachHome(h2);
  assert.equal(callCount(), 1, "a second entry with fresh cached data must not trigger another fetch");
  assert.equal(h2.loadingCalls.length, 0, "a cached re-entry must never show the blank loading screen again");
  assert.equal(h2.renderCalls.length, 1, "the cached data must still be rendered immediately");
});

test("3. once stale, re-entry renders the cached data first, then refreshes in the background with no blank loading screen", async () => {
  resetState();
  mockFetchOnce([{ athleteId: "a1", athlete: "stale" }]);
  await loadCoachHome(handlers());
  const entry = getCacheEntry("coach-home", coachHomeContextKey());
  assert.ok(entry, "the coach-home cache entry must exist under the expected context key");
  entry.loadedAt = Date.now() - (VIEW_CACHE_FRESHNESS_MS + 5000);

  mockFetchOnce([{ athleteId: "a1", athlete: "fresh" }]);
  const h = handlers();
  await loadCoachHome(h);
  assert.equal(h.loadingCalls.length, 0, "a stale-but-present cache must render instantly, never the blank loading screen again");
  assert.equal(h.renderCalls.length, 2, "the stale data renders first, then the refreshed result");
  assert.equal(h.renderCalls[0].rows[0].athlete, "stale");
  assert.equal(h.renderCalls[1].rows[0].athlete, "fresh");
});

test("4. { forceRefresh: true } (invalidateCoachHomeCache's paired reload, used after a mutation) always bypasses the cache", async () => {
  resetState();
  mockFetchOnce([{ athleteId: "a1", athlete: "before-mutation" }]);
  await loadCoachHome(handlers());

  mockFetchOnce([{ athleteId: "a1", athlete: "after-mutation" }]);
  const h = handlers();
  await loadCoachHome({ ...h, forceRefresh: true });
  assert.equal(h.renderCalls.at(-1).rows[0].athlete, "after-mutation", "a forced refresh must never be satisfied from the pre-mutation cache");
});

test("5. invalidateCoachHomeCache clears the cached entry - the next entry fetches again, fresh or not", async () => {
  resetState();
  mockFetchOnce([{ athleteId: "a1" }]);
  await loadCoachHome(handlers());
  assert.ok(hasCachedData(getCacheEntry("coach-home", coachHomeContextKey())));

  invalidateCoachHomeCache();
  assert.equal(hasCachedData(getCacheEntry("coach-home", coachHomeContextKey())), false);

  const callCount = mockFetchOnce([{ athleteId: "a1", athlete: "post-invalidate" }]);
  const h = handlers();
  await loadCoachHome(h);
  assert.equal(callCount(), 1, "an invalidated (still fresh-by-TTL, if it hadn't been cleared) entry must not silently be reused");
  assert.equal(h.renderCalls[0].rows[0].athlete, "post-invalidate");
});

test("6. two fast entries dedupe into a single real request", async () => {
  resetState();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Promise((resolve) => setTimeout(() => resolve({ ok: true, status: 200, json: async () => todayPayload([{ athleteId: "a1" }]) }), 5));
  };
  await Promise.all([loadCoachHome(handlers()), loadCoachHome(handlers())]);
  assert.equal(calls, 1, "two concurrent entries into the same context must issue only one real fetch");
});

test("7. switching workspace mid-flight: a late response for the OLD workspace must never overwrite the NEW workspace's render", async () => {
  resetState({ id: "u1", activeWorkspace: { type: "club", scopeId: "club-A" } });
  let resolveOld;
  const oldFetchPromise = new Promise((resolve) => { resolveOld = resolve; });
  globalThis.fetch = async () => oldFetchPromise.then((rows) => ({ ok: true, status: 200, json: async () => todayPayload(rows) }));
  const hOld = handlers();
  const pending = loadCoachHome(hOld);

  state.currentUser = { id: "u1", activeWorkspace: { type: "club", scopeId: "club-B" } };
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => todayPayload([{ athleteId: "b1", athlete: "club-B-athlete" }]) });
  const hNew = handlers();
  await loadCoachHome(hNew);
  assert.equal(hNew.renderCalls.at(-1).rows[0].athlete, "club-B-athlete");

  resolveOld([{ athleteId: "a1", athlete: "stale-club-A-athlete" }]);
  await pending;
  assert.equal(hNew.renderCalls.at(-1).rows[0].athlete, "club-B-athlete", "the late club-A response must never overwrite club-B's already-rendered result");
});

test("8. a failed background refresh keeps the last-known-good Home data on screen, never blanks it", async () => {
  resetState();
  mockFetchOnce([{ athleteId: "a1", athlete: "good" }]);
  await loadCoachHome(handlers());
  const entry = getCacheEntry("coach-home", coachHomeContextKey());
  entry.loadedAt = Date.now() - (VIEW_CACHE_FRESHNESS_MS + 5000);

  globalThis.fetch = async () => { throw new Error("network down"); };
  const h = handlers();
  await loadCoachHome(h);
  assert.equal(h.loadingCalls.length, 0, "a background refresh failure must never show the loading screen over good data");
  assert.equal(h.renderCalls.length, 1, "only the still-good cached data was rendered - the failed refresh never got to render an error state");
  assert.equal(h.renderCalls[0].rows[0].athlete, "good");
  assert.equal(h.renderCalls[0].error, "");
});

test("9. a failed FIRST load surfaces the existing error display via renderCoachHome, with the loading screen replaced (never stuck)", async () => {
  resetState();
  globalThis.fetch = async () => { throw new Error("network down"); };
  const h = handlers();
  await loadCoachHome(h);
  assert.equal(h.loadingCalls.length, 1, "the loading screen is shown first, same as before caching");
  assert.equal(h.renderCalls.length, 1, "a first-load failure must surface via the existing render path, not an uncaught rejection");
  assert.equal(h.renderCalls[0].rows.length, 0);
  assert.equal(h.renderCalls[0].error, "network down");
});

test("10. logout/login (clearAllViewCache) fully clears the Home cache", async () => {
  resetState();
  mockFetchOnce([{ athleteId: "a1" }]);
  await loadCoachHome(handlers());
  assert.ok(hasCachedData(getCacheEntry("coach-home", coachHomeContextKey())));

  clearAllViewCache();
  assert.equal(hasCachedData(getCacheEntry("coach-home", coachHomeContextKey())), false);
});

// Home's error state offers "Try again" (coach-home.js renderErrorStateHtml),
// which app.js answers with loadCoachHome({ forceRefresh: true }). The part
// that matters lives here, on the data layer: after a REJECTED first fetch the
// next call must send a new request and render its rows - it depends on the
// cache clearing the rejected pending promise (view-cache.js setCacheError /
// clearPendingRequest), which no earlier test exercises past the failure.
test("11. after a failed FIRST load, loadCoachHome({ forceRefresh: true }) issues a NEW request and renders the rows", async () => {
  resetState();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new Error("network down");
    return { ok: true, status: 200, json: async () => todayPayload([{ athleteId: "a1", athlete: "after-retry" }]) };
  };
  const first = handlers();
  await loadCoachHome(first);
  assert.equal(first.renderCalls[0].error, "network down");

  const retry = handlers();
  await loadCoachHome({ ...retry, forceRefresh: true });
  assert.equal(calls, 2, "Try again must send a new request, never reuse the rejected one");
  assert.equal(retry.loadingCalls.length, 1, "nothing was cached, so the loading screen shows once more");
  assert.equal(retry.renderCalls.at(-1).error, "");
  assert.equal(retry.renderCalls.at(-1).rows[0].athlete, "after-retry");
});
test("view Home reuses only the authorized Calendar and public library reads", async () => {
  const { loadCoachHomeExtras, resetCoachHomeForWorkspaceChange } = await import("../coach-home-data.js");

  const { localDateIso } = await import("../utils.js");
  const today = localDateIso();
  const day = { date: today, items: [
    { kind: "planned", athleteIds: ["eligible", "out-of-roster"] },
    { kind: "event", eventKind: "training", athleteIds: ["eligible"], cancelled: true },
    { kind: "event", eventKind: "meeting", athleteIds: ["eligible"] },
  ] };
  const calls = [];
  const athlete = { athlete_uuid: "eligible", athlete_id: "17", athlete: "Ana Test" };
  state.athletes = [athlete];
  state.templateAllowedScopes = ["my_programs", "optimove", "marketplace"];
  globalThis.fetch = async (url) => {
    const parsed = new URL(url, "http://example.test");
    calls.push(parsed);
    const data = parsed.pathname === "/api/calendar"
      ? { days: [day] }
      : { templates: [{ plan_id: "public-program", plan_name: "Public program" }] };
    return { ok: true, status: 200, json: async () => data };
  };
  for (const type of ["club_view", "team_view"]) {
    const user = { id: "reader", permissions: ["calendar.view", "athletes.view", "programs.view"], activeWorkspace: { type, scopeId: "scope" } };
    resetState(user);
    resetCoachHomeForWorkspaceChange();
    state.coachHome.viewReadOnly = true;
    calls.length = 0;
    await loadCoachHomeExtras();
    assert.deepEqual(calls.map((call) => call.pathname).sort(), ["/api/calendar", "/api/calendar", "/api/templates", "/api/templates"]);
    assert.deepEqual(calls.filter((call) => call.pathname === "/api/templates").map((call) => call.searchParams.get("scope")), ["optimove", "marketplace"]);
    assert.equal(state.coachHome.day.rows.length, 1);
    assert.equal(state.coachHome.day.rows[0].sessionCount, 1);
    assert.equal(state.coachHome.days.counts[today], 1);
    assert.equal(state.coachHome.programs.items.length, 1);

  }

  resetState({ id: "limited", permissions: ["athletes.view"], activeWorkspace: { type: "club_view", scopeId: "scope" } });
  resetCoachHomeForWorkspaceChange();
  calls.length = 0;
  await loadCoachHomeExtras();
  assert.equal(calls.length, 0);
});
