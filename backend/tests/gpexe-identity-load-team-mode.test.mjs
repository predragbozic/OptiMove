import { setSourceConnectFixture } from "./support/source-connect-grants.mjs";
// D3 (after the pilot): the team's own coach may start the identity load, but only while the team's import switch is on in
// mode `team` (v56). The service holds that right in every phase of the load (the claim, a replay, and FOR SHARE in the
// finalize), so a switch-off or a move to `pilot` during a load ends it as rights_changed with nothing stored. Everyone else
// keeps the identical 404; the stored list (GET athlete-identities) stays the administrators'. No migration.
// Every name and date below is a made-up marker; the suite scans responses,
// log lines, audit rows and request rows for them.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import pg from "pg";
import { createGpexeDisposableDb, createGpexePilotOrg, DISPOSABLE_DB_NAME_PATTERN } from "./_gpexe-disposable-db.mjs";
import { makeBundle, standardAthletes } from "./_gpexe-fixtures.mjs";
import * as cryptoMod from "../src/sourceCredentialCrypto.js";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set (see backend/.env.example) to run this test.");
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
const identityFenceProof = process.env.OPTIMOVE_SOURCES_IDENTITY_FENCE_DRAFT === "1";
const ORIGINAL_KEYS = process.env.SOURCE_CREDENTIAL_KEYS;
const ORIGINAL_ACTIVE = process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION;
const ORIGINAL_ENV_TOKEN = process.env.GPEXE_API_TOKEN;

const USERNAME = "marker-username-identity@example.invalid";
const PASSWORD = "MARKER-password-identity-not-real";
const TOKEN = "MARKER-token-identity-not-real-0123456789";
const SOURCE_SENTENCE = "Marker sentence from the source server body";
const EXCHANGE_URL = "https://server3.gpexe.com/api-token-auth/";
const REST = "https://server3.gpexe.com/rest/v1/";
const LEGACY = "https://server3.gpexe.com/api/";
const DAY = "2026-09-14";
// Made-up identity markers: every first / last name, short name and extra
// field the fake source sends carries one of these prefixes.
const FIRST = "Zqfirst";
const LAST = "Zqlast";
const SHORT = "ZqshortMARK";
const EXTRA = "ZqextraMARK";
const DOB = (id) => `19${String(80 + (Number(id) % 20)).padStart(2, "0")}-0${1 + (Number(id) % 9)}-1${Number(id) % 10}`;

let db, admin, server, apiBase, identity, importer, connections, resolver, createSession, appPool;
const logLines = [];
const originalConsole = {};

before(async () => {
  if (identityFenceProof) {
    const { createPagesDatabase } = await import("./support/dashboard-pages-db.mjs");
    db = await createPagesDatabase({ through: "202612271000", label: "idteam_sources" });
  } else db = await createGpexeDisposableDb({ baseDatabaseUrl: ORIGINAL_DATABASE_URL, label: "idteam", roleRead: true });
  admin = new pg.Client({ connectionString: db.url });
  await admin.connect();
  if (identityFenceProof) {
    await admin.query(`
      alter table public.users alter column first_name set default 'Fixture', alter column last_name set default 'User';
      alter table public.athletes alter column athlete_id set default gen_random_uuid()::text,
        alter column first_name set default 'Fixture', alter column last_name set default 'Athlete'
    `);
  } else await setSourceConnectFixture(admin, true);
  assert.equal((await admin.query("select current_database() as db")).rows[0].db, db.name, "SAFETY: unexpected database");
  assert.match(db.name, identityFenceProof ? /^optimove_tests_dashboard_idteam_sources_[a-f0-9]+$/ : DISPOSABLE_DB_NAME_PATTERN, "SAFETY: a disposable database only");
  // The real public.athletes has birth_date (athleteProfile.js); the legacy test scaffold does not.
  await admin.query(`alter table public.athletes add column if not exists birth_date date`);
  process.env.DATABASE_URL = db.url;
  process.env.SOURCE_CREDENTIAL_KEYS = cryptoMod.generateKeyEntry(1);
  delete process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION;
  delete process.env.GPEXE_API_TOKEN;
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originalConsole[level] = console[level];
    console[level] = (...args) => {
      logLines.push(args.map((a) => (typeof a === "string" ? a : safeString(a))).join(" "));
      if (process.env.IDENTITY_DEBUG) originalConsole[level](...args);
    };
  }
  const serverModule = await import("../src/server.js");
  identity = await import("../src/gpexeAthleteIdentityService.js");
  importer = await import("../src/gpexeImportService.js");
  connections = await import("../src/sourceConnectionService.js");
  resolver = await import("../src/sourceImportCredentialResolver.js");
  ({ createSession } = await import("../src/auth.js"));
  ({ pool: appPool } = await import("../src/db.js"));
  connections.setSourceConnectionTimingForTests({ exchangeTimeout: 400, testTimeout: 5_000 });
  server = http.createServer(serverModule.app);
  await new Promise((resolve) => server.listen(0, resolve));
  apiBase = `http://localhost:${server.address().port}`;
});

after(async () => {
  identity?.setIdentityFetchForTests(null);
  identity?.setIdentityTimingForTests(null);
  connections?.setSourceFetchForTests(null);
  connections?.setSourceConnectionTimingForTests?.({});
  resolver?.setImportSourceFetchForTests(null);
  importer?.setCheckRunObserver(null);
  if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
  if (appPool) await appPool.end();
  if (admin) await admin.end();
  if (db) await db.drop();
  for (const level of Object.keys(originalConsole)) console[level] = originalConsole[level];
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
  if (ORIGINAL_KEYS === undefined) delete process.env.SOURCE_CREDENTIAL_KEYS; else process.env.SOURCE_CREDENTIAL_KEYS = ORIGINAL_KEYS;
  if (ORIGINAL_ACTIVE === undefined) delete process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION; else process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION = ORIGINAL_ACTIVE;
  if (ORIGINAL_ENV_TOKEN === undefined) delete process.env.GPEXE_API_TOKEN; else process.env.GPEXE_API_TOKEN = ORIGINAL_ENV_TOKEN;
});

