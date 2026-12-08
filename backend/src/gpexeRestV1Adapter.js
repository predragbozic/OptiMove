// Read-only adapter profile for GPEXE, API family rest_v1 (the family
// server3 speaks). F3c2a built the frame; F3c2c (this file's current form)
// implements the eight reads the owner-run probe proved on server3
// (2026-10-01) and the one drill read the official GPEXE REST handbook
// documents. No route, no database, no credential storage; the caller hands
// in a credential it already holds and the connection's approved catalog row.
//
// Boundaries, each one tested (backend/tests/gpexe-rest-v1-adapter.test.mjs,
// backend/tests/gpexe-rest-v1-adapter-reads.test.mjs):
//   * every rest_v1 URL is built by sourceApiUrl() with the approved catalog
//     row — this file holds no host, no base URL and no family prefix;
//   * ONE exception, as narrow as it can be: the drill results and the drill
//     tags live in the legacy `api/` family on the same server3 host
//     (handbook pages 31-33: GET api/team_session/<parent>/details/?drill=<i>,
//     i zero-based from 0 to drills_count - 1; GET api/team_session/<parent>/brief/).
//     legacyDrillDetailsUrl() and legacyBriefUrl() build exactly those two
//     URLs for the approved server3 host and nothing else: no other path, no
//     other query, no other family, no fallback. They are not a generic
//     `api/` family;
//   * GET only. The one function that talks to the network is a closure; it
//     is not exported or returned, and there is no generic request helper;
//   * every operation reads for the BOUND source team only. The team id is
//     fixed when the adapter is created; no operation accepts one, and an
//     option that names a team in any spelling is refused;
//   * a returned team, session or next-page link that names another team is
//     refused; nothing of that answer is returned. Resources without a team
//     parameter (details, athlete rows, /more/, tracks, drills, tags) are
//     reachable only from a session this adapter instance has first read and
//     found to belong to the bound team (session_not_confirmed otherwise);
//   * a list is whole or refused; a page whose parent/drill structure is
//     ambiguous is refused with source_list_ambiguous, never thinned;
//   * the top-level `team` of a details answer is the team's aggregated
//     parameters (handbook), not an identity field: it is never read as one.
//     `drills` entries and a drill answer's `teamsession` are used neither to
//     build a URL nor as an identity guard;
//   * errors carry a stable code and OptiMove's own sentence, never the
//     source's text; the credential is only ever in the Authorization header;
//     the importer's drop list of personal fields (redactGpexe) is applied to
//     every answer before anything is kept, so no athlete name is returned —
//     with ONE exception: readAthleteIdentity() returns the sanitized display
//     name and the normalized date of birth of one athlete record, projected
//     from exactly five keys before anything else sees the answer, for an
//     administrator's explicit identity load (docs/ai/gpexe-athlete-identity-discovery.md).
//
// The existing e03 importer (backend/src/gpexeClient.js) is not changed and
// does not use this file.
import { createHash } from "node:crypto";
import { redactGpexe } from "./gpexeClient.js";
import { identityFromAnswer } from "./gpexeAthleteIdentity.js";
import { resolveApprovedSourceHost, sourceApiUrl, sourceHost } from "./sourceHosts.js";
import { checkedPinnedFields, PinnedFieldsError } from "./sourcePinnedFields.js";

export const ADAPTER_SOURCE = "gpexe";
export const ADAPTER_API_FAMILY = "rest_v1";
export const SESSION_PAGE_LIMIT_MAX = 100;
export const MAX_PAGES = 20;
// The whole session list of the bound team is read for a date window (owner
// decision 2026-10-08, option (c)): at most this many rows, the page cap times
// the page size. A team whose list is longer is refused at the first page, by
// its X-Total-Count, before any further request: never a part of the list.
export const SESSION_LIST_MAX_ROWS = MAX_PAGES * SESSION_PAGE_LIMIT_MAX;
// The fields of a session row that decide its classification or its candidate:
// two whole reads of the list must agree on every one of them, row by row, in
// the same order (owner decision 2026-10-09).
export const SNAPSHOT_FIELDS = Object.freeze(["team", "drills", "drills_count", "start_timestamp", "category_name", "end_timestamp", "updated_on", "is_stats_valid"]);
const sameField = (x, y) => (Array.isArray(x) || Array.isArray(y)
  ? Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => Object.is(v, y[i]))
  : Object.is(x, y));
// One answer is at most this many BYTES (5 MiB). A larger one is refused:
// unread when it is announced, cancelled when it is counted.
export const MAX_ANSWER_BYTES = 5 * 1024 * 1024;
// A session with more drills than this is refused (the e03 importer's own
// bound): drills_count comes from the source and drives one request per drill.
export const MAX_DRILLS = 30;
// The most athlete rows one session's list may carry (a team has at most a
// few dozen athletes; a larger answer is not a session of the bound team).
export const MAX_ATHLETE_ROWS = 200;
// A date window is at most this many days, inclusive (the Imports screen
// clips to 31 days; the adapter holds the same line).
export const MAX_WINDOW_DAYS = 31;

// What leaves the adapter from a source object: exactly the fields the
// importer's mapper (gpexeImportMapper.js) and the candidate service read.
// Everything else — whatever the source adds, in any spelling — is dropped
// by projection, not by a list of forbidden names.
// The details field and unit word that carry a row's max_v (owner-run reads 2026-10-24: the same number).
export const DETAILS_MAX_SPEED = "max_values_speed";
export const DETAILS_MAX_SPEED_UNIT = "speed";
export const BUNDLE_FIELDS = Object.freeze({
  teamSession: Object.freeze(["id", "team", "category_name", "start_timestamp", "end_timestamp", "updated_on", "drills_count", "is_stats_valid"]),
  athleteSession: Object.freeze(["id", "athlete", "track", "teamsession", "drill", "is_stats_valid", "total_time", "total_distance", "max_v"]),
  more: Object.freeze(["athletesession_id", "events", "complementary_data"]),
  moreEvents: Object.freeze(["acceleration_events_count", "acceleration_events_threshold_value", "acceleration_events_duration", "deceleration_events_count", "deceleration_events_threshold_value", "deceleration_events_duration"]),
  complementaryData: Object.freeze(["power", "speed"]),
  zone: Object.freeze(["extremes", "distance", "is_ready"]),
  track: Object.freeze(["id", "athlete", "timezone", "timestamp", "utc_timestamp"]),
  teamThresholds: Object.freeze(["id", "team", "validity_start", "validity_end", "power_thresholds", "speed_thresholds", "acceleration_events_threshold", "acceleration_events_duration", "deceleration_events_threshold", "deceleration_events_duration"]),
});
const NUMBER_LIST_FIELDS = new Set(["power_thresholds", "speed_thresholds", "extremes"]);
const scalar = (v) => v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= 64 && !/[\r\n\t]/.test(v));
// A projected value is a scalar (null, boolean, finite number, short one-line
// string); the three number lists are arrays of finite numbers or nulls.
// Anything else — an object, a long text, a nested array — refuses the answer.
// G2: a pinned name (numberOnly) is a row number: only a finite number or null is kept, anything else refuses.
const pick = (object, keys, numberOnly = null) => Object.fromEntries(keys.filter((k) => Object.prototype.hasOwnProperty.call(object, k)).map((k) => {
  const v = object[k];
  const ok = numberOnly?.has(k) ? v === null || (typeof v === "number" && Number.isFinite(v))
    : NUMBER_LIST_FIELDS.has(k) ? Array.isArray(v) && v.length <= 32 && v.every((x) => x === null || (typeof x === "number" && Number.isFinite(x))) : scalar(v);
  if (!ok) throw unexpected("A field of the source answer has a shape the importer does not read.", { reason: "field_shape_unknown", field: k });
  return [k, v];
}));
export function projectMore(body) {
  // `events` and `complementary_data` are structural and built below; only the
  // row id is a scalar picked as such.
  const out = pick(body, BUNDLE_FIELDS.more.filter((k) => k === "athletesession_id"));
  out.events = isPlainObject(body.events) ? pick(body.events, BUNDLE_FIELDS.moreEvents) : {};
  const zones = isPlainObject(body.complementary_data) ? body.complementary_data : {};
  out.complementary_data = Object.fromEntries(BUNDLE_FIELDS.complementaryData
    .filter((k) => Array.isArray(zones[k]))
    .map((k) => [k, zones[k].filter(isPlainObject).map((z) => pick(z, BUNDLE_FIELDS.zone))]));
  return out;
}
// The only query parameters a server-given next-page link may carry back.
const NEXT_LINK_KEYS = new Set(["limit", "offset", "start_timestamp_gte", "start_timestamp_lte"]);
// The date filter of a window's session list (owner decision 2026-10-24, after the owner-run
// window-filter probe: two windows, no session and no drill missing; the counts fit a server that
// applies the lower bound and not the upper one, returning every later session too): the look-back
// day and the window, widened by this many days on both sides. Whatever the server returns outside is
// left out locally, never refused, and every page of it is read.
export const WINDOW_FILTER_MARGIN_DAYS = 2;
// The legacy drill reads: the only `api/` host key and the only two shapes.
export const LEGACY_DRILL_HOST_KEY = "server3";
export const LEGACY_API_PREFIX = "api/";

const TEAM_ID = /^(0|[1-9][0-9]{0,11})$/;
// The team list is one page; more rows than that in one answer is not a page.
export const TEAM_LIST_MAX_ROWS = 100;
// A team's display name as the list may return it: one line of printable
// text, bounded; anything else is null (the id is the identity, never the name).
export const TEAM_NAME_MAX_LENGTH = 120;
const teamName = (value) => {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]|\p{Cf}/gu, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, TEAM_NAME_MAX_LENGTH) : null;
};
// The canonical GPEXE athlete id, the same pattern the importer enforces
// (gpexeImportMapper.js GPEXE_ATHLETE_ID_PATTERN); the keys of a `players`
// map must match it.
export const ATHLETE_ID = /^(0|[1-9][0-9]{0,11})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// A bound team id is given as its canonical string (or as that whole number);
// a list, an object or anything that only LOOKS like the id when printed is not.
const canonicalId = (value) => {
  const text = typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  return text !== null && TEAM_ID.test(text) ? text : null;
};
const boundTeam = canonicalId;
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const validDay = (value) => {
  if (typeof value !== "string" || !DAY.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
};
const shiftDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const dayBefore = (day) => shiftDay(day, -1);
const dayOf = (timestamp) => (typeof timestamp === "string" && DAY.test(timestamp.slice(0, 10)) ? timestamp.slice(0, 10) : null);

// A strict reading of a session's start (owner decisions 2026-10-07 / 2026-10-08):
// a real calendar date and a time of 00-23 / 00-59 / 00-59, checked by a round
// trip through Date.UTC - every component must come back unchanged, so a value
// Date.UTC would normalise (month 13, 31 September, 29 February outside a leap
// year, hour 24, minute or second 60, a year below 100) is never read as
// another moment. The day is the source's naive day (no zone conversion).
const NAIVE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/;
function strictDay(timestamp) {
  const m = typeof timestamp === "string" ? NAIVE_TIME.exec(timestamp) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const t = new Date(ms);
  if (!Number.isFinite(ms) || t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d
    || t.getUTCHours() !== h || t.getUTCMinutes() !== mi || t.getUTCSeconds() !== s) return null;
  return timestamp.slice(0, 10);
}

export class SourceAdapterError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "SourceAdapterError";
    this.code = code;
    Object.assign(this, extra);
  }
}

