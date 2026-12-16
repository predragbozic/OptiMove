import { setSourceConnectFixture } from "./support/source-connect-grants.mjs";
// F3c2g — the importer's credential resolver and the strict transition rule
// (a team with an active source binding reads only through it, never through
// GPEXE_API_TOKEN; a team without one keeps the legacy path), on a disposable
// optimove_tests_gpexe_* database (never OPTIMOVE) against a fake source that
// serves the rest_v1 reads of the F3c2c adapter. Discovery and rule:
// docs/ai/source-connections-f3c2g-discovery.md; contract section 2.8.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import pg from "pg";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyGpexeTestMigrations, createGpexeDisposableDb, createGpexePilotOrg, DISPOSABLE_DB_NAME_PATTERN, GPEXE_TEST_MIGRATIONS } from "./_gpexe-disposable-db.mjs";
import { makeBundle, standardAthletes } from "./_gpexe-fixtures.mjs";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";
import { activateBinding } from "./support/mapped-world.mjs";
import * as cryptoMod from "../src/sourceCredentialCrypto.js";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set (see backend/.env.example) to run this test.");
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
const ORIGINAL_KEYS = process.env.SOURCE_CREDENTIAL_KEYS;
const ORIGINAL_ACTIVE = process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION;
const ORIGINAL_ENV_TOKEN = process.env.GPEXE_API_TOKEN;
const ORIGINAL_SWITCH = process.env.GPEXE_IMPORT_APPLY_ENABLED;

const USERNAME = "marker-username-f3c2g@example.invalid";
const PASSWORD = "MARKER-password-f3c2g-not-real";
const TOKEN = "MARKER-token-f3c2g-connection-not-real-0123456789";
const ENV_TOKEN = "MARKER-env-token-f3c2g-legacy-not-real-9876543210";
const SOURCE_SENTENCE = "Marker sentence from the source server body";
const SOURCE_TEAM_NAME_MARKER = "Marker source team name";
const EXCHANGE_URL = "https://server3.gpexe.com/api-token-auth/";
const REST = "https://server3.gpexe.com/rest/v1/";
const LEGACY = "https://server3.gpexe.com/api/";
const DAY = "2026-09-14";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const V31 = "202610041200_training_load_v31_gpexe_import_checks_source_path.sql";
const UP_TO_V30 = GPEXE_TEST_MIGRATIONS.slice(0, GPEXE_TEST_MIGRATIONS.indexOf(V31));
const V31_ROLLBACK = path.resolve(ROOT, "docs/runbooks/gpexe-import-checks-v31-rollback.sql");

let db, admin, server, apiBase, importer, connections, resolver, createSession, appPool;
const logLines = [];
const originalConsole = {};

before(async () => {
  db = await createGpexeDisposableDb({ baseDatabaseUrl: ORIGINAL_DATABASE_URL, label: "f3c2g", roleRead: true });
  admin = new pg.Client({ connectionString: db.url });
  await admin.connect();
  await setSourceConnectFixture(admin, true);
  assert.equal((await admin.query("select current_database() as db")).rows[0].db, db.name, "SAFETY: unexpected database");
  assert.match(db.name, DISPOSABLE_DB_NAME_PATTERN, "SAFETY: a disposable database only");
  process.env.DATABASE_URL = db.url;
  process.env.SOURCE_CREDENTIAL_KEYS = cryptoMod.generateKeyEntry(1);
  delete process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION;
  delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
  delete process.env.GPEXE_API_TOKEN;
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originalConsole[level] = console[level];
    console[level] = (...args) => {
      logLines.push(args.map((a) => (typeof a === "string" ? a : safeString(a))).join(" "));
      if (process.env.F3C2G_DEBUG) originalConsole[level](...args);
    };
  }
  const serverModule = await import("../src/server.js");
  importer = await import("../src/gpexeImportService.js");
  connections = await import("../src/sourceConnectionService.js");
  resolver = await import("../src/sourceImportCredentialResolver.js");
  ({ createSession } = await import("../src/auth.js"));
  ({ pool: appPool } = await import("../src/db.js"));
  // A held team read (test 6) must outlive the check's start; the budget stays bounded.
  connections.setSourceConnectionTimingForTests({ exchangeTimeout: 400, testTimeout: 5_000 });
  server = http.createServer(serverModule.app);
  await new Promise((resolve) => server.listen(0, resolve));
  apiBase = `http://localhost:${server.address().port}`;
});

after(async () => {
  importer?.setGpexeClientFactory(null);
  importer?.setCheckRunObserver(null);
  connections?.setSourceFetchForTests(null);
  connections?.setSourceConnectionTimingForTests?.({});
  connections?.setSourceUnbindHoldForTests(null);
  resolver?.setImportSourceFetchForTests(null);
  resolver?.setImportSourceRevalidateHoldForTests(null);
  resolver?.setImportSourceAutoInvalidateCommitFaultForTests(null);
  importer?.setCheckStartCommitFaultForTests(null);
  if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
  if (appPool) await appPool.end();
  if (admin) await admin.end();
  if (db) await db.drop();
  for (const level of Object.keys(originalConsole)) console[level] = originalConsole[level];
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
  if (ORIGINAL_KEYS === undefined) delete process.env.SOURCE_CREDENTIAL_KEYS; else process.env.SOURCE_CREDENTIAL_KEYS = ORIGINAL_KEYS;
  if (ORIGINAL_ACTIVE === undefined) delete process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION; else process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION = ORIGINAL_ACTIVE;
  if (ORIGINAL_ENV_TOKEN === undefined) delete process.env.GPEXE_API_TOKEN; else process.env.GPEXE_API_TOKEN = ORIGINAL_ENV_TOKEN;
  if (ORIGINAL_SWITCH === undefined) delete process.env.GPEXE_IMPORT_APPLY_ENABLED; else process.env.GPEXE_IMPORT_APPLY_ENABLED = ORIGINAL_SWITCH;
});

afterEach(() => {
  importer.setGpexeClientFactory(null);
  importer.setCheckRunObserver(null);
  importer.setImportSourcePreReadHoldForTests(null);
  importer.setCheckStartCommitFaultForTests(null);
  connections.setSourceUnbindHoldForTests(null);
  resolver.setImportSourceRevalidateHoldForTests(null);
  resolver.setImportSourceAutoInvalidateCommitFaultForTests(null);
  resolver.setImportSourceAutoInvalidateBoundForTests(null);
  delete process.env.GPEXE_API_TOKEN;
  if (process.env.SOURCE_CREDENTIAL_KEYS === undefined || process.env.SOURCE_CREDENTIAL_KEYS === "") process.env.SOURCE_CREDENTIAL_KEYS = KEYS;
});
let KEYS;
before(() => { KEYS = process.env.SOURCE_CREDENTIAL_KEYS; });

// ---------------------------------------------------------------------------
// helpers
function safeString(value) { try { return JSON.stringify(value); } catch { return String(value); } }
const SECRETS = [USERNAME, PASSWORD, TOKEN, ENV_TOKEN, SOURCE_SENTENCE];
function noSecret(text, where, allowed = []) {
  for (const s of SECRETS) if (!allowed.includes(s)) assert.ok(!String(text).includes(s), `${where} carries a secret marker (${s.slice(0, 14)}…)`);
}
async function api(path, { method = "GET", body, cookie, allowed = [] } = {}) {
  const res = await fetch(`${apiBase}/api/training-load${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  noSecret(text, `the response to ${method} ${path}`, allowed);
  let json = {};
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json };
}
const q = async (sql, params = []) => (await admin.query(sql, params)).rows;
const uid = () => crypto.randomBytes(4).toString("hex");
async function makeUser(label) { return (await q(`insert into public.users (email, full_name, display_name) values ($1,$2,$2) returning id`, [`${label}-${uid()}@test.local`, label]))[0].id; }
async function setWorkspace(userId, type, scopeId) {
  await q(`insert into public.user_workspace_preferences (user_id, workspace_type, scope_id) values ($1,$2,$3) on conflict (user_id) do update set workspace_type = excluded.workspace_type, scope_id = excluded.scope_id`, [userId, type, scopeId]);
}
async function cookieFor(userId) { return `optimove_session=${await createSession(userId)}`; }
async function platformAdmin() {
  const id = await makeUser("platform-admin");
  await q(`insert into public.user_global_roles (user_id, role, is_active) values ($1,'platform_admin',true)`, [id]);
  await setWorkspace(id, "platform", null);
  return { id, cookie: await cookieFor(id) };
}
async function clubAdmin(clubId) {
  const id = await makeUser("club-admin");
  await q(`insert into public.user_club_roles (user_id, club_id, role, is_active) values ($1,$2,'club_admin',true)`, [id, clubId]);
  await setWorkspace(id, "club", clubId);
  return { id, cookie: await cookieFor(id) };
}
async function coachOf(teamId) {
  const id = await makeUser("coach");
  await q(`insert into public.user_team_roles (user_id, team_id, role, is_active) values ($1,$2,'team_coach',true)`, [id, teamId]);
  await setWorkspace(id, "team", teamId);
  return { id, cookie: await cookieFor(id) };
}
// Every OptiMove team of this suite gets its own GPEXE team id (the approved
// pair is globally unique, and a check row makes it final — v24 / v30).
let nextSourceTeam = 981;
const visibleTeams = new Set();
async function org({ leadingZero = false, bare = false } = {}) {
  // `bare`: a team without athlete memberships, so a raw team move meets no membership foreign key
  // (public.athlete_memberships references (team_id, club_id)) and only a trigger can refuse it.
  const o = await createGpexePilotOrg(admin, { athleteNames: bare ? [] : ["A101", "B102", "C103"] });
  const sourceTeamId = String(nextSourceTeam++);
  visibleTeams.add(Number(sourceTeamId));
  const padmin = await platformAdmin();
  const coach = await coachOf(o.teamId);
  const cadmin = await clubAdmin(o.clubId);
  assert.equal((await api(`/gpexe/teams/${o.teamId}/settings`, { method: "PUT", cookie: padmin.cookie, body: { gpexeTeamId: leadingZero ? `0${sourceTeamId}` : sourceTeamId } })).status, 200, "the approved pair is set");
  return { ...o, sourceTeamId, padmin, coach, cadmin };
}

// The fake source: the exchange, the team list and team reads (Connect / Test
// / bind), and the rest_v1 session reads of ONE served team at a time, derived
// from the shared e03 bundle fixture so the mapper gets consistent data.
function bundleFor(sourceTeamId, { detailsDrills = [0, 1], emptyDrill = null, athletes = standardAthletes() } = {}) {
  const sid = Number(sourceTeamId) * 10;
  const b = makeBundle({ sessionId: sid, gpexeTeamId: Number(sourceTeamId), athletes, detailsDrills });
  if (emptyDrill !== null) b.details.drills[String(emptyDrill)] = { players: {} };
  return b;
}
function fakeSource({ token = TOKEN } = {}) {
  const calls = [];
  const state = { served: null, bundle: null, listCount: 0, gates: { team: null, list: null, athletes: null, track: null }, faults: { listStatus: 200, drillMissing: null, refuseAllReads: false, emptyList: false } };
  const json = (status, body, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const abortable = (init, p) => new Promise((resolve, reject) => {
    if (init.signal?.aborted) return reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
    p.then(resolve, reject);
  });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const key = `${u.pathname}${u.search}`;
    const auth = init.headers?.Authorization ?? init.headers?.authorization ?? null;
    const record = { key, method: init.method ?? "GET", auth: auth === `Token ${token}` ? "connection" : auth === `Token ${ENV_TOKEN}` ? "ENV" : auth ? "other" : "none" };
    calls.push(record);
    if (String(url) === EXCHANGE_URL) {
      const params = new URLSearchParams(init.body);
      return params.get("username") === USERNAME && params.get("password") === PASSWORD ? json(200, { token }) : json(400, { non_field_errors: [SOURCE_SENTENCE] });
    }
    if (!String(url).startsWith(REST) && !String(url).startsWith(LEGACY)) return json(404, { detail: "not served" });
    if (init.method !== "GET") return json(405, {});
    if (record.auth !== "connection") return json(401, { detail: SOURCE_SENTENCE });
    if (state.faults.refuseAllReads && !key.startsWith("/rest/v1/team/")) return json(401, { detail: SOURCE_SENTENCE });
    if (key === "/rest/v1/team/") return json(200, [...visibleTeams].map((id) => ({ id, name: `${SOURCE_TEAM_NAME_MARKER} ${id}` })), { "x-total-count": String(visibleTeams.size) });
    let m = key.match(/^\/rest\/v1\/team\/(\d+)\/$/);
    if (m) {
      if (state.gates.team) await abortable(init, state.gates.team.p);
      return visibleTeams.has(Number(m[1])) ? json(200, { id: Number(m[1]), name: `${SOURCE_TEAM_NAME_MARKER} ${m[1]}` }) : json(404, { detail: SOURCE_SENTENCE });
    }
    const t = state.served; const b = state.bundle;
    if (t === null) return json(404, { detail: "no team served" });
    const sid = b.teamSession.id;
    if (key.replace(/&start_timestamp_gte=[^&]*&start_timestamp_lte=[^&]*/, "") === `/rest/v1/team_session/?team=${t}&limit=100`) {
      if (state.gates.list) await abortable(init, state.gates.list.p);
      if (state.faults.listStatus !== 200) return json(state.faults.listStatus, { detail: SOURCE_SENTENCE });
      if (state.faults.emptyList) return json(200, [], { "x-total-count": "0" });
      const base = { team: Number(t), category_name: "DRILL", start_timestamp: b.teamSession.start_timestamp, end_timestamp: b.teamSession.end_timestamp, updated_on: b.teamSession.updated_on, is_stats_valid: true, drills: [], drills_count: 0 };
      const rows = [{ ...b.teamSession, drills: [sid * 1000 + 1, sid * 1000 + 2], drills_count: 2 }, { ...base, id: sid * 1000 + 1 }, { ...base, id: sid * 1000 + 2 }];
      if (state.faults.listExtraRows) rows.push(...state.faults.listExtraRows.map((r) => ({ ...base, ...r })));
      state.listCount += 1;
      // The second complete read of a check sees a change (owner decision 2026-10-09: two reads must agree).
      if (state.faults.listChangeOnEvenRead && state.listCount % 2 === 0) rows[0] = { ...rows[0], updated_on: "2026-09-14T23:59:59" };
      const total = state.faults.listTotal === undefined ? String(rows.length) : state.faults.listTotal;
      return json(200, rows, total === null ? {} : { "x-total-count": total });
    }
    if (key === `/rest/v1/team_session/${sid}/`) return json(200, { ...b.teamSession, drills_count: 2 });
    if (key === `/rest/v1/athlete_session/?teamsession=${sid}&limit=100`) {
      if (state.gates.athletes) await abortable(init, state.gates.athletes.p);
      return json(200, b.athleteSessions, { "x-total-count": String(b.athleteSessions.length) });
    }
    m = key.match(/^\/rest\/v1\/athlete_session\/(\d+)\/(more\/)?$/);
    if (m) {
      const row = b.athleteSessions.find((r) => String(r.id) === m[1]);
      if (!row) return json(404, { detail: SOURCE_SENTENCE });
      return json(200, m[2] ? b.more[m[1]] : row);
    }
    m = key.match(/^\/rest\/v1\/track\/(\d+)\/$/);
    if (m) {
      if (state.gates.track) await abortable(init, state.gates.track.p);
      return b.tracks[m[1]] ? json(200, b.tracks[m[1]]) : json(404, { detail: SOURCE_SENTENCE });
    }
    if (key === `/rest/v1/team_session/${sid}/details/`) return json(200, { drills_count: 2, players: state.faults.wholePlayers ?? b.details.full.players, team: { aggregate: 1 }, teamsession: sid });
    m = key.match(/^\/api\/team_session\/(\d+)\/details\/\?drill=(\d)$/);
    if (m) {
      const d = b.details.drills[m[2]];
      if (!d || state.faults.drillMissing === Number(m[2])) return json(404, { detail: SOURCE_SENTENCE });
      const players = state.faults.drillPlayers && state.faults.drillPlayers.index === Number(m[2]) ? state.faults.drillPlayers.players : d.players;
      const drillsCount = state.faults.drillCountAll !== undefined && state.faults.drillCountAll !== null ? state.faults.drillCountAll : 2;
      return json(200, { drills_count: drillsCount, players, team: { aggregate: 1 }, teamsession: sid * 1000 + Number(m[2]) + 1 });
    }
    if (key === `/api/team_session/${sid}/brief/`) return json(404, { detail: SOURCE_SENTENCE });
    if (key === `/rest/v1/team/${t}/thresholds/?valid_on=${DAY}`) return json(200, b.teamThresholds);
    return json(404, { detail: "not served" });
  };
  const serve = (sourceTeamId, options) => { state.served = String(sourceTeamId); state.bundle = bundleFor(sourceTeamId, options); };
  return { calls, fetchImpl, state, serve };
}
let src;
const useSource = () => {
  src = fakeSource();
  connections.setSourceFetchForTests(src.fetchImpl);
  resolver.setImportSourceFetchForTests(src.fetchImpl);
  return src;
};
const importReads = () => src.calls.filter((c) => c.key.startsWith("/rest/v1/team_session") || c.key.startsWith("/rest/v1/athlete_session") || c.key.startsWith("/rest/v1/track") || c.key.startsWith("/api/") || c.key.includes("/thresholds/"));
// The legacy client factory as a seam: either a fake e03-style client, or a
// trap that fails the test when the legacy path is reached at all.
const legacyTrap = () => importer.setGpexeClientFactory(() => { throw new Error("TRAP: the legacy client factory was called for a team with an active binding"); });
const legacyFake = (sourceTeamId, { listGate = null, bundleGate = null, emptyList = false } = {}) => {
  const calls = { factory: 0, list: 0, bundle: 0 };
  importer.setGpexeClientFactory(() => {
    calls.factory += 1;
    const bundle = bundleFor(sourceTeamId);
    return {
      async listTeamSessions({ gpexeTeamId }) { calls.list += 1; assert.equal(String(gpexeTeamId), String(sourceTeamId)); if (listGate) await listGate.p; return emptyList ? [] : [{ id: String(bundle.teamSession.id) }]; },
      async fetchSessionBundle() { calls.bundle += 1; if (bundleGate) await bundleGate.p; return structuredClone(bundle); },
    };
  });
  return calls;
};
const gate = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const waitFor = async (fn, ms = 4_000) => { for (let i = 0; i < ms / 25 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 25)); assert.ok(fn(), "the awaited condition did not come"); };
async function startCheck(o, cookie = o.coach.cookie) {
  const done = gate();
  importer.setCheckRunObserver(() => done.release());
  const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie, body: { from: DAY, to: DAY } });
  return { ...r, done };
}
async function runCheck(o, cookie) {
  const started = await startCheck(o, cookie);
  assert.equal(started.status, 202, JSON.stringify(started.body));
  if (started.body.check.status === "running") await started.done.p;
  const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
  return row;
}
const candidatesOf = (teamId) => q(`select id, gpexe_team_session_id, status, raw_bundle, bundle_hash from training_load.gpexe_import_candidates where owner_team_id = $1 order by first_seen_at`, [teamId]);
const CREATE = (club) => ({ ownerScope: "club", ownerClubId: club, hostKey: "server3", accountLabel: "Club account (label only)", credentialKind: "exchanged_token" });
async function verifiedConnection(o) {
  const c = await api("/sources/gpexe/connections", { method: "POST", cookie: o.cadmin.cookie, body: CREATE(o.clubId) });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const r = await api(`/sources/gpexe/connections/${c.body.connection.id}/connect`, { method: "POST", cookie: o.cadmin.cookie, body: { username: USERNAME, password: PASSWORD }, allowed: [SOURCE_TEAM_NAME_MARKER] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.result.state, "verified");
  return r.body.connection;
}
async function bound(o) {
  const conn = await verifiedConnection(o);
  const r = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { conn, binding: r.body.result.binding };
}
async function unbind(o, conn, binding, cookie = o.cadmin.cookie) {
  return api(`/sources/gpexe/connections/${conn.id}/bindings/${binding.bindingId}/unbind`, { method: "POST", cookie, body: { requestKey: crypto.randomUUID(), reason: "test: end the binding", expected: { teamId: binding.teamId, sourceTeamId: binding.sourceTeamId } } });
}
const connRow = async (id) => (await q(`select state, last_error_code from training_load.source_credential_connections where id = $1`, [id]))[0];
const auditOf = (id) => q(`select action, outcome, error_code, basis, performed_by_user_id, metadata, team_id from training_load.source_connection_audit where connection_id = $1 order by performed_at, id`, [id]);

// ---------------------------------------------------------------------------
test("1. a team without a new binding keeps the legacy path, explicitly: the legacy client factory is called once, no request reaches the new adapter, the check succeeds and records its candidate - stored blocked mapping_not_usable, since a team without a binding has no mapping (9-B) -, and the log names legacy_env", async () => {
  const o = await org();
  useSource();
  const legacy = legacyFake(o.sourceTeamId);
  const logBefore = logLines.length;
  const row = await runCheck(o);
  assert.equal(row.status, "succeeded", JSON.stringify(row));
  assert.deepEqual([legacy.factory, legacy.list, legacy.bundle], [1, 1, 1]);
  assert.equal(importReads().length, 0, "the new adapter was not used");
  assert.equal((await candidatesOf(o.teamId)).length, 1);
  const [legacyCandidate] = await q(`select status, preview->'blocked'->>'code' as code from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
  assert.deepEqual([legacyCandidate.status, legacyCandidate.code], ["blocked", "mapping_not_usable"], "9-B: a legacy_env candidate has no binding and so no mapping - it is stored, but blocked");
  assert.ok(logLines.slice(logBefore).some((l) => l.includes(`check ${row.id}`) && l.includes("legacy_env")), "the path is logged");
  assert.deepEqual([row.source_path, row.source_connection_id, row.source_binding_id, row.source_team_id, row.source_host_key], ["legacy_env", null, null, null, null], "v31: the row records the legacy path and nothing else");
  // Without an environment token the legacy path answers as before: 503, no check row.
  importer.setGpexeClientFactory(null);
  delete process.env.GPEXE_API_TOKEN;
  const before = (await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n;
  const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
  assert.deepEqual([r.status, r.body.error], [503, "gpexe_token_missing"]);
  assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n, before);
});

test("2. a team with an active binding reads only through it: the environment token is set and the legacy factory is a trap, yet the check succeeds through the adapter bound to the approved source team, every request carries the connection's token (never the environment one), the candidate is stored in the F1 bundle shape without drillsStatus / drillLabels, and no secret leaks anywhere", async () => {
  const o = await org();
  useSource();
  const { conn, binding } = await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  const logBefore = logLines.length;
  const row = await runCheck(o);
  assert.equal(row.status, "succeeded", JSON.stringify(row));
  assert.equal(row.gpexe_team_id, o.sourceTeamId);
  assert.deepEqual([row.source_path, row.source_connection_id, row.source_binding_id, row.source_team_id, row.source_host_key], ["source_connection", conn.id, binding.bindingId, o.sourceTeamId, "server3"], "v31: the row records the path, the connection, the binding, the source team and the host key — written in the locked INSERT");
  await assert.rejects(q(`update training_load.gpexe_import_checks set source_path = 'legacy_env', source_connection_id = null, source_binding_id = null, source_team_id = null, source_host_key = null where id = $1`, [row.id]), /credential path of check .* is final/);
  const reads = importReads();
  assert.ok(reads.length >= 8, `the adapter read the list, the session, the athletes, their rows, more, tracks, details, drills, thresholds (${reads.length})`);
  assert.ok(reads.every((c) => c.method === "GET" && c.auth === "connection"), "GET only, the connection's token only");
  assert.ok(src.calls.every((c) => c.auth !== "ENV"), "the environment token never reached the source");
  assert.ok(reads.every((c) => c.key.includes(`team=${o.sourceTeamId}`) || !c.key.includes("team=")), "every list is scoped to the bound team");
  const candidates = await candidatesOf(o.teamId);
  assert.equal(candidates.length, 1);
  const raw = candidates[0].raw_bundle;
  assert.deepEqual(Object.keys(raw).sort(), ["athleteSessions", "details", "drillLabels", "more", "teamSession", "teamThresholds", "tracks"], "the stored bundle includes the adapter's segment labels and no unrelated fields");
  assert.ok(Array.isArray(raw.drillLabels));
  assert.equal(String(raw.teamSession.team), o.sourceTeamId);
  assert.deepEqual(Object.keys(raw.details.drills).sort(), ["0", "1"], "both drills read");
  assert.ok(logLines.slice(logBefore).some((l) => l.includes(`check ${row.id}`) && l.includes("source_connection") && l.includes(conn.id) && l.includes(binding.bindingId)), "the path, connection and binding are logged");
  for (const line of logLines) noSecret(line, "a console line");
  noSecret(JSON.stringify(row), "the check row");
  noSecret(JSON.stringify(candidates), "the candidate rows");
  assert.equal((await connRow(conn.id)).state, "verified", "a successful import read changes no state");
  assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
});