afterEach(() => {
  identity.setIdentityTimingForTests(null);
  identity.setIdentityFinalizeHoldForTests(null);
  identity.setIdentityCommitFaultForTests(null);
  identity.setIdentityVerifyFaultForTests(null);
  identity.setIdentityInsertFaultForTests(null);
  identity.setIdentityListHoldForTests(null);
  resolver.setImportSourceRevalidateHoldForTests(null);
  importer.setCheckRunObserver(null);
});

// ---------------------------------------------------------------------------
// helpers
function safeString(value) { try { return JSON.stringify(value); } catch { return String(value); } }
const SECRETS = [USERNAME, PASSWORD, TOKEN, SOURCE_SENTENCE];
const PII = [FIRST, LAST, SHORT, EXTRA];
function noSecret(text, where) {
  for (const s of SECRETS) assert.ok(!String(text).includes(s), `${where} carries a secret marker (${s.slice(0, 14)}…)`);
}
function noPii(text, where) {
  for (const s of PII) assert.ok(!String(text).includes(s), `${where} carries an identity marker (${s})`);
  assert.doesNotMatch(String(text), /19[89]\d-0\d-1\d/, `${where} carries a date-of-birth marker`);
}
async function api(p, { method = "GET", body, cookie } = {}) {
  const res = await fetch(`${apiBase}/api/training-load${p}`, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  noSecret(text, `the response to ${method} ${p}`);
  let json = {};
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json, text, cacheControl: res.headers.get("cache-control") };
}
const q = async (sql, params = []) => (await admin.query(sql, params)).rows;
const uid = () => crypto.randomBytes(4).toString("hex");
async function makeUser(label) { return (await q(`insert into public.users (email, full_name, display_name) values ($1,$2,$2) returning id`, [`${label}-${uid()}@test.local`, label]))[0].id; }
async function setWorkspace(userId, type, scopeId) {
  await q(`insert into public.user_workspace_preferences (user_id, workspace_type, scope_id) values ($1,$2,$3) on conflict (user_id) do update set workspace_type = excluded.workspace_type, scope_id = excluded.scope_id`, [userId, type, scopeId]);
}
async function cookieFor(userId) { return `optimove_session=${await createSession(userId)}`; }
async function platformAdmin(workspace = ["platform", null]) {
  const id = await makeUser("platform-admin");
  await q(`insert into public.user_global_roles (user_id, role, is_active) values ($1,'platform_admin',true)`, [id]);
  await setWorkspace(id, ...workspace);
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
let nextSourceTeam = 4700;
async function org() {
  const o = await createGpexePilotOrg(admin, { athleteNames: ["A101", "B102", "C103"] });
  const sourceTeamId = String(nextSourceTeam++);
  const padmin = await platformAdmin();
  const coach = await coachOf(o.teamId);
  const cadmin = await clubAdmin(o.clubId);
  assert.equal((await api(`/gpexe/teams/${o.teamId}/settings`, { method: "PUT", cookie: padmin.cookie, body: { gpexeTeamId: sourceTeamId } })).status, 200);
  return { ...o, sourceTeamId, padmin, coach, cadmin };
}

// The fake source: the exchange and the team reads (Connect / bind), the
// rest_v1 session reads of one served team (a real check), and the athlete
// records. Per athlete id an answer can be scripted: a status, a body, a
// delay, a hang.
const gate = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
function fakeSource() {
  const calls = [];
  const st = { visible: new Set(), served: null, bundle: null, athlete: new Map(), inflight: 0, maxInflight: 0, delayMs: 0, holdAthletes: null };
  const json = (status, body, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const abortable = (init, p) => new Promise((resolve, reject) => {
    if (init.signal?.aborted) return reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
    p.then(resolve, reject);
  });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const key = `${u.pathname}${u.search}`;
    const auth = init.headers?.Authorization ?? null;
    calls.push({ key, method: init.method ?? "GET", redirect: init.redirect, auth: auth === `Token ${TOKEN}` ? "connection" : auth ? "other" : "none" });
    if (String(url) === EXCHANGE_URL) {
      const params = new URLSearchParams(init.body);
      return params.get("username") === USERNAME && params.get("password") === PASSWORD ? json(200, { token: TOKEN }) : json(400, { non_field_errors: [SOURCE_SENTENCE] });
    }
    if (!String(url).startsWith(REST) && !String(url).startsWith(LEGACY)) return json(404, { detail: "not served" });
    if (init.method !== "GET") return json(405, {});
    if (auth !== `Token ${TOKEN}`) return json(401, { detail: SOURCE_SENTENCE });
    let m = key.match(/^\/rest\/v1\/athlete\/(\d+)\/$/);
    if (m) {
      const id = m[1];
      st.inflight += 1;
      st.maxInflight = Math.max(st.maxInflight, st.inflight);
      try {
        if (st.holdAthletes) await abortable(init, st.holdAthletes.p);
        const script = st.athlete.get(id) ?? {};
        const delay = script.delayMs ?? st.delayMs;
        if (script.hang) await abortable(init, new Promise(() => {}));
        if (delay) await abortable(init, new Promise((r) => setTimeout(r, delay)));
        if (script.status && script.status !== 200) return json(script.status, script.body ?? { detail: SOURCE_SENTENCE }, script.headers ?? {});
        if (script.raw !== undefined) return new Response(script.raw, { status: 200, headers: { "content-type": "application/json" } });
        return json(200, script.body ?? { id: Number(id), first_name: `${FIRST}${id}`, last_name: `${LAST}${id}`, name: `${FIRST}${id} ${LAST}${id} full`, short_name: SHORT, birthdate: DOB(id), extra_one: EXTRA, picture: EXTRA });
      } finally {
        st.inflight -= 1;
      }
    }
    if (key === "/rest/v1/team/") return json(200, [...st.visible].map((id) => ({ id, name: `team ${id}` })), { "x-total-count": String(st.visible.size) });
    m = key.match(/^\/rest\/v1\/team\/(\d+)\/$/);
    if (m) return st.visible.has(Number(m[1])) ? json(200, { id: Number(m[1]), name: `team ${m[1]}` }) : json(404, { detail: SOURCE_SENTENCE });
    // The rest_v1 session reads of the served team (a real check, test 3).
    const t = st.served; const b = st.bundle;
    if (t === null) return json(404, { detail: "no team served" });
    const sid = b.teamSession.id;
    if (key.replace(/&start_timestamp_gte=[^&]*&start_timestamp_lte=[^&]*/, "") === `/rest/v1/team_session/?team=${t}&limit=100`) {
      const base = { team: Number(t), category_name: "DRILL", start_timestamp: b.teamSession.start_timestamp, end_timestamp: b.teamSession.end_timestamp, updated_on: b.teamSession.updated_on, is_stats_valid: true, drills: [], drills_count: 0 };
      const rows = [{ ...b.teamSession, drills: [sid * 1000 + 1, sid * 1000 + 2], drills_count: 2 }, { ...base, id: sid * 1000 + 1 }, { ...base, id: sid * 1000 + 2 }];
      return json(200, rows, { "x-total-count": String(rows.length) });
    }
    if (key === `/rest/v1/team_session/${sid}/`) return json(200, { ...b.teamSession, drills_count: 2 });
    if (key === `/rest/v1/athlete_session/?teamsession=${sid}&limit=100`) return json(200, b.athleteSessions, { "x-total-count": String(b.athleteSessions.length) });
    m = key.match(/^\/rest\/v1\/athlete_session\/(\d+)\/(more\/)?$/);
    if (m) {
      const row = b.athleteSessions.find((r) => String(r.id) === m[1]);
      return row ? json(200, m[2] ? b.more[m[1]] : row) : json(404, { detail: SOURCE_SENTENCE });
    }
    m = key.match(/^\/rest\/v1\/track\/(\d+)\/$/);
    if (m) return b.tracks[m[1]] ? json(200, b.tracks[m[1]]) : json(404, { detail: SOURCE_SENTENCE });
    if (key === `/rest/v1/team_session/${sid}/details/`) return json(200, { drills_count: 2, players: b.details.full.players, team: { aggregate: 1 }, teamsession: sid });
    m = key.match(/^\/api\/team_session\/(\d+)\/details\/\?drill=(\d)$/);
    if (m) return json(200, { drills_count: 2, players: b.details.drills[m[2]].players, team: { aggregate: 1 }, teamsession: sid * 1000 + Number(m[2]) + 1 });
    if (key === `/api/team_session/${sid}/brief/`) return json(404, { detail: SOURCE_SENTENCE });
    if (key === `/rest/v1/team/${t}/thresholds/?valid_on=${DAY}`) return json(200, b.teamThresholds);
    return json(404, { detail: "not served" });
  };
  const serve = (sourceTeamId) => {
    st.served = String(sourceTeamId);
    st.bundle = makeBundle({ sessionId: Number(sourceTeamId) * 10, gpexeTeamId: Number(sourceTeamId), athletes: standardAthletes(), detailsDrills: [0, 1] });
  };
  return { calls, fetchImpl, st, serve };
}
let src;
const useSource = () => {
  src = fakeSource();
  connections.setSourceFetchForTests(src.fetchImpl);
  resolver.setImportSourceFetchForTests(src.fetchImpl);
  identity.setIdentityFetchForTests(src.fetchImpl);
  return src;
};
const CREATE = (club) => ({ ownerScope: "club", ownerClubId: club, hostKey: "server3", accountLabel: "Club account (label only)", credentialKind: "exchanged_token" });
async function bound(o) {
  src.st.visible.add(Number(o.sourceTeamId));
  const c = await api("/sources/gpexe/connections", { method: "POST", cookie: o.cadmin.cookie, body: CREATE(o.clubId) });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const r = await api(`/sources/gpexe/connections/${c.body.connection.id}/connect`, { method: "POST", cookie: o.cadmin.cookie, body: { username: USERNAME, password: PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b = await api(`/sources/gpexe/connections/${c.body.connection.id}/bindings`, { method: "POST", cookie: o.cadmin.cookie, body: { teamId: o.teamId, sourceTeamId: o.sourceTeamId } });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  return { conn: c.body.connection, binding: b.body.result.binding };
}
// A stored chain without a network check: one check row and one candidate
// whose preview names the given athletes.
let sessionSeq = 700000;
async function seedChain(o, { conn, binding }, athleteIds, { status = "succeeded", path: sourcePath = "source_connection", bindingId = binding?.bindingId, startedAt = "2026-09-14T10:00:00Z", userId = o.padmin.id } = {}) {
  const check = (await q(
    `insert into training_load.gpexe_import_checks (owner_team_id, requested_by_user_id, status, window_from, window_to, finished_at, gpexe_team_id, source_path, source_connection_id, source_binding_id, source_team_id, source_host_key, error_code)
     values ($1, $2, $3, '2026-09-14', '2026-09-14', now(), $4, $5, $6, $7, $8, $9, $10) returning id`,
    [o.teamId, userId, status, o.sourceTeamId, sourcePath, sourcePath === "source_connection" ? conn.id : null, sourcePath === "source_connection" ? bindingId : null, sourcePath === "source_connection" ? o.sourceTeamId : null, sourcePath === "source_connection" ? "server3" : null, status === "failed" ? "source_unavailable" : null],
  ))[0].id;
  const preview = { session: { categoryName: "FULL" }, athletes: athleteIds.map((id) => ({ gpexeAthleteId: String(id), results: [] })) };
  await q(
    `insert into training_load.gpexe_import_candidates (owner_team_id, gpexe_team_session_id, session_started_at, session_label, bundle_hash, raw_bundle, raw_expires_at, status, preview, preview_hash, preview_computed_at, first_seen_check_id, last_seen_check_id)
     values ($1, $2, $3, 'S', $4, '{}'::jsonb, now() + interval '30 days', 'pending', $5::jsonb, $6, now(), $7, $7)`,
    [o.teamId, String(sessionSeq++), startedAt, crypto.randomBytes(32).toString("hex"), JSON.stringify(preview), crypto.randomBytes(32).toString("hex"), check],
  );
  return check;
}
const ids = (from, n) => Array.from({ length: n }, (_, i) => String(from + i));
const load = (o, cookie = o.padmin.cookie, requestKey = crypto.randomUUID()) => api(`/gpexe/teams/${o.teamId}/athlete-identities/loads`, { method: "POST", cookie, body: { requestKey } });
const list = (o, cookie = o.padmin.cookie) => api(`/gpexe/teams/${o.teamId}/athlete-identities`, { cookie });
const rowsOf = (teamId) => q(`select gpexe_athlete_id, display_name, to_char(birth_date, 'YYYY-MM-DD') as birth_date, observed_at, expires_at, binding_id, connection_id, source_team_id from training_load.gpexe_athlete_identities where owner_team_id = $1 order by length(gpexe_athlete_id), gpexe_athlete_id`, [teamId]);
const requestsOf = (teamId) => q(`select * from training_load.gpexe_athlete_identity_requests where owner_team_id = $1 order by started_at`, [teamId]);
async function ready(n = 3, from = 501) {
  const o = await org();
  useSource();
  const b = await bound(o);
  await seedChain(o, b, ids(from, n));
  return { o, ...b };
}

async function scriptG(id, first, last, birthdate) { src.st.athlete.set(String(id), { body: { id: Number(id), first_name: first, last_name: last, birthdate } }); }
const NOT_FOUND = { error: "notFound" };


const statusOf = async (o, cookie) => (await api(`/gpexe/teams/${o.teamId}/status`, { cookie })).body;
const teamMode = (o, mode = "team", enabled = true) => enableTeamImportSwitch(admin, o.teamId, o.padmin.id, { mode, enabled });

test("1. a team coach in the team workspace: no switch, the switch off, or on in pilot mode - the identical 404 and no request row; on in team mode - the load runs and stores the snapshot", async () => {
  const { o } = await ready(3, 801);
  for (const id of ids(801, 3)) await scriptG(id, FIRST, `${LAST}${id}`, DOB(id));
  const missing = await api(`/gpexe/teams/00000000-0000-4000-8000-000000000000/athlete-identities/loads`, { method: "POST", cookie: o.coach.cookie, body: { requestKey: crypto.randomUUID() } });
  for (const setup of [async () => {}, () => teamMode(o, "team", false), () => teamMode(o, "pilot", true)]) {
    await setup();
    const r = await load(o, o.coach.cookie);
    assert.equal(r.status, 404, r.text);
    assert.deepEqual(r.body, NOT_FOUND);
    assert.equal(r.text, missing.text, "the identical 404");
    assert.equal(r.cacheControl, "no-store");
    assert.equal((await statusOf(o, o.coach.cookie)).viewer.identityLoad, undefined, "no load offered to the coach");
  }
  assert.equal((await requestsOf(o.teamId)).length, 0, "nothing was claimed");
  await teamMode(o, "team", true);
  assert.equal((await statusOf(o, o.coach.cookie)).viewer.identityLoad, true);
  assert.equal((await statusOf(o, o.coach.cookie)).viewer.identityAdmin, undefined, "the coach is still not an identity administrator");
  const r = await load(o, o.coach.cookie);
  assert.equal(r.status, 200, r.text);
  assert.equal((await rowsOf(o.teamId)).length, 3, "the snapshot is stored");
  const reqs = await requestsOf(o.teamId);
  assert.equal(reqs.length, 1);
  assert.equal(String(reqs[0].requested_by_user_id ?? reqs[0].user_id), String(o.coach.id), "the coach's own request");
  noPii(r.text, "the coach's load answer carries counts only");
});

test("2. team mode does not widen anything else: the coach's stored list stays the unlinked names only (plan coach-gpexe-name; no date, no conflict), a coach of another team, another club's admin and a user without a role get the identical 404", async () => {
  const { o } = await ready(2, 811);
  await teamMode(o, "team", true);
  const missing = await api(`/gpexe/teams/00000000-0000-4000-8000-000000000000/athlete-identities`, { cookie: o.coach.cookie });
  const lst = await list(o, o.coach.cookie);
  assert.equal(lst.status, 200);
  assert.ok(lst.body.identities.every((i) => !("birthDate" in i)) && !("birthDateConflicts" in lst.body));
  const other = await org();
  const foreignCoach = other.coach;
  const otherClubAdmin = other.cadmin;
  const nobody = await makeUser("nobody");
  await setWorkspace(nobody, "team", o.teamId);
  for (const [who, cookie] of [["a coach of another team", foreignCoach.cookie], ["another club's admin", otherClubAdmin.cookie], ["a user without a role", await cookieFor(nobody)]]) {
    const r = await load(o, cookie);
    assert.equal(r.status, 404, `${who}: ${r.text}`);
    assert.deepEqual(r.body, NOT_FOUND);
  }
  assert.equal((await requestsOf(o.teamId)).length, 0);
  // The administrators are unchanged in any mode.
  assert.equal((await statusOf(o, o.padmin.cookie)).viewer.identityLoad, true);
  assert.equal((await statusOf(o, o.cadmin.cookie)).viewer.identityLoad, true);
});

test("3. the switch moved to pilot while the coach's load reads GPEXE: the finalize finds the right gone - rights_changed, nothing stored; a replay of the same key by the coach is the identical 404", async () => {
  const { o } = await ready(2, 821);
  for (const id of ids(821, 2)) await scriptG(id, FIRST, `${LAST}${id}`, DOB(id));
  await teamMode(o, "team", true);
  const inner = src.fetchImpl;
  let flipped = false;
  identity.setIdentityFetchForTests(async (url, opts) => {
    if (!flipped && String(url).includes("/rest/v1/athlete/")) { flipped = true; await teamMode(o, "pilot", true); }
    return inner(url, opts);
  });
  const key = crypto.randomUUID();
  try {
    const r = await load(o, o.coach.cookie, key);
    assert.equal(r.status, 404, r.text);
    assert.deepEqual(r.body, NOT_FOUND);
  } finally {
    identity.setIdentityFetchForTests(src.fetchImpl);
  }
  assert.equal(flipped, true, "the switch moved during the network phase");
  assert.equal((await rowsOf(o.teamId)).length, 0, "nothing stored");
  const [req] = await requestsOf(o.teamId);
  assert.equal(req.status, "failed");
  assert.equal(req.error_code, "rights_changed");
  const again = await load(o, o.coach.cookie, key);
  assert.equal(again.status, 404, "the replay re-checks the right");
  // An administrator's load is unaffected by the mode.
  assert.equal((await load(o, o.padmin.cookie)).status, 200);
});

// A backend of this database waiting on a lock whose query contains `needle` (pg_stat_activity), polled; null if none in time.
async function waitingOn(needle, timeoutMs = 10_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const row = (await q(
      `select pid from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike $1 and pid <> pg_backend_pid() limit 1`,
      [`%${needle}%`],
    ))[0];
    if (row) return row.pid;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}
const switchOff = (o) => api(`/gpexe/teams/${o.teamId}/import-switch`, { method: "PUT", cookie: o.padmin.cookie, body: { enabled: false, reason: "test: the switch off" } });

test("4. the finalize first: the real switch writer (the route, v56 set_team_import_switch) waits on the switch row the finalize holds FOR SHARE; the load completes, then the switch is off and the next coach load is the identical 404", async () => {
  const { o } = await ready(2, 831);
  for (const id of ids(831, 2)) await scriptG(id, FIRST, `${LAST}${id}`, DOB(id));
  await teamMode(o, "team", true);
  const hold = gate();
  const reached = gate();
  identity.setIdentityFinalizeHoldForTests(async () => { reached.release(); await hold.p; });
  const loading = load(o, o.coach.cookie);
  let off;
  try {
    await reached.p;
    off = switchOff(o);
    assert.ok(await waitingOn("set_team_import_switch"), "the switch writer waits on a lock");
    hold.release();
    assert.equal((await loading).status, 200, "the load that held the right completes");
    assert.equal((await off).status, 200, "then the switch-off completes");
  } finally {
    identity.setIdentityFinalizeHoldForTests(null);
    hold.release();
  }
  assert.equal((await rowsOf(o.teamId)).length, 2);
  const after = await load(o, o.coach.cookie);
  assert.equal(after.status, 404, "after the switch-off the coach's load is the identical 404");
  assert.deepEqual(after.body, NOT_FOUND);
});

test("4b. the writer first: v56 set_team_import_switch holds the switch row; the coach's finalize waits on it, then sees the switch off - rights_changed, nothing stored", async () => {
  const { o } = await ready(2, 841);
  for (const id of ids(841, 2)) await scriptG(id, FIRST, `${LAST}${id}`, DOB(id));
  await teamMode(o, "team", true);
  const writer = new pg.Client({ connectionString: db.url });
  await writer.connect();
  try {
    await writer.query("begin");
    await writer.query(`select * from training_load.set_team_import_switch($1, $2, false, null, 'test: the writer first')`, [o.padmin.id, o.teamId]);
    const loading = load(o, o.coach.cookie);
    assert.ok(await waitingOn("gpexe_team_import_switch"), "the finalize waits on the switch row");
    await writer.query("commit");
    const r = await loading;
    assert.equal(r.status, 404, r.text);
    assert.deepEqual(r.body, NOT_FOUND);
  } finally {
    await writer.query("rollback").catch(() => {});
    await writer.end();
  }
  assert.equal((await rowsOf(o.teamId)).length, 0, "nothing stored");
  const [req] = await requestsOf(o.teamId);
  assert.equal(req.status, "failed");
  assert.equal(req.error_code, "rights_changed");
});

test("5. a coach's own key from a team-mode team, replayed on another team of theirs that is not in team mode: the identical 404, never a code about the key", async () => {
  const a = (await ready(2, 851)).o;
  const b = (await ready(2, 861)).o;
  for (const id of ids(851, 2)) await scriptG(id, FIRST, `${LAST}${id}`, DOB(id));
  await teamMode(a, "team", true);
  await q(`insert into public.user_team_roles (user_id, team_id, role, is_active) values ($1,$2,'team_coach',true)`, [a.coach.id, b.teamId]);
  const key = crypto.randomUUID();
  assert.equal((await load(a, a.coach.cookie, key)).status, 200);
  await setWorkspace(a.coach.id, "team", b.teamId);
  const missing = await api(`/gpexe/teams/00000000-0000-4000-8000-000000000000/athlete-identities/loads`, { method: "POST", cookie: a.coach.cookie, body: { requestKey: crypto.randomUUID() } });
  const r = await load(b, a.coach.cookie, key);
  assert.equal(r.status, 404, r.text);
  assert.equal(r.text, missing.text, "the identical 404");
  assert.equal((await requestsOf(b.teamId)).length, 0);
});

test("6. the precise codes stay with the administrators: a coach's partial load names no cause, and a source or connection refusal is one coarse source_connection_unavailable with no reason; an administrator still reads the precise one", async () => {
  // (a) one athlete's read fails: the coach sees a partial load that stopped, never the source's code.
  {
    const { o } = await ready(2, 871);
    await scriptG(871, FIRST, `${LAST}871`, DOB(871));
    src.st.athlete.set("872", { status: 503 });
    await teamMode(o, "team", true);
    const key = crypto.randomUUID();
    const r = await load(o, o.coach.cookie, key);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.body.outcome, r.body.stopCode], ["partial", "stopped"]);
    assert.doesNotMatch(r.text, /source_unavailable|source_answer_unexpected|network_budget_exhausted/);
    const again = await load(o, o.coach.cookie, key);
    assert.deepEqual([again.status, again.body.replayed, again.body.stopCode], [200, true, "stopped"], "the replay too");
    const [req] = await requestsOf(o.teamId);
    assert.equal(req.error_code, "source_unavailable", "the precise code is still stored for the administrators");
  }
  // (b) GPEXE refuses the credential: the coach gets the coarse refusal, never source_auth_rejected or the Settings path.
  {
    const { o } = await ready(1, 881);
    src.st.athlete.set("881", { status: 401 });
    await teamMode(o, "team", true);
    const r = await load(o, o.coach.cookie);
    assert.equal(r.status, 409, r.text);
    assert.equal(r.body.error, "source_connection_unavailable");
    assert.equal(r.body.message, identity.COACH_SOURCE_MESSAGE);
    assert.equal("reason" in r.body, false);
    assert.doesNotMatch(r.text, /source_auth_rejected|Settings|reconnect/i);
    assert.equal((await requestsOf(o.teamId))[0].error_code, "source_auth_rejected");
  }
  // (c) the connection cannot be used (no key ring): no reason for the coach; the administrator reads it.
  {
    const { o } = await ready(1, 891);
    await teamMode(o, "team", true);
    const saved = process.env.SOURCE_CREDENTIAL_KEYS;
    delete process.env.SOURCE_CREDENTIAL_KEYS;
    try {
      const coach = await load(o, o.coach.cookie);
      assert.equal(coach.body.error, "source_connection_unavailable", coach.text);
      assert.equal(coach.status, 409);
      assert.equal("reason" in coach.body, false, "no reason for the coach");
      assert.equal(coach.body.message, identity.COACH_SOURCE_MESSAGE);
      const adm = await load(o, o.padmin.cookie);
      assert.equal(adm.body.error, "source_connection_unavailable", adm.text);
      assert.equal(typeof adm.body.reason, "string", "the administrator reads the precise reason");
    } finally {
      process.env.SOURCE_CREDENTIAL_KEYS = saved;
    }
  }
});

test("7. info hiding comes first (the Nezavisni revizor's L1): a coach whose team is not in team mode gets the identical 404 for an invalid body and for an unusable connection, with no request row; in team mode the invalid body is the coach's own 400", async () => {
  const { o } = await ready(1, 901);
  const missing = await api(`/gpexe/teams/00000000-0000-4000-8000-000000000000/athlete-identities/loads`, { method: "POST", cookie: o.coach.cookie, body: { requestKey: crypto.randomUUID() } });
  const bogus = () => api(`/gpexe/teams/${o.teamId}/athlete-identities/loads`, { method: "POST", cookie: o.coach.cookie, body: { bogus: 1 } });
  for (const setup of [async () => {}, () => teamMode(o, "pilot", true), () => teamMode(o, "team", false)]) {
    await setup();
    const r = await bogus();
    assert.equal(r.status, 404, r.text);
    assert.equal(r.text, missing.text, "an invalid body: the identical 404");
    const saved = process.env.SOURCE_CREDENTIAL_KEYS;
    delete process.env.SOURCE_CREDENTIAL_KEYS;
    try {
      const u = await load(o, o.coach.cookie);
      assert.equal(u.status, 404, u.text);
      assert.equal(u.text, missing.text, "an unusable connection: the identical 404");
    } finally {
      process.env.SOURCE_CREDENTIAL_KEYS = saved;
    }
  }
  assert.equal((await requestsOf(o.teamId)).length, 0, "no request row");
  await teamMode(o, "team", true);
  const own = await bogus();
  assert.deepEqual([own.status, own.body.error], [400, "invalid_body"], "with the right, the body's own refusal");
});

test("Sources Identity Load and provider Test fence each other across real committed requests", { skip: !identityFenceProof }, async () => {
  const { o, conn, binding } = await ready(1, 901);
  await scriptG(901, FIRST, LAST, DOB(901));
  await teamMode(o);

  const { readFile } = await import("node:fs/promises");
  const { previousDashboardServer } = await import("./support/dashboard-pages-old-server.mjs");
  const stageSql = name => readFile(new URL(
    "../../docs/runbooks/sources-identity-v126-" + name + ".sql", import.meta.url), "utf8");
  const rollback = async () => admin.query(await stageSql("rollback"));
  const assertClosedPhase = async phase => {
    const [report] = await q(await stageSql(phase === "staged" ? "postcheck" : "preflight"));
    assert.deepEqual(report, {
      registry_ok: true, command_body: true, owner_only_invoker: true, three_closed_triggers: true,
      closed_constraint: true, closed_and_unused: true,
    });
  };
  const assertRestrictedRoleCannotReserve = async () => {
    await admin.query("begin");
    try {
      await admin.query("create role identity_coordination_reader nologin");
      await admin.query("grant usage on schema training_load to identity_coordination_reader");
      await admin.query("set local role identity_coordination_reader");
      await assert.rejects(admin.query(`select training_load.source_provider_claim_command(
        'reserve',null,null,null,null,null,null,'platform','platform_admin','test',null,null,20000,5000,null)`),
      { code: "42501" });
    } finally {
      await admin.query("rollback");
    }
  };
  const previous = await previousDashboardServer(db.url, {}, "55760e899d31f2610403e10c7af5a75ae92ab460");
  try {
    const path = "/api/training-load/gpexe/teams/" + o.teamId + "/athlete-identities";
    const archivedRequest = async (url, init) => {
      const response = await fetch(previous.baseUrl + url, init);
      return [response.status, await response.text()];
    };
    const read = () => archivedRequest(path, { headers: { cookie: o.coach.cookie } });
    const invalidLoad = () => archivedRequest(path + "/loads", {
      method: "POST", headers: { cookie: o.coach.cookie, "content-type": "application/json" },
      body: JSON.stringify({ bogus: 1 }),
    });
    const oldResult = await read();
    const oldRefusal = await invalidLoad();
    assert.equal(oldResult[0], 200);
    assert.deepEqual([oldRefusal[0], JSON.parse(oldRefusal[1]).error], [400, "invalid_body"]);
    await assertClosedPhase("previous");
    await assertRestrictedRoleCannotReserve();
    for (const [name, expected] of [["up", "staged"], ["down", "previous"], ["up", "staged"]]) {
      if (name === "up") await db.applyThrough("202612281000");
      else await rollback();
      await assertClosedPhase(expected);
      await assertRestrictedRoleCannotReserve();
      assert.deepEqual(await read(), oldResult);
      assert.deepEqual(await invalidLoad(), oldRefusal);
      assert.deepEqual(await requestsOf(o.teamId), []);
    }
    const later = "migrations_v2/202612281001_identity_fixture_later.sql";
    await admin.query("insert into public.schema_migrations (migration_name,checksum,runner_version) values ($1,$2,$3)",
      [later, "0".repeat(64), "identity-v126-rehearsal"]);
    try {
      await assert.rejects(rollback(), /expected exact closed and unused Sources store/);
    } finally {
      await admin.query("rollback");
      await admin.query("delete from public.schema_migrations where migration_name=$1", [later]);
    }
    await assertClosedPhase("staged");
  } finally {
    await previous.stop();
  }
  const { openClaimStoreFixture } = await import("./support/source-provider-v121-lab-admission.mjs");
  await openClaimStoreFixture(admin);
  try {
    await assert.rejects(rollback(), /expected exact closed and unused Sources store/);
  } finally {
    await admin.query("rollback");
  }

  const { default: express } = await import("express");
  const { authMiddleware, attachAuthorizationContext, requireAuth } = await import("../src/auth.js");
  const { createGpexeCheckStartHandler, createGpexeIdentityLoadHandler } = await import("../src/routes/gpexeImport.js");
  const app = express();
  app.use(express.json(), authMiddleware, requireAuth, attachAuthorizationContext);
  app.post("/teams/:teamId/athlete-identities/loads", createGpexeIdentityLoadHandler({ useDurableSourceFence: true }));
  app.post("/teams/:teamId/checks", createGpexeCheckStartHandler({ useDurableSourceFence: true }));
  const rehearsal = http.createServer(app);
  await new Promise(resolve => rehearsal.listen(0, "127.0.0.1", resolve));

  const loadChecked = async (cookie, teamId = o.teamId, requestKey = crypto.randomUUID()) => {
    const response = await fetch(`http://127.0.0.1:${rehearsal.address().port}/teams/${teamId}/athlete-identities/loads`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ requestKey }),
    });
    return { status: response.status, body: await response.json() };
  };
  const [session] = await q("select id from public.auth_sessions where user_id=$1", [o.padmin.id]);
  const command = async (phase, attempt, outcome = null) => (await q(
    `select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,'platform','platform_admin','test',null,null,20000,5000,$8) as result`,
    [phase, attempt.id, attempt.nonce, o.padmin.id, session.id, o.clubId, conn.id, outcome],
  ))[0].result;
  const attempt = () => ({ id: crypto.randomUUID(), nonce: crypto.randomBytes(32) });
  const held = attempt();
  const paused = gate();
  const entered = gate();
  let loading;
  try {
    assert.equal(await command("reserve", held), "reserved");
    assert.equal(await command("consume", held), "dispatching");
    const before = src.calls.length;
    const busy = await loadChecked(o.coach.cookie);
    assert.equal(busy.status, 409);
    assert.equal(busy.body.error, "try_again");
    assert.deepEqual(await requestsOf(o.teamId), []);
    assert.equal(src.calls.length, before);
    const foreign = await loadChecked(o.coach.cookie, crypto.randomUUID());
    const stranger = await loadChecked(await cookieFor(await makeUser("not a coach")));
    assert.deepEqual(stranger, foreign);
    assert.equal(foreign.status, 404);
    assert.equal(await command("finalize", held, "not_sent"), "not_sent");

    identity.setIdentityFetchForTests(async (url, options) => {
      entered.release();
      await paused.p;
      return src.fetchImpl(url, options);
    });
    const requestKey = crypto.randomUUID();
    loading = loadChecked(o.coach.cookie, o.teamId, requestKey);
    await Promise.race([entered.p, new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("identity provider gate not reached")), 3000);
      timer.unref();
    })]);
    assert.equal((await requestsOf(o.teamId))[0].status, "running");
    const blocked = attempt();
    assert.equal(await command("reserve", blocked), "busy");
    assert.equal((await q("select id from training_load.source_provider_attempts where id=$1", [blocked.id])).length, 0);
    paused.release();
    const done = await loading;
    assert.equal(done.status, 200);
    assert.equal(done.body.loaded, 1);
    const replayed = await loadChecked(o.coach.cookie, o.teamId, requestKey);
    assert.equal(replayed.status, 200);
    assert.equal(replayed.body.replayed, true);
    assert.ok((await rowsOf(o.teamId)).length === 1);
    // A crashed historical load must not block Test indefinitely. Its
    // original request key keeps the existing abandoned repair answer.
    const staleKey = crypto.randomUUID();
    await q(`insert into training_load.gpexe_athlete_identity_requests
      (owner_team_id,binding_id,requested_by_user_id,request_key,status,targets,started_at)
      select owner_team_id,binding_id,requested_by_user_id,$2,'running',1,clock_timestamp()-interval '10 minutes'
      from training_load.gpexe_athlete_identity_requests where request_key=$1`, [requestKey, staleKey]);
    const recovered = attempt();
    assert.equal(await command("reserve", recovered), "reserved");
    assert.equal(await command("consume", recovered), "dispatching");
    assert.equal(await command("finalize", recovered, "not_sent"), "not_sent");
    const abandoned = await loadChecked(o.coach.cookie, o.teamId, staleKey);
    assert.equal(abandoned.status, 409);
    assert.equal(abandoned.body.error, "identity_load_abandoned");

    identity.setIdentityFetchForTests(src.fetchImpl);
    src.st.athlete.set("902", { status: 401 });
    await seedChain(o, { conn, binding }, ["902"]);
    const connectionState = async () => (await q(`select state,
      (select count(*)::int from training_load.source_connection_audit where connection_id=$1 and action='auto_invalidate') as audit
      from training_load.source_credential_connections where id=$1`, [conn.id]))[0];
    assert.deepEqual(await connectionState(), { state: "verified", audit: 0 });
    const awaitGuard = async () => {
      const reached = gate();
      const unblock = gate();
      resolver.setImportSourceAutoInvalidateBeforeLockForTests(async () => { reached.release(); await unblock.p; });
      const key = crypto.randomUUID();
      const response = loadChecked(o.coach.cookie, o.teamId, key);
      await Promise.race([reached.p, new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error("auto-invalidate gate not reached")), 3000);
        timer.unref();
      })]);
      const [request] = await q("select status,error_code from training_load.gpexe_athlete_identity_requests where request_key=$1", [key]);
      assert.deepEqual(request, { status: "failed", error_code: "source_auth_rejected" });
      return { unblock, response };
    };
    const afterClosure = await awaitGuard();
    const newTest = attempt();
    try {
      // The original identity row is finished, so the real v124 command may
      // now reserve and consume. Its new lease protects the raw UPDATE tail.
      assert.equal(await command("reserve", newTest), "reserved");
      assert.equal(await command("consume", newTest), "dispatching");
    } finally { afterClosure.unblock.release(); }
    assert.equal((await afterClosure.response).body.error, "source_connection_unavailable");
    assert.deepEqual(await connectionState(), { state: "verified", audit: 0 });
    assert.equal(await command("finalize", newTest, "not_sent"), "not_sent");

    const afterAba = await awaitGuard();
    try {
      const [before] = await q("select provider_generation,credential_nonce from training_load.source_credential_connections where id=$1", [conn.id]);
      await q("update training_load.source_credential_connections set state='source_unavailable',last_error_at=now() where id=$1", [conn.id]);
      await q("update training_load.source_credential_connections set state='verified',last_error_at=null where id=$1", [conn.id]);
      const [after] = await q("select provider_generation,credential_nonce from training_load.source_credential_connections where id=$1", [conn.id]);
      assert.ok(BigInt(after.provider_generation) > BigInt(before.provider_generation));
      assert.deepEqual(after.credential_nonce, before.credential_nonce);
    } finally { afterAba.unblock.release(); }
    assert.equal((await afterAba.response).body.error, "source_connection_unavailable");
    assert.deepEqual(await connectionState(), { state: "verified", audit: 0 });

    const checkReached = gate();
    const checkUnblocked = gate();
    const checkDone = gate();
    resolver.setImportSourceAutoInvalidateBeforeLockForTests(async () => { checkReached.release(); await checkUnblocked.p; });
    resolver.setImportSourceFetchForTests(async () => new Response("refused", { status: 401 }));
    importer.setCheckRunObserver(() => checkDone.release());
    let started;
    const checkLease = attempt();
    try {
      const response = await fetch(`http://127.0.0.1:${rehearsal.address().port}/teams/${o.teamId}/checks`, {
        method: "POST", headers: { cookie: o.padmin.cookie, "content-type": "application/json" },
        body: JSON.stringify({ from: DAY, to: DAY }),
      });
      assert.equal(response.status, 202);
      started = (await response.json()).check.id;
      await Promise.race([checkReached.p, new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error("Check invalidation gate not reached")), 3000);
        timer.unref();
      })]);
      assert.equal((await q("select status from training_load.gpexe_import_checks where id=$1", [started]))[0].status, "failed");
      assert.equal(await command("reserve", checkLease), "reserved");
      assert.equal(await command("consume", checkLease), "dispatching");
    } finally {
      checkUnblocked.release();
      if (started) await checkDone.p;
      importer.setCheckRunObserver(null);
      resolver.setImportSourceFetchForTests(src.fetchImpl);
    }
    assert.deepEqual(await connectionState(), { state: "verified", audit: 0 });
    assert.equal(await command("finalize", checkLease, "not_sent"), "not_sent");

    resolver.setImportSourceAutoInvalidateBeforeLockForTests(null);
    assert.equal((await loadChecked(o.coach.cookie)).body.error, "source_connection_unavailable");
    assert.deepEqual(await connectionState(), { state: "needs_reconnect", audit: 1 });
  } finally {
    paused.release();
    await loading?.catch(() => {});
    resolver.setImportSourceAutoInvalidateBeforeLockForTests(null);
    identity.setIdentityFetchForTests(null);
    rehearsal.closeAllConnections();
    await new Promise(resolve => rehearsal.close(resolve));
  }
});