// What is known about each resource of rest_v1, and how it is known.
//   proven      an owner-run read-only probe read it on server3: status 200,
//               body shape and field names (2026-09-29; 2026-10-01 full run);
//   observed    answered 200 with a known shape, but not an importer read of
//               rest_v1 as such: the legacy `api/` drill read (owner-run
//               2026-10-01, handbook pages 31-33) and the tag list;
//   unknown     nothing is known.
// "proven" and "observed" are implemented; "unknown" is source_capability_unavailable.
export const REST_V1_CAPABILITIES = Object.freeze({
  team_list: Object.freeze({ status: "proven", importerUse: "verify the bound team is visible", e03: "not used", evidence: "probe 2026-09-29: GET team/ 200, array, X-Total-Count" }),
  team_read: Object.freeze({ status: "proven", importerUse: "verify the bound team is visible", e03: "not used", evidence: "probe 2026-09-29: GET team/<id>/ 200, object" }),
  session_list: Object.freeze({ status: "proven", importerUse: "not used by a check since 2026-10-24: a window reads session_list_by_date (from 2026-10-08 to 2026-10-24 it read this whole list)", e03: "not sent without a date window", evidence: "probe 2026-09-29: GET team_session/?team=&limit=1 200, array, X-Total-Count, Link" }),
  session_list_by_date: Object.freeze({ status: "proven", importerUse: "the window's session list: the look-back day and the window widened by WINDOW_FILTER_MARGIN_DAYS on both sides, read twice, the window picked out locally (owner decision 2026-10-24)", e03: "team_session/?team=&start_timestamp_gte=&start_timestamp_lte=&limit=", evidence: "probe 2026-10-01: the filter applied once; owner-run check 2026-10-07: rows after the asked window (refused then, source_filter_ignored); owner-run window-filter probe 2026-10-24 against the whole list of 374: 11.10-24.10 and 05.10-06.10, with the margin and without, no window parent, look-back parent or named drill missing, the same window parents from the filtered rows alone, rows only in excess (after the end, and the margin days)" }),
  session_read: Object.freeze({ status: "proven", importerUse: "one session, its team and drills_count", e03: "team_session/<id>/", evidence: "probe 2026-10-01: 200, object, team, drills_count, start_timestamp; no drills list on this read" }),
  session_details: Object.freeze({ status: "proven", importerUse: "whole-session values per athlete", e03: "team_session/<id>/details/", evidence: "probe 2026-10-01: 200 (status only; no metric value shape recorded; first real check 2026-10-05 refused metric_shape_unknown); owner-run diagnostic 2026-10-06: tot_burst_events / tot_brake_events in the documented shape for every athlete, one unconsumed metric an object of another shape - the read is projected to the consumed fields" }),
  session_drill_details: Object.freeze({ status: "observed", importerUse: "values per drill", e03: "team_session/<id>/details/?drill=<n>", evidence: "legacy api family on server3 (owner-run 2026-10-01: 200, object, players map); form per the GPEXE REST handbook pages 31-33; read through legacyDrillDetailsUrl() only; first whole-list check 2026-10-09: drill 0 carried both consumed fields in the documented shape and one unconsumed object metric - projected to the consumed fields since then" }),
  athlete_session_list: Object.freeze({ status: "proven", importerUse: "athlete rows of a session", e03: "athlete_session/?teamsession=<id>&limit=", evidence: "probe 2026-10-01: 200, every row of the asked session" }),
  athlete_session_read: Object.freeze({ status: "proven", importerUse: "one athlete row", e03: "athlete_session/<id>/", evidence: "probe 2026-10-01: 200, names the same session" }),
  athlete_session_more: Object.freeze({ status: "proven", importerUse: "burst and brake events", e03: "athlete_session/<id>/more/", evidence: "probe 2026-10-01: 200" }),
  track_read: Object.freeze({ status: "proven", importerUse: "time zone, device restarts", e03: "track/<id>/", evidence: "probe 2026-10-01: 200, id from the confirmed athlete detail" }),
  team_thresholds: Object.freeze({ status: "proven", importerUse: "threshold set valid on the session day", e03: "team/<team>/thresholds/?valid_on=", evidence: "probe 2026-10-01: 200 on the confirmed session's day" }),
  units: Object.freeze({ status: "unknown", importerUse: "none (numbers are SI on e03)", e03: "no endpoint used", evidence: "none; that rest_v1 numbers are SI is not verified" }),
  session_tags: Object.freeze({ status: "observed", importerUse: "drill names through drillTags", e03: "not used", evidence: "probe 2026-10-01: team_session_tag/?team=&limit= 200, asked for the bound team" }),
  athlete_read: Object.freeze({ status: "proven", importerUse: "none: an administrator's identity load (display name and date of birth only)", e03: "not used", evidence: "identity run 2026-10-06: athlete/<id>/ on server3 200, the same id, first_name / last_name / name / birthdate; birthdate null in the one record read (format not proven)" }),
});
const AVAILABLE_STATUSES = new Set(["proven", "observed"]);

function unavailable(capability) {
  return new SourceAdapterError(
    "source_capability_unavailable",
    "This source server has not been verified for that read yet.",
    { capability, capabilityStatus: REST_V1_CAPABILITIES[capability]?.status ?? "unknown" },
  );
}
const unexpected = (message, extra = {}) => new SourceAdapterError("source_answer_unexpected", message, extra);
const ambiguous = (reason) => new SourceAdapterError("source_list_ambiguous", "The source server's session list cannot be told apart into sessions and drills; nothing of it is used.", { reason });

// No operation takes a team. An option that names one, in any spelling, is
// a caller's mistake or an attempt to read another team: refused.
function refuseTeamOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new SourceAdapterError("invalid_options", "The options of a source read are a plain object.");
  }
  for (const key of Object.keys(options)) {
    if (/team/i.test(key)) throw new SourceAdapterError("team_param_not_allowed", "A source read is always for the bound team; a team cannot be passed.");
  }
  return options;
}
// The options of a read, with exactly the keys it knows.
function only(options, allowed) {
  const given = refuseTeamOptions(options);
  for (const key of Object.keys(given)) {
    if (!allowed.includes(key)) throw new SourceAdapterError("invalid_options", "That option is not known to this source read.");
  }
  return given;
}
const requireId = (value, what) => {
  const id = canonicalId(value);
  if (id === null) throw new SourceAdapterError("invalid_id", `${what} is not a canonical source id.`);
  return id;
};

// The query of a team-scoped list: the bound team first, then the given
// pairs. A pair may not name the team, and no key may come twice. A value
// is plain text; the only percent-encoded characters it may carry are the
// space (%20) and the colon (%3A) of a timestamp, the exact form the probe
// proved for the date window.
const QUERY_VALUE = /^(?:[A-Za-z0-9_.:-]|%20|%3A)+$/;
export function teamScopedPath(resource, boundTeamId, pairs = []) {
  const boundId = boundTeam(boundTeamId);
  if (boundId === null) throw new SourceAdapterError("invalid_bound_team", "The bound source team id is not a canonical id.");
  if (typeof resource !== "string" || !/^[a-z_]+\/$/.test(resource)) throw new SourceAdapterError("path_not_allowed", "A list resource is one lower-case segment.");
  const seen = new Set(["team"]);
  const parts = [`team=${boundId}`];
  for (const pair of pairs) {
    const [key, value] = Array.isArray(pair) ? pair : [];
    if (typeof key !== "string" || !/^[a-z_]+$/.test(key)) throw new SourceAdapterError("path_not_allowed", "A query key is lower-case letters and underscores.");
    if (/team/i.test(key)) throw new SourceAdapterError("team_param_not_allowed", "A source read is always for the bound team; a team cannot be passed.");
    if (seen.has(key)) throw new SourceAdapterError("duplicate_param", "A query key may be given once.");
    seen.add(key);
    const text = typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : null;
    if (text === null || !QUERY_VALUE.test(text)) throw new SourceAdapterError("path_not_allowed", "A query value is a plain string or a whole number.");
    parts.push(`${key}=${text}`);
  }
  return `${resource}?${parts.join("&")}`;
}

// The two legacy URLs, and nothing else under `api/`. Both go through the
// catalog gate like every rest_v1 URL; both refuse any host key but server3.
function legacyBase(hostKey, catalogRow) {
  const host = resolveApprovedSourceHost(ADAPTER_SOURCE, hostKey, catalogRow);
  if (hostKey !== LEGACY_DRILL_HOST_KEY || host !== sourceHost(ADAPTER_SOURCE, LEGACY_DRILL_HOST_KEY)) {
    throw new SourceAdapterError("path_not_allowed", "The legacy drill read exists for the approved server3 host only.");
  }
  return host.baseUrl;
}
function legacyUrl(base, parentId, suffix) {
  const url = new URL(`${LEGACY_API_PREFIX}team_session/${parentId}/${suffix}`, base);
  if (url.origin !== new URL(base).origin || url.pathname !== `/${LEGACY_API_PREFIX}team_session/${parentId}/${suffix.split("?")[0]}` || url.hash || url.username || url.password) {
    throw new SourceAdapterError("path_not_allowed", "The legacy drill URL left its one allowed shape.");
  }
  return url.href;
}
// GET api/team_session/<confirmed parent id>/details/?drill=<index>, the
// drill at a zero-based position from 0 to drills_count - 1 (handbook). The
// parent id must already be a confirmed session of the bound team — this
// function cannot know that, the adapter's reads enforce it.
export function legacyDrillDetailsUrl({ hostKey, catalogRow, parentId, drillIndex, drillsCount } = {}) {
  const base = legacyBase(hostKey, catalogRow);
  const parent = canonicalId(parentId);
  if (parent === null) throw new SourceAdapterError("invalid_id", "The parent session id is not a canonical source id.");
  if (!Number.isInteger(drillsCount) || drillsCount < 1 || drillsCount > MAX_DRILLS) throw new SourceAdapterError("drills_count_out_of_range", `A session has between 1 and ${MAX_DRILLS} drills to read.`);
  if (typeof drillIndex !== "number" || !Number.isInteger(drillIndex) || drillIndex < 0 || drillIndex >= drillsCount) {
    throw new SourceAdapterError("invalid_drill_index", "A drill index is a whole number from 0 to drills_count - 1.");
  }
  const href = legacyUrl(base, parent, `details/?drill=${drillIndex}`);
  if (new URL(href).search !== `?drill=${drillIndex}`) throw new SourceAdapterError("path_not_allowed", "The legacy drill URL carries one query parameter, drill.");
  return href;
}
// GET api/team_session/<confirmed parent id>/brief/ (handbook: Team Session Brief, drillTags).
export function legacyBriefUrl({ hostKey, catalogRow, parentId } = {}) {
  const base = legacyBase(hostKey, catalogRow);
  const parent = canonicalId(parentId);
  if (parent === null) throw new SourceAdapterError("invalid_id", "The parent session id is not a canonical source id.");
  const href = legacyUrl(base, parent, "brief/");
  if (new URL(href).search !== "") throw new SourceAdapterError("path_not_allowed", "The legacy brief URL carries no query.");
  return href;
}

function nextFromLinkHeader(link) {
  if (typeof link !== "string") return null;
  for (const part of link.split(",")) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="?next"?/i);
    if (m) return m[1];
  }
  return null;
}

// A team value of an answer names the bound team only when it is that id as
// a number or as a canonical string. Any other shape (an object, a URL, a
// list) is not interpreted: the answer is refused.
function namesBoundTeam(value, boundTeamId) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return String(value) === boundTeamId;
  if (typeof value === "string" && TEAM_ID.test(value)) return value === boundTeamId;
  return null;
}

const tooLarge = () => new SourceAdapterError("source_answer_unexpected", "The source server answered with more than can be read.", { reason: "answer_too_large" });

// The body of an answer, as text, or a refusal — never part of it.
// MAX_ANSWER_BYTES is a limit in BYTES on what is really received: the body
// is read from its stream chunk by chunk, the bytes are counted as they
// arrive, and the stream is cancelled the moment the count passes the limit.
// Content-Length is only an early guard: an answer that announces too much
// is refused unread, but an answer that announces little, or nothing, is
// still counted. The whole body is never asked for in one piece.
export async function readBounded(res, contentLength = null, limit = MAX_ANSWER_BYTES) {
  const announced = contentLength === null || contentLength === undefined || contentLength === "" ? NaN : Number(contentLength);
  const stream = res?.body;
  // Letting go of the stream is asked for, never waited for: the refusal
  // stands whether or not, and whenever, the source lets go.
  const cancel = (target) => {
    try {
      Promise.resolve(target?.cancel?.()).catch(() => {});
    } catch {
      // A cancel that throws changes nothing.
    }
  };
  if (Number.isFinite(announced) && announced > limit) {
    cancel(stream);
    throw tooLarge();
  }
  if (stream === null || stream === undefined) return "";
  if (typeof stream.getReader !== "function") {
    throw new SourceAdapterError("source_answer_unexpected", "The source server's answer cannot be read as a stream.", { reason: "answer_unreadable" });
  }
  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) {
        cancel(reader);
        throw new SourceAdapterError("source_answer_unexpected", "The source server's answer did not arrive as bytes.");
      }
      received += value.byteLength;
      if (received > limit) {
        cancel(reader);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof SourceAdapterError) throw error;
    cancel(reader);
    throw new SourceAdapterError("source_unavailable", "The source server's answer stopped before its end.");
  }
  try {
    reader.releaseLock();
  } catch {
    // The stream is closed; nothing depends on the lock.
  }
  // Decoded once, over all the bytes: a character split between two chunks
  // stays one character.
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(bytes);
}

// A `players` answer (whole session or one drill): an object whose `players`
// is a map keyed by canonical athlete ids — empty when a drill's details are
// not yet computed (owner decision 2026-10-03) —, each value a plain
// object of metric values — a finite number, null, or an object whose own
// values are finite numbers, null or short unit strings (the importer's
// known shape, e.g. { unit, value }). Nothing else, nothing deeper: a name,
// a free text or an unknown nesting refuses the answer. The top-level `team`
// is not read and not returned: the handbook documents it as aggregated
// parameters, and on server3 it is an opaque object.
const SHORT_TEXT = /^[A-Za-z0-9_./%-]{1,16}$/;
function metricLeaf(v) {
  return v === null || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && SHORT_TEXT.test(v)) || typeof v === "boolean";
}
function metricValue(v) {
  if (metricLeaf(v)) return true;
  if (isPlainObject(v)) return Object.values(v).every(metricLeaf) && Object.keys(v).length <= 32;
  return false;
}
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// --- The administrator's description of a refused details answer -----------
// A refusal of a details answer carries, after DIAGNOSTIC_MARK, fixed words
// only (the operation, a consumed field's constant name and its kind, or the
// kind of a bad metric name): never an athlete id, another metric name, a
// value, a text, a date or raw JSON. (The full validator of 2026-10-05 and its
// whole-answer description were removed on 2026-10-09: both details reads are
// projected, so nothing called them.)
export const DIAGNOSTIC_MARK = " Diagnostic: ";
// The only details fields the importer reads (gpexeImportMapper.js detailsNumber):
// a test pins this list to the mapper's metric specs.
export const DETAILS_CONSUMED_FIELDS = Object.freeze(["tot_burst_events", "tot_brake_events"]);
const METRIC_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// G2: the fields a run keeps - the importer's own and the pinned set's (sourcePinnedFields.js), in a fixed order.
const union = (base, extra) => Object.freeze([...base, ...extra.filter((n) => !base.includes(n))]);
export const detailsFieldsOf = (pinnedFields) => union(DETAILS_CONSUMED_FIELDS, checkedPinnedFields(pinnedFields).details);
export const athleteSessionFieldsOf = (pinnedFields) => union(BUNDLE_FIELDS.athleteSession, checkedPinnedFields(pinnedFields).athleteSession);