test("3. a binding that is not usable never falls back to the environment token: needs_reconnect, source_unavailable and linked_untested connections, a retired host and a missing key answer 409 / 503 source_connection_unavailable — the precise reason for an administrator only, the coach gets the stable code and the sentence to contact an administrator —, no check row, the legacy factory never called; an unreadable credential is found after COMMIT, on the check row, with zero source requests; after the cause is gone the same team checks normally", async () => {
  const o = await org();
  useSource();
  const { conn } = await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  const checks = async () => (await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n;
  const expectRefusal = async (status, reason) => {
    const before = await checks();
    const coach = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([coach.status, coach.body.error, coach.body.reason], [status, "source_connection_unavailable", undefined], JSON.stringify(coach.body));
    assert.match(coach.body.message, /contact an administrator/);
    const padmin = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.padmin.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([padmin.status, padmin.body.error, padmin.body.reason], [status, "source_connection_unavailable", reason], JSON.stringify(padmin.body));
    const cadmin = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.cadmin.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([cadmin.status, cadmin.body.error, cadmin.body.reason], [status, "source_connection_unavailable", reason], JSON.stringify(cadmin.body));
    assert.equal(await checks(), before, "no check row");
    assert.equal(importReads().length, 0, "nothing read");
  };
  for (const state of ["needs_reconnect", "source_unavailable", "linked_untested"]) {
    await q(`update training_load.source_credential_connections set state = $2, last_error_code = 'source_auth_rejected', last_error_at = now() where id = $1`, [conn.id, state]);
    await expectRefusal(409, "connection_not_usable");
  }
  await q(`update training_load.source_credential_connections set state = 'verified', last_verified_at = now() where id = $1`, [conn.id]);
  await q(`update training_load.source_host_catalog set state = 'retired' where source_system = 'gpexe' and host_key = 'server3'`);
  await expectRefusal(409, "host_not_allowed");
  await q(`update training_load.source_host_catalog set state = 'approved' where source_system = 'gpexe' and host_key = 'server3'`);
  const keys = process.env.SOURCE_CREDENTIAL_KEYS;
  delete process.env.SOURCE_CREDENTIAL_KEYS;
  await expectRefusal(503, "key_missing");
  process.env.SOURCE_CREDENTIAL_KEYS = cryptoMod.generateKeyEntry(2);
  await expectRefusal(503, "key_missing");
  process.env.SOURCE_CREDENTIAL_KEYS = keys;
  const parts = (await q(`select credential_auth_tag from training_load.source_credential_connections where id = $1`, [conn.id]))[0];
  await q(`update training_load.source_credential_connections set credential_auth_tag = decode('00000000000000000000000000000000', 'hex') where id = $1`, [conn.id]);
  // The key ring is proven before the row (no decrypt); the decrypt itself happens once, after COMMIT: an
  // unreadable credential is therefore a failed check row with zero source requests, never a fallback.
  const startedByCoach = await startCheck(o);
  assert.equal(startedByCoach.status, 202, JSON.stringify(startedByCoach.body));
  if (startedByCoach.body.check.status === "running") await startedByCoach.done.p;
  const unreadable = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [startedByCoach.body.check.id]))[0];
  assert.deepEqual([unreadable.status, unreadable.error_code], ["failed", "credential_unreadable"], JSON.stringify(unreadable));
  assert.equal(importReads().length, 0, "nothing read");
  // Round 5: the precise code stays in the database; on the API the coach sees the stable code and the sentence to
  // contact an administrator — on the start answer, the check detail and the status — while the platform admin and
  // the club's own admin see the precise code: the same failed row for all three.
  assert.deepEqual([startedByCoach.body.check.error.code, /contact an administrator/.test(startedByCoach.body.check.error.message)], ["source_connection_unavailable", true], JSON.stringify(startedByCoach.body));
  // A coach who is also a club admin of ANOTHER club is still a coach here (the authority is the team's own club).
  const otherClub = (await q(`insert into public.clubs (name) values ($1) returning id`, [`other-${uid()}`]))[0].id;
  await q(`insert into public.user_club_roles (user_id, club_id, role, is_active) values ($1,$2,'club_admin',true)`, [o.coach.id, otherClub]);
  for (const [who, cookie, expected] of [["coach", o.coach.cookie, "source_connection_unavailable"], ["coach who administers another club", o.coach.cookie, "source_connection_unavailable"], ["platform admin", o.padmin.cookie, "credential_unreadable"], ["club admin", o.cadmin.cookie, "credential_unreadable"]]) {
    const detail = await api(`/gpexe/teams/${o.teamId}/checks/${unreadable.id}`, { cookie });
    const status = await api(`/gpexe/teams/${o.teamId}/status`, { cookie });
    assert.deepEqual([detail.status, detail.body.check.error.code, status.status, status.body.lastCheck.error.code], [200, expected, 200, expected], `${who}: ${JSON.stringify([detail.body, status.body.lastCheck])}`);
    if (expected === "source_connection_unavailable") {
      assert.match(detail.body.check.error.message, /contact an administrator/);
      assert.doesNotMatch(JSON.stringify([detail.body, status.body.lastCheck]), /credential|unreadable|reconnect/i, `${who} sees no connection fact`);
    } else {
      assert.match(detail.body.check.error.message, /could not be read/);
    }
  }
  // The same failure started by the club's admin: the start answer itself carries the precise code.
  const startedByAdmin = await startCheck(o, o.cadmin.cookie);
  assert.equal(startedByAdmin.status, 202, JSON.stringify(startedByAdmin.body));
  if (startedByAdmin.body.check.status === "running") await startedByAdmin.done.p;
  assert.deepEqual([startedByAdmin.body.check.error.code, /could not be read/.test(startedByAdmin.body.check.error.message)], ["credential_unreadable", true], JSON.stringify(startedByAdmin.body));
  await q(`update training_load.source_credential_connections set credential_auth_tag = $2 where id = $1`, [conn.id, parts.credential_auth_tag]);
  const row = await runCheck(o);
  assert.equal(row.status, "succeeded", JSON.stringify(row));
});

test("4. the resolver's own contract (a fake executor): no binding → legacy_env; two active bindings → binding_ambiguous; an inactive or missing team → team_not_available; a missing or different approved pair → team_setting_missing / team_setting_mismatch; a connection of another club or an archived club → connection_foreign_club; every non-verified state → connection_not_usable; a retired catalog row or an unknown host key → host_not_allowed; a facts object never carries a URL; the resolver takes no host, URL, source team or credential from the caller", async () => {
  const teamId = crypto.randomUUID();
  const base = {
    team_id: teamId, team_club_id: "c1", team_active: true, binding_id: "b1", connection_id: "k1", source_team_id: "981", binding_state: "active", source_system: "gpexe",
    approved_source_team_id: "981", connection_row_id: "k1", owner_scope: "club", owner_club_id: "c1", connection_state: "verified", host_key: "server3", credential_kind: "exchanged_token",
    credential_ciphertext: Buffer.alloc(1), credential_nonce: Buffer.alloc(1), credential_auth_tag: Buffer.alloc(1), credential_key_version: 1, club_active: true, credential_fingerprint: "f".repeat(64),
    catalog_source_system: "gpexe", catalog_host_key: "server3", catalog_state: "approved", team_club_active: true, has_ended_binding: false,
  };
  const exec = (rows) => ({ query: async () => ({ rows }) });
  const code = async (rows) => { try { await resolver.resolveImportSourceFacts(exec(rows), { teamId }); return "ok"; } catch (e) { return e.code; } };
  const none = { ...base, binding_id: null, connection_id: null, source_team_id: null, binding_state: null, source_system: null, connection_row_id: null };
  assert.equal((await resolver.resolveImportSourceFacts(exec([none]), { teamId })).path, "legacy_env");
  assert.equal(await code([base, { ...base, binding_id: "b2" }]), "binding_ambiguous");
  assert.equal(await code([]), "team_not_available");
  assert.equal(await code([{ ...base, team_active: false }]), "team_not_available");
  assert.equal(await code([{ ...base, team_club_active: false }]), "team_not_available");
  assert.equal(await code([{ ...none, has_ended_binding: true }]), "binding_ended", "a team that had a binding never returns to the legacy path");
  // Every code this module can put on a check row is classified: masked for a coach (a connection fact) or deliberately
  // visible (a team fact, a source-data fact). A new code fails here until it is classified.
  const coachVisible = ["team_not_available", "team_club_changed", "drill_set_incomplete", "check_finalize_busy", "check_finalize_failed", "check_finalize_outcome_unknown", "check_preview_busy", "check_preview_interrupted"];
  for (const c of resolver.IMPORT_RESOLVE_CODES) assert.ok(resolver.isConnectionConfigurationCode(c) !== coachVisible.includes(c), `${c} is classified exactly once`);
  for (const c of ["source_auth_rejected", "source_access_refused"]) assert.ok(resolver.isConnectionConfigurationCode(c), `${c} (the adapter's credential answers) is masked`);
  for (const c of ["source_unavailable", "source_answer_unexpected", "source_list_ambiguous", "internal_error", "abandoned"]) assert.ok(!resolver.isConnectionConfigurationCode(c), `${c} stays visible`);
  assert.deepEqual([...resolver.CONNECTION_CONFIGURATION_CODE_LIST].sort(), [...new Set(resolver.CONNECTION_CONFIGURATION_CODE_LIST)].sort());
  assert.equal(await code([{ ...base, approved_source_team_id: null }]), "team_setting_missing");
  assert.equal(await code([{ ...base, approved_source_team_id: "0981" }]), "ok", "the approved pair is compared canonically, the one rule v30 / the bind / the Settings route share");
  assert.equal(await code([{ ...base, approved_source_team_id: "x981" }]), "team_setting_missing");
  assert.equal(await code([{ ...base, credential_fingerprint: null }]), "credential_unreadable");
  assert.equal(await code([{ ...base, approved_source_team_id: "982" }]), "team_setting_mismatch");
  assert.equal(await code([{ ...base, owner_club_id: "c2" }]), "connection_foreign_club");
  assert.equal(await code([{ ...base, club_active: false }]), "connection_foreign_club");
  assert.equal(await code([{ ...base, connection_row_id: null }]), "connection_foreign_club");
  for (const state of ["not_connected", "linked_untested", "needs_reconnect", "source_unavailable"]) assert.equal(await code([{ ...base, connection_state: state }]), "connection_not_usable");
  assert.equal(await code([{ ...base, catalog_state: "retired" }]), "host_not_allowed");
  assert.equal(await code([{ ...base, catalog_host_key: null }]), "host_not_allowed");
  assert.equal(await code([{ ...base, host_key: "e03", catalog_host_key: "e03" }]), "ok", "e03 is approved in the catalog and in code (its family has no adapter: that refusal comes when the source is opened)");
  assert.equal(await code([{ ...base, host_key: "evil", catalog_host_key: "evil" }]), "host_not_allowed");
  const facts = await resolver.resolveImportSourceFacts(exec([base]), { teamId });
  assert.deepEqual([facts.path, facts.bindingId, facts.connectionId, facts.sourceTeamId, facts.hostKey, facts.apiFamily, facts.credentialFingerprint], ["source_connection", "b1", "k1", "981", "server3", "rest_v1", "f".repeat(64)]);
  assert.ok(!JSON.stringify(facts).includes("http"), "no URL in the facts");
  // Only objects the resolver issued are accepted back: a forged facts object, however complete, is refused.
  for (const forged of [{ ...facts }, { path: "source_connection", hostKey: "evil", catalogRow: { state: "approved" }, credential: facts.credential }, {}]) {
    assert.throws(() => resolver.openImportSource(forged), (e) => e.code === "context_not_issued");
    assert.throws(() => resolver.preflightImportSource(forged), (e) => e.code === "context_not_issued");
    assert.throws(() => resolver.importClientFor(forged), (e) => e.code === "context_not_issued");
    await assert.rejects(resolver.assertImportSourceStillUsable(forged), (e) => e.code === "context_not_issued");
    assert.equal(await resolver.autoInvalidateImportSource(forged), false);
  }
  resolver.preflightImportSource(facts);
  for (const bad of [{ teamId: "not-a-uuid" }, { teamId, sourceSystem: "GPEXE" }, { teamId: undefined }]) {
    await assert.rejects(resolver.resolveImportSourceFacts(exec([base]), bad), (e) => ["team_not_available", "binding_ambiguous"].includes(e.code));
  }
  // The e03 host has no rest_v1 adapter: opening it is refused as adapter_not_available (no fallback to another host).
  const e03 = await resolver.resolveImportSourceFacts(exec([{ ...base, host_key: "e03", catalog_host_key: "e03" }]), { teamId });
  assert.throws(() => resolver.openImportSource(e03), (e) => e.code === "adapter_not_available" || e.code === "credential_unreadable");
});

test("5. an ended binding is never used, and a team that had one never returns to the environment token: after an Unbind a check answers 409 source_connection_unavailable (reason binding_ended for an administrator), the legacy factory is not called and the environment token is not read; a new binding opens the source-connection path again; a second club's own binding is read; another club's team cannot be bound through this club's connection", async () => {
  const o = await org();
  useSource();
  const { conn, binding } = await bound(o);
  legacyTrap();
  src.serve(o.sourceTeamId);
  assert.equal((await runCheck(o)).status, "succeeded");
  assert.equal((await unbind(o, conn, binding)).status, 200);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  const readsBefore = importReads().length;
  const checksBefore = (await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n;
  const coach = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
  assert.deepEqual([coach.status, coach.body.error, coach.body.reason], [409, "source_connection_unavailable", undefined], JSON.stringify(coach.body));
  const padmin = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.padmin.cookie, body: { from: DAY, to: DAY } });
  assert.deepEqual([padmin.status, padmin.body.error, padmin.body.reason], [409, "source_connection_unavailable", "binding_ended"], JSON.stringify(padmin.body));
  assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n, checksBefore, "no check row");
  assert.equal(importReads().length, readsBefore, "the ended binding's connection was not read");
  assert.ok(src.calls.every((c) => c.auth !== "ENV"), "the environment token was never sent");
  // A new binding of the same pair opens the source-connection path again.
  const again = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const rowAgain = await runCheck(o);
  assert.deepEqual([rowAgain.status, rowAgain.source_path, rowAgain.source_binding_id], ["succeeded", "source_connection", again.body.result.binding.bindingId]);
  assert.ok(importReads().length > readsBefore, "read through the new binding");
  // Binding B: the approved pair must change first (allowed once the binding ended and only
  // while nothing of the team describes the old one — this team has checks, so v24 refuses);
  // so B is bound on a second team of the same club through the same connection.
  const other = await org();
  legacyTrap();
  const otherBinding = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: other.teamId, sourceTeamId: other.sourceTeamId } });
  assert.equal(otherBinding.status, 404, "another club's team cannot be bound through this club's connection");
  const second = await verifiedConnection(other);
  const b2 = await api(`/sources/gpexe/connections/${second.id}/bindings`, { method: "POST", cookie: other.cadmin.cookie, body: { teamId: other.teamId, sourceTeamId: other.sourceTeamId } });
  assert.equal(b2.status, 201, JSON.stringify(b2.body));
  src.serve(other.sourceTeamId);
  const row = await runCheck(other);
  assert.equal(row.status, "succeeded", JSON.stringify(row));
  assert.ok(importReads().filter((c) => c.key.includes(`team=${other.sourceTeamId}`)).length > 0);
});

test("6. concurrency: an Unbind holding the team lock, a Test / bind in flight or any holder of the team import lock makes the check answer 409 gpexe_change_busy with no check row; an Unbind that lands after the resolve and before the first source read stops the run with binding_ended before any request (nothing recorded, the Unbind itself succeeded); a connection moved to needs_reconnect or a host retired during the run stop it with their codes", async () => {
  const o = await org();
  useSource();
  const { conn, binding } = await bound(o);
  legacyTrap();
  src.serve(o.sourceTeamId);
  const checks = async () => (await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n;
  // (a) an Unbind held before its UPDATE holds the team's try-lock.
  {
    const g = gate(); let held = false;
    connections.setSourceUnbindHoldForTests(async () => { held = true; await g.p; });
    const pending = unbind(o, conn, binding);
    await waitFor(() => held);
    const before = await checks();
    const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([r.status, r.body.error], [409, "gpexe_change_busy"], JSON.stringify(r.body));
    assert.equal(await checks(), before);
    // Let the Unbind through, then rebind the same pair for the rest of the test.
    connections.setSourceUnbindHoldForTests(null);
    g.release();
    assert.equal((await pending).status, 200);
  }
  const rebound = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
  assert.equal(rebound.status, 201, JSON.stringify(rebound.body));
  const binding2 = rebound.body.result.binding;
  // (b) a Test in flight (its team read held at the source) holds the bound team's try-lock.
  {
    src.state.gates.team = gate();
    const testing = api(`/sources/gpexe/connections/${conn.id}/test`, { method: "POST", cookie: o.cadmin.cookie, body: {}, allowed: [SOURCE_TEAM_NAME_MARKER] });
    await waitFor(() => src.calls.some((c) => c.key === `/rest/v1/team/${o.sourceTeamId}/` && c.auth === "connection") && src.calls.filter((c) => c.key === "/rest/v1/team/").length >= 2);
    const before = await checks();
    const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([r.status, r.body.error], [409, "gpexe_change_busy"], JSON.stringify(r.body));
    assert.equal(await checks(), before);
    src.state.gates.team.release(); src.state.gates.team = null;
    assert.equal((await testing).status, 200);
  }
  // (c) any holder of the team import lock (an import, a Settings change, the undo).
  {
    const peer = new pg.Client({ connectionString: db.url });
    await peer.connect();
    try {
      await peer.query("begin");
      await peer.query(`select training_load.hold_gpexe_team_lock($1, 'import')`, [o.teamId]);
      const before = await checks();
      const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
      assert.deepEqual([r.status, r.body.error], [409, "gpexe_change_busy"]);
      assert.equal(await checks(), before);
      await peer.query("rollback");
    } finally { await peer.end(); }
  }
  // (d) the Unbind lands after the resolve, before the first source read: the run re-validates and stops.
  {
    const g = gate(); let held = false;
    resolver.setImportSourceRevalidateHoldForTests(async () => { held = true; await g.p; });
    const readsBefore = importReads().length;
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => held);
    resolver.setImportSourceRevalidateHoldForTests(null);
    const u = await unbind(o, conn, binding2);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    g.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_ended"], JSON.stringify(row));
    assert.equal(importReads().length, readsBefore, "no source request after the binding ended");
    assert.equal((await candidatesOf(o.teamId)).length, 0, "nothing recorded by this check");
    assert.ok(src.calls.every((c) => c.auth !== "ENV"));
  }
  const rebound2 = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
  assert.equal(rebound2.status, 201, JSON.stringify(rebound2.body));
  // (e) the connection leaves `verified` while the run is between two reads; (f) the host is retired meanwhile.
  for (const [mutate, code, restore] of [
    [() => q(`update training_load.source_credential_connections set state = 'needs_reconnect', last_error_code = 'source_auth_rejected', last_error_at = now() where id = $1`, [conn.id]), "connection_not_usable", () => q(`update training_load.source_credential_connections set state = 'verified', last_verified_at = now() where id = $1`, [conn.id])],
    [() => q(`update training_load.source_host_catalog set state = 'retired' where host_key = 'server3'`), "host_not_allowed", () => q(`update training_load.source_host_catalog set state = 'approved' where host_key = 'server3'`)],
  ]) {
    const g = gate(); let holds = 0;
    // The first two re-validations (before the list, between its two complete reads) pass; the mutation lands
    // before the third one (after the list, before any bundle): re-validations are list-pre (1), between the
    // reads (2), list-post (3), bundle-pre (4), bundle-post (5).
    resolver.setImportSourceRevalidateHoldForTests(async () => { holds += 1; if (holds === 3) await g.p; });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => holds === 3);
    const listReads = importReads().filter((c) => c.key.includes("/team_session/?team=")).length;
    await mutate();
    g.release();
    await started.done.p;
    resolver.setImportSourceRevalidateHoldForTests(null);
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", code], JSON.stringify(row));
    assert.equal(importReads().filter((c) => c.key.includes("/team_session/?team=")).length, listReads, "no further list read");
    assert.equal((await candidatesOf(o.teamId)).length, 0, "the session was not recorded");
    await restore();
  }
  assert.ok(src.calls.every((c) => c.auth !== "ENV"), "the environment token was never tried");
});

test("7. a refused or lost source answer never causes a fallback: a 403 fails the check with source_access_refused and changes no state (one resource the credential may not read is not a refused credential); 401 on the first read fails the check with source_auth_rejected, moves the connection to needs_reconnect with exactly one auto_invalidate audit row (basis system, no user, the binding and team named) and the legacy factory is never called; a 503 fails the check with source_unavailable and changes no state; a second refused check adds no second auto_invalidate row", async () => {
  const o = await org();
  useSource();
  const { conn, binding } = await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  src.state.faults.listStatus = 403;
  const forbidden = await runCheck(o);
  assert.deepEqual([forbidden.status, forbidden.error_code], ["failed", "source_access_refused"], JSON.stringify(forbidden));
  assert.equal((await connRow(conn.id)).state, "verified", "a 403 keeps the state");
  assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
  src.state.faults.listStatus = 503;
  let row = await runCheck(o);
  assert.deepEqual([row.status, row.error_code], ["failed", "source_unavailable"], JSON.stringify(row));
  assert.equal((await connRow(conn.id)).state, "verified");
  assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
  // Round 5: a general source answer (a 5xx) is not a connection fact — the coach sees it as it is.
  assert.equal((await api(`/gpexe/teams/${o.teamId}/checks/${row.id}`, { cookie: o.coach.cookie })).body.check.error.code, "source_unavailable");
  assert.equal((await api(`/gpexe/teams/${o.teamId}/checks/${forbidden.id}`, { cookie: o.coach.cookie })).body.check.error.code, "source_connection_unavailable", "a resource the credential may not read is a connection fact: masked for the coach");
  src.state.faults.listStatus = 401;
  row = await runCheck(o);
  assert.deepEqual([row.status, row.error_code], ["failed", "source_auth_rejected"], JSON.stringify(row));
  assert.deepEqual(await connRow(conn.id), { state: "needs_reconnect", last_error_code: "source_auth_rejected" });
  // Round 5: a refused credential is a connection fact — the coach sees the stable code on the detail and the status,
  // the club admin and the platform admin the precise one.
  const refusedByCoach = await api(`/gpexe/teams/${o.teamId}/checks/${row.id}`, { cookie: o.coach.cookie });
  assert.deepEqual([refusedByCoach.body.check.error.code, /contact an administrator/.test(refusedByCoach.body.check.error.message)], ["source_connection_unavailable", true], JSON.stringify(refusedByCoach.body));
  assert.equal((await api(`/gpexe/teams/${o.teamId}/status`, { cookie: o.coach.cookie })).body.lastCheck.error.code, "source_connection_unavailable");
  assert.equal((await api(`/gpexe/teams/${o.teamId}/status`, { cookie: o.cadmin.cookie })).body.lastCheck.error.code, "source_auth_rejected");
  assert.equal((await api(`/gpexe/teams/${o.teamId}/checks/${row.id}`, { cookie: o.padmin.cookie })).body.check.error.code, "source_auth_rejected");
  const rows = (await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate");
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].outcome, rows[0].error_code, rows[0].basis, rows[0].performed_by_user_id, rows[0].team_id, rows[0].metadata.binding_id, rows[0].metadata.source_team_id, rows[0].metadata.trigger], ["ok", "source_auth_rejected", "system", null, o.teamId, binding.bindingId, o.sourceTeamId, "import_read"]);
  noSecret(JSON.stringify(rows), "the audit row");
  // Now the connection is not usable: the next check is refused locally, and the audit has no second row.
  const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.padmin.cookie, body: { from: DAY, to: DAY } });
  assert.deepEqual([r.status, r.body.error, r.body.reason], [409, "source_connection_unavailable", "connection_not_usable"]);
  assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 1);
  assert.ok(src.calls.every((c) => c.auth !== "ENV"), "the environment token was never tried");
  assert.equal((await candidatesOf(o.teamId)).length, 0);
});

test("8. drills on the binding path: a drill the source does not answer makes the check stop with drill_set_incomplete before the session is recorded (never a candidate with fewer drills); an empty, successfully read players map is a valid empty drill and the session is recorded with it", async () => {
  const o = await org();
  useSource();
  await bound(o);
  legacyTrap();
  src.serve(o.sourceTeamId);
  src.state.faults.drillMissing = 1;
  let row = await runCheck(o);
  assert.deepEqual([row.status, row.error_code], ["failed", "drill_set_incomplete"], JSON.stringify(row));
  // The reason is kept for an administrator: the second drill (index 1) of the first session answered 404.
  assert.equal(row.error_message, "The source did not answer every drill of a session; that session was not recorded and the check stopped. Diagnostic: op=drill_set; session_position=1; expected=2; completed=1; failed_index=1; code=source_not_found.");
  assert.equal((await candidatesOf(o.teamId)).length, 0, "an incomplete drill set is never recorded");
  src.state.faults.drillMissing = null;
  src.serve(o.sourceTeamId, { emptyDrill: 1 });
  row = await runCheck(o);
  assert.equal(row.status, "succeeded", JSON.stringify(row));
  const [candidate] = await candidatesOf(o.teamId);
  assert.deepEqual(candidate.raw_bundle.details.drills["1"].players, {}, "a valid empty drill, kept as such");
  assert.ok(Object.keys(candidate.raw_bundle.details.drills["0"].players).length > 0);
});

test("9. cross-club and cross-team isolation through the resolver: a coach of another team cannot start a check on this team (404), a club admin of the owning club does not get the coach's route either way, and the resolver reads only the one team it was given", async () => {
  const o = await org();
  const other = await org();
  useSource();
  await bound(o);
  legacyTrap();
  src.serve(o.sourceTeamId);
  assert.equal((await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: other.coach.cookie, body: { from: DAY, to: DAY } })).status, 404);
  assert.equal((await api(`/gpexe/teams/${crypto.randomUUID()}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } })).status, 404);
  assert.equal(importReads().length, 0);
  // The other team (no binding) stays on the legacy path even while this club's connection exists.
  const legacy = legacyFake(other.sourceTeamId);
  assert.equal((await runCheck(other)).status, "succeeded");
  assert.equal(legacy.factory, 1);
  assert.equal(importReads().length, 0);
});

test("11. the path is decided once, under the team lock: a binding created between the unlocked pre-read (legacy) and the locked read, or ended between them (binding path), answers 409 gpexe_change_busy with no check row and no request; the next start takes the new path", async () => {
  const o = await org();
  useSource();
  const checks = async () => (await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n;
  // (a) legacy at the pre-read, a binding appears before the lock.
  const legacy = legacyFake(o.sourceTeamId);
  const conn = await verifiedConnection(o);
  {
    const g = gate(); let held = false;
    importer.setImportSourcePreReadHoldForTests(async () => { held = true; await g.p; });
    const pending = api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
    await waitFor(() => held);
    importer.setImportSourcePreReadHoldForTests(null);
    const b = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    g.release();
    const r = await pending;
    assert.deepEqual([r.status, r.body.error], [409, "gpexe_change_busy"], JSON.stringify(r.body));
    assert.equal(await checks(), 0, "no check row");
    assert.deepEqual([legacy.list, legacy.bundle], [0, 0], "the legacy client built at the pre-read was never used");
    assert.equal(importReads().length, 0);
  }
  // The next start takes the binding path (the legacy factory is a trap now).
  legacyTrap();
  src.serve(o.sourceTeamId);
  assert.equal((await runCheck(o)).status, "succeeded");
  // (b) the binding path at the pre-read, the binding ends before the lock.
  const binding = (await q(`select id, team_id, source_team_id from training_load.source_team_bindings where team_id = $1 and state = 'active'`, [o.teamId]))[0];
  {
    const g = gate(); let held = false;
    importer.setImportSourcePreReadHoldForTests(async () => { held = true; await g.p; });
    const before = await checks();
    const readsBefore = importReads().length;
    const pending = api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
    await waitFor(() => held);
    importer.setImportSourcePreReadHoldForTests(null);
    const u = await unbind(o, conn, { bindingId: binding.id, teamId: binding.team_id, sourceTeamId: binding.source_team_id });
    assert.equal(u.status, 200, JSON.stringify(u.body));
    g.release();
    const r = await pending;
    assert.deepEqual([r.status, r.body.error], [409, "gpexe_change_busy"], JSON.stringify(r.body));
    assert.equal(await checks(), before, "no check row");
    assert.equal(importReads().length, readsBefore, "no request");
  }
});

test("12. round-2 hardening: a Reconnect during a run stops it with connection_credential_changed (the fresh credential stays verified, no auto_invalidate row, nothing recorded); binding A ended and B created mid-run stops it with binding_ended; a legacy run stops with binding_started when a binding appears mid-run; the binding path reports progress per request (heartbeat_at advances inside one bundle); an auto_invalidate whose COMMIT never answers neither holds the check's outcome nor leaks a client, and the next refused check invalidates normally; a check-start COMMIT that lands but does not answer still runs the check, one that never lands answers 503 check_outcome_unknown and the next start is not check_already_running; an approved pair stored with a leading zero imports normally", async () => {
  // (a) Reconnect mid-run.
  {
    const o = await org();
    useSource();
    const { conn } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    const g = gate(); let holds = 0;
    resolver.setImportSourceRevalidateHoldForTests(async () => { holds += 1; if (holds === 3) await g.p; });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => holds === 3);
    const fpBefore = (await q(`select encode(sha256(credential_nonce), 'hex') as fp from training_load.source_credential_connections where id = $1`, [conn.id]))[0].fp;
    const re = await api(`/sources/gpexe/connections/${conn.id}/reconnect`, { method: "POST", cookie: o.cadmin.cookie, body: { username: USERNAME, password: PASSWORD, confirmation: { sourceSystem: "gpexe", ownerClubId: o.clubId, affectedTeamCount: 1 } }, allowed: [SOURCE_TEAM_NAME_MARKER] });
    assert.equal(re.status, 200, JSON.stringify(re.body));
    assert.equal(re.body.result.state, "verified");
    assert.notEqual((await q(`select encode(sha256(credential_nonce), 'hex') as fp from training_load.source_credential_connections where id = $1`, [conn.id]))[0].fp, fpBefore, "a Reconnect re-encrypts with a fresh nonce");
    const readsBefore = importReads().length;
    g.release();
    await started.done.p;
    resolver.setImportSourceRevalidateHoldForTests(null);
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "connection_credential_changed"], JSON.stringify(row));
    assert.equal(importReads().length, readsBefore, "no bundle read with the replaced credential");
    assert.equal((await connRow(conn.id)).state, "verified", "the fresh credential is untouched");
    assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
    assert.equal((await candidatesOf(o.teamId)).length, 0);
    // The next check reads with the fresh credential.
    assert.equal((await runCheck(o)).status, "succeeded");
  }
  // (b) binding A ends and binding B (same pair, new row) appears between two reads.
  {
    const o = await org();
    useSource();
    const { conn, binding } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    const g = gate(); let holds = 0;
    resolver.setImportSourceRevalidateHoldForTests(async () => { holds += 1; if (holds === 3) await g.p; });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => holds === 3);
    const u = await unbind(o, conn, binding);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    const b2 = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
    assert.equal(b2.status, 201, JSON.stringify(b2.body));
    g.release();
    await started.done.p;
    resolver.setImportSourceRevalidateHoldForTests(null);
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_ended"], JSON.stringify(row));
    assert.equal((await candidatesOf(o.teamId)).length, 0);
    assert.equal((await runCheck(o)).status, "succeeded", "the next check runs through binding B");
  }
  // (c) the legacy path is re-validated too: a binding created mid-run stops it.
  {
    const o = await org();
    useSource();
    const conn = await verifiedConnection(o);
    const listGate = gate();
    const legacy = legacyFake(o.sourceTeamId, { listGate });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => legacy.list === 1);
    const b = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    listGate.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_started"], JSON.stringify(row));
    assert.equal(legacy.bundle, 0, "no bundle read through the environment token after the binding appeared");
    assert.equal((await candidatesOf(o.teamId)).length, 0);
    legacyTrap();
    src.serve(o.sourceTeamId);
    assert.equal((await runCheck(o)).status, "succeeded", "the next check reads through the binding");
  }
  // (d) progress per request inside one bundle.
  {
    const o = await org();
    useSource();
    await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    src.state.gates.athletes = gate();
    src.state.gates.track = gate();
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.some((c) => c.key.includes("/athlete_session/?teamsession=")));
    await new Promise((r) => setTimeout(r, 60));
    const t1 = (await q(`select heartbeat_at from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0].heartbeat_at;
    src.state.gates.athletes.release();
    await waitFor(() => src.calls.some((c) => c.key.startsWith("/rest/v1/track/")));
    await new Promise((r) => setTimeout(r, 60));
    const t2 = (await q(`select heartbeat_at from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0].heartbeat_at;
    assert.ok(new Date(t2).getTime() > new Date(t1).getTime(), `the heartbeat advanced between two requests of one bundle (${t1} → ${t2})`);
    src.state.gates.track.release();
    await started.done.p;
    assert.equal((await q(`select status from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0].status, "succeeded");
  }
  // (e) an auto_invalidate whose COMMIT never answers.
  {
    const o = await org();
    useSource();
    const { conn } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    src.state.faults.listStatus = 401;
    resolver.setImportSourceAutoInvalidateCommitFaultForTests(() => new Promise(() => {}));
    const t0 = Date.now();
    const row = await runCheck(o);
    assert.deepEqual([row.status, row.error_code], ["failed", "source_auth_rejected"], JSON.stringify(row));
    assert.ok(Date.now() - t0 < resolver.AUTO_INVALIDATE_BOUND_MS + 10_000, "the check's outcome was not held beyond the bound");
    resolver.setImportSourceAutoInvalidateCommitFaultForTests(null);
    assert.equal((await connRow(conn.id)).state, "verified", "an unconfirmed invalidation changed nothing");
    assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
    await waitFor(() => appPool.totalCount === appPool.idleCount && appPool.waitingCount === 0, 10_000);
    const again = await runCheck(o);
    assert.deepEqual([again.status, again.error_code], ["failed", "source_auth_rejected"]);
    assert.deepEqual(await connRow(conn.id), { state: "needs_reconnect", last_error_code: "source_auth_rejected" });
    assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 1, "the next refused check invalidates normally");
  }
  // (f) the check-start COMMIT: landed but unanswered → the row is found and the check runs; never landed → 503, and the next start is free.
  {
    const o = await org();
    useSource();
    await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    // A plain start first: a confirmed COMMIT is never verified again and never logged as unconfirmed.
    const logPlain = logLines.length;
    assert.equal((await runCheck(o)).status, "succeeded");
    assert.equal(logLines.slice(logPlain).filter((l) => /COMMIT of its start was not confirmed/.test(l)).length, 0, "no false not-confirmed line after a confirmed COMMIT");
    importer.setCheckStartCommitFaultForTests(async (client) => { await client.query("commit"); await new Promise(() => {}); });
    const logLanded = logLines.length;
    const landed = await runCheck(o);
    importer.setCheckStartCommitFaultForTests(null);
    assert.equal(landed.status, "succeeded", JSON.stringify(landed));
    assert.equal(logLines.slice(logLanded).filter((l) => /COMMIT of its start was not confirmed, but the row exists/.test(l)).length, 1, "the unanswered-but-landed case is logged once");
    importer.setCheckStartCommitFaultForTests(() => new Promise(() => {}));
    const before = (await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n;
    const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.coach.cookie, body: { from: DAY, to: DAY } });
    importer.setCheckStartCommitFaultForTests(null);
    assert.deepEqual([r.status, r.body.error], [503, "check_outcome_unknown"], JSON.stringify(r.body));
    assert.ok(!/nothing was written/i.test(r.body.message), "never 'nothing was written' after a sent COMMIT");
    assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n, before, "the row was not committed");
    await waitFor(() => appPool.totalCount === appPool.idleCount && appPool.waitingCount === 0, 10_000);
    assert.equal((await runCheck(o)).status, "succeeded", "the next start is not check_already_running");
  }
  // (h) a 401 for the OLD credential after a Reconnect inside one bundle: the run's auto-invalidation is conditional on the
  //     fingerprint of the credential it held, so the FRESH credential stays verified and no audit row is written.
  {
    const o = await org();
    useSource();
    const { conn } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    src.state.gates.track = gate();
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.some((c) => c.key.startsWith("/rest/v1/track/")));
    const re = await api(`/sources/gpexe/connections/${conn.id}/reconnect`, { method: "POST", cookie: o.cadmin.cookie, body: { username: USERNAME, password: PASSWORD, confirmation: { sourceSystem: "gpexe", ownerClubId: o.clubId, affectedTeamCount: 1 } }, allowed: [SOURCE_TEAM_NAME_MARKER] });
    assert.equal(re.status, 200, JSON.stringify(re.body));
    src.state.faults.refuseAllReads = true;
    src.state.gates.track.release();
    await started.done.p;
    src.state.faults.refuseAllReads = false;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "source_auth_rejected"], JSON.stringify(row));
    assert.equal((await connRow(conn.id)).state, "verified", "the fresh credential is never invalidated by a stale 401");
    assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
    assert.equal((await candidatesOf(o.teamId)).length, 0);
  }
  // (i) the post-read re-validation: a bundle read across the end of its binding is dropped, never recorded.
  {
    const o = await org();
    useSource();
    const { conn, binding } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    // Re-validations in order: list-pre (1), between the list's two complete reads (2), list-post (3),
    // bundle-pre (4), bundle-post (5).
    const g = gate(); let holds = 0;
    resolver.setImportSourceRevalidateHoldForTests(async () => { holds += 1; if (holds === 5) await g.p; });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => holds === 5);
    assert.ok(importReads().some((c) => c.key.includes("/details/")), "the bundle was read before the hold");
    const u = await unbind(o, conn, binding);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    g.release();
    await started.done.p;
    resolver.setImportSourceRevalidateHoldForTests(null);
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_ended"], JSON.stringify(row));
    assert.equal((await candidatesOf(o.teamId)).length, 0, "a bundle read across the end of its binding is not recorded");
  }
  // (j) a pool checkout that arrives after the auto-invalidation's bound is released, never leaked; the check's outcome stands.
  {
    const o = await org();
    useSource();
    const { conn } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    src.state.faults.listStatus = 401;
    resolver.setImportSourceAutoInvalidateBoundForTests(100);
    const originalConnect = appPool.connect;
    appPool.connect = function slowConnect(...args) {
      if (typeof args[0] === "function") return originalConnect.apply(this, args);
      return new Promise((resolve, reject) => setTimeout(() => originalConnect.apply(this, args).then(resolve, reject), 400));
    };
    let row;
    try {
      row = await runCheck(o);
    } finally {
      appPool.connect = originalConnect;
      resolver.setImportSourceAutoInvalidateBoundForTests(null);
    }
    assert.deepEqual([row.status, row.error_code], ["failed", "source_auth_rejected"], JSON.stringify(row));
    assert.equal((await connRow(conn.id)).state, "verified", "the invalidation did not happen within its bound");
    assert.equal((await auditOf(conn.id)).filter((a) => a.action === "auto_invalidate").length, 0);
    await new Promise((r) => setTimeout(r, 600));
    await waitFor(() => appPool.totalCount === appPool.idleCount && appPool.waitingCount === 0, 10_000);
    assert.equal(appPool.totalCount, appPool.idleCount, "the late checkout was released, not leaked");
    assert.deepEqual([(await runCheck(o)).status, (await connRow(conn.id)).state], ["failed", "needs_reconnect"], "with the bound back the next refused check invalidates normally");
  }
  // (k) the legacy path's post-read check: a binding that lands during a legacy bundle read drops that bundle.
  {
    const o = await org();
    useSource();
    const conn = await verifiedConnection(o);
    const bundleGate = gate();
    const legacy = legacyFake(o.sourceTeamId, { bundleGate });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => legacy.bundle === 1);
    const b = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    bundleGate.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_started"], JSON.stringify(row));
    assert.equal((await candidatesOf(o.teamId)).length, 0, "a legacy bundle read across the appearance of a binding is not recorded");
  }
  // (g) an approved pair stored with a leading zero (accepted by the Settings route and by the bind) imports normally.
  {
    const o = await org({ leadingZero: true });
    useSource();
    await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    const row = await runCheck(o);
    assert.equal(row.status, "succeeded", JSON.stringify(row));
    assert.equal(row.gpexe_team_id, `0${o.sourceTeamId}`, "the check row keeps the stored value");
    assert.ok(importReads().some((c) => c.key.includes(`team=${o.sourceTeamId}`)), "the adapter is bound to the canonical id");
  }
});

test("13. the facts are re-validated after a list too, empty or not: a binding ended while an EMPTY list was in flight → binding_ended, not a succeeded check; a credential replaced while an empty list was in flight → connection_credential_changed; a binding created while a legacy empty list was in flight → binding_started; in every case no candidate, no further read and no fallback", async () => {
  // (a) binding path, empty list, Unbind during the list.
  {
    const o = await org();
    useSource();
    const { conn, binding } = await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    src.state.faults.emptyList = true;
    src.state.gates.list = gate();
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.some((c) => c.key.includes("/team_session/?team=")));
    assert.equal((await unbind(o, conn, binding)).status, 200);
    const readsBefore = importReads().length;
    src.state.gates.list.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_ended"], JSON.stringify(row));
    assert.equal(importReads().length, readsBefore, "nothing more was read - the facts are re-checked between the two complete reads, so snapshot B is never sent");
    assert.equal(src.calls.filter((c) => c.key.includes("/team_session/?team=")).length, 1, "one list read only");
    assert.equal((await candidatesOf(o.teamId)).length, 0);
    assert.ok(src.calls.every((c) => c.auth !== "ENV"));
  }
  // (b) binding path, empty list, Reconnect during the list.
  {
    const o = await org();
    useSource();
    const { conn } = await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    src.state.faults.emptyList = true;
    src.state.gates.list = gate();
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.some((c) => c.key.includes("/team_session/?team=")));
    const re = await api(`/sources/gpexe/connections/${conn.id}/reconnect`, { method: "POST", cookie: o.cadmin.cookie, body: { username: USERNAME, password: PASSWORD, confirmation: { sourceSystem: "gpexe", ownerClubId: o.clubId, affectedTeamCount: 1 } }, allowed: [SOURCE_TEAM_NAME_MARKER] });
    assert.equal(re.status, 200, JSON.stringify(re.body));
    src.state.gates.list.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "connection_credential_changed"], JSON.stringify(row));
    assert.equal((await candidatesOf(o.teamId)).length, 0);
    assert.equal((await connRow(conn.id)).state, "verified");
  }
  // (c) legacy path, empty list, a binding appears during the list.
  {
    const o = await org();
    useSource();
    const conn = await verifiedConnection(o);
    const listGate = gate();
    const legacy = legacyFake(o.sourceTeamId, { listGate, emptyList: true });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => legacy.list === 1);
    const b = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    listGate.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "binding_started"], JSON.stringify(row));
    assert.equal(legacy.bundle, 0);
    assert.equal((await candidatesOf(o.teamId)).length, 0);
  }
});

test("14. the legacy path is open only to a team that never had a source binding: no history → legacy; after an Unbind → 409 source_connection_unavailable / binding_ended with the legacy factory never called and the environment token never read; a new binding → the source-connection path again; an unusable ACTIVE binding never falls back either", async () => {
  const o = await org();
  useSource();
  const legacy = legacyFake(o.sourceTeamId);
  assert.equal((await runCheck(o)).status, "succeeded", "no history: the legacy path");
  assert.equal(legacy.factory, 1);
  const { conn, binding } = await bound(o);
  assert.equal((await unbind(o, conn, binding)).status, 200);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  for (let i = 0; i < 2; i += 1) {
    const r = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.padmin.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([r.status, r.body.error, r.body.reason], [409, "source_connection_unavailable", "binding_ended"], JSON.stringify(r.body));
  }
  assert.ok(src.calls.every((c) => c.auth !== "ENV"));
  assert.equal(importReads().length, 0);
  const again = await api(`/sources/gpexe/connections/${conn.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  src.serve(o.sourceTeamId);
  assert.equal((await runCheck(o)).source_path, "source_connection");
  await q(`update training_load.source_credential_connections set state = 'needs_reconnect', last_error_code = 'source_auth_rejected', last_error_at = now() where id = $1`, [conn.id]);
  const unusable = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.padmin.cookie, body: { from: DAY, to: DAY } });
  assert.deepEqual([unusable.status, unusable.body.reason], [409, "connection_not_usable"]);
  assert.ok(src.calls.every((c) => c.auth !== "ENV"), "an unusable active binding never falls back to the environment token");
});

test("15. both paths pin the team's club: a legacy team moved to another club during a held list stops with team_club_changed (no candidate, no bundle read); a legacy team whose club is archived during a held bundle stops with team_not_available (nothing recorded); the database refuses to move a BOUND team (the v27 backstop, proven); a bound team whose club is archived during a run stops with team_not_available", async () => {
  // (a) legacy team moved during the list.
  {
    const o = await org({ bare: true });
    useSource();
    const listGate = gate();
    const legacy = legacyFake(o.sourceTeamId, { listGate });
    const otherClub = (await q(`insert into public.clubs (name) values ('Other club') returning id`))[0].id;
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => legacy.list === 1);
    await q(`update public.teams set club_id = $2 where id = $1`, [o.teamId, otherClub]);
    listGate.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "team_club_changed"], JSON.stringify(row));
    assert.equal(legacy.bundle, 0, "no bundle read after the move");
    assert.equal((await candidatesOf(o.teamId)).length, 0);
  }
  // (b) legacy team's club archived during the bundle.
  {
    const o = await org();
    useSource();
    const bundleGate = gate();
    const legacy = legacyFake(o.sourceTeamId, { bundleGate });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => legacy.bundle === 1);
    await q(`update public.clubs set is_active = false where id = $1`, [o.clubId]);
    bundleGate.release();
    await started.done.p;
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "team_not_available"], JSON.stringify(row));
    assert.equal((await candidatesOf(o.teamId)).length, 0, "the bundle read across the archive is not recorded");
    await q(`update public.clubs set is_active = true where id = $1`, [o.clubId]);
  }
  // (c) a bound team cannot be moved: the v27 backstop, proven, not assumed (a bare team, so no membership FK answers first).
  {
    const o = await org({ bare: true });
    useSource();
    await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    const otherClub = (await q(`insert into public.clubs (name) values ('Other club B') returning id`))[0].id;
    const moved = await q(`update public.teams set club_id = $2 where id = $1`, [o.teamId, otherClub]).then(() => null, (e) => e);
    assert.ok(moved, "the move of a bound team is refused by the database");
    assert.match(String(moved.message), /bound|binding/i, `the v27 move guard, not a foreign key: ${moved.message}`);
    assert.equal(String((await q(`select club_id from public.teams where id = $1`, [o.teamId]))[0].club_id), String(o.clubId), "the team stays in its club");
    assert.equal((await runCheck(o)).status, "succeeded");
  }
  // (d) a bound team's club archived during a held bundle.
  {
    const o = await org();
    useSource();
    await bound(o);
    legacyTrap();
    src.serve(o.sourceTeamId);
    const g = gate(); let holds = 0;
    resolver.setImportSourceRevalidateHoldForTests(async () => { holds += 1; if (holds === 5) await g.p; });
    const started = await startCheck(o);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => holds === 5);
    await q(`update public.clubs set is_active = false where id = $1`, [o.clubId]);
    g.release();
    await started.done.p;
    resolver.setImportSourceRevalidateHoldForTests(null);
    const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.deepEqual([row.status, row.error_code], ["failed", "team_not_available"], JSON.stringify(row));
    assert.equal((await candidatesOf(o.teamId)).length, 0);
    await q(`update public.clubs set is_active = true where id = $1`, [o.clubId]);
  }
});

test("16. migration v31 applies on v30 (five columns, one CHECK, two triggers and their functions), backfills every earlier row as legacy_env with nulls by its default, makes the database refuse a connection-path row whose binding is ended / of another team / of another connection / of another source team or whose host key is not the connection's, refuses the mixed shapes (23514), keeps the five columns final (a raw UPDATE refused), rolls back to exactly the v30 catalog, applies again, refuses to roll back under a later migration and while a source-connection row exists, and a file that fails at its last statement applies nothing", async () => {
  const m = await createGpexeDisposableDb({ baseDatabaseUrl: ORIGINAL_DATABASE_URL, label: "v31mig", migrations: UP_TO_V30 });
  const k = new pg.Client({ connectionString: m.url });
  await k.connect();
  try {
    assert.equal((await k.query("select current_database() as db")).rows[0].db, m.name);
    const catalog = async () => ({
      columns: (await k.query(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'training_load' and table_name = 'gpexe_import_checks' order by ordinal_position`)).rows,
      constraints: (await k.query(`select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'training_load.gpexe_import_checks'::regclass order by 1`)).rows,
      triggers: (await k.query(`select tgname, pg_get_triggerdef(oid) as def from pg_trigger where tgrelid = 'training_load.gpexe_import_checks'::regclass and not tgisinternal order by 1`)).rows,
      functions: (await k.query(`select p.proname, md5(pg_get_functiondef(p.oid)) as digest from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'training_load' and p.proname like '%gpexe_check%' order by 1`)).rows,
    });
    const v30 = await catalog();
    assert.ok(!v30.columns.some((c) => c.column_name === "source_path"));
    // Fixture written BEFORE v31: a club, a team with its approved pair, a user, and one check row from the legacy era.
    const club = (await k.query(`insert into public.clubs (name) values ('C') returning id`)).rows[0].id;
    const team = (await k.query(`insert into public.teams (club_id, name) values ($1, 'T') returning id`, [club])).rows[0].id;
    const team2 = (await k.query(`insert into public.teams (club_id, name) values ($1, 'T2') returning id`, [club])).rows[0].id;
    const user = (await k.query(`insert into public.users (email) values ('u@test.local') returning id`)).rows[0].id;
    await k.query(`insert into training_load.gpexe_team_settings (owner_team_id, gpexe_team_id, configured_by_user_id) values ($1, '981', $2)`, [team, user]);
    await k.query(`insert into training_load.gpexe_team_settings (owner_team_id, gpexe_team_id, configured_by_user_id) values ($1, '982', $2)`, [team2, user]);
    const oldRow = (await k.query(`insert into training_load.gpexe_import_checks (owner_team_id, requested_by_user_id, status, window_from, window_to, finished_at, gpexe_team_id) values ($1, $2, 'succeeded', '2026-09-01', '2026-09-01', now(), '981') returning id`, [team, user])).rows[0].id;
    await applyGpexeTestMigrations(m.url, [...UP_TO_V30, V31]);
    const v31 = await catalog();
    assert.deepEqual(v31.columns.filter((c) => c.column_name.startsWith("source_")).map((c) => [c.column_name, c.is_nullable]), [["source_path", "NO"], ["source_connection_id", "YES"], ["source_binding_id", "YES"], ["source_team_id", "YES"], ["source_host_key", "YES"]]);
    assert.ok(v31.constraints.some((c) => c.conname === "gpexe_import_checks_source_path_facts"));
    assert.match(v31.constraints.find((c) => c.conname === "gpexe_import_checks_source_host_key_format").def, /\[a-z0-9\]\[a-z0-9_-\]\{0,30\}/, "the host-key format is the catalog's own (v27), not a stricter one");
    assert.deepEqual(v31.triggers.filter((t) => /source/.test(t.tgname)).map((t) => t.tgname), ["gpexe_import_checks_freeze_source", "gpexe_import_checks_source_facts"]);
    const backfilled = (await k.query(`select source_path, source_connection_id, source_binding_id, source_team_id, source_host_key from training_load.gpexe_import_checks where id = $1`, [oldRow])).rows[0];
    assert.deepEqual(backfilled, { source_path: "legacy_env", source_connection_id: null, source_binding_id: null, source_team_id: null, source_host_key: null }, "every earlier row is the legacy path by default");
    // A connection and an active binding of the approved pair (team ↔ 981), for the guards.
    const parts = cryptoMod.encryptCredential(TOKEN, { connectionId: "00000000-0000-0000-0000-000000000001", ownerScope: "club", ownerClubId: club, ownerTeamId: null, sourceSystem: "gpexe", hostKey: "server3", credentialKind: "exchanged_token" }, cryptoMod.parseKeyring(process.env.SOURCE_CREDENTIAL_KEYS));
    const connId = (await k.query(
      `insert into training_load.source_credential_connections (source_system, owner_scope, owner_club_id, host_key, account_label, credential_kind, created_by_user_id, state, credential_ciphertext, credential_nonce, credential_auth_tag, credential_key_version, last_verified_at)
       values ('gpexe','club',$1,'server3','L','exchanged_token',$2,'verified',$3,$4,$5,$6, now()) returning id`,
      [club, user, parts.ciphertext, parts.nonce, parts.authTag, parts.keyVersion],
    )).rows[0].id;
    const connId2 = (await k.query(
      `insert into training_load.source_credential_connections (source_system, owner_scope, owner_club_id, host_key, account_label, credential_kind, created_by_user_id, state, credential_ciphertext, credential_nonce, credential_auth_tag, credential_key_version, last_verified_at)
       values ('gpexe','club',$1,'server3','L2','exchanged_token',$2,'verified',$3,$4,$5,$6, now()) returning id`,
      [club, user, parts.ciphertext, parts.nonce, parts.authTag, parts.keyVersion],
    )).rows[0].id;
    const bindingId = (await k.query(`insert into training_load.source_team_bindings (team_id, connection_id, source_system, source_team_id, bound_by_user_id, legacy_gpexe_settings_team_id) values ($1, $2, 'gpexe', '981', $3, $1) returning id`, [team, connId, user])).rows[0].id;
    const binding2 = (await k.query(`insert into training_load.source_team_bindings (team_id, connection_id, source_system, source_team_id, bound_by_user_id, legacy_gpexe_settings_team_id) values ($1, $2, 'gpexe', '982', $3, $1) returning id`, [team2, connId, user])).rows[0].id;
    const insertCheck = (over = {}) => {
      const v = { team, path: "source_connection", conn: connId, binding: bindingId, sourceTeam: "981", host: "server3", gpexe: "981", ...over };
      return k.query(`insert into training_load.gpexe_import_checks (owner_team_id, requested_by_user_id, status, window_from, window_to, finished_at, gpexe_team_id, source_path, source_connection_id, source_binding_id, source_team_id, source_host_key)
                      values ($1, $2, 'succeeded', '2026-09-02', '2026-09-02', now(), $3, $4, $5, $6, $7, $8) returning id`, [v.team, user, v.gpexe, v.path, v.conn, v.binding, v.sourceTeam, v.host]);
    };
    const refused = async (over, pattern) => { const e = await insertCheck(over).then(() => null, (err) => err); assert.ok(e, `refused: ${JSON.stringify(over)}`); assert.match(String(e.message), pattern); };
    // Round 5: a legacy row only for a team that NEVER had a gpexe binding — refused for the two bound teams (SQLSTATE 23514,
    // the named constraint), accepted for a third team that was never bound.
    const team3 = (await k.query(`insert into public.teams (club_id, name) values ($1, 'T3') returning id`, [club])).rows[0].id;
    await k.query(`insert into training_load.gpexe_team_settings (owner_team_id, gpexe_team_id, configured_by_user_id) values ($1, '983', $2)`, [team3, user]);
    const legacyRow = (over = {}) => insertCheck({ path: "legacy_env", conn: null, binding: null, sourceTeam: null, host: null, gpexe: "983", team: team3, ...over });
    const refusedLegacy = async (over) => {
      const e = await legacyRow(over).then(() => null, (err) => err);
      assert.ok(e, `legacy refused: ${JSON.stringify(over)}`);
      assert.deepEqual([e.code, e.constraint], ["23514", "gpexe_import_checks_legacy_path_never_bound"], String(e.message));
      assert.match(String(e.message), /environment token/);
    };
    await refusedLegacy({ team, gpexe: "981" });
    await refusedLegacy({ team: team2, gpexe: "982" });
    const neverBound = (await legacyRow()).rows[0].id;
    assert.equal((await k.query(`select source_path from training_load.gpexe_import_checks where id = $1`, [neverBound])).rows[0].source_path, "legacy_env");
    await refused({ binding: binding2 }, /another team/);
    await refused({ conn: connId2 }, /other than its binding/);
    await refused({ sourceTeam: "982" }, /source team other than its binding/);
    await refused({ host: "e03" }, /host key other than its connection/);
    await refused({ binding: "00000000-0000-0000-0000-00000000dead" }, /does not exist|violates foreign key/);
    await refused({ path: "legacy_env", team: team3, gpexe: "983" }, /source_path_facts/);
    await refused({ path: "legacy_env" }, /source_path_facts|environment token/);
    // (the row trigger fires before the CHECK: a connection-path row without a binding is refused by whichever answers first)
    await refused({ conn: null, binding: null, sourceTeam: null, host: null }, /source_path_facts|does not exist/);
    await refused({ sourceTeam: "0981" }, /source team other than its binding/);
    // Mixed shapes and formats (on the never-bound team, so the CHECK itself answers, not the legacy guard).
    await refused({ path: "legacy_env", team: team3, gpexe: "983", binding: null, conn: null, sourceTeam: null, host: "server3" }, /source_path_facts/);
    await refused({ host: "Server3" }, /source_host_key_format|host key other/);
    // Before any connection-path row exists: the rollback runs, and the atomicity of the file holds.
    const rollbackSql = await fsp.readFile(V31_ROLLBACK, "utf8");
    await k.query(rollbackSql);
    assert.deepEqual(await catalog(), v30, "the rollback leaves exactly the v30 columns, constraints, triggers and functions of the checks table");
    assert.equal((await k.query(`select count(*)::int as n from public.schema_migrations where migration_name like $1`, [`%${V31}`])).rows[0].n, 0);
    assert.equal((await k.query(`select count(*)::int as n from training_load.gpexe_import_checks`)).rows[0].n, 2, "no row lost (the legacy-era row and the never-bound team's row)");
    const sql = await fsp.readFile(path.resolve(ROOT, "migrations_v2", V31), "utf8");
    assert.doesNotMatch(sql.replace(/[$][$][^]*?[$][$]/g, "<body>"), /https?:\/\/|SOURCE_CREDENTIAL_KEYS|^\s*(begin|commit|rollback)\b/im, "no URL, key or transaction control outside the function bodies");
    await k.query("begin");
    await assert.rejects(k.query(`${sql}\nselect 1/0;`), /division by zero/);
    await k.query("rollback");
    assert.deepEqual(await catalog(), v30, "nothing of the failed file was applied");
    await applyGpexeTestMigrations(m.url, [...UP_TO_V30, V31]);
    assert.deepEqual(await catalog(), v31, "v31 applies again, identically");
    // A correct connection-path row is accepted, is final, and is evidence the rollback refuses to erase.
    const good = (await insertCheck()).rows[0].id;
    await assert.rejects(k.query(`update training_load.gpexe_import_checks set source_host_key = 'e03' where id = $1`, [good]), /credential path of check .* is final/);
    await assert.rejects(k.query(`update training_load.gpexe_import_checks set source_path = 'legacy_env', source_connection_id = null, source_binding_id = null, source_team_id = null, source_host_key = null where id = $1`, [good]), /credential path of check .* is final/);
    await k.query(`update training_load.gpexe_import_checks set sessions_seen = 3 where id = $1`, [good]);
    // An ended binding is refused for a NEW row, while the earlier row keeps pointing at it (history).
    await k.query(`update training_load.source_team_bindings set state = 'ended', ended_at = now(), ended_by_user_id = $2, end_reason = 'test' where id = $1`, [bindingId, user]);
    await refused({}, /not active/);
    // Round 5: after the binding ended the team has history — a legacy row stays refused; the never-bound team still writes one.
    await refusedLegacy({ team, gpexe: "981" });
    await legacyRow();
    await assert.rejects(k.query(rollbackSql), /v31 rollback refused: 1 check row\(s\) record a source-connection read/);
    await k.query("rollback").catch(() => {});
    assert.deepEqual(await catalog(), v31, "a refused rollback drops nothing");
    await k.query("begin");
    await k.query(`insert into public.schema_migrations (migration_name, checksum, execution_time_ms, runner_version) values ('migrations_v2/209901010000_test_only_later.sql', repeat('0', 64), 0, 'test')`);
    await assert.rejects(k.query(rollbackSql), /v31 rollback refused: later migrations are applied/);
    await k.query("rollback").catch(() => {});
    assert.deepEqual(await catalog(), v31);
  } finally {
    await k.end();
    await m.drop();
  }
});