// The kind of one value, as a fixed word - never the value.
function valueKind(v) {
  if (v === null) return "null";
  if (typeof v === "number") return Number.isFinite(v) ? "number" : "number_not_finite";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "string") return SHORT_TEXT.test(v) ? "text_short" : (v.length > 16 ? "text_long" : "text_other_chars");
  if (Array.isArray(v)) return "array";
  if (isPlainObject(v)) return "object";
  return "other";
}
// --- Why one drill of a drill set could not be read (a closed set) ----------
// Decided from the error's stable code and its fixed facts (status class,
// reason) only - never from a message or anything the source sent. Anything
// not listed is drill_unknown. The check row's administrator description
// (sourceImportCredentialResolver.js) accepts only these words.
export const DRILL_FAILURE_REASONS = Object.freeze([
  "drill_index_invalid", "drills_count_out_of_range", "source_not_found", "source_unavailable",
  "source_rate_limited", "source_server_error", "source_redirect", "source_status_unexpected",
  "answer_too_large", "answer_unreadable", "answer_not_json", "answer_not_object", "players_missing",
  "athlete_id_not_canonical", "player_values_missing", "player_values_too_many", "metric_name_unknown",
  "consumed_field_shape_unknown", "answer_fingerprint_refused", "drill_unknown",
]);
const ANSWER_REASONS = new Set(["answer_too_large", "answer_unreadable", "answer_not_json", "answer_not_object", "players_missing",
  "athlete_id_not_canonical", "player_values_missing", "player_values_too_many", "metric_name_unknown",
  "consumed_field_shape_unknown", "answer_fingerprint_refused"]);
export function drillFailureReason(error) {
  const code = error?.code;
  const status = Number.isInteger(error?.status) ? error.status : null;
  if (code === "invalid_drill_index") return "drill_index_invalid";
  if (code === "drills_count_out_of_range") return "drills_count_out_of_range";
  if (code === "source_not_found") return "source_not_found";
  if (code === "source_unavailable") {
    if (status === 429) return "source_rate_limited";
    if (status !== null && status >= 500) return "source_server_error";
    return "source_unavailable";
  }
  if (code === "source_answer_unexpected") {
    if (error?.reason === "redirect") return "source_redirect";
    if (error?.reason === "status_unexpected") return "source_status_unexpected";
    if (ANSWER_REASONS.has(error?.reason)) return error.reason;
  }
  return "drill_unknown";
}
// The kind of a consumed field's value, as one word of a closed set.
const CONSUMED_KIND = Object.freeze({ null: "null", number: "number", number_not_finite: "other", boolean: "boolean",
  text_short: "string", text_long: "string", text_other_chars: "string", array: "array", object: "object", other: "other" });
const CONSUMED_SHORT = Object.freeze({ tot_burst_events: "burst", tot_brake_events: "brake" });

// --- The drill-parameter guard (owner order 2026-10-11) ----------------------
// Whether ?drill=<index> really changes the answer is not proven on server3.
// Each non-empty drill answer's FULL players map (before the projection) is
// reduced, in memory only, to a canonical SHA-256; the fingerprints are
// compared and dropped at once. Nothing of the full map, no fingerprint and no
// extra metric is ever stored, logged or returned - only the derived effect:
//   not_required        - the parent has fewer than two drills;
//   confirmed           - at least two non-empty answers, pairwise distinct;
//   not_observed        - fewer than two non-empty answers (no conclusion);
//   not_distinguishable - two non-empty answers with the same fingerprint
//                         (fail-closed: the session is not recorded).
// Distinct fingerprints prove only that the parameter did not return the same
// content - never the semantic order of the drills. An empty players map is no
// evidence either way and is not fingerprinted.
const FINGERPRINT_MAX_DEPTH = 12;
const FINGERPRINT_MAX_NODES = 250_000;
// A deterministic canonical form: object keys sorted recursively, array order
// kept, every value tagged with its type (null, boolean, number, string are
// never confused); a non-finite number, a prototype-like key at any depth and
// anything deeper or larger than the bounds are refused before any hashing.
const FINGERPRINT_REFUSED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export function canonicalFingerprintInput(value) {
  let nodes = 0;
  const walk = (v, depth) => {
    nodes += 1;
    if (nodes > FINGERPRINT_MAX_NODES || depth > FINGERPRINT_MAX_DEPTH) throw new SourceAdapterError("source_answer_unexpected", "A drill answer is too large or too deep to compare.", { reason: "answer_fingerprint_refused" });
    if (v === null) return "n";
    if (v === true) return "t";
    if (v === false) return "f";
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new SourceAdapterError("source_answer_unexpected", "A drill answer carries a number that cannot be compared.", { reason: "answer_fingerprint_refused" });
      return `d${JSON.stringify(v)}`;
    }
    if (typeof v === "string") return `s${JSON.stringify(v)}`;
    if (Array.isArray(v)) return `[${v.map((x) => walk(x, depth + 1)).join(",")}]`;
    if (isPlainObject(v)) {
      const keys = Object.keys(v);
      // Counted before the keys are inspected or sorted: a huge flat object is
      // refused without paying for its sort.
      if (nodes + keys.length > FINGERPRINT_MAX_NODES) throw new SourceAdapterError("source_answer_unexpected", "A drill answer is too large or too deep to compare.", { reason: "answer_fingerprint_refused" });
      if (keys.some((k) => FINGERPRINT_REFUSED_KEYS.has(k))) throw new SourceAdapterError("source_answer_unexpected", "A drill answer carries a key that cannot be compared.", { reason: "answer_fingerprint_refused" });
      return `{${keys.sort().map((k) => `${JSON.stringify(k)}:${walk(v[k], depth + 1)}`).join(",")}}`;
    }
    throw new SourceAdapterError("source_answer_unexpected", "A drill answer carries a value that cannot be compared.", { reason: "answer_fingerprint_refused" });
  };
  return walk(value, 0);
}
export function drillAnswerFingerprint(players) {
  return createHash("sha256").update(canonicalFingerprintInput(players)).digest("hex");
}
// The effect from the fingerprints of the non-empty answers (an empty map is
// passed as null). The array is the caller's and is dropped after the call.
export function drillParameterEffect(drillsCount, fingerprints) {
  if (!Number.isInteger(drillsCount) || drillsCount < 2) return "not_required";
  const nonEmpty = fingerprints.filter((f) => typeof f === "string");
  if (new Set(nonEmpty).size !== nonEmpty.length) return "not_distinguishable";
  return nonEmpty.length >= 2 ? "confirmed" : "not_observed";
}
// The same effect for a bundle whose drills keep their full players maps (the
// legacy e03 path stores the full answer; the retention projects it later).
export function drillParameterEffectOfFullBundle(bundle) {
  const drillsCount = Number(bundle?.teamSession?.drills_count ?? 0);
  if (!Number.isInteger(drillsCount) || drillsCount < 2) return "not_required";
  // The same bound as every drill read (the legacy client refuses more first).
  if (drillsCount > 30) throw new SourceAdapterError("source_answer_unexpected", "A session claims more drills than can be compared.", { reason: "answer_fingerprint_refused" });
  const drills = isPlainObject(bundle?.details?.drills) ? bundle.details.drills : {};
  const fingerprints = [];
  for (let i = 0; i < drillsCount; i += 1) {
    const players = drills[String(i)]?.players;
    fingerprints.push(isPlainObject(players) && Object.keys(players).length > 0 ? drillAnswerFingerprint(players) : null);
  }
  return drillParameterEffect(drillsCount, fingerprints);
}

// --- Details answers (whole session and drill), projected to what the importer reads ---
// The whole session since 2026-10-06 (owner order after the owner-run
// diagnostic of 2026-10-05/06: on server3 both consumed fields arrived in the
// documented shape for every athlete; the one refused metric was an
// unconsumed object of another shape). The container, the athlete ids, the
// per-athlete bounds and the metric-name guard (including the dangerous keys)
// are those of the former full check. Of the metric VALUES only
// DETAILS_CONSUMED_FIELDS are read: each is validated with the same rule as
// before (metricValue) and copied into a fresh object - an object value keeps
// only its own `unit` and `value`, the two keys the mapper reads. This
// function never reads, copies, traverses, describes, logs, stores or returns
// any other metric. (The generic JSON parse and redactGpexe in read() still
// walk the whole body in memory, bounded by the 5 MiB read cap; nothing of an
// unconsumed metric is kept.) A missing consumed field stays missing and an athlete without
// either keeps an empty object, so the mapper's skips (field_missing,
// unexpected_unit, value_missing) are unchanged. Since 2026-10-09 the drill
// answers are projected the same way (see projectSessionDetails): their only
// consumer is the same mapper lookup and detailsNumber (B7.7b, B7.8).
function projectConsumedValue(value) {
  if (!isPlainObject(value)) return value;
  const out = {};
  if (Object.prototype.hasOwnProperty.call(value, "unit")) out.unit = value.unit;
  if (Object.prototype.hasOwnProperty.call(value, "value")) out.value = value.value;
  return out;
}

// The projection of a details answer - the whole session (`session_details`)
// or one drill (`session_drill_details`, owner decision 2026-10-09 after the
// first whole-list check stopped on a drill answer with one unconsumed object
// metric while both consumed fields were in the documented shape). The
// container, the athlete ids, the per-athlete bounds and the metric-name guard
// are checked exactly as the former full check did; of the values only the
// fields the mapper reads (DETAILS_CONSUMED_FIELDS) are validated and copied.
// An empty players map stays valid (a drill not yet computed).
// A drill answer's own drills_count (owner decision 2026-10-10, after the
// production evidence answer_count=0 for a parent confirmed with 5 drills) is
// not the parent's drill count: it is neither compared, returned, stored nor
// used as a bound - the only drill count is the confirmed parent's. The
// whole-session answer keeps its comparison and its count.
// G2: `fields` is the details fields kept - DETAILS_CONSUMED_FIELDS and the run's pinned details names
// (detailsFieldsOf); each is validated and copied by the same rule.
export function projectSessionDetails(body, expectedDrillsCount = null, { what = "the whole-session details", op = "session_details", drillAnswer = false, fields = DETAILS_CONSUMED_FIELDS } = {}) {
  if (!isPlainObject(body)) throw unexpected(`The source server did not answer ${what} as an object.`, { reason: "answer_not_object" });
  const players = body.players;
  if (!isPlainObject(players)) throw unexpected(`The source answer to ${what} carries no players map.`, { reason: "players_missing" });
  const out = {};
  for (const key of Object.keys(players)) {
    if (!ATHLETE_ID.test(key)) throw unexpected(`The source answer to ${what} names an athlete in an unknown way.`, { reason: "athlete_id_not_canonical" });
    const values = players[key];
    if (!isPlainObject(values) || Object.keys(values).length === 0) throw unexpected(`The source answer to ${what} has an athlete without metric values.`, { reason: "player_values_missing" });
    const metrics = Object.keys(values);
    if (metrics.length > 256) throw unexpected(`The source answer to ${what} has too many metric values for one athlete.`, { reason: "player_values_too_many" });
    // The name guard covers every metric (names only - no value is read). A
    // refusal says which kind of name it was, as fixed words - never the name.
    for (const metric of metrics) {
      if (!METRIC_NAME.test(metric) || PROTOTYPE_KEYS.has(metric)) {
        const flags = new Set();
        for (const m of metrics) {
          if (PROTOTYPE_KEYS.has(m)) flags.add("prototype_key");
          else if (m.length > 64) flags.add("too_long");
          else if (!METRIC_NAME.test(m)) flags.add("other_chars");
        }
        const diagnosticText = `op=${op}; names=${[...flags].sort().join("/")}.`;
        throw unexpected(`The source answer to ${what} names a metric in an unknown way.${DIAGNOSTIC_MARK}${diagnosticText}`, { reason: "metric_name_unknown", diagnosticText });
      }
    }
    const projected = {};
    for (const field of fields) {
      if (!Object.prototype.hasOwnProperty.call(values, field)) continue;
      const value = values[field];
      if (!metricValue(value)) {
        // Only the consumed field is described: its constant name and kind.
        // The sentence a coach sees stays generic; the field is named after the mark.
        const diagnosticText = `op=${op}; field=${field}; kind=${valueKind(value)}.`;
        throw unexpected(`The source answer to ${what} carries a consumed metric in an unknown shape.${DIAGNOSTIC_MARK}${diagnosticText}`, { reason: "consumed_field_shape_unknown", field, valueKind: valueKind(value), diagnosticText });
      }
      projected[field] = projectConsumedValue(value);
    }
    // The key is a canonical athlete id (digits only), never a dangerous key.
    out[key] = projected;
  }
  if (drillAnswer) return { players: out };
  if (expectedDrillsCount !== null && body.drills_count !== undefined && body.drills_count !== null && body.drills_count !== expectedDrillsCount) {
    throw unexpected(`The source answer to ${what} reports another number of drills than the confirmed session.`, { reason: "drills_count_disagrees" });
  }
  return { players: out, ...(Number.isInteger(body.drills_count) ? { drills_count: body.drills_count } : {}) };
}

// drillTags → a position-to-tag mapping, or null when the shape is not one
// of the two explicit candidate shapes (neither has been observed on a
// server yet; the handbook names the field, not its shape). Shape A: an array
// of exactly drillsCount entries, entry i a canonical tag id or null for the
// drill at position i. Shape B: an array of plain objects { drill: <index>,
// tag: <tag id> }, each drill at most once. A tag id used at two positions,
// a length that disagrees with drills_count, an index out of range or
// anything else is ambiguous: null, and every drill falls back to Drill N.
// A STORED bundle reduced to what the importer reads of its details (owner
// order 2026-10-09): every athlete of the whole-session details and of every
// drill keeps only DETAILS_CONSUMED_FIELDS, an object value only its own
// `unit` / `value`. Used on every snapshot that was never imported (a superseded one in the
// transaction that supersedes it, every pending / blocked / superseded one by
// the retention run), so no stored snapshot keeps an unconsumed metric a read
// stored before the projections. A details part keeps only `players` and
// `drills_count` (a legacy answer's top-level aggregates are dropped too).
// Pure: a fresh object, the input untouched; a `players` that is not a map is
// left as it is (the stored snapshot was validated when it was read).
export function projectStoredDetails(bundle, pinnedFields = null) {
  if (!isPlainObject(bundle) || !isPlainObject(bundle.details)) return bundle;
  // G2: the run's pinned details names are kept too (the retention run and the supersede path read the set themselves).
  const fields = detailsFieldsOf(pinnedFields);
  const players = (map) => {
    if (!isPlainObject(map)) return map;
    const out = {};
    for (const [id, values] of Object.entries(map)) {
      if (!isPlainObject(values)) { out[id] = values; continue; }
      const kept = {};
      for (const field of fields) {
        if (Object.prototype.hasOwnProperty.call(values, field)) kept[field] = projectConsumedValue(values[field]);
      }
      out[id] = kept;
    }
    return out;
  };
  const own = (d, key) => Object.prototype.hasOwnProperty.call(d, key);
  const part = (d) => (isPlainObject(d)
    ? { ...(own(d, "players") ? { players: players(d.players) } : {}), ...(own(d, "drills_count") ? { drills_count: d.drills_count } : {}) }
    : d);
  // A drill part keeps its players only: a drill answer's own drills_count is
  // not the parent's count and is never stored (owner decision 2026-10-10).
  const drillPart = (d) => (isPlainObject(d) ? (own(d, "players") ? { players: players(d.players) } : {}) : d);
  const details = { ...bundle.details };
  if (details.full !== undefined) details.full = part(details.full);
  if (isPlainObject(details.drills)) details.drills = Object.fromEntries(Object.entries(details.drills).map(([k, d]) => [k, drillPart(d)]));
  return { ...bundle, details };
}

export function parseDrillTags(drillTags, drillsCount) {
  if (!Array.isArray(drillTags) || !Number.isInteger(drillsCount) || drillsCount < 0) return null;
  const byIndex = new Map();
  const tagIdOf = (value) => {
    const id = canonicalId(value);
    // A tag id that is there but not canonical is a refusal, not "no tag".
    if (id === null) throw unexpected("The source answer names a drill tag in an unknown way.", { reason: "tag_id_not_canonical" });
    return id;
  };
  if (drillTags.every((e) => e === null || typeof e === "number" || typeof e === "string")) {
    if (drillTags.length !== drillsCount) return null;
    drillTags.forEach((e, i) => { if (e !== null) byIndex.set(i, tagIdOf(e)); });
  } else if (drillTags.every((e) => isPlainObject(e))) {
    if (drillTags.length > drillsCount) return null;
    for (const e of drillTags) {
      const index = e.drill;
      if (e.tag === undefined || e.tag === null) return null;
      const tag = tagIdOf(e.tag);
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= drillsCount || byIndex.has(index)) return null;
      byIndex.set(index, tag);
    }
  } else {
    return null;
  }
  const tags = [...byIndex.values()];
  if (new Set(tags).size !== tags.length) return null;
  return byIndex;
}

// A source's "slow down" (429), honoured at most once per adapter instance
// (owner decision 2026-10-22, the importer's check only): the one repeat is
// sent only when the answer names a whole number of seconds (Retry-After)
// within the caller's maximum wait; without it, or with any other form, the
// request is not repeated. A second 429 - or any 429 once the one repeat was
// used - stops the instance: nothing more is sent through it. Without the
// `rateLimit` option a 429 stays what it always was: one refusal, never
// repeated, and the instance goes on.
export const RATE_LIMIT_MAX_WAIT_CAP_MS = 120_000;
export const RATE_LIMIT_WAIT_TICK_MS = 10_000;
const RETRY_AFTER_SECONDS = /^[0-9]{1,9}$/;
const RETRY_AFTER_HTTP_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/;
// What a Retry-After header holds, as a closed kind: only `seconds` carries a
// number; an HTTP date is recognised (and reported) but never waited for.
export function parseRetryAfter(value) {
  if (value === null || value === undefined) return { kind: "absent", seconds: null };
  const text = String(value).trim();
  if (RETRY_AFTER_SECONDS.test(text)) return { kind: "seconds", seconds: Number(text) };
  if (RETRY_AFTER_HTTP_DATE.test(text)) return { kind: "date", seconds: null };
  return { kind: "invalid", seconds: null };
}
// Why a 429 was not repeated, by the kind of its Retry-After.
const RATE_LIMIT_NOT_REPEATED = Object.freeze({ absent: "no_retry_after", date: "retry_after_date", invalid: "retry_after_invalid", seconds: "retry_after_over_max" });
function rateLimitState(rateLimit) {
  const plain = rateLimit !== null && typeof rateLimit === "object" && !Array.isArray(rateLimit);
  const { maxWaitMs, tickMs = RATE_LIMIT_WAIT_TICK_MS, beforeRetry, onWaitTick = null } = plain ? rateLimit : {};
  if (!plain || !Number.isInteger(maxWaitMs) || maxWaitMs < 1_000 || maxWaitMs > RATE_LIMIT_MAX_WAIT_CAP_MS
    || !Number.isInteger(tickMs) || tickMs < 1 || tickMs > 30_000
    || typeof beforeRetry !== "function" || (onWaitTick !== null && typeof onWaitTick !== "function")) {
    throw new SourceAdapterError("invalid_options", "The rate-limit option needs a maximum wait of 1000 to 120000 ms, a tick of at most 30000 ms and a beforeRetry function.");
  }
  return { maxWaitMs, tickMs, beforeRetry, onWaitTick, retryUsed: false, first: null, halted: null };
}