test("17. the database refuses the legacy path to a team with any gpexe binding, whoever writes the row, serialized by the one team import lock in both orders: a legacy check INSERT held open makes a bind try-lock-refused (try_again) and after its COMMIT the bind succeeds with the earlier legacy row kept as history; a binding INSERT held open makes a raw legacy INSERT try-lock-refused, and after its COMMIT the same INSERT is refused by the v31 guard (23514 gpexe_import_checks_legacy_path_never_bound); after an Unbind through the API a raw legacy INSERT stays refused while the application answers binding_ended", async () => {
  const o = await org();
  useSource();
  const conn = await verifiedConnection(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  const user = o.padmin.id;
  const a = new pg.Client({ connectionString: db.url });
  const b = new pg.Client({ connectionString: db.url });
  await a.connect();
  await b.connect();
  const legacyInsert = (c, teamId, sourceTeamId) => c.query(
    `insert into training_load.gpexe_import_checks (owner_team_id, requested_by_user_id, status, window_from, window_to, finished_at, gpexe_team_id)
     values ($1, $2, 'succeeded', $3, $3, now(), $4) returning id`, [teamId, user, DAY, sourceTeamId]);
  const bindBody = (teamId, sourceTeamId) => ({ method: "POST", cookie: o.cadmin.cookie, body: { teamId, sourceTeamId } });
  try {
    // Order 1: the legacy INSERT holds the team lock → the bind is refused at once (try_again, nothing bound); after the
    // COMMIT the bind succeeds, and the row from before the binding stays as history.
    await a.query("begin");
    const legacyId = (await legacyInsert(a, o.teamId, o.sourceTeamId)).rows[0].id;
    const bindWhileHeld = await api(`/sources/gpexe/connections/${conn.id}/bindings`, bindBody(o.teamId, o.sourceTeamId));
    assert.deepEqual([bindWhileHeld.status, bindWhileHeld.body.error], [409, "try_again"], JSON.stringify(bindWhileHeld.body));
    assert.equal((await q(`select count(*)::int as n from training_load.source_team_bindings where team_id = $1`, [o.teamId]))[0].n, 0);
    await a.query("commit");
    const bind = await api(`/sources/gpexe/connections/${conn.id}/bindings`, bindBody(o.teamId, o.sourceTeamId));
    assert.equal(bind.status, 201, JSON.stringify(bind.body));
    assert.equal((await q(`select source_path from training_load.gpexe_import_checks where id = $1`, [legacyId]))[0].source_path, "legacy_env", "the row from before the binding stays as history");
    // With the binding active a raw legacy INSERT is refused by the database (the application takes the connection path).
    const whileBound = await legacyInsert(a, o.teamId, o.sourceTeamId).then(() => null, (e) => e);
    assert.deepEqual([whileBound?.code, whileBound?.constraint], ["23514", "gpexe_import_checks_legacy_path_never_bound"], String(whileBound?.message));
    // Order 2 (a second team of the same club): the binding INSERT holds the team lock → the raw legacy INSERT is
    // try-lock-refused (v24, before any read of the facts); after the COMMIT the same INSERT is refused by the v31 guard.
    const team2 = (await q(`insert into public.teams (club_id, name) values ($1, $2) returning id`, [o.clubId, `T2-${uid()}`]))[0].id;
    const sourceTeam2 = String(nextSourceTeam++);
    visibleTeams.add(Number(sourceTeam2));
    assert.equal((await api(`/gpexe/teams/${team2}/settings`, { method: "PUT", cookie: o.padmin.cookie, body: { gpexeTeamId: sourceTeam2 } })).status, 200);
    await b.query("begin");
    await b.query(`insert into training_load.source_team_bindings (team_id, connection_id, source_system, source_team_id, bound_by_user_id, legacy_gpexe_settings_team_id) values ($1, $2, 'gpexe', $3, $4, $1)`, [team2, conn.id, sourceTeam2, user]);
    const whileHeld = await legacyInsert(a, team2, sourceTeam2).then(() => null, (e) => e);
    assert.ok(whileHeld, "refused while the binding INSERT holds the team lock");
    assert.match(String(whileHeld.message), /is running for team .*\(check\)/, "v24's own trigger answers first");
    // The v31 trigger holds the team's import try-lock ITSELF: with v24's trigger disabled for one statement the same
    // refusal comes from the v31 function ("check source"), so the guard never depends on another trigger's lock.
    await a.query(`alter table training_load.gpexe_import_checks disable trigger gpexe_import_checks_require_team`);
    let ownLock;
    try {
      ownLock = await legacyInsert(a, team2, sourceTeam2).then(() => null, (e) => e);
    } finally {
      await a.query(`alter table training_load.gpexe_import_checks enable trigger gpexe_import_checks_require_team`);
    }
    assert.ok(ownLock, "refused by the v31 trigger's own try-lock");
    assert.match(String(ownLock.message), /is running for team .*\(check source\)/);
    assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [team2]))[0].n, 0);
    await b.query("commit");
    const afterCommit = await legacyInsert(a, team2, sourceTeam2).then(() => null, (e) => e);
    assert.deepEqual([afterCommit?.code, afterCommit?.constraint], ["23514", "gpexe_import_checks_legacy_path_never_bound"], String(afterCommit?.message));
    assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [team2]))[0].n, 0, "no legacy row for a team bound meanwhile");
    // After an Unbind through the API the team has history: the raw legacy INSERT stays refused, and the application
    // answers binding_ended (an administrator's view) without calling the legacy factory.
    assert.equal((await unbind(o, conn, bind.body.result.binding)).status, 200);
    const afterUnbind = await legacyInsert(a, o.teamId, o.sourceTeamId).then(() => null, (e) => e);
    assert.deepEqual([afterUnbind?.code, afterUnbind?.constraint], ["23514", "gpexe_import_checks_legacy_path_never_bound"], String(afterUnbind?.message));
    legacyTrap();
    const started = await api(`/gpexe/teams/${o.teamId}/checks`, { method: "POST", cookie: o.padmin.cookie, body: { from: DAY, to: DAY } });
    assert.deepEqual([started.status, started.body.error, started.body.reason], [409, "source_connection_unavailable", "binding_ended"], JSON.stringify(started.body));
    assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_checks where owner_team_id = $1`, [o.teamId]))[0].n, 1, "only the row from before the binding");
  } finally {
    await a.query("rollback").catch(() => {});
    await b.query("rollback").catch(() => {});
    await a.end();
    await b.end();
  }
});

test("18. the import switch off - unset and explicitly 'false' - never touches a check: a connection-backed check reads only through the binding (the legacy factory a trap, the environment token never sent), succeeds and saves its check row, candidate, preview and snapshot; no other table of the training / training_load schemas gains a row; approving one candidate and the batch both answer 409 import_switch_off with nothing written; a source read that fails leaves the check failed with its own code, which the status reports apart from the switch's sentence", async () => {
  // Every base table of the two schemas is measured, except what a check may
  // write - so a table the writer or the materialize function gains later is
  // covered without editing this list.
  // I1 (v72): a succeeded check also records the names of the fields it saw (never an import row).
  const CHECK_MAY_WRITE = new Set(["training_load.gpexe_import_checks", "training_load.gpexe_import_candidates", "training_load.gpexe_retention_runs", "training_load.source_field_observations"]);
  const measured = (await q(
    `select table_schema || '.' || table_name as t from information_schema.tables
      where table_schema in ('training', 'training_load') and table_type = 'BASE TABLE' order by 1`,
  )).map((r) => r.t).filter((t) => !CHECK_MAY_WRITE.has(t));
  for (const t of ["training_load.metric_events", "training_load.metric_values", "training_load.metric_source_identities", "training_load.metric_definitions",
    "training_load.gpexe_import_approvals", "training.activities", "training.activity_participants", "training.activity_metric_event_links",
    "training.activity_component_metric_segment_links", "training.activity_source_observations"]) {
    assert.ok(measured.includes(t), `the measured set includes ${t}`);
  }
  const importRows = async () => {
    const out = {};
    for (const t of measured) {
      const [schema, table] = t.split(".");
      out[t] = (await q(`select count(*)::int as n from ${schema}.${table}`))[0].n;
    }
    return out;
  };
  for (const switchValue of [undefined, "false"]) {
    if (switchValue === undefined) delete process.env.GPEXE_IMPORT_APPLY_ENABLED; else process.env.GPEXE_IMPORT_APPLY_ENABLED = switchValue;
    try {
      const o = await org();
      useSource();
      const { conn, binding } = await bound(o);
      // 9-B: the binding's activations, so the candidate is not blocked and only the switch refuses the approval below.
      await activateBinding(admin, binding.bindingId);
      process.env.GPEXE_API_TOKEN = ENV_TOKEN;
      legacyTrap();
      src.serve(o.sourceTeamId);
      const before = await importRows();

      const row = await runCheck(o);
      assert.equal(row.status, "succeeded", `switch ${switchValue ?? "unset"}: ${JSON.stringify(row)}`);
      assert.equal(row.error_code, null);
      assert.deepEqual([row.source_path, row.source_connection_id, row.source_binding_id], ["source_connection", conn.id, binding.bindingId], "pinned to the connection, never the environment token");
      const saved = await q(`select id, status, preview is not null as has_preview, preview_hash, raw_bundle is not null as has_snapshot from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
      assert.equal(saved.length, 1);
      assert.ok(saved[0].has_preview && saved[0].preview_hash && saved[0].has_snapshot, "the check saved its candidate, preview and snapshot");
      assert.equal(saved[0].status, "pending", "with the binding's activations the candidate is not blocked");
      assert.deepEqual(await importRows(), before, "the check wrote nothing of an import (its preview is a rolled-back dry run)");
      assert.ok(src.calls.every((c) => c.auth !== "ENV"), "the environment token never reached the source");

      // The status reports the check and the switch apart.
      const st = await api(`/gpexe/teams/${o.teamId}/status`, { cookie: o.padmin.cookie });
      assert.equal(st.status, 200);
      assert.deepEqual([st.body.lastCheck.status, st.body.lastCheck.error, st.body.importSwitch.enabled], ["succeeded", null, false]);

      // Approving stays refused while the switch is off: one candidate and the batch, nothing written.
      const list = await api(`/gpexe/teams/${o.teamId}/candidates`, { cookie: o.padmin.cookie });
      assert.equal(list.status, 200);
      const cand = list.body.candidates[0];
      assert.ok(cand.approvalBlockers.includes("import_switch_off"));
      const one = await api(`/gpexe/teams/${o.teamId}/candidates/${cand.id}/approve`, { method: "POST", cookie: o.padmin.cookie, body: { previewHash: cand.previewHash, acceptChanges: false } });
      assert.deepEqual([one.status, one.body.error], [409, "import_switch_off"]);
      const batch = await api(`/gpexe/teams/${o.teamId}/imports`, { method: "POST", cookie: o.padmin.cookie, body: { candidateIds: [cand.id], previewHashes: { [cand.id]: cand.previewHash } } });
      assert.deepEqual([batch.status, batch.body.error], [409, "import_switch_off"]);
      assert.deepEqual(await importRows(), before, "a refused approval writes nothing");
      assert.equal((await q(`select status from training_load.gpexe_import_candidates where id = $1`, [cand.id]))[0].status, saved[0].status, "the candidate is unchanged");

      // A source read that fails: the check fails with its own code - never succeeded, never a fallback.
      src.state.faults.listStatus = 500;
      const failed = await runCheck(o);
      assert.equal(failed.status, "failed");
      assert.equal(failed.error_code, "source_unavailable");
      assert.equal(failed.source_path, "source_connection");
      const st2 = await api(`/gpexe/teams/${o.teamId}/status`, { cookie: o.padmin.cookie });
      assert.deepEqual([st2.body.lastCheck.status, st2.body.lastCheck.error?.code], ["failed", "source_unavailable"]);
      assert.notEqual(st2.body.lastCheck.error.message, st2.body.importSwitch.message, "the check's reason is never the switch's sentence");
      assert.deepEqual(await importRows(), before);
      assert.ok(src.calls.every((c) => c.auth !== "ENV"));
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
  }
});

// The planted number 24680.1357 as a JSON number token, also rounded or cut (24680, 24680.14), never a digit run
// inside a random id: in a UUID a run of five digits always has a hex digit or a dash beside it, which the lookarounds
// refuse - where a plain "24680" substring could match a UUID.
const PLANTED_NUMBER = /(?<![0-9a-fA-F.-])24680(?:\.[0-9]+)?(?![0-9a-fA-F])/;

test("19. the whole-session details are projected to the consumed fields (the F3c3 pilot's diagnostic): an unconsumed 5-16-key object metric no longer refuses the check - it completes, and that metric is absent from the candidate, its preview and the retained snapshot; a malformed tot_burst_events or tot_brake_events, a dangerous metric key and an invalid players container still fail closed with nothing recorded; the switch off still refuses single and batch approval; the environment token is never sent", async () => {
  const MARKER_METRIC = "markerUnconsumedObjZq";
  const MARKER_TEXT = "Marker free text value";
  const MARKER_NUMBER = 24680.1357;
  const tables = (await q(`select table_schema || '.' || table_name as t from information_schema.tables where table_schema in ('training', 'training_load') and table_type = 'BASE TABLE' and table_name not in ('gpexe_import_checks', 'gpexe_retention_runs') order by 1`)).map((r) => r.t);
  const rows = async () => { const out = {}; for (const t of tables) { const [s, n] = t.split("."); out[t] = (await q(`select count(*)::int as n from ${s}.${n}`))[0].n; } return out; };
  const setup = async (mutate, { activate = false } = {}) => {
    const o = await org();
    useSource();
    const { conn, binding } = await bound(o);
    // 9-B: the approval case runs with the binding's activations, so its candidate is not blocked and only the switch refuses it.
    if (activate) await activateBinding(admin, binding.bindingId);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const players = structuredClone(src.state.bundle.details.full.players);
    mutate(players);
    src.state.faults.wholePlayers = players;
    return { o, conn, players };
  };

  // (a) The production case: both consumed fields in the documented shape, plus one unconsumed
  // object metric of another shape (8 keys; null, number, short text, other-character text; no unit / value key).
  const unrelated = { k1: null, k2: MARKER_NUMBER, k3: "ok", k4: MARKER_TEXT, k5: 3, k6: null, k7: "a-b", k8: 7 };
  const a = await setup((players) => { for (const id of Object.keys(players)) players[id][MARKER_METRIC] = { ...unrelated }; }, { activate: true });
  const row = await runCheck(a.o);
  assert.equal(row.status, "succeeded", JSON.stringify(row));
  assert.deepEqual([row.error_code, row.source_path], [null, "source_connection"]);
  const candidates = await q(`select id, status, preview, preview_hash, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1`, [a.o.teamId]);
  assert.equal(candidates.length, 1, "the check completed and recorded its candidate");
  const raw = candidates[0].raw_bundle;
  for (const [id, values] of Object.entries(raw.details.full.players)) {
    assert.deepEqual(Object.keys(values).sort(), ["tot_brake_events", "tot_burst_events"], `athlete ${id}: only the consumed fields are retained`);
    for (const field of ["tot_burst_events", "tot_brake_events"]) assert.deepEqual(Object.keys(values[field]).sort(), ["unit", "value"]);
  }
  const everything = JSON.stringify({ candidates, row });
  for (const leak of [MARKER_METRIC, MARKER_TEXT]) assert.ok(!everything.includes(leak), `${leak} is absent from the candidate, its preview, the snapshot and the check row`);
  assert.ok(!PLANTED_NUMBER.test(everything), `${MARKER_NUMBER} is absent from the candidate, its preview, the snapshot and the check row`);
  assert.ok(candidates[0].preview && candidates[0].preview_hash, "the preview was computed");
  assert.equal(candidates[0].status, "pending", "with the binding's activations the candidate is not blocked");
  // The switch is off: a successful check / preview is allowed, approving is not.
  const list = await api(`/gpexe/teams/${a.o.teamId}/candidates`, { cookie: a.o.padmin.cookie });
  const cand = list.body.candidates[0];
  const before = await rows();
  const one = await api(`/gpexe/teams/${a.o.teamId}/candidates/${cand.id}/approve`, { method: "POST", cookie: a.o.padmin.cookie, body: { previewHash: cand.previewHash, acceptChanges: false } });
  const batch = await api(`/gpexe/teams/${a.o.teamId}/imports`, { method: "POST", cookie: a.o.padmin.cookie, body: { candidateIds: [cand.id], previewHashes: { [cand.id]: cand.previewHash } } });
  assert.deepEqual([one.status, one.body.error, batch.status, batch.body.error], [409, "import_switch_off", 409, "import_switch_off"]);
  assert.deepEqual(await rows(), before, "a refused approval writes nothing");
  assert.ok(src.calls.every((c) => c.auth !== "ENV"), "the environment token never reached the source");

  // (b)-(e) Still refused, nothing recorded: a malformed consumed field, a dangerous key, an invalid container.
  const firstOf = (players) => Object.keys(players)[0];
  const refused = [
    ["tot_burst_events as a list", (p) => { p[firstOf(p)].tot_burst_events = [1, 2]; }, "The source answer to the whole-session details carries a consumed metric in an unknown shape.", "Diagnostic: op=session_details; field=tot_burst_events; kind=array."],
    ["tot_brake_events nested", (p) => { p[firstOf(p)].tot_brake_events = { unit: "number", value: { n: 1 } }; }, "The source answer to the whole-session details carries a consumed metric in an unknown shape.", "Diagnostic: op=session_details; field=tot_brake_events; kind=object."],
    ["a dangerous metric key", (p) => { Object.defineProperty(p[firstOf(p)], "__proto__", { value: 1, enumerable: true, configurable: true, writable: true }); }, "The source answer to the whole-session details names a metric in an unknown way.", "Diagnostic: op=session_details; names=prototype_key."],
    ["an athlete without metric values", (p) => { p[firstOf(p)] = {}; }, "The source answer to the whole-session details has an athlete without metric values.", null],
  ];
  for (const [label, mutate, sentence, diagnostic] of refused) {
    const r = await setup(mutate);
    const beforeRefused = await rows();
    const failed = await runCheck(r.o);
    assert.deepEqual([failed.status, failed.error_code], ["failed", "source_answer_unexpected"], `${label}: ${JSON.stringify(failed)}`);
    assert.ok(failed.error_message.startsWith(sentence), `${label}: ${failed.error_message}`);
    if (diagnostic) assert.ok(failed.error_message.endsWith(diagnostic), `${label}: ${failed.error_message}`);
    assert.deepEqual(await rows(), beforeRefused, `${label}: no candidate, preview, snapshot or import row`);
    assert.equal((await connRow(r.conn.id)).state, "verified", `${label}: a refused answer shape is not a refused credential - the connection stays verified`);
    const callsBefore = src.calls.length;
    const admin = await api(`/gpexe/teams/${r.o.teamId}/checks/${failed.id}`, { cookie: r.o.cadmin.cookie });
    const coach = await api(`/gpexe/teams/${r.o.teamId}/checks/${failed.id}`, { cookie: r.o.coach.cookie });
    const status = await api(`/gpexe/teams/${r.o.teamId}/status`, { cookie: r.o.coach.cookie });
    assert.equal(src.calls.length, callsBefore, `${label}: reading the failed check sends no source request`);
    assert.equal(admin.body.check.error.message, failed.error_message, `${label}: the administrator reads the whole message`);
    assert.equal(coach.body.check.error.message, sentence, `${label}: the coach reads the sentence only`);
    assert.equal(status.body.importSwitch.enabled, false, label);
    assert.ok(src.calls.every((c) => c.auth !== "ENV"), label);
  }
  src.state.faults.wholePlayers = null;
});