export function createGpexeRestV1Adapter({
  hostKey,
  catalogRow,
  credential,
  boundSourceTeamId,
  fetchImpl = globalThis.fetch,
  timeoutMs = 90_000,
  attempts = 1,
  retryDelayMs = 1_000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  rateLimit = null,
  // Whether fetchSessionBundle reads the drill labels (owner order 2026-10-23, the check's request
  // reduction). A check discards them, so it asks for none: no brief, no tag list.
  bundleDrillLabels = true,
  // Whether fetchSessionBundle takes a session's athlete rows from its athlete list, with each row's
  // max_v from the details answers it reads anyway, instead of one read per row (owner order
  // 2026-10-24, after the owner-run reads: the list carries the other eight projected fields with
  // equal values, and the details' max_values_speed is the same number as max_v). One row per
  // session is still read on its own and compared whole (the canary). A row the details do not cover,
  // or a whole session whose canary differs or whose drill set is incomplete, is read row by row as before.
  bundleMaxSpeedFromDetails = false,
  // I1 (docs/ai/gpexe-field-inventory-plan.md): called with (endpoint, raw answer) right after an answer was accepted,
  // so a check can record the NAMES of the fields GPEXE sends. It reads nothing, sends nothing and never fails a read.
  observeFields = null,
  // G2: the pinned set of this run, read from the database before the adapter is made (sourcePinnedFields.js). Frozen
  // here: a field created while the check runs is not kept by it.
  pinnedFields = null,
} = {}) {
  let rowFields;
  let detailsFields;
  let pinnedRowNumbers;
  try {
    rowFields = athleteSessionFieldsOf(pinnedFields);
    detailsFields = detailsFieldsOf(pinnedFields);
    pinnedRowNumbers = new Set(rowFields.filter((k) => !BUNDLE_FIELDS.athleteSession.includes(k)));
  } catch (error) {
    if (error instanceof PinnedFieldsError) throw new SourceAdapterError(error.code, error.message);
    throw error;
  }
  // The gate: the key's own approved catalog row, and the family this file is for.
  const probeUrl = sourceApiUrl(ADAPTER_SOURCE, hostKey, catalogRow, "team/");
  const host = sourceHost(ADAPTER_SOURCE, hostKey);
  if (host.apiFamily !== ADAPTER_API_FAMILY) {
    throw new SourceAdapterError("adapter_not_available", "This adapter is for another API family than the host speaks.");
  }
  const team = boundTeam(boundSourceTeamId);
  if (team === null) throw new SourceAdapterError("invalid_bound_team", "The bound source team id is not a canonical id.");
  if (typeof credential !== "string" || !credential || /[\r\n]/.test(credential)) {
    throw new SourceAdapterError("credential_missing", "No usable credential was given to the source adapter.");
  }
  if (typeof fetchImpl !== "function") throw new SourceAdapterError("invalid_options", "The source adapter needs a fetch implementation.");
  // No retry unless the caller asks for one, and then at most three attempts:
  // a credential travels with every attempt, and a failing source is never
  // asked the same thing again by default (F3c2c security review).
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 3) throw new SourceAdapterError("invalid_options", "The number of attempts is a whole number from 1 to 3.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new SourceAdapterError("invalid_options", "The timeout is a whole number of milliseconds up to 120000.");
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 10_000) throw new SourceAdapterError("invalid_options", "The retry delay is a whole number of milliseconds up to 10000.");
  if (typeof sleep !== "function") throw new SourceAdapterError("invalid_options", "The source adapter needs a sleep function.");
  if (typeof bundleDrillLabels !== "boolean") throw new SourceAdapterError("invalid_options", "Whether the bundle reads the drill labels is a boolean.");
  if (typeof bundleMaxSpeedFromDetails !== "boolean") throw new SourceAdapterError("invalid_options", "Whether the bundle takes max_v from the details is a boolean.");
  if (observeFields !== null && typeof observeFields !== "function") throw new SourceAdapterError("invalid_options", "The field observer is a function.");
  const observed = (endpoint, body) => {
    if (!observeFields) return;
    try { observeFields(endpoint, body); } catch { /* an observer never fails a read */ }
  };
  const rl = rateLimit === null || rateLimit === undefined ? null : rateLimitState(rateLimit);
  // Every request this instance sends, and when the first one left: the
  // counts a rate-limit refusal reports (integers only).
  let requestsSent = 0;
  let firstRequestAt = null;
  const elapsedSeconds = () => (firstRequestAt === null ? 0 : Math.max(0, Math.floor((Date.now() - firstRequestAt) / 1_000)));
  // The wait a Retry-After asks for, in ticks: the caller's onWaitTick runs
  // after each (the importer's heartbeat), so a waiting check never looks
  // abandoned.
  const rateLimitWait = async (ms) => {
    let left = ms;
    while (left > 0) {
      const step = Math.min(left, rl.tickMs);
      await sleep(step);
      left -= step;
      if (rl.onWaitTick) await rl.onWaitTick();
    }
  };
  const rateLimitStop = (refusal, kind, retryAfter, outcome) => {
    rl.halted = Object.assign(refusal, {
      reason: "rate_limited",
      rateLimit: Object.freeze({
        requestKind: kind, requestsSent, elapsedS: elapsedSeconds(),
        first429Request: rl.first?.requests ?? requestsSent, first429ElapsedS: rl.first?.elapsedS ?? elapsedSeconds(),
        retryAfter: retryAfter.kind, retryAfterS: retryAfter.seconds, retryUsed: rl.retryUsed, outcome,
      }),
    });
    return rl.halted;
  };
  const root = probeUrl.slice(0, -"team/".length);
  const authorization = `${host.authScheme} ${credential}`;

  // What this instance has confirmed: sessions whose own read named the
  // bound team (id → drills count and day), athlete rows read under such a
  // session (id → its track id), and the tracks those rows named.
  const confirmedSessions = new Map();
  const listedAthleteRows = new Map(); // session id → Set of row ids its own list named
  const confirmedAthleteRows = new Map();
  const confirmedTracks = new Set();
  // Sessions the list classification of this instance found to be parents
  // (never a drill row): the precondition of every session read, so a drill
  // row can never be read, confirmed or bundled as a session.
  const knownParents = new Set();
  const knownDrills = new Set(); // ids a list of this instance classified as drill rows
  // One counter per session: every refresh of the session or of its athlete
  // list moves it, and an answer that started under an older count is
  // thrown away unrecorded (a concurrent stale answer cannot re-confirm).
  const sessionEpoch = new Map();
  const trackOwner = new Map(); // track id → the session its row was read under
  // The bound team's threshold set per day, read once per instance (one check): the same URL gives the
  // same answer, so a second session of the day reads it from here.
  const thresholdsByDay = new Map();
  // The details' max_values_speed per athlete, per confirmed parent and level ("whole", "drill<i>"),
  // kept only while bundleMaxSpeedFromDetails is on and only until the session's rows are withdrawn.
  const detailsMaxSpeeds = new Map();
  const epochOf = (id) => sessionEpoch.get(id) ?? 0;
  const revokeDependents = (id) => {
    sessionEpoch.set(id, epochOf(id) + 1);
    listedAthleteRows.delete(id);
    detailsMaxSpeeds.delete(id);
    for (const [rowId, info] of confirmedAthleteRows) if (info.sessionId === id) confirmedAthleteRows.delete(rowId);
    for (const [trackId, owner] of trackOwner) if (owner === id) { trackOwner.delete(trackId); confirmedTracks.delete(trackId); }
  };
  const revokeSession = (id) => { confirmedSessions.delete(id); revokeDependents(id); };
  const refreshedDuring = (id, epoch) => {
    if (epochOf(id) !== epoch) throw new SourceAdapterError("session_refreshed", "That session was refreshed while this read was in flight; the answer is discarded.");
  };
  // Every parent this instance holds as readable is withdrawn, with all it
  // confirmed (a failed or disagreeing second read of a window list).
  const withdrawAllParents = () => {
    for (const id of [...knownParents]) { knownParents.delete(id); revokeSession(id); }
  };
  let listSequence = 0;
  const nextListTicket = () => { listSequence += 1; return listSequence; };
  // `readable` (default: every parent) are the parents a later getSession may
  // read; a parent of the list outside them is neither readable nor a drill,
  // and stops being readable if an earlier list of this instance made it so:
  // after a window list exactly the window's parents of that list are readable.
  const recordClassification = (rows, parents, ticket, readable = parents) => {
    // Last started wins, fail-closed: only the most recently started list may
    // record its classification. An answer of any other list — older, whether
    // it lands before or after the newer one — is discarded before any change
    // to the classification or the confirmations.
    if (ticket !== listSequence) throw new SourceAdapterError("session_list_refreshed", "A newer session list was started while this one was in flight; this answer is discarded.");
    const parentIds = new Set(parents.map((p) => canonicalId(p.id)));
    const readableIds = new Set(readable.map((p) => canonicalId(p.id)));
    // A row this instance already saw as a drill cannot come back as a parent
    // on a page that simply lacks its parent: that is a contradiction, and the
    // whole list is refused rather than the last page having the last word.
    for (const row of rows) {
      const id = canonicalId(row.id);
      if (parentIds.has(id) && knownDrills.has(id)) throw ambiguous("classification_conflict");
    }
    for (const row of rows) {
      const id = canonicalId(row.id);
      if (parentIds.has(id)) {
        if (readableIds.has(id)) knownParents.add(id);
        else { knownParents.delete(id); revokeSession(id); }
        continue;
      }
      // Now a drill row: whatever this instance held about it is withdrawn.
      knownDrills.add(id);
      knownParents.delete(id);
      revokeSession(id);
    }
  };

  // The ONLY network function. GET, one URL that a builder of this file
  // made, nothing else. Every rest_v1 read goes through sourceApiUrl(); the
  // two legacy reads go through legacyDrillDetailsUrl() / legacyBriefUrl().
  // `project` turns the parsed answer into what may leave this function. Every
  // read but one drops the importer's personal fields (redactGpexe); the
  // identity read projects its five keys into the sanitized identity at once,
  // before anything else sees the answer (gpexeAthleteIdentity.js).
  // `kind` is a label for the caller's request meter (the importer's check
  // timing), passed beside the request and never sent: a fetch reads only its
  // first two arguments.
  async function fetchBuilt(url, project = redactGpexe, kind = "other") {
    let last = null;
    // The one repeat of a rate-limited request adds one attempt, once; the
    // loop and every backoff decision use the same extended bound.
    let rateLimitRetried = false;
    const limit = () => attempts + (rateLimitRetried ? 1 : 0);
    for (let attempt = 1; attempt <= limit(); attempt += 1) {
      // After a rate-limit stop nothing more leaves this instance.
      if (rl?.halted) throw rl.halted;
      requestsSent += 1;
      if (firstRequestAt === null) firstRequestAt = Date.now();
      let res;
      try {
        res = await fetchImpl(url, {
          method: "GET",
          redirect: "manual",
          headers: { Authorization: authorization, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        }, { kind });
      } catch {
        last = new SourceAdapterError("source_unavailable", "The source server did not answer.", { reason: "no_answer" });
        if (attempt < limit()) await sleep(retryDelayMs * attempt);
        continue;
      }
      const status = res.status;
      const header = (name) => (typeof res.headers?.get === "function" ? res.headers.get(name) : null);
      if (status >= 300 && status < 400) throw new SourceAdapterError("source_answer_unexpected", "The source server answered with a redirect, which is refused.", { status, reason: "redirect" });
      // 401: the credential itself was refused. 403: the credential was read
      // but may not do this; the two are told apart for the administrator.
      if (status === 401) throw new SourceAdapterError("source_auth_rejected", "The source server refused the credential.", { status });
      if (status === 403) throw new SourceAdapterError("source_access_refused", "The source server does not allow this credential to read that.", { status });
      if (status === 404) throw new SourceAdapterError("source_not_found", "The source server has nothing at that place.", { status });
      // Asked to slow down. Without the rateLimit option: not repeated, so a
      // rate limit is never made worse. With it: repeated once per instance,
      // only after the whole-seconds wait the source named (within the
      // maximum), and only if the caller's beforeRetry still allows it; any
      // other 429 stops the instance.
      if (status === 429) {
        const refusal = new SourceAdapterError("source_unavailable", "The source server asked to slow down.", { status });
        if (!rl) throw refusal;
        const retryAfter = parseRetryAfter(header("retry-after"));
        if (rl.first === null) rl.first = { requests: requestsSent, elapsedS: elapsedSeconds() };
        const fits = retryAfter.kind === "seconds" && retryAfter.seconds * 1_000 <= rl.maxWaitMs;
        if (!rateLimitRetried && !rl.retryUsed && fits) {
          rl.retryUsed = true;
          rateLimitRetried = true;
          // The refused answer is never read; letting go of its body is asked
          // for, never waited for (as in readBounded), so a cancel that never
          // settles cannot hold the wait or the heartbeat. Retry-After 0 still
          // waits a second: a source that just said "slow down" is never asked
          // again at once.
          try { Promise.resolve(res.body?.cancel?.()).catch(() => {}); } catch { /* a cancel that throws changes nothing */ }
          try {
            await rateLimitWait(Math.max(1, retryAfter.seconds) * 1_000);
            await rl.beforeRetry();
          } catch (error) {
            // Whatever stopped the wait (an ended binding, a reconnect, a check
            // closed elsewhere) ends this instance too: its own error goes on.
            rateLimitStop(refusal, kind, retryAfter, "stopped_before_retry");
            throw error;
          }
          continue;
        }
        throw rateLimitStop(refusal, kind, retryAfter, rateLimitRetried ? "second_429" : rl.retryUsed ? "retry_already_used" : RATE_LIMIT_NOT_REPEATED[retryAfter.kind]);
      }
      if (status >= 500) {
        last = new SourceAdapterError("source_unavailable", "The source server is not available.", { status });
        if (attempt < limit()) await sleep(retryDelayMs * attempt);
        continue;
      }
      if (status !== 200) throw new SourceAdapterError("source_answer_unexpected", "The source server answered in a way that is not expected.", { status, reason: "status_unexpected" });
      const text = await readBounded(res, header("content-length"));
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        throw new SourceAdapterError("source_answer_unexpected", "The source server answered with something that cannot be read as JSON.", { reason: "answer_not_json" });
      }
      // The projection (the drop list, or the identity's five keys) can fail on
      // an answer JSON.parse accepted (a nesting deep enough to overflow the
      // recursion): the same stable refusal, never a raw error.
      try {
        body = project(body);
      } catch {
        throw new SourceAdapterError("source_answer_unexpected", "The source server answered with something that cannot be read.", { reason: "answer_unreadable" });
      }
      return { body, totalCount: header("x-total-count"), link: header("link") };
    }
    throw last ?? new SourceAdapterError("source_unavailable", "The source server did not answer.");
  }
  const read = (resourcePath, kind = "other") => fetchBuilt(sourceApiUrl(ADAPTER_SOURCE, hostKey, catalogRow, resourcePath), redactGpexe, kind);
  const readDrill = (parentId, drillIndex, drillsCount) => fetchBuilt(legacyDrillDetailsUrl({ hostKey, catalogRow, parentId, drillIndex, drillsCount }), redactGpexe, "drill");
  const readBrief = (parentId) => fetchBuilt(legacyBriefUrl({ hostKey, catalogRow, parentId }), redactGpexe, "brief_tags");

  // A next-page link of a team-scoped list, as the server gave it: it must
  // stay on this host and family, on the same resource, and name the bound
  // team exactly once. It is then rebuilt as a relative path and goes
  // through sourceApiUrl() like every other read.
  function nextPath(next, resource) {
    if (typeof next !== "string" || !next.startsWith(root)) {
      throw unexpected("The source server pointed to a next page outside its own API.");
    }
    let url;
    try {
      url = new URL(next);
    } catch {
      throw unexpected("The source server pointed to a next page that cannot be read.");
    }
    if (url.href.slice(root.length).split("?")[0] !== resource || url.hash || url.username || url.password) {
      throw unexpected("The source server pointed to a next page of another resource.");
    }
    const keys = [...url.searchParams.keys()];
    const teams = url.searchParams.getAll("team");
    if (teams.length !== 1 || teams[0] !== team || keys.some((k) => k !== "team" && /team/i.test(k))) {
      throw new SourceAdapterError("source_team_mismatch", "The source server pointed to a next page of another team.");
    }
    if (new Set(keys).size !== keys.length) {
      throw unexpected("The source server pointed to a next page with a repeated parameter.");
    }
    // A timestamp value comes back decoded; it goes out in the one proved encoding.
    // Only the page position and the two window bounds may travel in a link.
    const pairs = keys.filter((k) => k !== "team").map((k) => [k, url.searchParams.get(k).replace(/ /g, "%20").replace(/:/g, "%3A")]);
    for (const [k, v] of pairs) {
      if (!NEXT_LINK_KEYS.has(k) || (k !== "start_timestamp_gte" && k !== "start_timestamp_lte" && !/^(0|[1-9][0-9]{0,5})$/.test(v))) {
        throw unexpected("The source server pointed to a next page with a parameter this adapter does not follow.");
      }
    }
    try {
      return teamScopedPath(resource, team, pairs);
    } catch {
      throw unexpected("The source server pointed to a next page that cannot be read.");
    }
  }
  // A next-page link of a window's filtered session list: the checks of
  // nextPath(), and then nothing but the page size asked, the same two date
  // bounds and an offset that is exactly the number of rows read so far - a
  // link that would skip or repeat rows, or page another query, is refused.
  function nextFilteredSessionListPath(next, rowsRead, bounds) {
    const path = nextPath(next, "team_session/");
    const params = new URL(next).searchParams;
    const keys = [...params.keys()].filter((k) => k !== "team");
    if (keys.some((k) => !NEXT_LINK_KEYS.has(k)) || params.get("limit") !== String(SESSION_PAGE_LIMIT_MAX)
      || params.get("start_timestamp_gte") !== bounds.gte || params.get("start_timestamp_lte") !== bounds.lte) {
      throw unexpected("The source server pointed to a next page of the session list with a parameter or a date bound this adapter does not follow.");
    }
    if (params.get("offset") !== String(rowsRead)) {
      throw new SourceAdapterError("source_list_changed", "The next page of the session list does not start after the rows already read; read it again.");
    }
    return path;
  }
  // A list of a session's athlete rows pages with teamsession=<id>, not team=.
  function nextAthletePath(next, sessionId) {
    if (typeof next !== "string" || !next.startsWith(root)) throw unexpected("The source server pointed to a next page outside its own API.");
    let url;
    try {
      url = new URL(next);
    } catch {
      throw unexpected("The source server pointed to a next page that cannot be read.");
    }
    if (url.href.slice(root.length).split("?")[0] !== "athlete_session/" || url.hash || url.username || url.password) throw unexpected("The source server pointed to a next page of another resource.");
    const keys = [...url.searchParams.keys()];
    if (new Set(keys).size !== keys.length || keys.some((k) => k !== "teamsession" && /team/i.test(k))) throw unexpected("The source server pointed to a next page with a repeated or unknown parameter.");
    if (url.searchParams.getAll("teamsession").join(",") !== sessionId) throw unexpected("The source server pointed to a next page of another session.");
    const parts = [`teamsession=${sessionId}`];
    for (const k of keys.filter((k) => k !== "teamsession")) {
      const v = url.searchParams.get(k);
      if ((k !== "limit" && k !== "offset") || !/^(0|[1-9][0-9]{0,5})$/.test(v)) throw unexpected("The source server pointed to a next page with a parameter this adapter does not follow.");
      parts.push(`${k}=${v}`);
    }
    return `athlete_session/?${parts.join("&")}`;
  }

  // One page of a header-paged list, whole or refused; `follow` builds the
  // next relative path from the server's link.
  async function wholeList(firstPath, follow, what, maxPages = MAX_PAGES, maxRows = null, kind = "other") {
    const rows = [];
    const ids = new Set();
    let total = null;
    let path = firstPath;
    for (let page = 1; page <= maxPages; page += 1) {
      const res = await read(path, kind);
      if (!Array.isArray(res.body)) throw unexpected(`The source server did not answer ${what} as a list.`);
      const pageTotal = Number(res.totalCount);
      if (res.totalCount === null || res.totalCount === undefined || res.totalCount === "" || !Number.isInteger(pageTotal) || pageTotal < 0) {
        throw unexpected(`The source server did not say how many rows ${what} has.`);
      }
      if (total === null) {
        total = pageTotal;
        // A list longer than the cap is refused before a second request.
        if (maxRows !== null && total > maxRows) throw new SourceAdapterError("source_list_too_large", `${what} has more rows than this adapter reads at once.`);
      } else if (total !== pageTotal) throw new SourceAdapterError("source_list_changed", `The number of rows of ${what} changed while it was read; read it again.`);
      for (const row of res.body) {
        if (!isPlainObject(row)) throw unexpected(`A row of ${what} is not an object.`);
        const id = canonicalId(row.id);
        if (id === null) throw unexpected(`A row of ${what} has no usable id.`, { reason: "row_id_not_canonical" });
        if (ids.has(id)) throw new SourceAdapterError("source_list_changed", `A row of ${what} came twice while it was read; read it again.`);
        ids.add(id);
        rows.push(row);
      }
      if (rows.length > total) throw new SourceAdapterError("source_list_changed", `The source returned more rows of ${what} than it reported; read it again.`);
      const next = nextFromLinkHeader(res.link);
      if (next === null) {
        if (rows.length !== total) throw new SourceAdapterError("source_list_incomplete", `The source reported more rows of ${what} than could be read.`);
        return { rows, total };
      }
      if (rows.length === total) throw unexpected(`The source announced another page of ${what} after the last row.`);
      path = follow(next, rows.length);
    }
    throw new SourceAdapterError("source_list_incomplete", `${what} has more pages than the allowed number.`);
  }

  // Every session row names the bound team and has a usable id; its drills
  // list, when present, is a list of canonical ids; its drills_count, when
  // present, is a whole number.
  function checkSessionRows(rows) {
    for (const row of rows) {
      const named = namesBoundTeam(row.team, team);
      if (named === null) throw unexpected("A session of the source answer does not name its team in a known way.");
      if (named === false) throw new SourceAdapterError("source_team_mismatch", "The source server returned a session of another team.");
      if (row.drills !== undefined && row.drills !== null) {
        if (!Array.isArray(row.drills) || row.drills.some((d) => canonicalId(d) === null)) throw unexpected("A session of the source answer lists its drills in an unknown way.");
      }
      if (row.drills_count !== undefined && row.drills_count !== null && (!Number.isInteger(row.drills_count) || row.drills_count < 0)) {
        throw unexpected("A session of the source answer counts its drills in an unknown way.");
      }
    }
  }

  // The whole list, told apart into parents and drills, or refused. The
  // meaning used is the one the e03 responses and the list fixtures confirm:
  // a drill is listed as a row of its own, named in exactly one parent's
  // `drills`, and carries no drills itself. Anything that does not fit —
  // a named row that has drills of its own, an entry named twice, a row
  // naming itself, an entry that is on no row of the whole list, a `drills`
  // list that disagrees with `drills_count` — is ambiguous: refused with a
  // stable code, never a thinned list. An entry that names no row of the list
  // (a drill outside the window, or a reference that is not a list id at all)
  // misclassifies nothing: the parent stays a parent and the reference is
  // counted as not listed. `drills` entries are page-local references only;
  // they are never read as resource ids and never put into a URL.
  function classifyParents(rows) {
    const byId = new Map(rows.map((r) => [canonicalId(r.id), r]));
    const namedBy = new Map();
    let notListed = 0;
    for (const row of rows) {
      const id = canonicalId(row.id);
      const entries = Array.isArray(row.drills) ? row.drills.map(canonicalId) : [];
      const count = Number.isInteger(row.drills_count) ? row.drills_count : null;
      if ((count !== null && count !== entries.length) || (count === null && entries.length > 0)) throw ambiguous("drills_count_disagrees");
      for (const entry of entries) {
        if (entry === id) throw ambiguous("self_reference");
        if (!byId.has(entry)) { notListed += 1; continue; }
        if (namedBy.has(entry)) throw ambiguous("entry_named_twice");
        namedBy.set(entry, id);
      }
    }
    for (const entry of namedBy.keys()) {
      const row = byId.get(entry);
      const ownEntries = Array.isArray(row.drills) ? row.drills.length : 0;
      const ownCount = Number.isInteger(row.drills_count) ? row.drills_count : 0;
      if (ownEntries > 0 || ownCount > 0) throw ambiguous("named_row_has_drills");
    }
    const parents = rows.filter((r) => !namedBy.has(canonicalId(r.id)));
    return { parents, drillsLeftOut: rows.length - parents.length, drillReferencesNotListed: notListed };
  }

  const summary = (s) => ({
    id: canonicalId(s.id),
    categoryName: s.category_name ?? null,
    startTimestamp: s.start_timestamp ?? null,
    endTimestamp: s.end_timestamp ?? null,
    updatedOn: s.updated_on ?? null,
    drillsCount: Number.isInteger(s.drills_count) ? s.drills_count : 0,
    isStatsValid: s.is_stats_valid === true,
    // Page-local references, as the source lists them: never resource ids.
    drillIds: Array.isArray(s.drills) ? s.drills.map(canonicalId) : [],
  });

  async function sessionList(firstPath, maxPages) {
    const ticket = nextListTicket();
    const { rows, total } = await wholeList(firstPath, (next) => nextPath(next, "team_session/"), "the session list", maxPages, null, "list_sessions");
    checkSessionRows(rows);
    const { parents, drillsLeftOut, drillReferencesNotListed } = classifyParents(rows);
    recordClassification(rows, parents, ticket);
    return { sessions: parents.map(summary), total, drillsLeftOut, drillReferencesNotListed };
  }

  const confirmed = (sessionId) => {
    const id = requireId(sessionId, "The session id");
    const known = confirmedSessions.get(id);
    if (!known) throw new SourceAdapterError("session_not_confirmed", "That session was not first read as a session of the bound team by this adapter.");
    return { id, ...known };
  };
  // Errors that end a whole operation whatever it was reading: the credential
  // or the team is the problem, not one resource.
  // A rate-limit stop (rateLimit option) ends the whole operation too: it is
  // never a failed drill or a missing brief, and nothing more is sent.
  const isGlobal = (e) => ["source_auth_rejected", "source_access_refused", "source_team_mismatch", "source_identity_mismatch", "host_not_allowed", "path_not_allowed", "credential_missing"].includes(e?.code)
    || (rl !== null && e?.reason === "rate_limited");

  const adapter = {
    sourceSystem: ADAPTER_SOURCE,
    apiFamily: ADAPTER_API_FAMILY,
    hostKey,
    boundSourceTeamId: team,

    capabilities() {
      return Object.fromEntries(Object.entries(REST_V1_CAPABILITIES).map(([name, c]) => [name, { status: c.status, available: AVAILABLE_STATUSES.has(c.status) }]));
    },

    // Is the bound team readable with this credential? The team's own read
    // decides; the list is not needed and the other teams are never returned.
    async verifyBoundTeam(options) {
      refuseTeamOptions(options);
      let res;
      try {
        res = await read(`team/${team}/`);
      } catch (error) {
        if (error.code === "source_not_found" || error.code === "source_access_refused") {
          throw new SourceAdapterError("source_team_not_visible", "The bound team is not visible with this credential.", { status: error.status });
        }
        throw error;
      }
      const body = res.body;
      if (!isPlainObject(body)) throw unexpected("The source server did not answer the team as an object.");
      const named = namesBoundTeam(body.id, team);
      if (named === null) throw unexpected("The source answer does not name the team in a known way.");
      if (named === false) throw new SourceAdapterError("source_team_mismatch", "The source server returned another team.");
      return { visible: true, sourceTeamId: team };
    },

    // How many teams the credential sees. A count and a boolean only: no
    // other team leaves here. The boolean is about the FIRST page and says
    // so; whether the bound team is readable is verifyBoundTeam()'s answer.
    async countVisibleTeams(options) {
      refuseTeamOptions(options);
      const res = await read("team/");
      if (!Array.isArray(res.body)) throw unexpected("The source server did not answer the team list as a list.");
      const total = Number(res.totalCount);
      if (res.totalCount === null || res.totalCount === undefined || res.totalCount === "" || !Number.isInteger(total) || total < 0) {
        throw unexpected("The source server did not say how many teams there are.");
      }
      return {
        teamCount: total,
        boundTeamOnFirstPage: res.body.some((t) => t && namesBoundTeam(t.id, team) === true),
        firstPageOnly: res.body.length < total,
      };
    },

    // The teams this credential sees, for an administrator to choose ONE
    // from (owner decision 2026-10-03): the first page of the list, each row
    // reduced to its canonical id and a sanitized display name — no other
    // field of a team leaves here — and the total count. Nothing is chosen,
    // stored or bound from this list by the adapter; a bind verifies the
    // chosen team alone (verifyBoundTeam on an adapter bound to it). A row
    // without a canonical id, a duplicate id or more rows than a page refuse
    // the whole list.
    async listVisibleTeams(options) {
      refuseTeamOptions(options);
      const res = await read("team/");
      if (!Array.isArray(res.body)) throw unexpected("The source server did not answer the team list as a list.");
      const total = Number(res.totalCount);
      if (res.totalCount === null || res.totalCount === undefined || res.totalCount === "" || !Number.isInteger(total) || total < 0) {
        throw unexpected("The source server did not say how many teams there are.");
      }
      if (res.body.length > TEAM_LIST_MAX_ROWS) throw unexpected("The source server answered the team list with more rows than one page.");
      const teams = res.body.map((row) => {
        if (!isPlainObject(row)) throw unexpected("The source server answered a team that is not an object.");
        const id = canonicalId(row.id);
        if (id === null) throw unexpected("The source server answered a team without a canonical id.");
        return { sourceTeamId: id, name: teamName(row.name) };
      });
      if (new Set(teams.map((t) => t.sourceTeamId)).size !== teams.length) throw unexpected("The source server listed one team twice.");
      return { teamCount: total, teams, firstPageOnly: teams.length < total };
    },

    // Every parent session of the bound team, in the order the source gives
    // them: the whole list or a refusal, never part of it.
    async listSessions(options) {
      const { limit = SESSION_PAGE_LIMIT_MAX, maxPages = MAX_PAGES, ...rest } = refuseTeamOptions(options);
      const unknownOption = Object.keys(rest)[0];
      if (unknownOption !== undefined) {
        if (/day|date|from|to|start|end|since|until/i.test(unknownOption)) throw new SourceAdapterError("invalid_options", "A date window is read with listSessionsByDay.");
        throw new SourceAdapterError("invalid_options", "That option is not known to the session list.");
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > SESSION_PAGE_LIMIT_MAX) throw new SourceAdapterError("invalid_options", "The page size is a whole number from 1 to 100.");
      if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_PAGES) throw new SourceAdapterError("invalid_options", "The number of pages is a whole number from 1 to 20.");
      return sessionList(teamScopedPath("team_session/", team, [["limit", limit]]), maxPages);
    },

    // The parent sessions of the bound team that start inside a date window
    // (naive source days, the window inclusive on both days, at most 31 days).
    // Owner decision 2026-10-24, after the owner-run window-filter probe (two
    // windows against the whole list: no window parent, look-back parent or
    // named drill missing; rows in excess after the end): the server's date
    // filter is sent again, for the look-back day and the window widened by
    // WINDOW_FILTER_MARGIN_DAYS on both sides (it replaced the whole list read
    // since 2026-10-08, option (c)). Its answer is read whole
    // (team_session/?team=&start_timestamp_gte=&start_timestamp_lte=&limit=100,
    // header paged, a stable X-Total-Count, every next link checked to keep the
    // same bounds, at most SESSION_LIST_MAX_ROWS rows), its rows checked,
    // parents and drills told apart on it and every start read strictly (one
    // that is not a real date and time refuses the list: where it belongs is
    // never guessed). A row outside the window is left out below, never refused.
    // Owner decision 2026-10-09: the list is read TWICE, one complete
    // read after the other, each with every check of its own; the second is
    // used only when both agree on the total, on every id in the same order and
    // on every field in SNAPSHOT_FIELDS - otherwise source_list_changed. This
    // closes the blind spot of offset paging (a row deleted and another
    // created between two pages, the total unchanged); it is not a
    // transactional snapshot: a change that lands identically in both reads
    // stays a residual risk. The first read changes no state of this adapter;
    // a failed second read or a difference leaves no session readable. Only
    // then are the parents of the window picked out locally from the second
    // read: a parent of the day before the window (the one-day look-back) and
    // of every other day is left out; a drill row is never returned as a session.
    async listSessionsByDay(options) {
      // `beforeSecondRead` (optional): the caller's re-check of its own facts
      // between the two complete reads (the importer: the binding, connection
      // and credential still hold), so snapshot B is never sent when they
      // changed during A.
      const { fromDay, toDay, beforeSecondRead = null } = only(options, ["fromDay", "toDay", "beforeSecondRead"]);
      if (beforeSecondRead !== null && typeof beforeSecondRead !== "function") throw new SourceAdapterError("invalid_options", "beforeSecondRead is a function.");
      const from = validDay(fromDay);
      const to = validDay(toDay);
      if (from === null || to === null) throw new SourceAdapterError("invalid_options", "A date window is two days as YYYY-MM-DD.");
      const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (span < 0 || span + 1 > MAX_WINDOW_DAYS) throw new SourceAdapterError("invalid_options", `A date window runs forward and covers at most ${MAX_WINDOW_DAYS} days.`);
      const lookFrom = dayBefore(from);
      const ticket = nextListTicket();
      // The server's date filter, widened by the margin on both sides of the look-back day and the
      // window; every page of its answer is read, and the window is picked out locally below.
      const filterFrom = shiftDay(lookFrom, -WINDOW_FILTER_MARGIN_DAYS);
      const filterTo = shiftDay(to, WINDOW_FILTER_MARGIN_DAYS);
      const bounds = { gte: `${filterFrom} 00:00:00`, lte: `${filterTo} 23:59:59` };
      const path = teamScopedPath("team_session/", team, [["start_timestamp_gte", `${filterFrom}%2000%3A00%3A00`], ["start_timestamp_lte", `${filterTo}%2023%3A59%3A59`], ["limit", SESSION_PAGE_LIMIT_MAX]]);
      const follow = (next, rowsRead) => nextFilteredSessionListPath(next, rowsRead, bounds);
      // One complete read with every check of its own; pure: no adapter state.
      const snapshot = async () => {
        const { rows, total } = await wholeList(path, follow, "the session list", MAX_PAGES, SESSION_LIST_MAX_ROWS, "list_sessions");
        checkSessionRows(rows);
        const classified = classifyParents(rows);
        const days = new Map(rows.map((row) => [canonicalId(row.id), strictDay(row.start_timestamp)]));
        if ([...days.values()].some((day) => day === null)) {
          throw new SourceAdapterError("source_session_start_unreadable", "A session of the team's list has a start that cannot be read as a date and time; the window cannot be told apart.");
        }
        return { rows, total, classified, days };
      };
      const first = await snapshot();
      let second;
      try {
        if (beforeSecondRead) await beforeSecondRead();
        second = await snapshot();
        const same = first.total === second.total && first.rows.length === second.rows.length
          && first.rows.every((rowA, k) => {
            const rowB = second.rows[k];
            return canonicalId(rowA.id) === canonicalId(rowB.id) && SNAPSHOT_FIELDS.every((field) => sameField(rowA[field], rowB[field]));
          });
        if (!same) throw new SourceAdapterError("source_list_changed", "The session list changed between two complete reads; read it again.");
      } catch (error) {
        // No partial result: no session of this instance stays readable.
        withdrawAllParents();
        throw error;
      }
      const { rows, total, days } = second;
      const { parents, drillsLeftOut, drillReferencesNotListed } = second.classified;
      const dayOfRow = (row) => days.get(canonicalId(row.id));
      const inWindow = parents.filter((p) => dayOfRow(p) >= from && dayOfRow(p) <= to);
      const lookBackParentsLeftOut = parents.filter((p) => dayOfRow(p) === lookFrom).length;
      recordClassification(rows, parents, ticket, inWindow);
      return {
        sessions: inWindow.map(summary),
        total,
        drillsLeftOut,
        drillReferencesNotListed,
        lookBackParentsLeftOut,
        otherParentsLeftOut: parents.length - inWindow.length - lookBackParentsLeftOut,
        lookBackDays: 1,
        listReads: 2,
        fromDay: from,
        toDay: to,
      };
    },

    // One session, read by its id: its answer must name the bound team and
    // the same id, or nothing of it is returned. A session read here becomes
    // a confirmed parent for the reads below.
    async getSession(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const id = requireId(sessionId, "The session id");
      // Only a row the list classification of this instance found to be a
      // parent is read as a session: no request for anything else.
      if (!knownParents.has(id)) throw new SourceAdapterError("session_not_listed", "That id was not classified as a parent session by a session list this adapter read.");
      // Read again means confirmed again: the earlier confirmation and every
      // row and track confirmed under it are withdrawn before the read, and
      // an answer that started before a later refresh is thrown away.
      revokeSession(id);
      const epoch = epochOf(id);
      const { body } = await read(`team_session/${id}/`, "parent_session");
      if (epochOf(id) !== epoch) throw new SourceAdapterError("session_refreshed", "That session was refreshed while this read was in flight; the answer is discarded.");
      if (!isPlainObject(body)) throw unexpected("The source server did not answer the session as an object.");
      if (canonicalId(body.id) !== id) throw unexpected("The source server answered another session than the one asked.");
      const named = namesBoundTeam(body.team, team);
      if (named === null) throw unexpected("The source answer does not name the session's team in a known way.");
      if (named === false) throw new SourceAdapterError("source_team_mismatch", "The source server returned a session of another team.");
      const drillsCount = body.drills_count === undefined || body.drills_count === null ? 0 : body.drills_count;
      if (!Number.isInteger(drillsCount) || drillsCount < 0 || drillsCount > MAX_DRILLS) {
        throw new SourceAdapterError("drills_count_out_of_range", `The session reports a number of drills outside 0 to ${MAX_DRILLS}.`);
      }
      const day = dayOf(body.start_timestamp);
      // Every check and the projection come before the first write of state:
      // an answer refused for its shape confirms nothing.
      const out = pick(body, BUNDLE_FIELDS.teamSession);
      confirmedSessions.set(id, { drillsCount, day });
      return out;
    },

    // Whole-session values per athlete, for a confirmed parent.
    async getSessionDetails(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const parent = confirmed(sessionId);
      const epoch = epochOf(parent.id);
      const { body } = await read(`team_session/${parent.id}/details/`, "whole_details");
      refreshedDuring(parent.id, epoch);
      // Projected to the consumed fields (drills too, since 2026-10-09).
      const projected = projectSessionDetails(body, parent.drillsCount, { fields: detailsFields });
      observed("details.session", body);
      if (bundleMaxSpeedFromDetails) rememberMaxSpeeds(parent.id, "whole", body.players);
      return projected;
    },

    // The drill at one zero-based position of a confirmed parent, through the
    // narrow legacy builder. The answer is accepted only as a players map of
    // canonical athlete ids with metric values; its `team` and `teamsession`
    // are not read as identity.
    async getSessionDrillDetails(options) {
      const { sessionId, drillIndex } = only(options, ["sessionId", "drillIndex"]);
      const parent = confirmed(sessionId);
      if (parent.drillsCount < 1) throw new SourceAdapterError("invalid_drill_index", "That session has no drills.");
      const { body } = await readDrill(parent.id, drillIndex, parent.drillsCount);
      const projected = projectSessionDetails(body, null, { what: "the drill details", op: "session_drill_details", drillAnswer: true, fields: detailsFields });
      observed("details.drill", body);
      return projected;
    },

    // Every drill of a confirmed parent, in position order: exactly the
    // indexes 0..drillsCount-1 of the confirmed parent (0..30), each read at
    // most once; nothing in a drill answer changes the bound. One drill that
    // cannot be read ends the reading there: what was read is returned with
    // complete: false and the failed position's stable code — never as a
    // complete set, and never with another index, host or form tried instead.
    // A refused credential or a team mismatch is not a per-drill failure: it
    // ends the whole operation.
    async getSessionDrills(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const parent = confirmed(sessionId);
      const drills = [];
      // In memory only (the drill-parameter guard): one fingerprint per
      // non-empty answer, null for an empty one; dropped when this returns.
      const fingerprints = [];
      for (let index = 0; index < parent.drillsCount; index += 1) {
        try {
          const epoch = epochOf(parent.id);
          const { body } = await readDrill(parent.id, index, parent.drillsCount);
          refreshedDuring(parent.id, epoch);
          const details = projectSessionDetails(body, null, { what: "the drill details", op: "session_drill_details", drillAnswer: true, fields: detailsFields });
          observed("details.drill", body);
          // The full map passed the projection's guards (canonical athlete
          // ids, metric names, bounds) before it is fingerprinted.
          fingerprints.push(Object.keys(details.players).length > 0 ? drillAnswerFingerprint(body.players) : null);
          if (bundleMaxSpeedFromDetails) rememberMaxSpeeds(parent.id, `drill${index}`, body.players);
          drills.push({ drillIndex: index, details });
        } catch (error) {
          if (!(error instanceof SourceAdapterError) || isGlobal(error) || error.code === "session_refreshed") throw error;
          // A drill refused for a consumed field's shape or a metric's name
          // keeps its sanitized description (fixed words only: the operation,
          // the consumed field's constant name and kind, or the kind of name),
          // so the check row can name it; every other failure keeps its code alone.
          const DESCRIBED = new Set(["consumed_field_shape_unknown", "metric_name_unknown"]);
          const diagnosticText = DESCRIBED.has(error.reason) && typeof error.diagnosticText === "string" && error.diagnosticText ? error.diagnosticText : null;
          // Every failure also carries its closed reason and how many drills
          // were read before it; a consumed field's shape names the field and
          // the kind of its value as fixed words (never the value).
          const reason = drillFailureReason(error);
          const consumed = reason === "consumed_field_shape_unknown" && CONSUMED_SHORT[error.field] && CONSUMED_KIND[error.valueKind]
            ? { consumedField: CONSUMED_SHORT[error.field], valueKind: CONSUMED_KIND[error.valueKind] } : {};
          return { complete: false, drillsCount: parent.drillsCount, drills, failed: { drillIndex: index, code: error.code ?? "source_drill_unavailable", reason, completed: drills.length, ...consumed, ...(diagnosticText ? { diagnosticText } : {}) } };
        }
      }
      return { complete: true, drillsCount: parent.drillsCount, drills, failed: null, parameterEffect: drillParameterEffect(parent.drillsCount, fingerprints) };
    },

    // The athlete rows of a confirmed parent: every row must name that
    // session; whole or refused.
    async listAthleteSessions(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const parent = confirmed(sessionId);
      // A fresh list withdraws every row and track confirmed under the old one.
      revokeDependents(parent.id);
      const epoch = epochOf(parent.id);
      const { rows, total } = await wholeList(`athlete_session/?teamsession=${parent.id}&limit=${SESSION_PAGE_LIMIT_MAX}`, (next) => nextAthletePath(next, parent.id), "the athlete rows", MAX_PAGES, null, "athlete_list");
      if (epochOf(parent.id) !== epoch) throw new SourceAdapterError("session_refreshed", "That session was refreshed while its athlete list was in flight; the answer is discarded.");
      if (rows.length > MAX_ATHLETE_ROWS) throw unexpected("The source server returned more athlete rows for one session than this adapter reads.", { reason: "athlete_rows_too_many" });
      const ids = new Set();
      for (const row of rows) {
        if (canonicalId(row.teamsession) !== parent.id) throw unexpected("The source server returned an athlete row of another session.", { reason: "row_of_another_session" });
        if (canonicalId(row.athlete) === null) throw unexpected("An athlete row of the source answer names its athlete in an unknown way.");
        const rowId = canonicalId(row.id);
        if (rowId === null) throw unexpected("An athlete row of the source answer names itself in an unknown way.");
        ids.add(rowId);
      }
      const projected = rows.map((row) => pick(row, rowFields, pinnedRowNumbers));
      for (const row of rows) observed("athlete_session", row);
      listedAthleteRows.set(parent.id, ids);
      return { rows: projected, total };
    },

    // One athlete row, read under a confirmed parent: the detail must name
    // that session and the asked id. The row's track becomes readable.
    async getAthleteSession(options) {
      const { sessionId, athleteSessionId } = only(options, ["sessionId", "athleteSessionId"]);
      const parent = confirmed(sessionId);
      const id = requireId(athleteSessionId, "The athlete row id");
      // A row id is never typed in: it must come from the confirmed parent's own
      // athlete list, read by this instance. Otherwise no request is sent, so an
      // answer of another team's row is never fetched and never told apart.
      if (!listedAthleteRows.get(parent.id)?.has(id)) throw new SourceAdapterError("athlete_row_not_listed", "That athlete row was not named by the confirmed session's own athlete list read by this adapter.");
      const epoch = epochOf(parent.id);
      const { body } = await read(`athlete_session/${id}/`, "athlete_detail");
      if (epochOf(parent.id) !== epoch) throw new SourceAdapterError("session_refreshed", "That session was refreshed while the athlete row was in flight; the answer is discarded.");
      if (!isPlainObject(body) || canonicalId(body.id) !== id) throw unexpected("The source server answered another athlete row than the one asked.");
      if (canonicalId(body.teamsession) !== parent.id) throw unexpected("The source server's athlete row names another session.", { reason: "row_of_another_session" });
      if (canonicalId(body.athlete) === null) throw unexpected("The source server's athlete row names its athlete in an unknown way.");
      const trackId = body.track === undefined || body.track === null ? null : canonicalId(body.track);
      if (body.track !== undefined && body.track !== null && trackId === null) throw unexpected("The source server's athlete row names its track in an unknown way.");
      // I1: an athlete row is counted once, from its session's list; its own read adds no answer (answers_seen = list rows).
      const out = pick(body, rowFields, pinnedRowNumbers);
      confirmedAthleteRows.set(id, { sessionId: parent.id, trackId });
      if (trackId !== null) { confirmedTracks.add(trackId); trackOwner.set(trackId, parent.id); }
      return out;
    },

    // The burst and brake events of an athlete row read above.
    async getAthleteSessionMore(options) {
      const { athleteSessionId } = only(options, ["athleteSessionId"]);
      const id = requireId(athleteSessionId, "The athlete row id");
      if (!confirmedAthleteRows.has(id)) throw new SourceAdapterError("athlete_row_not_confirmed", "That athlete row was not first read under a confirmed session by this adapter.");
      const owner = confirmedAthleteRows.get(id).sessionId;
      const epoch = epochOf(owner);
      const { body } = await read(`athlete_session/${id}/more/`, "more");
      refreshedDuring(owner, epoch);
      if (!isPlainObject(body)) throw unexpected("The source server did not answer the athlete row's events as an object.");
      if (body.athletesession_id !== undefined && canonicalId(body.athletesession_id) !== id) throw unexpected("The source server's events name another athlete row.");
      const projected = projectMore(body);
      observed("more", body);
      return projected;
    },

    // A track named by an athlete row read above.
    async getTrack(options) {
      const { trackId } = only(options, ["trackId"]);
      const id = requireId(trackId, "The track id");
      if (!confirmedTracks.has(id)) throw new SourceAdapterError("track_not_confirmed", "That track was not named by an athlete row this adapter read under a confirmed session.");
      const owner = trackOwner.get(id);
      const epoch = epochOf(owner);
      const { body } = await read(`track/${id}/`, "track");
      refreshedDuring(owner, epoch);
      if (!isPlainObject(body) || canonicalId(body.id) !== id) throw unexpected("The source server answered another track than the one asked.");
      return pick(body, BUNDLE_FIELDS.track);
    },

    // One athlete's identity (an administrator's identity load, owner order
    // 2026-10-06): GET rest/v1/athlete/<id>/, never a list or a filter. The
    // athlete record carries no team, so this read cannot be confirmed through
    // a session of THIS instance: its id comes from the caller, which takes it
    // only from the stored, successful checks of the bound team's active
    // binding (backend/src/gpexeAthleteIdentityService.js, through the
    // resolver's identityReaderFor, which refuses any id it was not given).
    // The answer is projected at once into the sanitized identity: its own
    // `id` must be the id asked for (source_identity_mismatch otherwise, an
    // error that ends the whole load), and nothing but the display name and
    // the date of birth leaves this read.
    async readAthleteIdentity(options) {
      const { athleteId } = only(options, ["athleteId"]);
      const id = canonicalId(athleteId);
      if (id === null || !ATHLETE_ID.test(id)) throw new SourceAdapterError("invalid_id", "The athlete id is not a canonical source id.");
      const { body } = await fetchBuilt(sourceApiUrl(ADAPTER_SOURCE, hostKey, catalogRow, `athlete/${id}/`), (parsed) => identityFromAnswer(parsed, id));
      if (!body.ok && body.reason === "id_mismatch") throw new SourceAdapterError("source_identity_mismatch", "The source server answered for another athlete than the one asked.");
      if (!body.ok) throw unexpected("The source server did not answer the athlete as an object.");
      return { identity: body.identity, birthDateUnrecognised: body.birthDateUnrecognised === true };
    },

    // The threshold set of the bound team valid on a confirmed session's day;
    // null when the source has none for that day (as the importer treats it).
    async getTeamThresholds(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const parent = confirmed(sessionId);
      if (parent.day === null) throw unexpected("The confirmed session carries no day to read thresholds for.");
      if (thresholdsByDay.has(parent.day)) {
        const cached = thresholdsByDay.get(parent.day);
        return cached === null ? null : structuredClone(cached);
      }
      const remember = (value) => {
        thresholdsByDay.set(parent.day, value === null ? null : structuredClone(value));
        return value;
      };
      let res;
      try {
        res = await read(`team/${team}/thresholds/?valid_on=${parent.day}`, "thresholds");
      } catch (error) {
        if (error.code === "source_not_found") return remember(null);
        throw error;
      }
      const body = res.body;
      if (!isPlainObject(body)) throw unexpected("The source server did not answer the thresholds as an object.");
      if (body.team !== undefined && body.team !== null) {
        const named = namesBoundTeam(body.team, team);
        if (named === null) throw unexpected("The source server's thresholds name their team in an unknown way.");
        if (named === false) throw new SourceAdapterError("source_team_mismatch", "The source server returned thresholds of another team.");
      }
      const projected = pick(body, BUNDLE_FIELDS.teamThresholds);
      observed("team_thresholds", body);
      return remember(projected);
    },

    async getUnits(options) { refuseTeamOptions(options); throw unavailable("units"); },

    // The bound team's session tags, as a map id → name. Every row must name
    // the bound team; a row of another team refuses the whole list. A name
    // is kept only when it is short plain text.
    async listSessionTags(options) {
      only(options, []);
      const { rows, total } = await wholeList(teamScopedPath("team_session_tag/", team, [["limit", SESSION_PAGE_LIMIT_MAX]]), (next) => nextPath(next, "team_session_tag/"), "the tag list", MAX_PAGES, null, "brief_tags");
      const tags = new Map();
      for (const row of rows) {
        const named = namesBoundTeam(row.team, team);
        if (named === null) throw unexpected("A tag of the source answer does not name its team in a known way.");
        if (named === false) throw new SourceAdapterError("source_team_mismatch", "The source server returned a tag of another team.");
        const tagId = canonicalId(row.id);
        if (tagId === null) throw unexpected("A tag of the source answer names itself in an unknown way.", { reason: "tag_id_not_canonical" });
        const name = typeof row.name === "string" ? row.name.trim() : "";
        tags.set(tagId, name !== "" && name.length <= 80 && !/[\r\n\t]/.test(name) ? name : null);
      }
      return { tags, total };
    },

    // The label of every drill of a confirmed parent: from the parent's
    // drillTags (the brief read) when the mapping is unambiguous and the tag
    // is a tag of the bound team, otherwise "Drill <index + 1>". Never from
    // other sessions of the day, never a guessed tag.
    async getDrillLabels(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const parent = confirmed(sessionId);
      const fallback = (index) => ({ drillIndex: index, label: `Drill ${index + 1}`, tagId: null, tagName: null, labelEvidence: "index_fallback" });
      if (parent.drillsCount < 1) return [];
      let mapping = null;
      try {
        const epoch = epochOf(parent.id);
        const { body } = await readBrief(parent.id);
        refreshedDuring(parent.id, epoch);
        if (!isPlainObject(body)) throw unexpected("The source server did not answer the brief as an object.", { reason: "brief_shape_unknown" });
        if (body.id !== undefined && body.id !== null && canonicalId(body.id) !== parent.id) throw unexpected("The source server answered the brief of another session.", { reason: "brief_of_another_session" });
        mapping = parseDrillTags(body.drillTags, parent.drillsCount);
      } catch (error) {
        // Only "there is no brief" and "the brief cannot be reached now" mean
        // the neutral name. A brief of another session, an unknown shape, a
        // non-canonical tag, a refused credential, a foreign team or a
        // programming error is never turned into a label.
        if (!(error instanceof SourceAdapterError) || isGlobal(error)) throw error;
        if (error.code !== "source_not_found" && error.code !== "source_unavailable") throw error;
        mapping = null;
      }
      if (mapping === null || mapping.size === 0) return Array.from({ length: parent.drillsCount }, (_, i) => fallback(i));
      let tags;
      try {
        ({ tags } = await adapter.listSessionTags());
      } catch (error) {
        if (!(error instanceof SourceAdapterError) || !["source_not_found", "source_unavailable"].includes(error.code)) throw error;
        return Array.from({ length: parent.drillsCount }, (_, i) => fallback(i));
      }
      return Array.from({ length: parent.drillsCount }, (_, i) => {
        const tagId = mapping.get(i);
        if (tagId === undefined || !tags.has(tagId) || tags.get(tagId) === null) return fallback(i);
        return { drillIndex: i, label: tags.get(tagId), tagId, tagName: tags.get(tagId), labelEvidence: "drill_tags" };
      });
    },

    // Everything the importer's mapper reads for one parent session, in the
    // shape of the e03 bundle, plus the drills' completeness and labels. The
    // session is confirmed first; every other read hangs off it.
    async fetchSessionBundle(options) {
      const { sessionId } = only(options, ["sessionId"]);
      const teamSession = await adapter.getSession({ sessionId });
      const id = canonicalId(teamSession.id);
      const { rows } = await adapter.listAthleteSessions({ sessionId: id });
      // With max_v from the details, the details and drills are read first; the rows follow from them.
      const full = bundleMaxSpeedFromDetails ? await adapter.getSessionDetails({ sessionId: id }) : null;
      const earlyDrills = bundleMaxSpeedFromDetails ? await adapter.getSessionDrills({ sessionId: id }) : null;
      const athleteSessions = earlyDrills?.complete ? await rowsWithDetailsMaxSpeed(id, rows) : [];
      // An incomplete drill set stops the check before anything of the session is recorded
      // (sourceImportCredentialResolver.js), so its rows, /more/ and tracks are not read.
      const rowsToRead = earlyDrills && !earlyDrills.complete ? [] : rows;
      const more = {};
      const tracks = {};
      for (const [i, listed] of rowsToRead.entries()) {
        let row = athleteSessions[i];
        if (!earlyDrills?.complete) {
          row = await adapter.getAthleteSession({ sessionId: id, athleteSessionId: canonicalId(listed.id) });
          athleteSessions.push(row);
        }
        more[canonicalId(row.id)] = await adapter.getAthleteSessionMore({ athleteSessionId: canonicalId(row.id) });
        const trackId = row.track === undefined || row.track === null ? null : canonicalId(row.track);
        if (trackId !== null && !tracks[trackId]) tracks[trackId] = await adapter.getTrack({ trackId });
      }
      const fullDetails = full ?? await adapter.getSessionDetails({ sessionId: id });
      const drillSet = earlyDrills ?? await adapter.getSessionDrills({ sessionId: id });
      const drills = Object.fromEntries(drillSet.drills.map((d) => [String(d.drillIndex), d.details]));
      const labels = bundleDrillLabels ? await adapter.getDrillLabels({ sessionId: id }) : null;
      const teamThresholds = await adapter.getTeamThresholds({ sessionId: id });
      return {
        teamSession, teamThresholds, athleteSessions, more, tracks,
        details: { full: fullDetails, drills },
        drillsStatus: { complete: drillSet.complete, drillsCount: drillSet.drillsCount, failed: drillSet.failed, ...(drillSet.complete ? { parameterEffect: drillSet.parameterEffect } : {}) },
        ...(bundleDrillLabels ? { drillLabels: labels } : {}),
      };
    },
  };
  // The details' max_values_speed of every athlete of one answer: only the shape the owner-run reads
  // saw (an object with the unit word "speed" and a finite number); anything else is no value, and
  // that athlete's row is then read on its own. Keys were checked canonical by the projection.
  function rememberMaxSpeeds(sessionId, level, players) {
    const byAthlete = new Map();
    for (const [athlete, values] of Object.entries(players)) {
      const v = isPlainObject(values) ? values[DETAILS_MAX_SPEED] : undefined;
      if (isPlainObject(v) && v.unit === DETAILS_MAX_SPEED_UNIT && typeof v.value === "number" && Number.isFinite(v.value)) byAthlete.set(athlete, v.value);
    }
    if (!detailsMaxSpeeds.has(sessionId)) detailsMaxSpeeds.set(sessionId, new Map());
    detailsMaxSpeeds.get(sessionId).set(level, byAthlete);
  }
  // A confirmed parent's rows from its own athlete list, each with max_v from the same athlete's
  // details entry at the row's level. The first covered row is read on its own and must equal its
  // list row with that max_v exactly (the canary); a row the details do not cover (no value, an invalid
  // row, or one of several rows of its athlete at that level) is read on its own.
  // If the canary differs, every row of the session is read on its own, as before this reduction.
  async function rowsWithDetailsMaxSpeed(sessionId, rows) {
    const parent = confirmed(sessionId);
    const epoch = epochOf(parent.id);
    const listed = listedAthleteRows.get(parent.id);
    const speeds = detailsMaxSpeeds.get(parent.id) ?? new Map();
    const readRow = (row) => adapter.getAthleteSession({ sessionId: parent.id, athleteSessionId: canonicalId(row.id) });
    const levelOf = (row) => (row.drill === null || row.drill === undefined ? "whole"
      : Number.isInteger(row.drill) && row.drill >= 0 && row.drill < parent.drillsCount ? `drill${row.drill}` : null);
    // The details hold one entry per athlete and level, so only a valid row that is its athlete's only
    // row at that level may take it (two tracks of one athlete, for example, are read on their own).
    // An athlete with any row of an unreadable level is read row by row as a whole.
    const rowsPerKey = new Map();
    const unreadableLevel = new Set();
    for (const row of rows) {
      const key = `${canonicalId(row.athlete)}|${levelOf(row)}`;
      rowsPerKey.set(key, (rowsPerKey.get(key) ?? 0) + 1);
      if (levelOf(row) === null) unreadableLevel.add(canonicalId(row.athlete));
    }
    const speedOf = (row) => {
      const level = levelOf(row);
      if (level === null || unreadableLevel.has(canonicalId(row.athlete)) || row.is_stats_valid !== true || rowsPerKey.get(`${canonicalId(row.athlete)}|${level}`) !== 1) return undefined;
      return speeds.get(level)?.get(canonicalId(row.athlete));
    };
    for (const row of rows) {
      if (!listed?.has(canonicalId(row.id))) throw new SourceAdapterError("athlete_row_not_listed", "That athlete row was not named by the confirmed session's own athlete list read by this adapter.");
      if (row.track !== undefined && row.track !== null && canonicalId(row.track) === null) throw unexpected("An athlete row of the source's list names its track in an unknown way.");
    }
    const out = [];
    let canaryHeld = false;
    for (const [i, row] of rows.entries()) {
      const speed = speedOf(row);
      if (speed === undefined) { out.push(await readRow(row)); continue; }
      const fromList = pick({ ...row, max_v: speed }, rowFields, pinnedRowNumbers);
      if (!canaryHeld) {
        const canary = await readRow(row);
        if (JSON.stringify(canary) !== JSON.stringify(fromList)) {
          // The proven equality does not hold for this session: every remaining row is read on its own.
          out.push(canary);
          for (const rest of rows.slice(i + 1)) out.push(await readRow(rest));
          return out;
        }
        canaryHeld = true;
        out.push(canary);
        continue;
      }
      refreshedDuring(parent.id, epoch);
      const trackId = row.track === undefined || row.track === null ? null : canonicalId(row.track);
      confirmedAthleteRows.set(canonicalId(row.id), { sessionId: parent.id, trackId });
      if (trackId !== null) { confirmedTracks.add(trackId); trackOwner.set(trackId, parent.id); }
      out.push(fromList);
    }
    return out;
  }
  return Object.freeze(adapter);
}