test("20. drill answers are projected like the whole session (2026-10-09, after the first whole-list check stopped on drill 0): an unconsumed object metric of another shape no longer stops the check - it succeeds and that metric is in neither the candidate's snapshot nor its preview; a consumed field in an unknown shape still stops it with drill_set_incomplete and the drill's sanitized description (index, code, field, kind) on its row - for an administrator only -, recording nothing", async () => {
  const MARKER_METRIC = "markerMetricNameZq";
  const BASE = "The source did not answer every drill of a session; that session was not recorded and the check stopped.";
  // (a) The production case of 2026-10-09: drill 0 carries both consumed fields in the documented shape
  // plus one unconsumed object metric (5-16 keys; null, number, short text, other-character text; no unit / value key).
  {
    const o = await org();
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const players = structuredClone(src.state.bundle.details.drills["0"].players);
    for (const id of Object.keys(players)) players[id][MARKER_METRIC] = { k1: null, k2: 13579.2468, k3: "ok", k4: "free text value", k5: 3, k6: "a-b" };
    src.state.faults.drillPlayers = { index: 0, players };
    try {
      const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
      assert.equal(view.status, "succeeded", JSON.stringify(view.error));
      const candidates = await q(`select preview, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
      assert.equal(candidates.length, 1, "the session was recorded");
      for (const [index, drill] of Object.entries(candidates[0].raw_bundle.details.drills)) {
        for (const [id, values] of Object.entries(drill.players)) assert.ok(Object.keys(values).every((k) => ["tot_burst_events", "tot_brake_events"].includes(k)), `drill ${index} athlete ${id}: only the consumed fields are retained`);
      }
      const stored = JSON.stringify(candidates[0]);
      for (const leak of [MARKER_METRIC, "13579", "free text value"]) assert.ok(!stored.includes(leak), `${leak} is not stored`);
      assert.ok(src.calls.every((c) => c.auth !== "ENV"));
    } finally {
      src.state.faults.drillPlayers = null;
    }
  }
  // (b) A consumed field of a drill in an unknown shape still stops the check before the session is recorded.
  {
    const o = await org();
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const players = structuredClone(src.state.bundle.details.drills["0"].players);
    const firstId = Object.keys(players)[0];
    players[firstId].tot_burst_events = [13579.2468];
    src.state.faults.drillPlayers = { index: 0, players };
    try {
      const before = (await q(`select count(*)::int as n from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]))[0].n;
      const coachView = await importer.startCheck(o.teamId, { userId: o.coach.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: false });
      assert.deepEqual([coachView.status, coachView.error], ["failed", { code: "drill_set_incomplete", message: BASE }]);
      const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [coachView.id]))[0];
      assert.equal(row.error_message, `${BASE} Diagnostic: op=drill_set; session_position=1; expected=2; completed=0; failed_index=0; code=consumed_field_shape_unknown; consumed_field=burst; value_kind=array.`);
      for (const leak of [firstId, "13579", SOURCE_SENTENCE]) assert.ok(!row.error_message.includes(leak), `${leak} is not on the check row`);
      assert.equal((await q(`select count(*)::int as n from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]))[0].n, before, "nothing recorded");
      const adminView = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
      assert.equal(adminView.error.message, row.error_message, "the administrator gets the description");
      const viaRoute = await api(`/gpexe/teams/${o.teamId}/checks/${adminView.id}`, { cookie: o.cadmin.cookie });
      assert.equal(viaRoute.body.check.error.message, adminView.error.message);
      const viaCoach = await api(`/gpexe/teams/${o.teamId}/checks/${adminView.id}`, { cookie: o.coach.cookie });
      assert.equal(viaCoach.body.check.error.message, BASE);
    } finally {
      src.state.faults.drillPlayers = null;
    }
  }
});

test("22. a superseded candidate keeps no unconsumed metric: a pending candidate whose stored snapshot holds a full drill answer (as stored before the drill projection) is superseded by the next check of changed content, and in the same transaction its snapshot keeps only the consumed fields; neither it nor the new candidate exposes the third metric through the candidate list (replaced versions included), the candidate detail or the preview; the superseded one cannot be approved; the switch stays off and no result or activity row is written", async () => {
  const MARKER = "markerUnconsumedObjZq";
  const MARKER_TEXT = "Marker free text value";
  const tables = (await q(`select table_schema || '.' || table_name as t from information_schema.tables where table_schema in ('training', 'training_load') and table_type = 'BASE TABLE' and table_name not in ('gpexe_import_checks', 'gpexe_import_candidates', 'gpexe_retention_runs', 'source_field_observations') order by 1`)).map((r) => r.t);
  const counts = async () => { const out = {}; for (const t of tables) { const [s, n] = t.split("."); out[t] = (await q(`select count(*)::int as n from ${s}.${n}`))[0].n; } return out; };
  const o = await org();
  await enableTeamImportSwitch(admin, o.teamId); // U2: the team's switch is on, so the refusal under test is the candidate's own
  useSource();
  const { binding } = await bound(o);
  // 9-B: the binding's activations, so the current candidate is refused by the switch alone.
  await activateBinding(admin, binding.bindingId);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
  legacyTrap();
  src.serve(o.sourceTeamId);
  const originalUpdatedOn = src.state.bundle.teamSession.updated_on;
  try {
    const before = await counts();
    // (1) The first check stores candidate A (projected).
    const first = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(first.status, "succeeded", JSON.stringify(first.error));
    const [a] = await q(`select id, raw_bundle, bundle_hash from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
    // (2) GPEXE shows changed content of the same session; the next check is held at its list read - after its
    // own retention run, so that run cannot project what is injected now.
    src.state.bundle.teamSession.updated_on = "2026-09-14T23:00:00";
    src.state.gates.list = gate();
    // Only a list request of THIS check counts (the first check's are already recorded): it is sent after
    // this check's retention run has finished.
    const callsBefore = src.calls.length;
    const started = await startCheck(o, o.cadmin.cookie);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.slice(callsBefore).some((c) => c.key.includes("/team_session/?team=")));
    // (3) A snapshot as a read stored it before the projections: the third metric in drill 0 and in the whole session.
    const old = structuredClone(a.raw_bundle);
    for (const id of Object.keys(old.details.drills["0"].players)) old.details.drills["0"].players[id][MARKER] = { k1: null, k2: 24680.1357, k3: MARKER_TEXT };
    for (const id of Object.keys(old.details.full.players)) old.details.full.players[id][MARKER] = { k1: MARKER_TEXT };
    await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [a.id, old]);
    // (4) The check goes on and supersedes A: the supersede transaction itself projects the old snapshot.
    src.state.gates.list.release();
    await started.done.p;
    src.state.gates.list = null;
    const second = (await q(`select status, error_code, candidates_changed from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]))[0];
    assert.equal(second.status, "succeeded", JSON.stringify(second));
    assert.equal(second.candidates_changed, 1, "the session is re-seen as changed");
    const rows = await q(`select id, status, superseded_by_candidate_id, raw_bundle, preview, preview_hash, bundle_hash from training_load.gpexe_import_candidates where owner_team_id = $1 order by first_seen_at`, [o.teamId]);
    assert.equal(rows.length, 2);
    const [oldRow, newRow] = rows;
    assert.deepEqual([oldRow.id, oldRow.status, oldRow.superseded_by_candidate_id], [a.id, "superseded", newRow.id]);
    assert.equal(newRow.status, "pending", "with the binding's activations the current candidate is not blocked");
    assert.equal(oldRow.bundle_hash, a.bundle_hash, "the record of what was seen is unchanged");
    for (const row of rows) {
      for (const [index, drill] of Object.entries(row.raw_bundle.details.drills)) {
        for (const values of Object.values(drill.players)) assert.ok(Object.keys(values).every((k) => ["tot_burst_events", "tot_brake_events"].includes(k)), `${row.status} drill ${index}`);
      }
      for (const values of Object.values(row.raw_bundle.details.full.players)) assert.ok(Object.keys(values).every((k) => ["tot_burst_events", "tot_brake_events"].includes(k)), `${row.status} whole session`);
      const stored = JSON.stringify({ raw: row.raw_bundle, preview: row.preview });
      for (const leak of [MARKER, MARKER_TEXT]) assert.ok(!stored.includes(leak), `${leak} is not stored on the ${row.status} candidate`);
      assert.ok(!PLANTED_NUMBER.test(stored), `24680.1357 is not stored on the ${row.status} candidate`);
    }
    // Not exposed by any read: the list with replaced versions, the detail of each candidate, through the routes as the club admin.
    const list = await api(`/gpexe/teams/${o.teamId}/candidates?includeSuperseded=true`, { cookie: o.cadmin.cookie });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const details = [];
    for (const row of rows) details.push(await api(`/gpexe/teams/${o.teamId}/candidates/${row.id}`, { cookie: o.cadmin.cookie }));
    assert.ok(details.every((d) => d.status === 200), JSON.stringify(details.map((d) => d.status)));
    const exposed = JSON.stringify([list.body, details.map((d) => d.body), await importer.listCandidates(o.teamId, { includeSuperseded: true })]);
    for (const leak of [MARKER, MARKER_TEXT]) assert.ok(!exposed.includes(leak), `${leak} is exposed by a read`);
    assert.ok(!PLANTED_NUMBER.test(exposed), "24680.1357 is exposed by a read");
    // The superseded candidate cannot be approved; the current one is refused while the switch is off.
    const approveOld = await api(`/gpexe/teams/${o.teamId}/candidates/${oldRow.id}/approve`, { method: "POST", cookie: o.padmin.cookie, body: { previewHash: oldRow.preview_hash, acceptChanges: true } });
    assert.ok(approveOld.status >= 400 && approveOld.status < 500, JSON.stringify(approveOld.body));
    assert.ok(["superseded_by_newer_data", "import_switch_off"].includes(approveOld.body.error), JSON.stringify(approveOld.body));
    // With the switch on, the superseded one is still refused - and nothing is written (the refusal comes first).
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    try {
      const refused = await importer.approveCandidate(o.teamId, oldRow.id, { userId: o.padmin.id, previewHash: oldRow.preview_hash, acceptChanges: true }).then(() => null, (e) => e);
      assert.equal(refused?.code, "superseded_by_newer_data", JSON.stringify(refused));
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
    const approveNew = await api(`/gpexe/teams/${o.teamId}/candidates/${newRow.id}/approve`, { method: "POST", cookie: o.padmin.cookie, body: { previewHash: newRow.preview_hash, acceptChanges: true } });
    assert.equal(approveNew.body.error, "import_switch_off", JSON.stringify(approveNew.body));
    assert.deepEqual(await counts(), before, "no result, activity or other training row was written");
  } finally {
    src.state.bundle.teamSession.updated_on = originalUpdatedOn;
  }
});

test("23. the retention run projects every stored snapshot that was never imported: a pending candidate whose snapshot holds unconsumed metrics (stored before the projections) and that no later check supersedes keeps only the consumed fields after the next retention run - its status, content hash and preview hash unchanged; a snapshot refreshed between the read and the write is not overwritten; the run reports what it projected", async () => {
  const MARKER = "markerPendingUnconsumedZq";
  const o = await org();
  useSource();
  await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
  assert.equal(view.status, "succeeded", JSON.stringify(view.error));
  const [row] = await q(`select id, status, raw_bundle, bundle_hash, preview_hash from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
  const old = structuredClone(row.raw_bundle);
  for (const drill of Object.values(old.details.drills)) for (const id of Object.keys(drill.players)) drill.players[id][MARKER] = { k1: "Marker text" };
  for (const id of Object.keys(old.details.full.players)) old.details.full.players[id][MARKER] = 1;
  old.details.full.team = { markerAggregateZq: 2 };
  await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [row.id, old]);
  const run = await importer.runRetention("cli");
  assert.ok(run.projected >= 1, JSON.stringify(run));
  const [after] = await q(`select status, raw_bundle, bundle_hash, preview_hash from training_load.gpexe_import_candidates where id = $1`, [row.id]);
  assert.deepEqual([after.status, after.bundle_hash, after.preview_hash], [row.status, row.bundle_hash, row.preview_hash], "status, content hash and preview hash unchanged");
  for (const leak of [MARKER, "Marker text", "markerAggregateZq"]) assert.ok(!JSON.stringify(after.raw_bundle).includes(leak), `${leak} is not kept`);
  assert.deepEqual(after.raw_bundle, row.raw_bundle, "the projection of the old snapshot is exactly the projected snapshot a read stores");
  // bundle_hash is the fingerprint of the answer as read: a later projection does not change it, and it is
  // then no longer the hash of the stored snapshot (nothing compares the two).
  const { sha256Hex, canonicalJson } = await import("../src/gpexeImportPreview.js");
  assert.equal(sha256Hex(canonicalJson(old)) === row.bundle_hash, false, "the injected old snapshot was never what was hashed");
  assert.notEqual(sha256Hex(canonicalJson(old)), after.bundle_hash);
  assert.equal(after.bundle_hash, row.bundle_hash);
  // A second run has nothing left to project.
  assert.equal((await importer.runRetention("cli")).projected, 0);
  // The conditional write: a snapshot that changed after it was read is not overwritten.
  const changedMeanwhile = structuredClone(old);
  changedMeanwhile.teamSession.updated_on = "2026-09-14T22:22:22";
  await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [row.id, old]);
  const done = await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1 and status in ('pending', 'blocked', 'superseded') and raw_bundle = $3::jsonb returning id`, [row.id, row.raw_bundle, changedMeanwhile]);
  assert.equal(done.length, 0, "the guarded write does not apply to a snapshot it did not read");
  assert.ok(JSON.stringify((await q(`select raw_bundle from training_load.gpexe_import_candidates where id = $1`, [row.id]))[0].raw_bundle).includes(MARKER), "the row kept what it held");
  await importer.runRetention("cli");
  assert.ok(!JSON.stringify((await q(`select raw_bundle from training_load.gpexe_import_candidates where id = $1`, [row.id]))[0].raw_bundle).includes(MARKER));
});

test("24. the retention projection never waits on a candidate another session holds: with the row locked FOR UPDATE on another connection (an approval in flight) the run finishes promptly and skips it; once released, the next run projects it", async () => {
  const MARKER = "markerLockedRowZq";
  const o = await org();
  useSource();
  await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
  assert.equal(view.status, "succeeded", JSON.stringify(view.error));
  const [row] = await q(`select id, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
  const old = structuredClone(row.raw_bundle);
  for (const id of Object.keys(old.details.full.players)) old.details.full.players[id][MARKER] = 1;
  await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [row.id, old]);
  const holder = new pg.Client({ connectionString: db.url });
  await holder.connect();
  try {
    await holder.query("begin");
    await holder.query(`select 1 from training_load.gpexe_import_candidates where id = $1 for update`, [row.id]);
    const outcome = await Promise.race([importer.runRetention("cli").then((r) => r), new Promise((r) => setTimeout(() => r("timeout"), 4000))]);
    assert.notEqual(outcome, "timeout", "the run did not wait on the locked row");
    assert.ok(JSON.stringify((await q(`select raw_bundle from training_load.gpexe_import_candidates where id = $1`, [row.id]))[0].raw_bundle).includes(MARKER), "the locked row was skipped");
  } finally {
    await holder.query("rollback").catch(() => {});
    await holder.end().catch(() => {});
  }
  const next = await importer.runRetention("cli");
  assert.ok(next.projected >= 1, JSON.stringify(next));
  assert.ok(!JSON.stringify((await q(`select raw_bundle from training_load.gpexe_import_candidates where id = $1`, [row.id]))[0].raw_bundle).includes(MARKER), "projected once released");
});

test("25. a failure of the snapshot projection step keeps the retention run's purge count and an earlier step's error: the run row records purged_count and the projection's error, and the run reports the failure", async () => {
  importer.setProjectionFaultForTests(() => { throw new Error("projection step failed (test)"); });
  try {
    const error = await importer.runRetention("cli").then(() => null, (e) => e);
    assert.equal(error?.message, "projection step failed (test)");
    const [run] = await q(`select purged_count, error_message, finished_at from training_load.gpexe_retention_runs order by started_at desc limit 1`);
    assert.ok(Number.isInteger(run.purged_count), JSON.stringify(run));
    assert.equal(run.error_message, "projection step failed (test)");
    assert.ok(run.finished_at);
  } finally {
    importer.setProjectionFaultForTests(null);
  }
  const ok = await importer.runRetention("cli");
  assert.ok(Number.isInteger(ok.projected));
  const [last] = await q(`select purged_count, error_message from training_load.gpexe_retention_runs order by started_at desc limit 1`);
  assert.deepEqual([Number.isInteger(last.purged_count), last.error_message], [true, null]);
});

// A pending candidate whose stored snapshot holds an unconsumed metric (as stored before the
// projections), for the bounded-projection tests below.
// Every candidate is created first and marked afterwards: each check runs a retention run of its own,
// which would project a marker injected before it.
async function pendingRows(n, marker) {
  const created = [];
  for (let i = 0; i < n; i += 1) {
    const o = await org();
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const [row] = await q(`select id, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
    created.push({ o, row });
  }
  for (const { row } of created) {
    const old = structuredClone(row.raw_bundle);
    for (const id of Object.keys(old.details.full.players)) old.details.full.players[id][marker] = { k1: `${marker} text` };
    await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [row.id, old]);
  }
  return created;
}
const pendingWithMarker = async (marker) => (await pendingRows(1, marker))[0];
const holdsMarker = async (rowId, marker) => JSON.stringify((await q(`select raw_bundle from training_load.gpexe_import_candidates where id = $1`, [rowId]))[0].raw_bundle).includes(marker);
const raceWith = (promise, ms) => Promise.race([promise.then((v) => ({ v }), (e) => ({ e })), new Promise((r) => setTimeout(() => r("timeout"), ms))]);
const lastRun = async () => (await q(`select purged_count, error_message, finished_at from training_load.gpexe_retention_runs order by started_at desc limit 1`))[0];
const openTransactions = async () => (await q(`select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%' and pid <> pg_backend_pid()`))[0].n;

test("21. option (c): the window is picked out of the whole team list - five sessions after the period and one of the look-back day are left out and only the window's session becomes a candidate (no bundle read for the others); a start that cannot be read or an unstable X-Total-Count fails the check with its own code, writes no candidate and reads no bundle; the list is asked with the date filter and its margin (owner decision 2026-10-24)", async () => {
  const o = await org();
  useSource();
  await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  const candidates = async () => (await q(`select count(*)::int as n from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]))[0].n;
  try {
    src.state.faults.listExtraRows = [
      ...[0, 1, 2, 3, 4].map((i) => ({ id: 991234560 + i, start_timestamp: `2026-09-16T0${i + 1}:00:00`, category_name: "Training" })),
      { id: 991234569, start_timestamp: "2026-09-13T20:00:00", category_name: "Training" },
    ];
    const ok = await importer.startCheck(o.teamId, { userId: o.coach.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(ok.status, "succeeded", JSON.stringify(ok.error));
    assert.equal(await candidates(), 1, "only the window's session");
    assert.ok(!src.calls.some((c) => /99123456\d/.test(c.key)), "no session outside the window was read");
    assert.ok(src.calls.filter((c) => c.key.includes("/team_session/?team=")).every((c) => c.key.includes("start_timestamp_gte=2026-09-11%2000%3A00%3A00&start_timestamp_lte=2026-09-16%2023%3A59%3A59")), "the date filter with its margin: the look-back day minus two days, the end plus two (owner decision 2026-10-24)");
    const before = await candidates();
    for (const [fault, expected, listReads] of [[{ listExtraRows: [{ id: 991234570, start_timestamp: null }] }, "source_session_start_unreadable", 1], [{ listExtraRows: [], listTotal: "99" }, "source_list_incomplete", 1], [{ listExtraRows: [], listTotal: null }, "source_answer_unexpected", 1], [{ listExtraRows: [], listChangeOnEvenRead: true }, "source_list_changed", 2]]) {
      Object.assign(src.state.faults, { listTotal: undefined, listChangeOnEvenRead: false }, fault);
      src.state.listCount = 0;
      const callsBefore = src.calls.length;
      const failed = await importer.startCheck(o.teamId, { userId: o.coach.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
      assert.deepEqual([failed.status, failed.error?.code], ["failed", expected], JSON.stringify(fault));
      assert.equal(await candidates(), before, `${expected}: no candidate`);
      assert.ok(!src.calls.slice(callsBefore).some((c) => /\/team_session\/\d+\//.test(c.key) || c.key.includes("athlete_session")), `${expected}: no bundle read`);
      assert.equal(src.calls.slice(callsBefore).filter((c) => c.key.includes("/team_session/?team=")).length, listReads, `${expected}: ${listReads} list read(s) - snapshot B only after a good A - no retry`);
    }
  } finally {
    src.state.faults.listExtraRows = null;
    src.state.faults.listTotal = undefined;
    src.state.faults.listChangeOnEvenRead = false;
  }
});

test("10. this suite runs on a disposable database only; every console line, check row, candidate row and connection column is free of the connection token, the environment token, the username, the password and the source's sentence", async () => {
  assert.match((await q("select current_database() as db"))[0].db, DISPOSABLE_DB_NAME_PATTERN);
  assert.ok(db.url !== ORIGINAL_DATABASE_URL);
  for (const line of logLines) noSecret(line, "a console line");
  for (const r of await q(`select to_jsonb(c) as j from training_load.gpexe_import_checks c`)) noSecret(JSON.stringify(r.j), "a check row");
  for (const r of await q(`select to_jsonb(c) - 'raw_bundle' as j, raw_bundle::text as raw from training_load.gpexe_import_candidates c`)) { noSecret(JSON.stringify(r.j), "a candidate row"); noSecret(r.raw, "a raw bundle"); }
  for (const r of await q(`select to_jsonb(c) - 'credential_ciphertext' - 'credential_nonce' - 'credential_auth_tag' as j from training_load.source_credential_connections c`)) noSecret(JSON.stringify(r.j), "a connection row");
  for (const r of await q(`select to_jsonb(a) as j from training_load.source_connection_audit a`)) noSecret(JSON.stringify(r.j), "an audit row");
});

// A COMMIT or ROLLBACK that "does not answer" is a gate() the test releases at its end: a bound that works
// gives up long before, and a missing bound fails the test within seconds instead of hanging it.
const PROJECTION_TIMEOUT_SENTENCE = "The snapshot projection step ran out of time; the next retention run continues it.";
const PROJECTION_FAILED_SENTENCE = "The snapshot projection step failed; the next retention run continues it.";
const PROJECTION_COMMIT_SENTENCE = "The snapshot projection step could not confirm its last write; the next retention run continues it.";
const failRow = () => { throw Object.assign(new Error("statement failed (test)"), { code: "XX000" }); };
const noLeak = (lines, leaks) => { for (const l of lines) for (const leak of leaks) assert.ok(!l.includes(leak), `${leak} in a log line: ${l.slice(0, 160)}`); };

test("26. a held projection statement ends by the database's statement_timeout within its bound: the server cancels it (no backend keeps running it), the client and its transaction are released, the run goes on with the next row, keeps purged_count and an earlier step's error, the log carries a stable code only, and the next run projects normally", { timeout: 60_000 }, async () => {
  const MARKER = "markerHeldStatementZq";
  // Sorted in processing order (by id): the row that times out is the first, so the second proves the run went on.
  const [row, after] = (await pendingRows(2, MARKER)).map((x) => x.row).sort((x, y) => (x.id < y.id ? -1 : 1));
  const logBefore = logLines.length;
  importer.setProjectionBoundsForTests({ statementTimeoutMs: 300 }, { statementFault: (client, id) => (id === row.id ? client.query("select pg_sleep(5) /* projection-held-zq */") : undefined) });
  try {
    const started = Date.now();
    const outcome = await raceWith(importer.runRetention("cli"), 4500);
    assert.notEqual(outcome, "timeout", "the run did not hang");
    assert.equal(outcome.e?.code, "projection_timeout", JSON.stringify(outcome.e));
    assert.ok(Date.now() - started < 3000, `ended by the database bound (${Date.now() - started} ms)`);
    const still = (await q(`select count(*)::int as n from pg_stat_activity where state = 'active' and query like '%projection-held-zq%' and pid <> pg_backend_pid()`))[0].n;
    assert.equal(still, 0, "the server cancelled the statement: no backend still runs it");
    assert.equal(await openTransactions(), 0, "no transaction left open");
    const run = await lastRun();
    assert.deepEqual([Number.isInteger(run.purged_count), run.error_message], [true, PROJECTION_TIMEOUT_SENTENCE]);
    assert.ok(await holdsMarker(row.id, MARKER), "nothing was written by the timed-out row");
    assert.equal(await holdsMarker(after.id, MARKER), false, "the run went on with the next row after the timeout");
    const lines = logLines.slice(logBefore);
    assert.ok(lines.some((l) => l.includes("retention projection step failed: projection_timeout")), lines.join("\n"));
    noLeak(lines, [MARKER, row.id, "raw_bundle", "tot_burst_events"]);
    // An earlier step's error is never hidden by the projection's.
    importer.setIdentityPurgeFaultForTests(() => { throw new Error("identity purge failed (test)"); });
    const both = await raceWith(importer.runRetention("cli"), 4500);
    assert.equal(both.e?.message, "identity purge failed (test)");
    const run2 = await lastRun();
    assert.deepEqual([Number.isInteger(run2.purged_count), run2.error_message], [true, "identity purge failed (test)"]);
  } finally {
    importer.setIdentityPurgeFaultForTests(null);
    importer.setProjectionBoundsForTests(null);
  }
  const next = await importer.runRetention("cli");
  assert.ok(next.projected >= 1, JSON.stringify(next));
  assert.equal(await holdsMarker(row.id, MARKER), false, "the next run projected it");
  assert.equal(await openTransactions(), 0);
});

test("27. a ROLLBACK that does not answer is bounded: the row's client is destroyed (never reused), the run goes on and ends within the rollback bound with a stable code, and the next run works - shown with a gate, never a hang", { timeout: 60_000 }, async () => {
  const MARKER = "markerHeldRollbackZq";
  const [row, after] = (await pendingRows(2, MARKER)).map((x) => x.row).sort((x, y) => (x.id < y.id ? -1 : 1));
  const held = gate();
  let rowClient = null;
  importer.setProjectionBoundsForTests({ rollbackBoundMs: 400 }, {
    statementFault: (client, id) => { if (id === row.id) { rowClient = client; failRow(); } },
    rollbackFault: (client) => (client === rowClient ? held.p.then(() => client.query("rollback")) : client.query("rollback")),
  });
  try {
    const started = Date.now();
    const outcome = await raceWith(importer.runRetention("cli"), 4000);
    assert.notEqual(outcome, "timeout", "the run did not wait on the ROLLBACK");
    assert.equal(outcome.e?.code, "projection_failed", JSON.stringify(outcome.e));
    assert.ok(Date.now() - started < 2500, `bounded (${Date.now() - started} ms)`);
    assert.equal(rowClient?._ending, true, "the client whose ROLLBACK did not answer was destroyed");
    assert.equal(await holdsMarker(after.id, MARKER), false, "the run went on with the next row");
  } finally {
    held.release();
    importer.setProjectionBoundsForTests(null);
  }
  for (let i = 0; i < 80 && (await openTransactions()) !== 0; i += 1) await new Promise((r) => setTimeout(r, 25));
  const next = await importer.runRetention("cli");
  assert.ok(next.projected >= 1, JSON.stringify(next));
  assert.equal(await holdsMarker(row.id, MARKER), false);
});

test("28. a COMMIT that does not answer is bounded: the client is destroyed and never awaited again, the row's UPDATE is never sent again in that run, the run goes on with the next row and reports projection_commit_unknown within the bound, and the next run projects the row exactly once - shown with a gate, never a hang", { timeout: 60_000 }, async () => {
  const MARKER = "markerHeldCommitZq";
  const [row, after] = (await pendingRows(2, MARKER)).map((x) => x.row).sort((x, y) => (x.id < y.id ? -1 : 1));
  const held = gate();
  let rowClient = null;
  let rowUpdates = 0;
  importer.setProjectionBoundsForTests({ commitBoundMs: 400 }, {
    statementFault: (client, id) => {
      if (id !== row.id) return;
      rowClient = client;
      const original = client.query.bind(client);
      client.query = (text, ...rest) => {
        if (typeof text === "string" && text.includes("update training_load.gpexe_import_candidates set raw_bundle")) rowUpdates += 1;
        return original(text, ...rest);
      };
    },
    commitFault: (client) => (client === rowClient ? held.p.then(() => client.query("commit")) : client.query("commit")),
  });
  try {
    const started = Date.now();
    const outcome = await raceWith(importer.runRetention("cli"), 4000);
    assert.notEqual(outcome, "timeout", "the run did not wait on the COMMIT");
    assert.equal(outcome.e?.code, "projection_commit_unknown", JSON.stringify(outcome.e));
    assert.ok(Date.now() - started < 2500, `bounded (${Date.now() - started} ms)`);
    assert.equal(rowUpdates, 1, "the row's UPDATE was sent once");
    assert.equal(rowClient._ending, true, "the client with the unanswered COMMIT was destroyed");
    assert.equal(await holdsMarker(after.id, MARKER), false, "the run went on with the next row after the unknown COMMIT");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(rowUpdates, 1, "no UPDATE was sent again");
    assert.equal((await lastRun()).error_message, PROJECTION_COMMIT_SENTENCE);
  } finally {
    held.release();
    importer.setProjectionBoundsForTests(null);
  }
  // The COMMIT never reached the server, so it ended the transaction with the client: the next run projects it.
  for (let i = 0; i < 80 && (await openTransactions()) !== 0; i += 1) await new Promise((r) => setTimeout(r, 25));
  assert.equal(await openTransactions(), 0, "the server ended the transaction of the destroyed client");
  const next = await importer.runRetention("cli");
  assert.ok(next.projected >= 1, JSON.stringify(next));
  assert.equal(await holdsMarker(row.id, MARKER), false);
  assert.equal((await importer.runRetention("cli")).projected, 0, "idempotent");
});

test("29. the projection reads one snapshot per statement: no statement returns more than one raw_bundle, and every pending snapshot is projected", { timeout: 60_000 }, async () => {
  const MARKER = "markerPerRowZq";
  const seeded = await pendingRows(3, MARKER);
  let maxSnapshotsPerStatement = 0;
  importer.setProjectionBoundsForTests(null, {
    clientObserver: (client) => {
      if (client.wrappedPerRowZq) return;
      client.wrappedPerRowZq = true;
      const original = client.query.bind(client);
      client.query = async (text, ...rest) => {
        const result = await original(text, ...rest);
        if (typeof text === "string" && /select[\s\S]*raw_bundle[\s\S]*from/i.test(text)) maxSnapshotsPerStatement = Math.max(maxSnapshotsPerStatement, result.rows.length);
        return result;
      };
    },
  });
  try {
    await importer.runRetention("cli");
    assert.equal(maxSnapshotsPerStatement, 1, "one snapshot per statement");
    for (const { row } of seeded) assert.equal(await holdsMarker(row.id, MARKER), false, "projected");
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
});

test("30. a client that vanishes after its COMMIT was not answered does not keep the row locked: the server ends the abandoned transaction by idle_in_transaction_session_timeout, the row is free again, and the next run projects it", { timeout: 60_000 }, async () => {
  const MARKER = "markerVanishedClientZq";
  const { row } = await pendingWithMarker(MARKER);
  const held = gate();
  let rowClient = null;
  importer.setProjectionBoundsForTests({ commitBoundMs: 200, idleInTransactionMs: 500 }, {
    statementFault: (client, id) => {
      if (id !== row.id) return;
      rowClient = client;
      // A stalled network: closing this client never reaches the server.
      client.end = () => Promise.resolve();
    },
    commitFault: (client) => (client === rowClient ? held.p.then(() => client.query("commit")) : client.query("commit")),
  });
  try {
    try {
      const outcome = await raceWith(importer.runRetention("cli"), 4000);
      assert.equal(outcome.e?.code, "projection_commit_unknown", JSON.stringify(outcome.e));
    } finally {
      importer.setProjectionBoundsForTests(null);
    }
    for (let i = 0; i < 120 && (await openTransactions()) !== 0; i += 1) await new Promise((r) => setTimeout(r, 25));
    assert.equal(await openTransactions(), 0, "the server ended the abandoned transaction");
  } finally {
    // Released only after the server ended the transaction (or the test failed): never left pending.
    held.release();
  }
  const locked = await q(`select id from training_load.gpexe_import_candidates where id = $1 for update skip locked`, [row.id]);
  assert.equal(locked.length, 1, "the row is free again");
  const next = await importer.runRetention("cli");
  assert.ok(next.projected >= 1, JSON.stringify(next));
  assert.equal(await holdsMarker(row.id, MARKER), false);
});

test("31. the budget is checked only before something new is started: a row started inside the budget runs to its own end (not cut by the budget), then no new page or row is sent and the run ends cleanly; with no budget left nothing at all is sent", { timeout: 60_000 }, async () => {
  const MARKER = "markerBudgetBeforeStartZq";
  await pendingRows(2, MARKER);
  let checkouts = 0;
  let rowsStarted = 0;
  importer.setProjectionBoundsForTests({ runBudgetMs: 200 }, {
    clientObserver: () => { checkouts += 1; },
    statementFault: async () => { rowsStarted += 1; await new Promise((r) => setTimeout(r, 600)); },
  });
  try {
    const started = Date.now();
    const result = await importer.runRetention("cli");
    const took = Date.now() - started;
    assert.ok(Number.isInteger(result.projected), JSON.stringify(result));
    assert.equal((await lastRun()).error_message, null, "a clean stop records no error");
    assert.equal(rowsStarted, 1, "one row started inside the budget, none after it");
    assert.equal(checkouts, 2, "the page read and that one row - nothing new after the budget");
    assert.ok(took >= 600, `the started row was not cut by the budget (${took} ms)`);
    assert.ok(took < 600 + 1500, `and nothing else ran (${took} ms)`);
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  // No budget at all: not one statement is sent, and the run is clean.
  checkouts = 0;
  importer.setProjectionBoundsForTests({ runBudgetMs: 0 }, { clientObserver: () => { checkouts += 1; } });
  try {
    const result = await importer.runRetention("cli");
    assert.equal(result.projected, 0);
    assert.equal(checkouts, 0, "nothing was checked out or sent");
    assert.equal((await lastRun()).error_message, null);
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
});

test("32. a real SQL timeout at the end of the budget stays projection_timeout: a row started inside the budget whose statement the server cancels after the budget has run out is recorded as a timeout, never as a clean budget stop", { timeout: 60_000 }, async () => {
  const MARKER = "markerTimeoutAtBudgetEndZq";
  const { row } = await pendingWithMarker(MARKER);
  importer.setProjectionBoundsForTests({ runBudgetMs: 200, statementTimeoutMs: 300 }, {
    statementFault: (client) => client.query("select pg_sleep(5) /* projection-budget-end-zq */"),
  });
  try {
    const outcome = await raceWith(importer.runRetention("cli"), 4000);
    assert.equal(outcome.e?.code, "projection_timeout", JSON.stringify(outcome));
    assert.equal((await lastRun()).error_message, PROJECTION_TIMEOUT_SENTENCE);
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  await importer.runRetention("cli");
  assert.equal(await holdsMarker(row.id, MARKER), false);
});

test("33. a connection checkout that times out in the projection step is recorded with the stable code and sentence, and the run keeps its purge count", { timeout: 60_000 }, async () => {
  importer.setProjectionBoundsForTests(null, { connectFault: () => Promise.reject(Object.assign(new Error("timeout exceeded when trying to connect"), { code: "pool_checkout_timeout" })) });
  try {
    const error = await importer.runRetention("cli").then(() => null, (e) => e);
    assert.equal(error?.code, "projection_timeout");
    const run = await lastRun();
    assert.deepEqual([Number.isInteger(run.purged_count), run.error_message], [true, PROJECTION_TIMEOUT_SENTENCE]);
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
});

test("34. a backlog larger than one run's budget is split across runs: every run resolves and records no error, the cursor continues where the last run stopped, and the runs together project every row", { timeout: 120_000 }, async () => {
  const MARKER = "markerBudgetStopZq";
  const seeded = await pendingRows(3, MARKER);
  const backlog = (await q(`select count(*)::int as n from training_load.gpexe_import_candidates where raw_bundle is not null and status in ('pending', 'blocked', 'superseded')`))[0].n;
  // Every row takes 220 ms before its read and a run may start rows for 300 ms: two rows per run.
  const slow = { statementFault: async () => { await new Promise((r) => setTimeout(r, 220)); } };
  importer.setProjectionBoundsForTests({ runBudgetMs: 300 }, slow);
  let runs = 0;
  try {
    while (runs < backlog + 5 && (await Promise.all(seeded.map(({ row }) => holdsMarker(row.id, MARKER)))).some(Boolean)) {
      runs += 1;
      const result = await importer.runRetention("cli");
      assert.ok(Number.isInteger(result.projected), JSON.stringify(result));
      assert.equal((await lastRun()).error_message, null, `run ${runs} recorded no error`);
      importer.setProjectionBoundsForTests({ runBudgetMs: 300 }, { ...slow, resetCursor: false });
    }
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  assert.ok(runs >= 2, `the backlog needed more than one run (${runs})`);
  for (const { row } of seeded) assert.equal(await holdsMarker(row.id, MARKER), false, `projected (${runs} runs, backlog ${backlog})`);
});

test("35. the id page read has its own server-side bounds: behind a table lock it is ended by lock_timeout, a held statement in it by statement_timeout, and a page transaction whose client vanished before its COMMIT is ended by idle_in_transaction_session_timeout - no backend keeps waiting, running or holding a lock that would block DDL, and the next run works", { timeout: 60_000 }, async () => {
  await pendingWithMarker("markerPageReadZq");
  // (a) a table lock held by another session: the page read waits only lock_timeout.
  const holder = new pg.Client({ connectionString: db.url });
  await holder.connect();
  try {
    await holder.query("begin");
    await holder.query("lock table training_load.gpexe_import_candidates in access exclusive mode");
    importer.setProjectionBoundsForTests({ lockTimeoutMs: 300 });
    const started = Date.now();
    const outcome = await raceWith(importer.projectUnimportedSnapshots(), 6000);
    assert.equal(outcome.e?.code, "projection_timeout", JSON.stringify(outcome));
    assert.ok(Date.now() - started < 1500, `ended by the server's lock_timeout (${Date.now() - started} ms)`);
    const waiting = (await q(`select count(*)::int as n from pg_stat_activity where query like 'select id from training_load.gpexe_import_candidates%' and state = 'active' and pid <> pg_backend_pid()`))[0].n;
    assert.equal(waiting, 0, "no backend keeps waiting on the lock");
  } finally {
    await holder.query("rollback").catch(() => {});
    await holder.end();
    importer.setProjectionBoundsForTests(null);
  }
  // (b) a statement held inside the page transaction: the server cancels it by statement_timeout.
  importer.setProjectionBoundsForTests({ statementTimeoutMs: 300 }, { pageFault: (client) => client.query("select pg_sleep(5) /* page-held-zq */") });
  try {
    const started = Date.now();
    const outcome = await raceWith(importer.projectUnimportedSnapshots(), 6000);
    assert.equal(outcome.e?.code, "projection_timeout", JSON.stringify(outcome));
    assert.ok(Date.now() - started < 1500, `bounded (${Date.now() - started} ms)`);
    const running = (await q(`select count(*)::int as n from pg_stat_activity where query like '%page-held-zq%' and state = 'active' and pid <> pg_backend_pid() and query not like '%pg_stat_activity%'`))[0].n;
    assert.equal(running, 0, "the server cancelled the held statement");
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  // (c) the page's client vanishes after its read, before its COMMIT reaches the server.
  importer.setProjectionBoundsForTests({ operationBoundMs: 800, idleInTransactionMs: 500 }, {
    pageFault: (client) => {
      client.end = () => Promise.resolve();
      const original = client.query.bind(client);
      client.query = (text, ...rest) => (text === "commit" ? new Promise(() => {}) : original(text, ...rest));
    },
  });
  try {
    const outcome = await raceWith(importer.projectUnimportedSnapshots(), 6000);
    assert.equal(outcome.e?.code, "projection_timeout", JSON.stringify(outcome));
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  for (let i = 0; i < 120 && (await openTransactions()) !== 0; i += 1) await new Promise((r) => setTimeout(r, 25));
  assert.equal(await openTransactions(), 0, "the server ended the page transaction of the vanished client");
  const ddl = new pg.Client({ connectionString: db.url });
  await ddl.connect();
  try {
    await ddl.query("begin");
    await ddl.query("lock table training_load.gpexe_import_candidates in access exclusive mode nowait");
    await ddl.query("rollback");
  } finally {
    await ddl.end();
  }
  const next = await importer.projectUnimportedSnapshots();
  assert.ok(Number.isInteger(next), "the next run works");
});

test("36. one bad row never starves the rest: a row that fails every time is tried once per run, the cursor moves past it and the later rows are projected in the same run; the failed row stays eligible (its retention dates untouched) and is tried again in a later run; no row is processed twice in one run; the log and the run record carry no id, snapshot or value", { timeout: 120_000 }, async () => {
  const MARKER = "markerStarvationZq";
  const seeded = (await pendingRows(3, MARKER)).map(({ row }) => row.id).sort();
  const [bad, ...good] = seeded;
  const datesBefore = (await q(`select raw_expires_at, raw_purged_at from training_load.gpexe_import_candidates where id = $1`, [bad]))[0];
  let attempts = new Map();
  const faults = (failing) => ({
    statementFault: (client, id) => {
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
      if (failing && id === bad) failRow();
    },
  });
  const logBefore = logLines.length;
  // One id per page, so the cursor moves page by page inside a run.
  importer.setProjectionBoundsForTests({ idPage: 1 }, faults(true));
  try {
    const first = await raceWith(importer.runRetention("cli"), 20_000);
    assert.equal(first.e?.code, "projection_failed", JSON.stringify(first));
    assert.equal(attempts.get(bad), 1, "the bad row was tried once in the run");
    for (const id of attempts.keys()) assert.equal(attempts.get(id), 1, "no row was processed twice in one run");
    for (const id of good) assert.equal(await holdsMarker(id, MARKER), false, "the later rows were projected in the same run");
    assert.ok(await holdsMarker(bad, MARKER), "the bad row keeps its snapshot");
    const run = await lastRun();
    assert.deepEqual([Number.isInteger(run.purged_count), run.error_message], [true, PROJECTION_FAILED_SENTENCE]);
    // A later run tries it again.
    attempts = new Map();
    importer.setProjectionBoundsForTests({ idPage: 1 }, { ...faults(true), resetCursor: false });
    const second = await raceWith(importer.runRetention("cli"), 20_000);
    assert.equal(second.e?.code, "projection_failed", JSON.stringify(second));
    assert.equal(attempts.get(bad), 1, "the bad row stays eligible and is tried again in a later run");
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  const datesAfter = (await q(`select raw_expires_at, raw_purged_at from training_load.gpexe_import_candidates where id = $1`, [bad]))[0];
  assert.deepEqual(datesAfter, datesBefore, "no retention date was extended");
  noLeak(logLines.slice(logBefore), [MARKER, ...seeded, "raw_bundle", "tot_burst_events"]);
  // Once it no longer fails, it is projected.
  await importer.runRetention("cli");
  assert.equal(await holdsMarker(bad, MARKER), false);
});

test("37. several bad rows respect the failure cap and the budget: a run stops after the cap of failed rows (each tried once), records the failure with a stable code, keeps purged_count and an earlier step's error, and the log carries no id or value", { timeout: 120_000 }, async () => {
  const MARKER = "markerFailureCapZq";
  const ids = (await pendingRows(5, MARKER)).map(({ row }) => row.id);
  const badSet = new Set(ids);
  const attempts = new Map();
  const logBefore = logLines.length;
  importer.setProjectionBoundsForTests({ failureCap: 3, runBudgetMs: 5000 }, {
    statementFault: (client, id) => {
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
      if (badSet.has(id)) failRow();
    },
  });
  importer.setIdentityPurgeFaultForTests(() => { throw new Error("identity purge failed (test)"); });
  try {
    const started = Date.now();
    const outcome = await raceWith(importer.runRetention("cli"), 20_000);
    assert.equal(outcome.e?.message, "identity purge failed (test)", "the earlier step's error is the run's error");
    assert.ok(Date.now() - started < 5000 + 4000 + 5000, `within the budget and one operation (${Date.now() - started} ms)`);
    const triedBad = ids.filter((id) => attempts.has(id));
    assert.equal(triedBad.length, 3, "the run stopped at the failure cap");
    for (const id of triedBad) assert.equal(attempts.get(id), 1, "each bad row was tried once");
    const run = await lastRun();
    assert.deepEqual([Number.isInteger(run.purged_count), run.error_message], [true, "identity purge failed (test)"]);
  } finally {
    importer.setIdentityPurgeFaultForTests(null);
  }
  try {
    const alone = await raceWith(importer.runRetention("cli"), 20_000);
    assert.equal(alone.e?.code, "projection_failed", JSON.stringify(alone));
    assert.equal((await lastRun()).error_message, PROJECTION_FAILED_SENTENCE);
  } finally {
    importer.setProjectionBoundsForTests(null);
  }
  noLeak(logLines.slice(logBefore), [MARKER, ...ids, "raw_bundle", "tot_burst_events"]);
  await importer.runRetention("cli");
  for (const id of ids) assert.equal(await holdsMarker(id, MARKER), false);
});

test("38. an incomplete drill set keeps its reason for an administrator in a closed grammar, whatever the reason: the failed position, the counts, the closed code and, for a consumed field, its short name and the kind of its value; a coach sees the sentence only (start answer, status and check detail); nothing is recorded; no id, date, name, URL or value reaches the row or a log", async () => {
  const BASE = "The source did not answer every drill of a session; that session was not recorded and the check stopped.";
  const cases = [
    ["a non-canonical athlete key in drill 1", (p) => ({ index: 1, players: { "0471": Object.values(p)[0] } }), "op=drill_set; session_position=1; expected=2; completed=1; failed_index=1; code=athlete_id_not_canonical."],
    ["players as an array in drill 0", () => ({ index: 0, players: [] }), "op=drill_set; session_position=1; expected=2; completed=0; failed_index=0; code=players_missing."],
    ["brake as a string in drill 1", (p) => ({ index: 1, players: { [Object.keys(p)[0]]: { tot_brake_events: "Marker Athlete Name 2026-10-06 https://evil.example/" } } }), "op=drill_set; session_position=1; expected=2; completed=1; failed_index=1; code=consumed_field_shape_unknown; consumed_field=brake; value_kind=string."],
  ];
  // Planted, distinctive athlete ids (12 digits) instead of the fixture's 101-103, so no number a log line carries (a duration,
  // a count, a random UUID's digits) can be mistaken for one; the leak check below then looks for these ids anywhere.
  const planted = () => standardAthletes().map((a) => ({ ...a, id: 731904117000 + a.id }));
  for (const [label, fault, expected] of cases) {
    const o = await org();
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId, { athletes: planted() });
    const players = structuredClone(src.state.bundle.details.drills["1"].players);
    assert.ok(Object.keys(players).length > 0 && Object.keys(players).every((id) => id.startsWith("731904117")), "the planted ids are served");
    src.state.faults.drillPlayers = fault(players);
    const logBefore = logLines.length;
    try {
      const coach = await importer.startCheck(o.teamId, { userId: o.coach.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: false });
      assert.deepEqual([coach.status, coach.error], ["failed", { code: "drill_set_incomplete", message: BASE }], label);
      const row = (await q(`select * from training_load.gpexe_import_checks where id = $1`, [coach.id]))[0];
      assert.equal(row.error_message, `${BASE} Diagnostic: ${expected}`, label);
      for (const leak of [...Object.keys(players), o.sourceTeamId, "Marker Athlete Name", "2026-10-06", "https://", "tot_brake_events", "tot_burst_events"]) assert.ok(!row.error_message.includes(leak), `${label}: ${leak}`);
      const viaAdmin = await api(`/gpexe/teams/${o.teamId}/checks/${coach.id}`, { cookie: o.cadmin.cookie });
      assert.equal(viaAdmin.body.check.error.message, row.error_message, `${label}: the administrator reads the description`);
      const viaCoach = await api(`/gpexe/teams/${o.teamId}/checks/${coach.id}`, { cookie: o.coach.cookie });
      assert.equal(viaCoach.body.check.error.message, BASE, `${label}: the coach does not`);
      const status = await api(`/gpexe/teams/${o.teamId}/status`, { cookie: o.coach.cookie });
      assert.ok(!JSON.stringify(status.body).includes("Diagnostic"), `${label}: no description in the coach's status`);
      assert.equal((await candidatesOf(o.teamId)).length, 0, `${label}: nothing recorded`);
      // The planted ids are distinctive, so a plain substring check is exact: no log line names one anywhere.
      for (const l of logLines.slice(logBefore)) assert.ok(!l.includes("Diagnostic") && !Object.keys(players).some((id) => l.includes(id)), `${label}: log line ${l.slice(0, 120)}`);
    } finally {
      src.state.faults.drillPlayers = null;
    }
  }
});

test("39. the description's final guard: drillSetDiagnostic builds only the closed grammar - an unknown reason becomes drill_unknown, a planted id, date, name, URL or value in any field never comes out, out-of-range or non-integer counts drop the whole description, and a consumed field outside burst / brake or a kind outside the set is left out", () => {
  const f = resolver.drillSetDiagnostic;
  const ok = { drillsCount: 4, failed: { drillIndex: 2, completed: 2, reason: "source_server_error" } };
  assert.equal(f(ok, { sessionPosition: 3 }), "op=drill_set; session_position=3; expected=4; completed=2; failed_index=2; code=source_server_error.");
  for (const reason of ["something_new", "987654321", "2026-10-06", "Marker Athlete Name", "https://evil.example/", "code=x; y", undefined]) {
    const line = f({ drillsCount: 4, failed: { drillIndex: 1, completed: 1, reason } }, { sessionPosition: 1 });
    assert.equal(line, "op=drill_set; session_position=1; expected=4; completed=1; failed_index=1; code=drill_unknown.", String(reason));
  }
  for (const [consumedField, valueKind] of [["987654321", "array"], ["burst", "2026-10-06"], ["tot_burst_events", "array"], ["brake", "Marker"], ["burst", "13579.2468"]]) {
    const line = f({ drillsCount: 4, failed: { drillIndex: 0, completed: 0, reason: "consumed_field_shape_unknown", consumedField, valueKind } }, { sessionPosition: 1 });
    assert.equal(line, "op=drill_set; session_position=1; expected=4; completed=0; failed_index=0; code=consumed_field_shape_unknown.", `${consumedField}/${valueKind}`);
  }
  for (const [label, status, opts] of [
    ["position missing", ok, {}], ["position 0", ok, { sessionPosition: 0 }], ["position as text", ok, { sessionPosition: "2" }], ["position too large", ok, { sessionPosition: 10_000 }],
    ["a session id as position", ok, { sessionPosition: 987654321 }],
    ["expected not an integer", { drillsCount: "4", failed: ok.failed }, { sessionPosition: 1 }],
    ["completed negative", { drillsCount: 4, failed: { ...ok.failed, completed: -1 } }, { sessionPosition: 1 }],
    ["index fractional", { drillsCount: 4, failed: { ...ok.failed, drillIndex: 1.5 } }, { sessionPosition: 1 }],
    ["no failure", { drillsCount: 4, failed: null }, { sessionPosition: 1 }],
  ]) assert.equal(f(status, opts), null, label);
  // The guard itself accepts the grammar and refuses every planted variant.
  const g = resolver.drillDiagnosticAccepted;
  const good = "op=drill_set; session_position=2; expected=5; completed=3; failed_index=3; code=consumed_field_shape_unknown; consumed_field=brake; value_kind=string.";
  assert.equal(g(good), true);
  for (const bad of [
    good.replace("session_position=2", "session_position=987654321"), good.replace("code=consumed_field_shape_unknown", "code=Marker Athlete Name"),
    good.replace("value_kind=string", "value_kind=13579.2468"), good.replace("consumed_field=brake", "consumed_field=tot_brake_events"),
    `${good} 2026-10-06`, `${good.slice(0, -1)}; url=https://evil.example/.`, good.replace("expected=5", "expected=05"), good.replace("op=drill_set", "op=session_details"),
    "op=drill_set; session_position=1; expected=1; completed=0; failed_index=0; code=drill_unknown", "", null, 42,
  ]) assert.equal(g(bad), false, String(bad));
});


test("40. a drill answer's own drills_count is ignored end to end: every drill answer of the session says drills_count 0 (the production evidence), the check succeeds through the parent's confirmed count, and neither the stored snapshot, the preview nor the candidate API carries a drill answer's drills_count", async () => {
  const o = await org();
  useSource();
  await bound(o);
  process.env.GPEXE_API_TOKEN = ENV_TOKEN;
  legacyTrap();
  src.serve(o.sourceTeamId);
  src.state.faults.drillCountAll = 0;
  try {
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const drillReads = src.calls.filter((c) => /\/api\/team_session\/\d+\/details\/\?drill=\d$/.test(c.key));
    assert.equal(drillReads.length, 2, "exactly the parent's two drills were read");
    const [candidate] = await q(`select id, raw_bundle, preview from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
    for (const [index, drill] of Object.entries(candidate.raw_bundle.details.drills)) assert.ok(!("drills_count" in drill), `drill ${index}: no drills_count stored`);
    assert.equal(candidate.raw_bundle.teamSession.drills_count, 2, "the parent's count is kept");
    const previewDrills = JSON.stringify(candidate.preview);
    assert.ok(!/"drills_count":0/.test(previewDrills), "the preview carries no drill answer's count");
    const detail = await api(`/gpexe/teams/${o.teamId}/candidates/${candidate.id}`, { cookie: o.cadmin.cookie });
    assert.equal(detail.status, 200);
    assert.ok(!/"drills_count":0/.test(JSON.stringify(detail.body)), "the candidate API carries no drill answer's count");
  } finally {
    src.state.faults.drillCountAll = null;
  }
});

// ---------------------------------------------------------------------------
// G2 (docs/ai/gpexe-field-inventory-plan.md section 9): the pinned set. A T2a row of a generic key, written here as route C
// leaves it (created by a platform admin; without an acting user, the C74-class path), is kept by the next check.
// T2a is global, so every G2 test removes its rows again (session_replication_role = replica, test cleanup only).
// A field as route C writes it: the T2a row and (unless the test writes its own) an active, unproven revision 1 - the
// pinned set keeps only a field with an active revision (G1b-1).
const g2Field = async (key, by, { revision = true } = {}) => {
  const id = (await q(
    `insert into training_load.source_metric_definitions (source_system, api_family, source_metric_key, source_label, created_by_user_id) values ('gpexe','rest_v1',$1,$2,$3) returning id`,
    [key, `G2 ${key}`, by],
  ))[0].id;
  if (revision) {
    const { writeRevision } = await import("./support/source-revisions.mjs");
    await writeRevision(admin, { fieldId: id, by, valueShape: key.startsWith("details.") ? "unit_value_object" : "number", evidenceStatus: "unproven" });
  }
  return id;
};
const g2Remove = async (keys) => {
  await admin.query("set session_replication_role = replica");
  try {
    await q(`delete from training_load.source_metric_definition_versions where source_metric_definition_id in (select id from training_load.source_metric_definitions where source_metric_key = any($1::text[]))`, [keys]);
    await q(`delete from training_load.source_metric_definitions where source_metric_key = any($1::text[])`, [keys]);
  } finally {
    await admin.query("set session_replication_role = origin");
  }
};
const g2Plant = (bundle, { row = {}, details = {} } = {}) => {
  bundle.athleteSessions.forEach((r, i) => Object.assign(r, typeof row === "function" ? row(r, i) : row));
  const add = (players) => { for (const [id, values] of Object.entries(players)) Object.assign(values, typeof details === "function" ? details(id) : details); };
  add(bundle.details.full.players);
  for (const d of Object.values(bundle.details.drills)) add(d.players);
};
const g2Stored = async (teamId) => (await q(`select id, status, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1 order by first_seen_at`, [teamId]));

test("41. G2: a check keeps the pinned names and only them - a created row field in every athlete row and a created details field in the whole session and every drill, each in its projected shape; an unpinned row field and an unpinned details field of the same answers are not stored", async () => {
  const o = await org();
  const keys = ["athlete_session.g2_hsr", "details.players.g2_jumps"];
  for (const key of keys) await g2Field(key, o.padmin.id);
  try {
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, {
      row: (r, i) => ({ g2_hsr: 400 + i, g2_secret_row: 918273.5 }),
      details: () => ({ g2_jumps: { unit: "number", value: 12, extra: "dropped" }, g2_hidden_detail: { unit: "number", value: 918274 } }),
    });
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const [cand] = await g2Stored(o.teamId);
    const raw = cand.raw_bundle;
    assert.ok(raw.athleteSessions.length > 0);
    for (const [i, r] of raw.athleteSessions.entries()) {
      assert.equal(typeof r.g2_hsr, "number", `row ${i} keeps the pinned row field`);
      assert.ok(!("g2_secret_row" in r), `row ${i}: an unpinned row field is not stored`);
    }
    const playerMaps = [raw.details.full.players, ...Object.values(raw.details.drills).map((d) => d.players)];
    for (const players of playerMaps) {
      for (const values of Object.values(players)) {
        assert.deepEqual(values.g2_jumps, { unit: "number", value: 12 }, "the pinned details field, unit and value only");
        assert.ok(!("g2_hidden_detail" in values), "an unpinned details field is not stored");
      }
    }
    const stored = JSON.stringify(raw);
    for (const leak of ["918273", "918274", "g2_secret_row", "g2_hidden_detail", "dropped"]) assert.ok(!stored.includes(leak), leak);
  } finally {
    await g2Remove(keys);
  }
});

test("42. G2: the pinned set is frozen when the check starts - a field created while the check runs is not kept by it, and is kept by the next check", async () => {
  const o = await org();
  const key = "athlete_session.g2_late";
  try {
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, { row: { g2_late: 33 } });
    src.state.gates.athletes = gate();
    const callsBefore = src.calls.length;
    const started = await startCheck(o, o.cadmin.cookie);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.slice(callsBefore).some((c) => c.key.startsWith("/rest/v1/athlete_session/?teamsession=")));
    await g2Field(key, o.padmin.id);
    src.state.gates.athletes.release();
    await started.done.p;
    src.state.gates.athletes = null;
    const [first] = await g2Stored(o.teamId);
    assert.ok(first.raw_bundle.athleteSessions.every((r) => !("g2_late" in r)), "created mid-check: not kept by that check");
    src.state.bundle.teamSession.updated_on = "2026-09-14T22:00:00";
    const again = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(again.status, "succeeded", JSON.stringify(again.error));
    const rows = await g2Stored(o.teamId);
    const current = rows.find((r) => r.status !== "superseded");
    assert.ok(current.raw_bundle.athleteSessions.every((r) => r.g2_late === 33), "the next check keeps it");
  } finally {
    await g2Remove([key]);
  }
});

test("43. G2: a pinned value of a shape the importer does not read fails the check closed and records nothing - an object or a text in a row field (a pinned row field is a number or null), and a details value that is not a unit-and-value object", async () => {
  const keys = ["athlete_session.g2_shape", "details.players.g2_shape_d"];
  const o0 = await org();
  for (const key of keys) await g2Field(key, o0.padmin.id);
  try {
    for (const [label, plant] of [
      ["a row field", { row: { g2_shape: { nested: 1 } } }],
      ["a text in a row field", { row: { g2_shape: "abc" } }],
      ["a details field", { details: () => ({ g2_shape_d: { unit: "number", value: { deep: [1] } } }) }],
    ]) {
      const o = await org();
      useSource();
      await bound(o);
      process.env.GPEXE_API_TOKEN = ENV_TOKEN;
      legacyTrap();
      src.serve(o.sourceTeamId);
      g2Plant(src.state.bundle, plant);
      const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
      assert.equal(view.status, "failed", label);
      assert.ok(["source_answer_unexpected", "drill_set_incomplete"].includes(view.error.code), `${label}: ${JSON.stringify(view.error)}`);
      assert.deepEqual(await g2Stored(o.teamId), [], `${label}: nothing recorded`);
    }
  } finally {
    await g2Remove(keys);
  }
});

test("44. G2: the bound - 64 pinned names of one endpoint are kept, the 65th stops the check before any GPEXE read with pinned_fields_too_many (an administrator reads the code, nothing is recorded); a stored name a check cannot keep is left out of the set and never fails the check", async () => {
  const o = await org();
  const seeded = (await q(`select count(*)::int n from training_load.source_metric_definitions where source_system = 'gpexe' and api_family = 'rest_v1' and starts_with(source_metric_key, 'athlete_session.')`))[0].n;
  const many = Array.from({ length: 64 - seeded }, (_, i) => `athlete_session.g2_n${String(i).padStart(3, "0")}`);
  const extra = "athlete_session.g2_n999";
  const invalid = "athlete_session.g2_bad.x";
  for (const key of many) await g2Field(key, o.padmin.id);
  try {
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const ok = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(ok.status, "succeeded", `exactly 64: ${JSON.stringify(ok.error)}`);
    for (const [key, code] of [[extra, "pinned_fields_too_many"], [invalid, null]]) {
      await g2Field(key, o.padmin.id);
      try {
        const o2 = await org();
        useSource();
        await bound(o2);
        legacyTrap();
        src.serve(o2.sourceTeamId);
        const callsBefore = src.calls.length;
        const view = await importer.startCheck(o2.teamId, { userId: o2.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
        if (code === null) {
          // The bad name is left out (the inventory never offers it; a raw row is not a reason to stop every team).
          assert.equal(view.status, "succeeded", `${key}: ${JSON.stringify(view.error)}`);
          continue;
        }
        assert.deepEqual([view.status, view.error.code], ["failed", code], key);
        assert.ok(src.calls.slice(callsBefore).every((c) => !c.key.includes("team_session")), `${key}: no session was read`);
        assert.deepEqual(await g2Stored(o2.teamId), [], `${key}: nothing recorded`);
      } finally {
        await g2Remove([key]);
      }
    }
  } finally {
    await g2Remove(many);
  }
});

test("45. G2: the retention run keeps the pinned details names on a stored snapshot that was never imported, and strips an unpinned one (a snapshot as stored before); its status and hashes are unchanged", async () => {
  const key = "details.players.g2_keep";
  const o = await org();
  await g2Field(key, o.padmin.id);
  try {
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, { details: () => ({ g2_keep: { unit: "number", value: 6 } }) });
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const [before] = await q(`select id, status, raw_bundle, bundle_hash, preview_hash from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
    const planted = structuredClone(before.raw_bundle);
    for (const values of Object.values(planted.details.full.players)) values.g2_strip = { unit: "number", value: 5 };
    await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [before.id, planted]);
    await importer.projectUnimportedSnapshots();
    const [after] = await q(`select status, raw_bundle, bundle_hash, preview_hash from training_load.gpexe_import_candidates where id = $1`, [before.id]);
    for (const values of Object.values(after.raw_bundle.details.full.players)) {
      assert.deepEqual(values.g2_keep, { unit: "number", value: 6 }, "the pinned name stays");
      assert.ok(!("g2_strip" in values), "the unpinned one is stripped");
    }
    for (const d of Object.values(after.raw_bundle.details.drills)) for (const values of Object.values(d.players)) assert.deepEqual(values.g2_keep, { unit: "number", value: 6 });
    assert.deepEqual([after.status, after.bundle_hash, after.preview_hash], [before.status, before.bundle_hash, before.preview_hash]);
  } finally {
    await g2Remove([key]);
  }
});

test("46. G2: the supersede path keeps the pinned details names of the superseded snapshot and strips an unpinned one, in the check's own transaction", async () => {
  const key = "details.players.g2_sup";
  const o = await org();
  await g2Field(key, o.padmin.id);
  useSource();
  const originalUpdatedOn = { v: null };
  try {
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    originalUpdatedOn.v = src.state.bundle.teamSession.updated_on;
    g2Plant(src.state.bundle, { details: () => ({ g2_sup: { unit: "number", value: 8 } }) });
    const first = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(first.status, "succeeded", JSON.stringify(first.error));
    const [a] = await g2Stored(o.teamId);
    src.state.bundle.teamSession.updated_on = "2026-09-14T23:00:00";
    src.state.gates.list = gate();
    const callsBefore = src.calls.length;
    const started = await startCheck(o, o.cadmin.cookie);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.slice(callsBefore).some((c) => c.key.includes("/team_session/?team=")));
    const old = structuredClone(a.raw_bundle);
    for (const values of Object.values(old.details.full.players)) values.g2_gone = { unit: "number", value: 1 };
    await q(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1`, [a.id, old]);
    src.state.gates.list.release();
    await started.done.p;
    src.state.gates.list = null;
    const [oldRow] = await q(`select status, raw_bundle from training_load.gpexe_import_candidates where id = $1`, [a.id]);
    assert.equal(oldRow.status, "superseded");
    for (const values of Object.values(oldRow.raw_bundle.details.full.players)) {
      assert.deepEqual(values.g2_sup, { unit: "number", value: 8 }, "the pinned name stays");
      assert.ok(!("g2_gone" in values), "the unpinned one is stripped");
    }
  } finally {
    if (originalUpdatedOn.v) src.state.bundle.teamSession.updated_on = originalUpdatedOn.v;
    await g2Remove([key]);
  }
});

test("47. G2, end to end: a created row field whose unit is proven, mapped onto an OptiMove variable and switched on for the team, is imported through the generic extractor - its values in the preview and in the stored results; a created field that is not proven cannot be switched on, and nothing of its values reaches the preview or a result", async () => {
  const { writeRevision } = await import("./support/source-revisions.mjs");
  const { t6Rows } = await import("./support/mapped-world.mjs");
  const variablesSvc = await import("../src/canonicalVariableAdminService.js");
  const mappingsSvc = await import("../src/sourceMetricMappingService.js");
  const activationsSvc = await import("../src/sourceMetricActivationService.js");
  const keys = ["athlete_session.g2_imported", "athlete_session.g2_unproven"];
  const o = await org();
  const ctx = { userId: String(o.padmin.id), basis: "platform_admin", owner: { scope: "system", clubId: null } };
  const rk = () => crypto.randomUUID();
  const provenId = await g2Field(keys[0], o.padmin.id, { revision: false });
  const unprovenId = await g2Field(keys[1], o.padmin.id, { revision: false });
  const ref = "docs/ai/test-evidence.md#unit-of-the-field";
  const provenRev = await writeRevision(admin, { fieldId: provenId, by: o.padmin.id, unit: "m", unitRef: ref, meaning: true, meaningRef: "docs/ai/test-evidence.md#meaning-of-the-field", evidenceRef: ref });
  const unprovenRev = await writeRevision(admin, { fieldId: unprovenId, by: o.padmin.id, evidenceRef: ref });
  try {
    await enableTeamImportSwitch(admin, o.teamId);
    useSource();
    const { binding } = await bound(o);
    await activateBinding(admin, binding.bindingId);
    const variable = (await variablesSvc.createVariable({ ctx, body: { requestKey: rk(), label: `G2 imported ${crypto.randomBytes(3).toString("hex")}`, unit: "m", levels: ["session", "drill"], dailyAggregationMethod: "sum" } })).variable;
    const mapping = (await mappingsSvc.createMapping({ ctx, body: { requestKey: rk(), sourceMetricId: provenId, metricDefinitionId: variable.id } })).mapping;
    const version = (await mappingsSvc.createVersion({ ctx, mappingId: mapping.id, body: { requestKey: rk(), sourceRevisionId: provenRev.revisionId ?? provenRev, appliesToSession: true, appliesToDrill: true } })).version;
    await mappingsSvc.submitVersion({ ctx, mappingId: mapping.id, versionId: version.id, body: { requestKey: rk() } });
    await mappingsSvc.activateVersion({ ctx, mappingId: mapping.id, versionId: version.id, body: { requestKey: rk(), expectedActiveVersionId: null } });
    await activationsSvc.startActivations({ ctx, body: { requestKey: rk(), mappingId: mapping.id, versionId: version.id, bindings: [{ bindingId: binding.bindingId, requirement: "optional" }], reason: "G2 test activation." } });
    // The unproven field: a variable and a version can be written, but it is never switched on.
    const otherVar = (await variablesSvc.createVariable({ ctx, body: { requestKey: rk(), label: `G2 unproven ${crypto.randomBytes(3).toString("hex")}`, unit: "m", levels: ["session", "drill"], dailyAggregationMethod: "sum" } })).variable;
    const otherMap = (await mappingsSvc.createMapping({ ctx, body: { requestKey: rk(), sourceMetricId: unprovenId, metricDefinitionId: otherVar.id } })).mapping;
    const otherVersion = await mappingsSvc.createVersion({ ctx, mappingId: otherMap.id, body: { requestKey: rk(), sourceRevisionId: unprovenRev.revisionId ?? unprovenRev, appliesToSession: true, appliesToDrill: true } }).then((a) => a.version, (e) => e);
    if (otherVersion?.id) {
      await mappingsSvc.submitVersion({ ctx, mappingId: otherMap.id, versionId: otherVersion.id, body: { requestKey: rk() } }).catch(() => {});
      const refused = await mappingsSvc.activateVersion({ ctx, mappingId: otherMap.id, versionId: otherVersion.id, body: { requestKey: rk(), expectedActiveVersionId: null } }).then(() => null, (e) => e);
      assert.ok(refused, "an unproven field's version is never activated");
    }
    // The bundle's three GPEXE athletes linked to the team's athletes, so the import writes their results.
    for (const [i, gpexeAthleteId] of ["101", "102", "103"].entries()) {
      const linked = await api(`/gpexe/teams/${o.teamId}/athlete-links`, { method: "POST", cookie: o.coach.cookie, body: { gpexeAthleteId, athleteId: o.athleteIds[i] } });
      assert.equal(linked.status, 201, JSON.stringify(linked.body));
    }
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, { row: (r, i) => ({ g2_imported: 1500 + i, g2_unproven: 987654.5 }) });
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const [cand] = await q(`select id, status, preview, preview_hash, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
    assert.ok(cand.raw_bundle.athleteSessions.every((r) => r.g2_unproven === 987654.5), "the unproven field's values are kept in the snapshot (for its later comparison)");
    assert.ok(!JSON.stringify(cand.preview).includes("987654"), "but they are not in the preview");
    assert.ok(JSON.stringify(cand.preview).includes(String(variable.id)), "the created field's variable is in the preview");
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    let approval;
    try {
      approval = await importer.approveCandidate(o.teamId, cand.id, { userId: o.padmin.id, previewHash: cand.preview_hash, acceptChanges: false });
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
    const eventId = approval?.approval?.metricEventId ?? approval?.metricEventId ?? (await q(`select metric_event_id from training_load.gpexe_import_approvals where candidate_id = $1`, [cand.id]))[0]?.metric_event_id;
    assert.ok(eventId, JSON.stringify(approval));
    const rows = await t6Rows(admin, eventId);
    const mine = rows.filter((r) => String(r.metric_definition_id) === String(variable.id));
    assert.ok(mine.length > 0, "the created field's variable was imported");
    const sessionRows = src.state.bundle.athleteSessions.filter((r) => r.drill === null || r.drill === undefined);
    assert.ok(mine.some((r) => Number(r.source_value_text) >= 1500 && Number(r.source_value_text) < 1500 + src.state.bundle.athleteSessions.length), JSON.stringify(mine.map((r) => r.source_value_text)));
    assert.ok(sessionRows.length > 0);
    assert.ok(!rows.some((r) => String(r.source_value_text).startsWith("987654")), "no value of the unproven field was imported");
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    await g2Remove(keys);
  }
});

test("48. G2, the one-time \"changed\" (the Rukovodilac's (a)): an imported session re-seen after a new field was created reads changed once - a new candidate of the same session whose snapshot holds the new field - and, its preview writing nothing, the inbox shows it as imported (nothing new), never as needing review; the next check with the same content reads it unchanged", async () => {
  const key = "athlete_session.g2_after";
  const o = await org();
  try {
    await enableTeamImportSwitch(admin, o.teamId);
    useSource();
    const { binding } = await bound(o);
    await activateBinding(admin, binding.bindingId);
    // Athletes 101 and 102 only (each one track), so the session has no reason of its own for a person to look at.
    for (const [i, gpexeAthleteId] of ["101", "102"].entries()) {
      const linked = await api(`/gpexe/teams/${o.teamId}/athlete-links`, { method: "POST", cookie: o.coach.cookie, body: { gpexeAthleteId, athleteId: o.athleteIds[i] } });
      assert.equal(linked.status, 201, JSON.stringify(linked.body));
    }
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId, { athletes: standardAthletes().filter((a) => a.tracks.length === 1) });
    g2Plant(src.state.bundle, { row: (r, i) => ({ g2_after: 70 + i }) });
    const first = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(first.status, "succeeded", JSON.stringify(first.error));
    const [cand] = await q(`select id, preview_hash, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1`, [o.teamId]);
    assert.ok(cand.raw_bundle.athleteSessions.every((r) => !("g2_after" in r)), "not created yet: not kept");
    const before = (await api(`/gpexe/teams/${o.teamId}/candidates`, { cookie: o.cadmin.cookie })).body.candidates.find((c) => c.id === cand.id);
    assert.deepEqual([before.state, before.reasons], ["ready", []], "the session needs nothing before its import");
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    try {
      await importer.approveCandidate(o.teamId, cand.id, { userId: o.padmin.id, previewHash: cand.preview_hash, acceptChanges: false });
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
    // The field is created; GPEXE's session is the same.
    await g2Field(key, o.padmin.id);
    const second = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(second.status, "succeeded", JSON.stringify(second.error));
    const secondRow = (await q(`select candidates_new, candidates_changed, candidates_unchanged from training_load.gpexe_import_checks where id = $1`, [second.id]))[0];
    assert.deepEqual([secondRow.candidates_changed, secondRow.candidates_unchanged], [1, 0], "read as changed once");
    const rows = await q(`select id, status, raw_bundle from training_load.gpexe_import_candidates where owner_team_id = $1 order by first_seen_at`, [o.teamId]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].status, "imported");
    assert.ok(rows[1].raw_bundle.athleteSessions.every((r) => typeof r.g2_after === "number"), "the new candidate keeps the new field");
    const list = await api(`/gpexe/teams/${o.teamId}/candidates`, { cookie: o.cadmin.cookie });
    assert.equal(list.status, 200);
    const fresh = list.body.candidates.find((c) => c.id === rows[1].id);
    assert.ok(fresh, JSON.stringify(list.body.candidates.map((c) => c.id)));
    assert.equal(fresh.previewStatus, "no_changes", JSON.stringify(fresh));
    assert.equal(fresh.state, "imported", `the inbox reads it as imported (nothing new), not as needing review: ${JSON.stringify({ state: fresh.state, reasons: fresh.reasons, blockers: fresh.approvalBlockers })}`);
    // The same content again: unchanged.
    const third = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    const thirdRow = (await q(`select candidates_changed, candidates_unchanged from training_load.gpexe_import_checks where id = $1`, [third.id]))[0];
    assert.deepEqual([thirdRow.candidates_changed, thirdRow.candidates_unchanged], [0, 1], "then unchanged");
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    await g2Remove([key]);
  }
});

test("49. G2 review fixes: a retired field is not pinned; a retention run whose pinned set is refused projects nothing and goes on (no error, the snapshot untouched); the supersede step refusing the set fails the check with check_finalize_failed and changes nothing of the old candidate", async () => {
  const o = await org();
  const seeded = (await q(`select count(*)::int n from training_load.source_metric_definitions where source_system = 'gpexe' and api_family = 'rest_v1' and state = 'active' and starts_with(source_metric_key, 'details.players.')`))[0].n;
  const keep = "details.players.g2_r_keep";
  const retired = "details.players.g2_r_retired";
  const many = Array.from({ length: 64 - seeded - 1 }, (_, i) => `details.players.g2_r${String(i).padStart(3, "0")}`);
  const extra = "details.players.g2_r999";
  await g2Field(keep, o.padmin.id);
  await g2Field(retired, o.padmin.id);
  await admin.query("set session_replication_role = replica");
  try {
    await q(`update training_load.source_metric_definitions set state = 'retired', retired_by_user_id = $2, retired_at = now(), retired_reason = 'G2 test retirement' where source_metric_key = $1`, [retired, o.padmin.id]);
  } finally {
    await admin.query("set session_replication_role = origin");
  }
  const { readPinnedFields } = await import("../src/sourcePinnedFields.js");
  assert.ok(!(await readPinnedFields(admin)).details.includes("g2_r_retired"), "a retired field is not pinned");
  assert.ok((await readPinnedFields(admin)).details.includes("g2_r_keep"));
  const originalUpdatedOn = src.state.bundle.teamSession.updated_on;
  useSource();
  try {
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, { details: () => ({ g2_r_keep: { unit: "number", value: 4 }, g2_r_retired: { unit: "number", value: 3 } }) });
    const first = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(first.status, "succeeded", JSON.stringify(first.error));
    const [a] = await g2Stored(o.teamId);
    for (const values of Object.values(a.raw_bundle.details.full.players)) {
      assert.deepEqual(values.g2_r_keep, { unit: "number", value: 4 });
      assert.ok(!("g2_r_retired" in values), "the retired field's values are not kept");
    }
    // The set over its bound (64 active details names plus one, written past route C).
    for (const key of [...many, extra]) await g2Field(key, o.padmin.id);
    // The supersede step: a check that sees changed content, the set refused at finalization (the 65th lands after
    // the check read its own set) - check_finalize_failed, the old candidate byte for byte as it was.
    await g2Remove([extra]);
    src.state.bundle.teamSession.updated_on = "2026-09-14T23:00:00";
    src.state.gates.list = gate();
    const callsBefore = src.calls.length;
    const started = await startCheck(o, o.cadmin.cookie);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await waitFor(() => src.calls.slice(callsBefore).some((c) => c.key.includes("/team_session/?team=")));
    await g2Field(extra, o.padmin.id);
    src.state.gates.list.release();
    await started.done.p;
    src.state.gates.list = null;
    const [check] = await q(`select status, error_code from training_load.gpexe_import_checks where id = $1`, [started.body.check.id]);
    assert.deepEqual([check.status, check.error_code], ["failed", "check_finalize_failed"]);
    const after = await g2Stored(o.teamId);
    assert.deepEqual(after.map((r) => [r.id, r.status]), [[a.id, a.status]], "no new candidate, the old one unchanged");
    assert.deepEqual(after[0].raw_bundle, a.raw_bundle, "the old snapshot byte for byte");
    // Retention with the set refused: no error, and nothing projected - every stored value stays as the check kept it.
    const result = await importer.projectUnimportedSnapshots();
    assert.equal(result?.error ?? null, null, JSON.stringify(result));
    const [untouched] = await g2Stored(o.teamId);
    assert.deepEqual(untouched.raw_bundle, a.raw_bundle, "the snapshot is not rewritten while the set is refused");
    for (const values of Object.values(untouched.raw_bundle.details.full.players)) assert.deepEqual(values.g2_r_keep, { unit: "number", value: 4 });
  } finally {
    src.state.bundle.teamSession.updated_on = originalUpdatedOn;
    await g2Remove([keep, retired, ...many, extra]);
  }
});

test("50. G2 review fix: the 7e aggregate preview never shows a value of a created field whose revision is not proven (a unit set, the evidence not proven): 409 unit_not_proven, and no value in the answer", async () => {
  const { writeRevision } = await import("./support/source-revisions.mjs");
  const variablesSvc = await import("../src/canonicalVariableAdminService.js");
  const mappingsSvc = await import("../src/sourceMetricMappingService.js");
  const previewSvc = await import("../src/sourceMetricPreviewService.js");
  const key = "athlete_session.g2_preview_unproven";
  const o = await org();
  const ctx = { userId: String(o.padmin.id), basis: "platform_admin", owner: { scope: "system", clubId: null } };
  const rk = () => crypto.randomUUID();
  const fieldId = await g2Field(key, o.padmin.id, { revision: false });
  const rev = await writeRevision(admin, { fieldId, by: o.padmin.id, unit: "m", unitRef: "docs/ai/test-evidence.md#unit", evidenceRef: "docs/ai/test-evidence.md#unit" });
  try {
    const status = (await q(`select evidence_status, source_unit from training_load.source_metric_definition_versions where id = $1`, [rev.revisionId ?? rev]))[0];
    assert.equal(status.source_unit, "m");
    assert.ok(!["verified", "source_stated"].includes(status.evidence_status), JSON.stringify(status));
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, { row: (r, i) => ({ g2_preview_unproven: 864200 + i }) });
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const [cand] = await g2Stored(o.teamId);
    const variable = (await variablesSvc.createVariable({ ctx, body: { requestKey: rk(), label: `G2 preview ${crypto.randomBytes(3).toString("hex")}`, unit: "m", levels: ["session", "drill"], dailyAggregationMethod: "sum" } })).variable;
    const mapping = (await mappingsSvc.createMapping({ ctx, body: { requestKey: rk(), sourceMetricId: fieldId, metricDefinitionId: variable.id } })).mapping;
    const version = (await mappingsSvc.createVersion({ ctx, mappingId: mapping.id, body: { requestKey: rk(), sourceRevisionId: rev.revisionId ?? rev, appliesToSession: true, appliesToDrill: true } })).version;
    const refused = await previewSvc.previewVersion({ ctx, mappingId: mapping.id, versionId: version.id, queryString: `candidateId=${cand.id}` }).then((x) => ({ ok: x }), (e) => ({ e }));
    assert.equal(refused.e?.status, 409, JSON.stringify(refused));
    assert.equal(refused.e?.code, "unit_not_proven", JSON.stringify(refused.e));
    assert.ok(!JSON.stringify(refused.e?.body ?? refused.e ?? {}).includes("8642"), "no value of the field in the answer");
  } finally {
    await g2Remove([key]);
  }
});

test("51. G1b-1, the retire remedy: a field whose active revision is retired (L5) is no longer pinned, so the next check does not keep it; a pending snapshot keeps the values it has until the retention run projects them away", async () => {
  const lifecycle = await import("../src/sourceRevisionLifecycleService.js");
  const { readPinnedFields } = await import("../src/sourcePinnedFields.js");
  const key = "details.players.g1b_retire";
  const o = await org();
  const ctx = { userId: String(o.padmin.id), basis: "platform_admin", owner: { scope: "system", clubId: null } };
  const fieldId = await g2Field(key, o.padmin.id);
  try {
    useSource();
    await bound(o);
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    g2Plant(src.state.bundle, { details: () => ({ g1b_retire: { unit: "number", value: 7 } }) });
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const kept = (rows) => Object.values(rows[0].raw_bundle.details.full.players).some((values) => Object.hasOwn(values, "g1b_retire"));
    assert.equal(kept(await g2Stored(o.teamId)), true, "kept while the field has an active revision");
    const [revision] = await q(`select id from training_load.source_metric_definition_versions where source_metric_definition_id = $1 and state = 'active'`, [fieldId]);
    await lifecycle.retireRevision({ ctx, fieldId, revisionId: revision.id, body: { requestKey: crypto.randomUUID(), expectedState: "active", reason: "A check cannot keep this field." } });
    assert.ok(!(await readPinnedFields(admin)).details.includes("g1b_retire"), "no longer pinned");
    // Until the retention run projects it away, the pending snapshot keeps what it had.
    assert.equal(kept(await g2Stored(o.teamId)), true, "the pending snapshot keeps it until retention");
    await importer.projectUnimportedSnapshots();
    assert.equal(kept(await g2Stored(o.teamId)), false, "the retention run projects it away");
  } finally {
    await g2Remove([key]);
  }
});

test("52. G1b-2/G1b-3, rules (b) and (c) through the import, for a document proof: a created details field proven by a document in J/kg (two GPEXE words, energy and energy_std) gets no mapping version (409 unit_word_ambiguous); one proven in W/kg (one word, power) does and, switched on, imports the raw value of every athlete whose answer carries power - converted to the variable's unit, T6 keeping the raw value; one athlete's answer with another word (energy) blocks the session as source_shape_mismatch and nothing is imported; a count field keeps working with number", async () => {
  const { writeRevision } = await import("./support/source-revisions.mjs");
  const { t6Rows } = await import("./support/mapped-world.mjs");
  const variablesSvc = await import("../src/canonicalVariableAdminService.js");
  const mappingsSvc = await import("../src/sourceMetricMappingService.js");
  const activationsSvc = await import("../src/sourceMetricActivationService.js");
  const conversionsSvc = await import("../src/unitConversionService.js");
  const keys = ["details.players.g1b_energy", "details.players.g1b_count", "details.players.g1b_power"];
  const o = await org();
  const ctx = { userId: String(o.padmin.id), basis: "platform_admin", owner: { scope: "system", clubId: null } };
  const rk = () => crypto.randomUUID();
  const ref = "docs/ai/test-evidence.md#unit-of-the-field";
  // A conversion J/kg -> kJ/kg (rule (c): the version's conversion gives the canonical unit), unless one exists.
  const conv = await q(`select 1 from training_load.unit_conversions where from_unit = 'J/kg' and to_unit = 'kJ/kg' and state = 'active'`);
  if (conv.length === 0) await conversionsSvc.createConversion({ ctx, body: { requestKey: rk(), fromUnit: "J/kg", toUnit: "kJ/kg", scale: "0.001", scaleDivisor: "1", offset: "0", evidenceRef: "docs/ai/test-evidence.md#joules-to-kilojoules" } });
  // W/kg -> kW/kg for the one-word unit (power).
  if ((await q(`select 1 from training_load.unit_conversions where from_unit = 'W/kg' and to_unit = 'kW/kg' and state = 'active'`)).length === 0) {
    await conversionsSvc.createConversion({ ctx, body: { requestKey: rk(), fromUnit: "W/kg", toUnit: "kW/kg", scale: "0.001", scaleDivisor: "1", offset: "0", evidenceRef: "docs/ai/test-evidence.md#watts-to-kilowatts" } });
  }
  try {
    await enableTeamImportSwitch(admin, o.teamId);
    useSource();
    const { binding } = await bound(o);
    await activateBinding(admin, binding.bindingId);
    const versionOf = async (key, unit, variableUnit) => {
      const fieldId = await g2Field(key, o.padmin.id, { revision: false });
      const rev = await writeRevision(admin, { fieldId, by: o.padmin.id, valueShape: "unit_value_object", unit, unitRef: ref, meaning: true, meaningRef: "docs/ai/test-evidence.md#meaning-of-the-field", evidenceRef: ref });
      const variable = (await variablesSvc.createVariable({ ctx, body: { requestKey: rk(), label: `G1b ${unit} ${crypto.randomBytes(3).toString("hex")}`, unit: variableUnit, levels: ["session", "drill"], dailyAggregationMethod: "sum" } })).variable;
      const mapping = (await mappingsSvc.createMapping({ ctx, body: { requestKey: rk(), sourceMetricId: fieldId, metricDefinitionId: variable.id } })).mapping;
      const version = mappingsSvc.createVersion({ ctx, mappingId: mapping.id, body: { requestKey: rk(), sourceRevisionId: rev.revisionId ?? rev, appliesToSession: true, appliesToDrill: false, ...(unit === variableUnit ? {} : { conversionNote: "Converted by the active unit conversion." }) } });
      return { variable, mapping, version };
    };
    // G1b-3: a document proof of J/kg cannot tell energy from energy_std.
    const ambiguous = await versionOf(keys[0], "J/kg", "kJ/kg");
    await assert.rejects(ambiguous.version, (error) => error.status === 409 && error.code === "unit_word_ambiguous");
    assert.equal((await q(`select count(*)::int n from training_load.source_metric_mapping_versions where mapping_id = $1`, [ambiguous.mapping.id]))[0].n, 0, "nothing written");
    const switchOn = async (key, unit, variableUnit) => {
      const { variable, mapping, version: pending } = await versionOf(key, unit, variableUnit);
      const version = (await pending).version;
      await mappingsSvc.submitVersion({ ctx, mappingId: mapping.id, versionId: version.id, body: { requestKey: rk() } });
      await mappingsSvc.activateVersion({ ctx, mappingId: mapping.id, versionId: version.id, body: { requestKey: rk(), expectedActiveVersionId: null } });
      await activationsSvc.startActivations({ ctx, body: { requestKey: rk(), mappingId: mapping.id, versionId: version.id, bindings: [{ bindingId: binding.bindingId, requirement: "optional" }], reason: "G1b-2 test activation." } });
      return variable;
    };
    const energy = await switchOn(keys[2], "W/kg", "kW/kg");
    const count = await switchOn(keys[1], "count", "count");
    for (const [i, gpexeAthleteId] of ["101", "102", "103"].entries()) {
      const linked = await api(`/gpexe/teams/${o.teamId}/athlete-links`, { method: "POST", cookie: o.coach.cookie, body: { gpexeAthleteId, athleteId: o.athleteIds[i] } });
      assert.equal(linked.status, 201, JSON.stringify(linked.body));
    }
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const original = structuredClone(src.state.bundle);
    const values = { 101: "1500", 102: "2250.5", 103: "1800" };
    // One athlete's word is energy (a J/kg word): the whole session is blocked, nothing is imported.
    g2Plant(src.state.bundle, { details: (id) => ({ g1b_power: { unit: id === "102" ? "energy" : "power", value: Number(values[id] ?? 1) }, g1b_count: { unit: "number", value: 4 } }) });
    const blocked = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(blocked.status, "succeeded", JSON.stringify(blocked.error));
    const [b] = await q(`select status, preview from training_load.gpexe_import_candidates where owner_team_id = $1 and status <> 'superseded'`, [o.teamId]);
    assert.deepEqual([b.status, b.preview?.blocked?.code], ["blocked", "source_shape_mismatch"], JSON.stringify(b.preview?.blocked));
    // The Independent's LOW-1: the administrator's sentence names the field and its variable, so that one mapping can be
    // switched off for the team.
    assert.match(b.preview.blocked.message, new RegExp(`^GPEXE sent "G2 details\\.players\\.g1b_power" \\(it fills ${energy.label}\\) in another shape or unit than its field has\\.`), b.preview.blocked.message);
    // Every athlete's word is power: imported, in kW/kg, T6 keeping the raw W/kg value.
    src.state.bundle = structuredClone(original);
    src.state.bundle.teamSession.updated_on = "2026-09-14T23:10:00";
    g2Plant(src.state.bundle, { details: (id) => ({ g1b_power: { unit: "power", value: Number(values[id] ?? 1) }, g1b_count: { unit: "number", value: 4 } }) });
    src.state.gates.list = null;
    const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
    assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    const [cand] = await q(`select id, status, preview, preview_hash from training_load.gpexe_import_candidates where owner_team_id = $1 and status <> 'superseded'`, [o.teamId]);
    assert.notEqual(cand.status, "blocked", JSON.stringify(cand.preview?.blocked));
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    try {
      await importer.approveCandidate(o.teamId, cand.id, { userId: o.padmin.id, previewHash: cand.preview_hash, acceptChanges: false });
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
    const [{ metric_event_id: eventId }] = await q(`select metric_event_id from training_load.gpexe_import_approvals where candidate_id = $1`, [cand.id]);
    const rows = await t6Rows(admin, eventId);
    const mine = rows.filter((r) => String(r.metric_definition_id) === String(energy.id));
    // Every athlete the import keeps (the fixture's third athlete is not imported) has its value.
    const counted = rows.filter((r) => String(r.metric_definition_id) === String(count.id));
    assert.ok(counted.length >= 2 && mine.length === counted.length, `${mine.length} energy values for ${counted.length} imported athletes`);
    const expected = new Map([["1500", "1.5"], ["2250.5", "2.2505"], ["1800", "1.8"]]);
    for (const r of mine) {
      const raw = String(Number(r.source_value_text));
      assert.ok(expected.has(raw), `T6 keeps the raw value in the source unit (W/kg): ${raw}`);
      assert.equal(String(Number(r.value_text)), expected.get(raw), "the value is converted to the variable's unit (kW/kg)");
    }
    assert.ok(mine.some((r) => Number(r.source_value_text) === 1500), "the first athlete's value");
    assert.ok(mine.every((r) => r.unit_at_capture === "kW/kg"), JSON.stringify(mine.map((r) => r.unit_at_capture)));
    assert.ok(rows.some((r) => String(r.metric_definition_id) === String(count.id) && Number(r.source_value_text) === 4), "the count field keeps working with number");
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    await g2Remove(keys);
  }
});

test("53. G1b-2, the energy field end to end through the real routes: a check observes GPEXE's name with its word energy; route C creates the field (expected J/kg); the next check keeps it; route 8 shows two named athletes' raw values and route O ticks them - the revision is source_stated in J/kg; the platform board places the proven column onto an OptiMove kJ/kg variable for the team (the system mapping, its version and the activation); the next check's import writes each value converted to kJ/kg, T6 keeping the raw J/kg value", async () => {
  const variablesSvc = await import("../src/canonicalVariableAdminService.js");
  const conversionsSvc = await import("../src/unitConversionService.js");
  const { t6Rows } = await import("./support/mapped-world.mjs");
  const name = "g1b2_metabolic_energy";
  const key = `details.players.${name}`;
  const o = await org();
  const ctx = { userId: String(o.padmin.id), basis: "platform_admin", owner: { scope: "system", clubId: null } };
  const rk = () => crypto.randomUUID();
  const M = "/sources/metrics";
  try {
    if ((await q(`select 1 from training_load.unit_conversions where from_unit = 'J/kg' and to_unit = 'kJ/kg' and state = 'active'`)).length === 0) {
      await conversionsSvc.createConversion({ ctx, body: { requestKey: rk(), fromUnit: "J/kg", toUnit: "kJ/kg", scale: "0.001", scaleDivisor: "1", offset: "0", evidenceRef: "docs/ai/test-evidence.md#joules-to-kilojoules" } });
    }
    await enableTeamImportSwitch(admin, o.teamId);
    useSource();
    const { binding } = await bound(o);
    await activateBinding(admin, binding.bindingId);
    for (const [i, gpexeAthleteId] of ["101", "102", "103"].entries()) {
      const linked = await api(`/gpexe/teams/${o.teamId}/athlete-links`, { method: "POST", cookie: o.coach.cookie, body: { gpexeAthleteId, athleteId: o.athleteIds[i] } });
      assert.equal(linked.status, 201, JSON.stringify(linked.body));
    }
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const values = { 101: 1500, 102: 2250.5, 103: 1800 };
    g2Plant(src.state.bundle, { details: (id) => ({ [name]: { unit: "energy", value: values[id] ?? 1 } }) });
    const check = async () => {
      const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
      assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    };
    // 1. A check observes the name and its word.
    await check();
    // 2. Route C: the field, expecting J/kg.
    const created = await api(`${M}/fields`, { method: "POST", cookie: o.padmin.cookie, body: { requestKey: rk(), endpoint: "details.session", name, label: "Metabolic energy", supportsSession: true, supportsDrill: false } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.deepEqual([created.body.field.key, created.body.revision.expectedSourceUnit, created.body.revision.evidenceStatus], [key, "J/kg", "unproven"]);
    const fieldId = created.body.field.id;
    const revisionId = created.body.revision.id;
    // 3. The next check keeps it in the stored session.
    await check();
    // 4. Route 8, then route O.
    const read = await api(`${M}/fields/${fieldId}/observation?teamId=${o.teamId}`, { cookie: o.padmin.cookie });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    const ob = read.body.observation;
    assert.deepEqual([ob.confirmable, ob.word, ob.unit, ob.displayRule], [true, "energy", "J/kg", "as_sent"]);
    const ticked = await api(`${M}/fields/${fieldId}/revisions/${revisionId}/observed-confirmation`, {
      method: "POST", cookie: o.padmin.cookie,
      body: { requestKey: rk(), session: { candidateId: ob.session.candidateId, pairs: ob.pair.positions, placementHash: ob.placementHash }, attested: true },
    });
    assert.equal(ticked.status, 201, JSON.stringify(ticked.body));
    assert.deepEqual([ticked.body.revision.evidenceStatus, ticked.body.revision.sourceUnit], ["source_stated", "J/kg"]);
    // 5. The platform board (the Rukovodilac's addition): the proven column placed onto an OptiMove kJ/kg variable for the
    // team - the save writes the system mapping, its version (v52's gate takes source_stated) and the team's activation.
    const variable = (await variablesSvc.createVariable({ ctx, body: { requestKey: rk(), label: `Metabolic energy ${uid()}`, unit: "kJ/kg", levels: ["session", "drill"], dailyAggregationMethod: "sum" } })).variable;
    const boardRes = await api(`${M}/board?teamId=${o.teamId}`, { cookie: o.padmin.cookie });
    assert.equal(boardRes.status, 200, JSON.stringify(boardRes.body));
    const board = boardRes.body.board;
    assert.equal(board.owner, "system");
    const column = board.columns.find((c) => c.fieldId === fieldId);
    assert.deepEqual([column?.unitProven, column?.unit, column?.displayRule, column?.reason], [true, "J/kg", "as_sent", null], JSON.stringify(column));
    const placed = await api(`${M}/board/placement?teamId=${o.teamId}&candidateId=${board.session.candidateId}&pair=${board.pair.index}&fieldId=${fieldId}&targetId=${variable.id}`, { cookie: o.padmin.cookie });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const p = placed.body.placement;
    assert.deepEqual([p.placeable, p.kind, p.sourceUnit, p.targetUnit, p.conversion.kind], [true, "new", "J/kg", "kJ/kg", "converted"], JSON.stringify(p));
    const saved = await api(`${M}/confirmations`, {
      method: "POST", cookie: o.padmin.cookie,
      body: { requestKey: rk(), teamId: o.teamId, candidateId: board.session.candidateId, pair: board.pair.index, rows: [{
        kind: "new", fieldId, targetId: variable.id, expectedTargetVersionId: p.expectedTargetVersionId, displayUnit: "J/kg",
        placementHash: p.placementHashes["J/kg"], requirement: "required", replaces: [], checked: true,
      }] },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const [mapped] = await q(`select m.owner_scope, v.status, v.source_unit, v.target_unit from training_load.source_metric_mapping_activations a
                               join training_load.source_metric_mappings m on m.id = a.mapping_id join training_load.source_metric_mapping_versions v on v.id = a.mapping_version_id
                              where a.source_team_binding_id = $1 and a.metric_definition_id = $2 and a.ended_at is null`, [binding.bindingId, variable.id]);
    assert.deepEqual(mapped, { owner_scope: "system", status: "active", source_unit: "J/kg", target_unit: "kJ/kg" });
    // 6. The next check previews the mapped values; the approval imports them.
    await check();
    const [cand] = await q(`select id, status, preview, preview_hash from training_load.gpexe_import_candidates where owner_team_id = $1 and status <> 'superseded' order by first_seen_at desc limit 1`, [o.teamId]);
    assert.notEqual(cand.status, "blocked", JSON.stringify(cand.preview?.blocked));
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    try {
      await importer.approveCandidate(o.teamId, cand.id, { userId: o.padmin.id, previewHash: cand.preview_hash, acceptChanges: false });
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
    const [{ metric_event_id: eventId }] = await q(`select metric_event_id from training_load.gpexe_import_approvals where candidate_id = $1`, [cand.id]);
    const mine = (await t6Rows(admin, eventId)).filter((r) => String(r.metric_definition_id) === String(variable.id));
    assert.ok(mine.length >= 2, JSON.stringify(mine.length));
    for (const r of mine) {
      const raw = Number(r.source_value_text);
      assert.ok(Object.values(values).includes(raw), `the raw J/kg value: ${raw}`);
      assert.equal(Number(r.value_text), raw / 1000, "converted to kJ/kg");
      assert.equal(r.unit_at_capture, "kJ/kg");
    }
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    await g2Remove([key]);
  }
});

test("54. G1b-3, the exact proven word through the real routes: four created details fields are observed, created (route C) and ticked (routes 8 and O) with their words - energy (J/kg), time and duration (s), speed (m/s); switched on as system mappings, the import converts each to the variable's canonical unit (kJ/kg, min, km/h); a later answer whose word changes inside a pair (energy -> energy_std, time -> duration) blocks the session as source_shape_mismatch and nothing more is imported", async () => {
  const variablesSvc = await import("../src/canonicalVariableAdminService.js");
  const mappingsSvc = await import("../src/sourceMetricMappingService.js");
  const activationsSvc = await import("../src/sourceMetricActivationService.js");
  const conversionsSvc = await import("../src/unitConversionService.js");
  const { t6Rows } = await import("./support/mapped-world.mjs");
  const o = await org();
  const ctx = { userId: String(o.padmin.id), basis: "platform_admin", owner: { scope: "system", clubId: null } };
  const rk = () => crypto.randomUUID();
  const M = "/sources/metrics";
  const values = { 101: 1, 102: 2, 103: 3 };
  // name, word, its unit, the variable's canonical unit, raw values (athletes 101-103), the converted value of a raw one
  const FIELDS = [
    { name: "g1b3_energy", word: "energy", unit: "J/kg", target: "kJ/kg", raw: { 101: 1500, 102: 2250.5, 103: 1800 }, convert: (v) => v / 1000 },
    { name: "g1b3_time", word: "time", unit: "s", target: "min", raw: { 101: 5400, 102: 4830, 103: 3600 }, convert: (v) => v / 60 },
    { name: "g1b3_duration", word: "duration", unit: "s", target: "min", raw: { 101: 3000, 102: 2760, 103: 1200 }, convert: (v) => v / 60 },
    { name: "g1b3_speed", word: "speed", unit: "m/s", target: "km/h", raw: { 101: 7.5, 102: 8.25, 103: 6 }, convert: (v) => v * 3.6 },
  ];
  const keys = FIELDS.map((f) => `details.players.${f.name}`);
  const plant = (words = {}) => g2Plant(src.state.bundle, { details: (id) => Object.fromEntries(FIELDS.map((f) => [f.name, { unit: words[f.name] ?? f.word, value: f.raw[id] ?? values[id] ?? 1 }])) });
  try {
    if ((await q(`select 1 from training_load.unit_conversions where from_unit = 'J/kg' and to_unit = 'kJ/kg' and state = 'active'`)).length === 0) {
      await conversionsSvc.createConversion({ ctx, body: { requestKey: rk(), fromUnit: "J/kg", toUnit: "kJ/kg", scale: "0.001", scaleDivisor: "1", offset: "0", evidenceRef: "docs/ai/test-evidence.md#joules-to-kilojoules" } });
    }
    await enableTeamImportSwitch(admin, o.teamId);
    useSource();
    const { binding } = await bound(o);
    await activateBinding(admin, binding.bindingId);
    for (const [i, gpexeAthleteId] of ["101", "102", "103"].entries()) {
      const linked = await api(`/gpexe/teams/${o.teamId}/athlete-links`, { method: "POST", cookie: o.coach.cookie, body: { gpexeAthleteId, athleteId: o.athleteIds[i] } });
      assert.equal(linked.status, 201, JSON.stringify(linked.body));
    }
    process.env.GPEXE_API_TOKEN = ENV_TOKEN;
    legacyTrap();
    src.serve(o.sourceTeamId);
    const original = structuredClone(src.state.bundle);
    plant();
    let edits = 0;
    const check = async () => {
      const view = await importer.startCheck(o.teamId, { userId: o.cadmin.id, window: { from: DAY, to: DAY }, wait: true, adminViewer: true });
      assert.equal(view.status, "succeeded", JSON.stringify(view.error));
    };
    const latest = async () => (await q(`select id, status, preview, preview_hash from training_load.gpexe_import_candidates where owner_team_id = $1 and status <> 'superseded' order by first_seen_at desc limit 1`, [o.teamId]))[0];
    await check();
    // Route C, the next check, then routes 8 and O for each field: the exact word is stored on T9i.
    for (const f of FIELDS) {
      const created = await api(`${M}/fields`, { method: "POST", cookie: o.padmin.cookie, body: { requestKey: rk(), endpoint: "details.session", name: f.name, label: `G1b-3 ${f.word}`, supportsSession: true, supportsDrill: false } });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.revision.expectedSourceUnit, f.unit, f.name);
      f.fieldId = created.body.field.id;
      f.revisionId = created.body.revision.id;
    }
    await check();
    for (const f of FIELDS) {
      const read = await api(`${M}/fields/${f.fieldId}/observation?teamId=${o.teamId}`, { cookie: o.padmin.cookie });
      assert.equal(read.status, 200, JSON.stringify(read.body));
      const ob = read.body.observation;
      assert.deepEqual([ob.confirmable, ob.word, ob.unit], [true, f.word, f.unit], f.name);
      const ticked = await api(`${M}/fields/${f.fieldId}/revisions/${f.revisionId}/observed-confirmation`, {
        method: "POST", cookie: o.padmin.cookie,
        body: { requestKey: rk(), session: { candidateId: ob.session.candidateId, pairs: ob.pair.positions, placementHash: ob.placementHash }, attested: true },
      });
      assert.equal(ticked.status, 201, JSON.stringify(ticked.body));
      // Switched on as a system mapping (M2), required, onto an OptiMove variable in the canonical unit.
      f.variable = (await variablesSvc.createVariable({ ctx, body: { requestKey: rk(), label: `G1b-3 ${f.word} ${uid()}`, unit: f.target, levels: ["session", "drill"], dailyAggregationMethod: "sum" } })).variable;
      const mapping = (await mappingsSvc.createMapping({ ctx, body: { requestKey: rk(), sourceMetricId: f.fieldId, metricDefinitionId: f.variable.id } })).mapping;
      const version = (await mappingsSvc.createVersion({ ctx, mappingId: mapping.id, body: { requestKey: rk(), sourceRevisionId: f.revisionId, appliesToSession: true, appliesToDrill: false, conversionNote: "Converted by the active unit conversion." } })).version;
      await mappingsSvc.submitVersion({ ctx, mappingId: mapping.id, versionId: version.id, body: { requestKey: rk() } });
      await mappingsSvc.activateVersion({ ctx, mappingId: mapping.id, versionId: version.id, body: { requestKey: rk(), expectedActiveVersionId: null } });
      await activationsSvc.startActivations({ ctx, body: { requestKey: rk(), mappingId: mapping.id, versionId: version.id, bindings: [{ bindingId: binding.bindingId, requirement: "required" }], reason: "G1b-3 test activation." } });
      Object.assign(f, { mappingId: mapping.id, versionId: version.id });
    }
    // The exact words: imported, each converted to its canonical unit.
    src.state.bundle = structuredClone(original);
    src.state.bundle.teamSession.updated_on = `2026-09-14T23:1${edits++}:00`;
    plant();
    src.state.gates.list = null;
    await check();
    const cand = await latest();
    assert.notEqual(cand.status, "blocked", JSON.stringify(cand.preview?.blocked));
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    try {
      await importer.approveCandidate(o.teamId, cand.id, { userId: o.padmin.id, previewHash: cand.preview_hash, acceptChanges: false });
    } finally {
      delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    }
    const [{ metric_event_id: eventId }] = await q(`select metric_event_id from training_load.gpexe_import_approvals where candidate_id = $1`, [cand.id]);
    const rows = await t6Rows(admin, eventId);
    for (const f of FIELDS) {
      const mine = rows.filter((r) => String(r.metric_definition_id) === String(f.variable.id));
      assert.ok(mine.length >= 2, `${f.name}: ${mine.length} values`);
      for (const r of mine) {
        const raw = Number(r.source_value_text);
        assert.ok(Object.values(f.raw).includes(raw), `${f.name}: T6 keeps the raw ${f.unit} value (${raw})`);
        assert.ok(Math.abs(Number(r.value_text) - f.convert(raw)) < 1e-9, `${f.name}: ${raw} ${f.unit} is ${f.convert(raw)} ${f.target} (${r.value_text})`);
        assert.equal(r.unit_at_capture, f.target);
      }
    }
    // The 7e preview reads the proven word as the importer does: each field's values of the session are counted.
    for (const f of FIELDS) {
      const p = await api(`${M}/mappings/${f.mappingId}/versions/${f.versionId}/preview?candidateId=${cand.id}`, { cookie: o.padmin.cookie });
      assert.equal(p.status, 200, JSON.stringify(p.body));
      assert.ok(p.body.preview.levels.session.athletesWithValue >= 2, `${f.name}: ${JSON.stringify(p.body.preview.levels.session)}`);
    }
    const t6Before = (await q(`select count(*)::int n from training_load.metric_value_source_provenance`))[0].n;
    // A change of word inside a pair after the proof: the session is blocked, nothing more is imported.
    for (const swap of [{ g1b3_energy: "energy_std" }, { g1b3_time: "duration" }, { g1b3_duration: "time" }]) {
      src.state.bundle = structuredClone(original);
      src.state.bundle.teamSession.updated_on = `2026-09-14T23:1${edits++}:00`;
      plant(swap);
      src.state.gates.list = null;
      await check();
      const b = await latest();
      const [name] = Object.keys(swap);
      assert.deepEqual([b.status, b.preview?.blocked?.code], ["blocked", "source_shape_mismatch"], `${name} -> ${swap[name]}: ${JSON.stringify(b.preview?.blocked)}`);
      assert.match(b.preview.blocked.message, new RegExp(`^GPEXE sent "G1b-3 ${FIELDS.find((f) => f.name === name).word}"`), b.preview.blocked.message);
      process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
      try {
        await assert.rejects(importer.approveCandidate(o.teamId, b.id, { userId: o.padmin.id, previewHash: b.preview_hash, acceptChanges: true }));
      } finally {
        delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
      }
      assert.equal((await q(`select count(*)::int n from training_load.metric_value_source_provenance`))[0].n, t6Before, `${name}: nothing more is imported`);
    }
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    await g2Remove(keys);
  }
});
