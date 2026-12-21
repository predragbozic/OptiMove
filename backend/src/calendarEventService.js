// Central calendar (K2a-1a, K2a-1b) — the event commands: create, update,
// cancel; attach / detach planned sessions and activities, align the linked
// sessions' flags (K2a-1b); and the two reads of the events router (the
// types, one event).
// Plan: docs/ai/central-calendar-k2a-plan.md, sections 4 (who writes, the lock
// order, requestKey, the audit), 6 (the seeded types) and 10 (D18–D23).
//
// Every command is ONE transaction with this lock order (plan 4.3):
//   1. calendar.lock_event_writer(user, owner, basis)   the role rows FOR SHARE; 42501 → the 404 / 403
//   2. the event row FOR NO KEY UPDATE (every command but create) lock_timeout 15 s → 409 try_again
//   3. the requestKey replay — the hash covers the canonical body AND the
//      event (edit, cancel) or the owner (create), so a key reused on another
//      event or in another workspace is 409 request_key_reused, never another
//      resource's answer; the same key + the same body answers the current
//      view again; a refused request writes no row, so its key stays free
//   4. the checks and the writes; the link commands lock what they link
//      first, in one order: the plans FOR SHARE in ascending id (a Builder
//      save or delete of a plan locks its row FOR UPDATE, so the two
//      serialize), then the sessions FOR UPDATE in ascending id when their
//      flags are written (the Training Load quick toggles' row lock), or the
//      activity FOR SHARE; every command bumps the event's revision, so its
//      change row is required at COMMIT (events_need_change)
//   5. the request row (ids only — never a name or a note), then its change
//      row (the database refuses a COMMIT without the pair)
//   6. a bounded COMMIT (the roster commands' discipline): an answer within
//      15 s, else the request row is looked for on a new connection for 5 s
//      → the saved outcome with verifiedAfterCommitError, or 503
//      outcome_unknown — never "nothing was saved" after a sent COMMIT.
// Authorization is decided from the active workspace (eventWriteBasis) and
// re-checked by the database lock; a missing event and a foreign one are the
// identical 404 (ADR-006); a target, type or schedule id that is missing,
// foreign or archived is the identical 400. A reader who may not manage an
// event gets a REDUCED view: the targets inside their own scope only.
import crypto from "node:crypto";
import { pool } from "./db.js";
import { boundedText } from "./metricTextRules.js";
import { dateStr, isValidCalendarDate, normalizedSessionName, readScheduleTargetAthletes, timeStr } from "./calendarQuery.js";
import {
  calendarActivityScopeSql, calendarAthleteScopeSql, calendarScheduleCandidateSql, eventTargetsAthleteSql, loadWorkspaceTeams, targetsAthleteSql,
} from "./calendarAccess.js";
import {
  EventError, eventOwnerForWorkspace, eventOwnerId, eventOwnerOfRow, eventPlaceOf, eventShowsFieldSql, eventShowsPlaceSql, eventShowsTypeSql,
  eventTypesOwnerSql, eventWriteBasis, forbidden, notFound, resolveEventTargets,
} from "./calendarEventAccess.js";
import {
  canManageExternalScheduleInScope, canManagePlanTrainingLoadInScope, externalScheduleScopeForWorkspace, WEEKLY_PLAN_SESSION_FILTER_SQL,
} from "./trainingLoadAccess.js";
import { writePublishedSessionFlags } from "./plannedSessionFlags.js";
import { runCalendarCommand } from "./calendarCommandRunner.js";
import * as Q from "./calendarQuestions.js";
import { emitRealtimeEvent } from "./realtime.js";

export const EVENT_EXPECTS = Object.freeze(["rpe", "device_data", "test_result"]);
export const EVENT_TARGET_KINDS = Object.freeze(["athlete", "team", "club"]);
export const MAX_EVENT_TARGETS = 200;
// K2b-1b: an event's chosen details (v51's cap) and its values per command.
export const MAX_EVENT_FIELDS = 30;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const bad = (code, message) => new EventError(400, code, message);
const conflict = (code, message, details) => new EventError(409, code, message, details);
export const isUuid = (v) => typeof v === "string" && UUID_PATTERN.test(v);

// Test-only seams (the roster commands' pattern): default no-ops.
export const testHooks = {};

// ---------------------------------------------------------------------------
// Body validation (400s, before any database work). Each returns the
// canonical body — exactly what the request asks, in a fixed shape; its
// sha256, together with the event or the owner, is the request hash.
// ---------------------------------------------------------------------------
export function requestKeyOf(body) {
  if (!isUuid(body?.requestKey)) throw bad("invalid_request_key", "requestKey must be a UUID.");
  return body.requestKey.toLowerCase();
}

// A text field: trimmed, line breaks normalised; null for an empty value;
// undefined when absent.
export function textField(body, field, max, code, { multiline = false, required = false } = {}) {
  if (!(field in (body || {}))) {
    if (required) throw bad(code, `${field} is required.`);
    return undefined;
  }
  const raw = body[field];
  if (raw === null || raw === undefined) {
    if (required) throw bad(code, `${field} is required.`);
    return null;
  }
  if (typeof raw !== "string") throw bad(code, `${field} must be text.`);
  const value = raw.replace(/\r\n?/g, "\n").trim();
  if (!value) {
    if (required) throw bad(code, `${field} is required.`);
    return null;
  }
  const checked = multiline ? value.replace(/\n/g, " ") : value;
  if (!boundedText(checked, max) || (!multiline && /\n/.test(value))) throw bad(code, `${field} must be 1-${max} visible characters.`);
  return value;
}

function dateField(body, field, code, { required = false } = {}) {
  if (!(field in (body || {}))) {
    if (required) throw bad(code, `${field} is required.`);
    return undefined;
  }
  const raw = body[field];
  if (raw === null || raw === "") {
    if (required) throw bad(code, `${field} is required.`);
    return null;
  }
  if (!isValidCalendarDate(raw)) throw bad(code, `${field} must be a valid YYYY-MM-DD date (years 2000-2100).`);
  return raw;
}

function timeField(body, field) {
  if (!(field in (body || {}))) return undefined;
  const raw = body[field];
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string" || !TIME_PATTERN.test(raw)) throw bad("invalid_time", `${field} must be HH:MM.`);
  return raw;
}

function timezoneField(body, { required = false } = {}) {
  if (!("timezone" in (body || {}))) {
    if (required) throw bad("invalid_timezone", "timezone is required.");
    return undefined;
  }
  const raw = body.timezone;
  if (typeof raw !== "string" || !raw.trim() || raw.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(raw.trim())) {
    throw bad("invalid_timezone", "timezone must be an IANA time zone name.");
  }
  return raw.trim();
}

export function expectsField(body) {
  if (!("expects" in (body || {}))) return undefined;
  const raw = body.expects;
  if (raw === null) return null;
  if (!Array.isArray(raw) || raw.length > EVENT_EXPECTS.length) throw bad("invalid_expects", "expects must be a list of rpe, device_data, test_result.");
  const out = [];
  for (const v of raw) {
    if (!EVENT_EXPECTS.includes(v) || out.includes(v)) throw bad("invalid_expects", "expects must be a list of rpe, device_data, test_result, without duplicates.");
    out.push(v);
  }
  return EVENT_EXPECTS.filter((e) => out.includes(e));
}

function targetsField(body, { required = false } = {}) {
  if (!("targets" in (body || {}))) {
    if (required) throw bad("invalid_targets", "Choose at least one athlete, team or club.");
    return undefined;
  }
  const raw = body.targets;
  if (!Array.isArray(raw) || !raw.length) throw bad("invalid_targets", "Choose at least one athlete, team or club.");
  if (raw.length > MAX_EVENT_TARGETS) throw bad("invalid_targets", `At most ${MAX_EVENT_TARGETS} targets.`);
  const seen = new Set();
  const out = [];
  for (const t of raw) {
    if (!t || !EVENT_TARGET_KINDS.includes(t.kind) || !isUuid(t.id)) throw bad("invalid_targets", "Every target needs a kind (athlete, team, club) and a UUID id.");
    const key = `${t.kind}:${t.id.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: t.kind, id: t.id.toLowerCase() });
  }
  out.sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind.localeCompare(b.kind)));
  return out;
}

export function uuidField(body, field, code) {
  if (!(field in (body || {}))) return undefined;
  const raw = body[field];
  if (raw === null || raw === "") return null;
  if (!isUuid(raw)) throw bad(code, `${field} must be a UUID.`);
  return raw.toLowerCase();
}

// An ordered list of distinct detail ids (K2b-1b), at most 30; undefined when
// absent (on create: the type's default details).
function fieldIdsField(body) {
  if (!("fieldIds" in (body || {}))) return undefined;
  const raw = body.fieldIds;
  if (!Array.isArray(raw) || raw.length > MAX_EVENT_FIELDS) throw bad("invalid_fields", `fieldIds must be a list of at most ${MAX_EVENT_FIELDS} ids.`);
  const out = [];
  for (const value of raw) {
    if (!isUuid(value)) throw bad("invalid_fields", "fieldIds must hold UUIDs.");
    const id = value.toLowerCase();
    if (out.includes(id)) throw bad("invalid_fields", "fieldIds must not repeat an id.");
    out.push(id);
  }
  return out;
}

const BOTH_PLACES = "Choose a place from the club's list or type one, not both.";

export function revisionField(body) {
  const raw = body?.expectedRevision;
  if (!Number.isInteger(raw) || raw < 1) throw bad("invalid_revision", "expectedRevision must be a positive integer.");
  return raw;
}

// The service's mirror of the database's events_span_check and
// events_time_shape (migration v49): a user error is a 400 here, never the
// trigger's 500.
const MAX_EVENT_SPAN_DAYS = 366;
function checkDaysAndTimes({ day, endDay, startTime, endTime }) {
  if (endDay && endDay < day) throw bad("invalid_day", "endDay must not be before day.");
  if (endDay && endDay > addDay(day, MAX_EVENT_SPAN_DAYS)) throw bad("invalid_day", `An event spans at most ${MAX_EVENT_SPAN_DAYS} days.`);
  if (endTime && !startTime) throw bad("invalid_time", "An end time needs a start time.");
  const oneDay = !endDay || endDay === day;
  if (endTime && startTime && oneDay && endTime <= startTime) throw bad("invalid_time", "The end time must be after the start time.");
}

export function validateCreateBody(body) {
  const requestKey = requestKeyOf(body);
  const eventTypeId = uuidField(body, "eventTypeId", "invalid_type");
  if (!eventTypeId) throw bad("invalid_type", "eventTypeId is required.");
  const canonical = {
    operation: "create",
    eventTypeId,
    title: textField(body, "title", 120, "invalid_title", { required: true }),
    day: dateField(body, "day", "invalid_day", { required: true }),
    endDay: dateField(body, "endDay", "invalid_day") ?? null,
    startTime: timeField(body, "startTime") ?? null,
    endTime: timeField(body, "endTime") ?? null,
    timezone: timezoneField(body, { required: true }),
    location: textField(body, "location", 120, "invalid_location") ?? null,
    expects: expectsField(body) ?? null,
    notes: textField(body, "notes", 2000, "invalid_notes", { multiline: true }) ?? null,
    targets: targetsField(body, { required: true }),
    externalScheduleId: uuidField(body, "externalScheduleId", "invalid_schedule") ?? null,
    testScheduleId: uuidField(body, "testScheduleId", "invalid_schedule") ?? null,
  };
  // K2b-1b: a library place OR the one-off text; the chosen details (absent:
  // the type's default details). Added to the canonical body only when sent,
  // so the request hash of a body without them is the one K2a computed.
  const locationId = uuidField(body, "locationId", "invalid_location") ?? null;
  const fieldIds = fieldIdsField(body);
  if (locationId) canonical.locationId = locationId;
  if (fieldIds !== undefined) canonical.fieldIds = fieldIds;
  if (locationId && canonical.location) throw bad("invalid_location", BOTH_PLACES);
  // K2b-2a-1: the event's questions, only when sent (absent: the type's
  // defaults while the club's switch is on).
  const questions = Q.validateQuestionsField(body);
  if (questions !== undefined) canonical.questions = questions;
  // K2c-2-B (docs/ai/central-calendar-k2c-plan.md 2.3, 2.4): the planned
  // sessions linked in the same transaction, only when sent (absent: the hash
  // of every earlier body is unchanged).
  const sessions = createSessionsField(body);
  if (sessions !== undefined) canonical.sessions = sessions;
  checkDaysAndTimes(canonical);
  return { requestKey, canonical };
}

// `sessions` on create: { logicalSessionIds } with the attach's validator
// (sorted, deduplicated). A create never aligns (the manager's GO, 2.4 Q3):
// `alignSessions: true` and any `confirmDisableWithResults` are refused, so
// the canonical body is the ids alone.
export const CREATE_ALIGN_REFUSED = "Create the event first, then align its trainings.";
function createSessionsField(body) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, "sessions") || body.sessions === undefined) return undefined;
  const raw = body.sessions;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw bad("invalid_sessions", "sessions must be an object with logicalSessionIds.");
  const logicalSessionIds = uuidListField(raw, "logicalSessionIds", "invalid_sessions", { max: MAX_LINKED_SESSIONS });
  if (Object.prototype.hasOwnProperty.call(raw, "alignSessions") && raw.alignSessions !== undefined && raw.alignSessions !== false) {
    throw bad("invalid_align", CREATE_ALIGN_REFUSED);
  }
  if (Object.prototype.hasOwnProperty.call(raw, "confirmDisableWithResults") && raw.confirmDisableWithResults !== undefined) {
    throw bad("invalid_align", CREATE_ALIGN_REFUSED);
  }
  return { logicalSessionIds };
}

export function validateUpdateBody(body) {
  const requestKey = requestKeyOf(body);
  const expectedRevision = revisionField(body);
  const fields = {};
  const put = (name, value) => { if (value !== undefined) fields[name] = value; };
  put("eventTypeId", uuidField(body, "eventTypeId", "invalid_type"));
  if ("eventTypeId" in fields && fields.eventTypeId === null) throw bad("invalid_type", "eventTypeId cannot be empty.");
  put("title", textField(body, "title", 120, "invalid_title"));
  if ("title" in fields && fields.title === null) throw bad("invalid_title", "title cannot be empty.");
  put("day", dateField(body, "day", "invalid_day"));
  if ("day" in fields && fields.day === null) throw bad("invalid_day", "day cannot be empty.");
  put("endDay", dateField(body, "endDay", "invalid_day"));
  put("startTime", timeField(body, "startTime"));
  put("endTime", timeField(body, "endTime"));
  put("timezone", timezoneField(body));
  put("location", textField(body, "location", 120, "invalid_location"));
  put("expects", expectsField(body));
  if ("expects" in fields && fields.expects === null) throw bad("invalid_expects", "expects must be a list.");
  put("notes", textField(body, "notes", 2000, "invalid_notes", { multiline: true }));
  put("targets", targetsField(body));
  put("externalScheduleId", uuidField(body, "externalScheduleId", "invalid_schedule"));
  put("testScheduleId", uuidField(body, "testScheduleId", "invalid_schedule"));
  put("locationId", uuidField(body, "locationId", "invalid_location"));
  put("fieldIds", fieldIdsField(body));
  put("questions", Q.validateQuestionsField(body));
  if (fields.locationId && fields.location) throw bad("invalid_location", BOTH_PLACES);
  if (!Object.keys(fields).length) throw bad("nothing_to_change", "Send at least one field to change.");
  return { requestKey, canonical: { operation: "update", expectedRevision, fields } };
}

export function validateCancelBody(body) {
  const requestKey = requestKeyOf(body);
  const expectedRevision = revisionField(body);
  const reason = textField(body, "reason", 500, "invalid_reason", { multiline: true }) ?? null;
  return { requestKey, canonical: { operation: "cancel", expectedRevision, reason } };
}

// The request hash binds the canonical body to the resource: the event
// (edit, cancel) or the owner (create). A key reused on another event or in
// another workspace never replays the first answer.
function requestHash(canonical, { eventId, owner }) {
  return crypto.createHash("sha256")
    .update(JSON.stringify({ canonical, eventId: eventId ?? null, owner: owner ? `${owner.scope}:${eventOwnerId(owner)}` : null }))
    .digest("hex");
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------
const EVENT_VIEW_SQL = `
  select e.id, e.owner_scope, e.owner_user_id, e.owner_club_id, e.owner_team_id,
         -- The type's id, as its label: only on its own club's events (D41;
         -- an edit keeps the stored type, read by EVENT_ROW_FOR_WRITE_SQL).
         case when ${eventShowsTypeSql("e", "t", "et")} then e.event_type_id end as event_type_id,
         e.title, e.day, e.end_day, e.start_time, e.end_time, e.timezone, e.location, e.status,
         e.cancelled_at, e.cancel_reason, e.expects, e.notes, e.external_schedule_id, e.test_schedule_id, e.revision,
         e.created_at, e.updated_at,
         et.kind as event_kind,
            -- A club's type is shown only on its own club's events (a team moved to
            -- another club keeps its events and their type id; K2b-1a, security M1).
            case when ${eventShowsTypeSql("e", "t", "et")} then et.label end as event_type_label,
         -- K2b-1b: the library place, only of the event's club now (D41).
         pl.id as place_id, pl.name as place_name, pl.address as place_address, pl.note as place_note,
         e.place_snapshot, pl.legacy_place_snapshot, pl.latitude as place_latitude, pl.longitude as place_longitude, pl.timezone as place_timezone,
         t.club_id as owner_team_club_id, coalesce(t.is_active, true) as owner_team_active,
         coalesce(c.is_active, true) as owner_club_active, coalesce(tc.is_active, true) as owner_team_club_active,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'kind', tg.target_kind,
                   'id', coalesce(tg.target_athlete_id, tg.target_team_id, tg.target_club_id),
                   'name', case tg.target_kind
                             when 'athlete' then coalesce(a.display_name, a.full_name, nullif(concat_ws(' ', a.first_name, a.last_name), ''), a.athlete_id)
                             when 'team' then tm.name
                             else cl.name end)
                 order by tg.target_kind, coalesce(tm.name, cl.name, a.display_name, a.full_name), tg.id), '[]'::jsonb)
            from calendar.event_targets tg
            left join public.athletes a on a.id = tg.target_athlete_id
            left join public.teams tm on tm.id = tg.target_team_id
            left join public.clubs cl on cl.id = tg.target_club_id
           where tg.event_id = e.id) as targets,
         (select coalesce(array_agg(distinct l.plan_id), '{}') from calendar.event_session_links l
           where l.event_id = e.id and l.ended_at is null and l.plan_id is not null) as plan_ids,
         (select coalesce(array_agg(distinct training.resolve_canonical_activity_id(l.activity_id)), '{}') from calendar.event_activity_links l
           where l.event_id = e.id and l.ended_at is null) as activity_ids,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', l.id, 'planId', l.plan_id, 'day', l.day, 'amPm', l.am_pm, 'bta', l.bta, 'order', l.session_order,
                   'sessionNameAtLink', l.session_name_at_link, 'sessionId', s.session_id, 'sessionName', s.session_name,
                   'logicalSessionId', s.logical_session_id, 'athleteId', s.athlete_id, 'athleteName', s.athlete_name,
                   'rpeEnabled', s.rpe_enabled, 'trainingLoadEnabled', s.training_load_enabled)
                 order by l.day, l.am_pm nulls first, l.bta nulls first, l.session_order, l.id), '[]'::jsonb)
            from calendar.event_session_links l
            left join lateral (
              select ps.id as session_id, ps.name as session_name, ps.logical_session_id, ps.rpe_enabled, ps.training_load_enabled,
                     ath.id as athlete_id,
                     coalesce(ath.display_name, ath.full_name, nullif(concat_ws(' ', ath.first_name, ath.last_name), ''), ath.athlete_id) as athlete_name
                from plans.plans p
                join plans.plan_days pd on pd.plan_id = p.id
                join plans.plan_sessions ps on ps.plan_day_id = pd.id
                join public.athletes ath on ath.id = p.athlete_id
               where p.id = l.plan_id and ${WEEKLY_PLAN_SESSION_FILTER_SQL}
                 and pd.date = l.day and ps.am_pm is not distinct from l.am_pm and ps.bta is not distinct from l.bta
                 and ps.session_order = l.session_order
                 -- The link identity guard: only the session the link was made for; another session in the slot leaves it orphaned.
                 and ps.logical_session_id = l.logical_session_id_at_link
               order by ps.id
               limit 1
            ) s on true
           where l.event_id = e.id and l.ended_at is null) as session_links,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', l.id, 'activityId', ca.id, 'name', ca.name, 'day', ca.occurred_local_date, 'origin', ca.origin)
                 order by ca.occurred_local_date, l.id), '[]'::jsonb)
            from calendar.event_activity_links l
            join training.activities ca on ca.id = training.resolve_canonical_activity_id(l.activity_id)
           where l.event_id = e.id and l.ended_at is null) as activity_links
    from calendar.events e
    join calendar.event_types et on et.id = e.event_type_id
    left join public.teams t on t.id = e.owner_team_id
    left join calendar.locations pl on pl.id = e.location_id and ${eventShowsPlaceSql("e", "t", "pl")}
    left join public.clubs c on c.id = e.owner_club_id
    left join public.clubs tc on tc.id = t.club_id
   where e.id = $1`;

// The chosen details of one event with their values, in their order — only
// the event's club's now (D41; a private coach's event: the system set). For
// the event's managers only (T7). A hidden option (D30) is still named when
// a value chose it.
const EVENT_FIELDS_SQL = `
  select f.id, f.label, f.description, f.value_kind, f.unit, f.min_value, f.max_value, f.required,
         f.archived_at is not null as archived, s.position,
         v.option_id, v.number_value, v.scale_value, v.bool_value, v.text_value,
         (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label, 'hidden', o.archived_at is not null)
                   order by o.sort_order, o.created_at, o.id), '[]'::jsonb)
            from calendar.event_field_options o where o.field_id = f.id and (o.archived_at is null or o.id = v.option_id)) as options
    from calendar.event_selected_fields s
    join calendar.events e on e.id = s.event_id
    left join public.teams t on t.id = e.owner_team_id
    join calendar.event_fields f on f.id = s.field_id
    left join calendar.event_field_values v on v.event_id = s.event_id and v.field_id = s.field_id
   where s.event_id = $1 and ${eventShowsFieldSql("e", "t", "f")}
   order by s.position, f.id`;

const numberOrNull = (v) => (v === null || v === undefined ? null : Number(v));
function fieldValueOf(r) {
  switch (r.value_kind) {
    case "choice": return r.option_id ? String(r.option_id) : null;
    case "number": return numberOrNull(r.number_value);
    case "scale_1_5": return numberOrNull(r.scale_value);
    case "yes_no": return r.bool_value ?? null;
    default: return r.text_value ?? null;
  }
}
async function readEventFields(queryable, eventId) {
  const rows = (await queryable.query(EVENT_FIELDS_SQL, [eventId])).rows;
  return rows.map((r) => ({
    fieldId: String(r.id), label: r.label, description: r.description, valueKind: r.value_kind, unit: r.unit,
    minValue: numberOrNull(r.min_value), maxValue: numberOrNull(r.max_value), required: r.required, archived: r.archived,
    options: r.options || [], value: fieldValueOf(r),
  }));
}

// The manager's view: everything the event holds; a linked activity's name
// and origin only when the caller may read that activity
// (`readableActivityIds`).
function viewOf(row, readableActivityIds, fields = []) {
  return {
    id: row.id,
    ownerScope: row.owner_scope, ownerClubId: row.owner_club_id, ownerTeamId: row.owner_team_id, ownerUserId: row.owner_user_id,
    eventTypeId: row.event_type_id, eventKind: row.event_kind, eventTypeLabel: row.event_type_label,
    title: row.title, day: dateStr(row.day), endDay: dateStr(row.end_day),
    startTime: timeStr(row.start_time), endTime: timeStr(row.end_time), timezone: row.timezone, location: row.location,
    // K2b-1b: the place (D41) and the chosen details with their values (T7).
    locationId: row.place_id ? String(row.place_id) : null, place: eventPlaceOf(row), fields,
    status: row.status, cancelledAt: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null, cancelReason: row.cancel_reason,
    expects: row.expects || [], externalScheduleId: row.external_schedule_id, testScheduleId: row.test_schedule_id,
    revision: row.revision, createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
    targets: row.targets || [],
    links: { planIds: (row.plan_ids || []).map(String), activityIds: (row.activity_ids || []).map(String) },
    ...linkFacts(row, readableActivityIds),
    canManage: true,
    notes: row.notes,
  };
}

// The manager's view of the links (K2a-1b, plan 2.2 and 3.2): each live
// session link with the session now in its slot — `linked`, `renamed`
// (the session's name changed since the link) or `orphaned` (the plan was
// deleted or its slot holds no session any more: visible, never silent) —
// and whether its flags follow the event's `expects` (`aligned`); the live
// activity links — named (`visible: true`, the name and the origin) only
// when the activity is in the caller's calendar read scope, else
// `visible: false` with its ids and day alone, so its manager can still
// detach it without learning what it is (independent review of PR #313,
// LOW-3); `alignment.pending`, the panel's note until the coach aligns (D20,
// never an alarm).
function linkFacts(row, readableActivityIds = new Set()) {
  const expectsRpe = (row.expects || []).includes("rpe");
  const sessionLinks = (row.session_links || []).map((l) => {
    const state = !l.sessionId ? "orphaned"
      : normalizedSessionName(l.sessionName) !== normalizedSessionName(l.sessionNameAtLink) ? "renamed" : "linked";
    const aligned = !l.sessionId ? null
      : expectsRpe ? l.rpeEnabled === true && l.trainingLoadEnabled === true : l.rpeEnabled !== true;
    return {
      id: l.id, planId: l.planId, day: dateStr(l.day), amPm: l.amPm ?? null, bta: l.bta ?? null, order: l.order,
      state, sessionName: l.sessionName ?? null, sessionNameAtLink: l.sessionNameAtLink ?? null,
      logicalSessionId: l.logicalSessionId ?? null, athleteId: l.athleteId ?? null, athleteName: l.athleteName ?? null,
      asksRpe: l.sessionId ? l.rpeEnabled === true && l.trainingLoadEnabled === true : null, aligned,
    };
  });
  const activityLinks = (row.activity_links || []).map((l) => {
    const visible = readableActivityIds.has(String(l.activityId));
    return {
      id: l.id, activityId: l.activityId, day: dateStr(l.day), visible,
      name: visible ? l.name ?? null : null, origin: visible ? l.origin ?? null : null,
    };
  });
  return {
    sessionLinks, activityLinks,
    alignment: { pending: sessionLinks.filter((l) => l.aligned === false).length },
  };
}

// The reader's view (a coach who reads the event through the calendar's own
// scope but may not manage it): what the calendar card shows, with the
// targets INSIDE THE READER'S SCOPE only — the athletes the reader may see on
// the event's days (the calendar's one membership rule), and the team / club
// targets of the reader's own structural scope. Never the owner's ids, the
// referenced schedules, the links, the notes or a foreign athlete's name.
async function reducedViewOf(row, ctx, queryable) {
  const span = { from: dateStr(row.day), to: dateStr(row.end_day) || dateStr(row.day) };
  const days = [];
  for (let cursor = span.from; cursor <= span.to; cursor = addDay(cursor)) days.push(cursor);
  // The platform workspace does not reach this reader's view today (its platform admin manages every event,
  // eventWriteBasis), and the branch below keeps it so in code: since K2b-1d2 loadWorkspaceTeams names every club's
  // teams for the platform, so here the platform gets no team at all (K2b-1d3, LOW-1 of PR #605's review).
  const teams = ctx.workspace?.type === "platform" ? [] : await loadWorkspaceTeams(ctx);
  const teamIds = teams.map((t) => String(t.teamId));
  const scoped = await readScheduleTargetAthletes(ctx, "calendar.event_targets", {
    pairs: days.map((day) => ({ scheduleId: row.id, day })), filters: {}, teamIds, idColumn: "event_id", queryable,
  });
  const athletes = new Map();
  for (const list of scoped.values()) for (const a of list) athletes.set(String(a.athleteId), a.name);
  // readScheduleTargetAthletes expands team and club targets to their
  // members; the reduced view lists only the athletes who are targets
  // themselves, plus the structural team / club targets.
  // Roles V-3: a view workspace reads the club or team it names (ctx.view); its athlete targets are
  // listed only with athletes.view (P-1), otherwise they are counted (`hiddenAthleteTargets`).
  const readClub = ctx.view ? (ctx.view.type === "club" ? ctx.view.id : null) : (ctx.workspace.type === "club" ? String(ctx.workspace.scopeId) : null);
  const readTeamClub = ctx.view ? (ctx.view.type === "team" ? String(ctx.view.clubId || "") : null) : (ctx.workspace.type === "team" ? String(ctx.workspace.clubId || "") : null);
  const targets = [];
  let hiddenAthleteTargets = 0;
  for (const t of row.targets || []) {
    if (t.kind === "athlete" && athletes.has(String(t.id))) {
      if (ctx.athleteNames === false) hiddenAthleteTargets += 1;
      else targets.push({ kind: "athlete", id: t.id, name: athletes.get(String(t.id)) });
    }
    if (t.kind === "team" && teamIds.includes(String(t.id))) targets.push(t);
    if (t.kind === "club" && readClub !== null && readClub === String(t.id)) targets.push(t);
    if (t.kind === "club" && readTeamClub !== null && readTeamClub === String(t.id)) targets.push(t);
  }
  return {
    id: row.id, ownerScope: row.owner_scope,
    eventKind: row.event_kind, eventTypeLabel: row.event_type_label,
    title: row.title, day: span.from, endDay: dateStr(row.end_day),
    startTime: timeStr(row.start_time), endTime: timeStr(row.end_time), timezone: row.timezone, location: row.location,
    // K2b-1b: the place (D41); never the details (T7: managers only).
    place: eventPlaceOf(row),
    status: row.status, cancelledAt: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null,
    expects: row.expects || [], revision: row.revision,
    targets, canManage: false,
    ...(hiddenAthleteTargets > 0 ? { hiddenAthleteTargets } : {}),
  };
}
function addDay(iso, days = 1) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The linked activities the caller may read in the calendar (the activity
// read scope the attach checks too); one statement, none without a link.
async function readableActivityIdsOf(queryable, ctx, row) {
  const ids = (row.activity_links || []).map((l) => String(l.activityId));
  if (!ids.length) return new Set();
  const params = [ids];
  const scope = calendarActivityScopeSql(ctx, "a", params);
  const result = await queryable.query(`select a.id from training.activities a where a.id = any($1::uuid[]) and (${scope})`, params);
  return new Set(result.rows.map((r) => String(r.id)));
}
// v93: whether the event holds nothing, so its manager is offered Delete (the deletion log's insert guard decides
// again under the event's lock; this read only chooses the button). Ended links count too.
const EVENT_DELETABLE_SQL = `
  select e.external_schedule_id is null and e.test_schedule_id is null
     and not exists (select 1 from calendar.event_session_links l where l.event_id = e.id)
     and not exists (select 1 from calendar.event_activity_links l where l.event_id = e.id)
     and not exists (select 1 from calendar.event_questions q where q.event_id = e.id)
     and not exists (select 1 from calendar.question_assignment_skips k where k.event_id = e.id)
     and not exists (select 1 from calendar.event_field_values v where v.event_id = e.id) as deletable
    from calendar.events e where e.id = $1`;
// A database without v93 (a test world built without the calendar's question tables, which v93 reads) offers no
// Delete; once seen, the deletion log stays (v93 is forward-only once used).
let deletionInstalledCache = false;
async function deletionInstalled(queryable) {
  if (deletionInstalledCache) return true;
  const ok = (await queryable.query(`select to_regclass('calendar.event_deletion_log') is not null as ok`)).rows[0].ok;
  if (ok) deletionInstalledCache = true;
  return ok;
}
async function managerViewOf(queryable, ctx, row) {
  const view = viewOf(row, await readableActivityIdsOf(queryable, ctx, row), await readEventFields(queryable, row.id));
  view.deletable = (await deletionInstalled(queryable)) && (await queryable.query(EVENT_DELETABLE_SQL, [row.id])).rows[0]?.deletable === true;
  return view;
}

// Test-only seam (K2b-1d3): the reader's view of an event for a given context, whatever its manage right - no route
// reaches it for the platform workspace, so the suite pins the platform branch above through this.
export async function reducedEventViewForTests(ctx, eventId, queryable = pool) {
  const row = (await queryable.query(EVENT_VIEW_SQL, [eventId])).rows[0];
  return row ? reducedViewOf(row, ctx, queryable) : null;
}

async function readEventView(queryable, ctx, eventId) {
  const row = (await queryable.query(EVENT_VIEW_SQL, [eventId])).rows[0];
  if (!row) return null;
  if (eventWriteBasis(ctx, eventOwnerOfRow(row)) !== null) return managerViewOf(queryable, ctx, row);
  return reducedViewOf(row, ctx, queryable);
}

// The club of an ACTIVE team of an ACTIVE club, else null: a team workspace
// whose team or club is archived creates nothing and lists no types.
async function teamClubId(queryable, teamId) {
  const row = (await queryable.query(
    `select t.club_id, (coalesce(t.is_active, true) and coalesce(c.is_active, true)) as active
       from public.teams t join public.clubs c on c.id = t.club_id where t.id = $1`,
    [teamId],
  )).rows[0];
  return row && row.active ? String(row.club_id) : null;
}

function viewCatalogOwner(view) {
  if (view.type === "club") return { scope: "club", clubId: String(view.id), teamId: null, userId: null, teamClubId: null, teamActive: true };
  return { scope: "team", clubId: null, teamId: String(view.id), userId: null, teamClubId: null, teamActive: true };
}

// GET /types — the types the active workspace may use, non-archived. An
// archived team's workspace, or a team workspace of an archived club (nothing
// can be created there), gets the router's one 404, as every write there.
// The owner whose catalog the workspace's events use (K2b-1a: resolved once
// for GET /types and the form's lists that come with it).
export async function eventCatalogOwner(ctx) {
  if (ctx.type !== "coach") throw forbidden();
  // Roles V-3: a view workspace's read (GET /types only) reads the catalog of the club or team it names; never an
  // owner a write could use (eventOwnerForWorkspace answers none for it).
  const owner = ctx.view ? viewCatalogOwner(ctx.view) : eventOwnerForWorkspace(ctx);
  if (owner?.scope === "team") {
    owner.teamClubId = await teamClubId(pool, owner.teamId);
    if (!owner.teamClubId) throw notFound();
  }
  return owner;
}

export async function listEventTypes(ctx, resolvedOwner) {
  const owner = resolvedOwner === undefined ? await eventCatalogOwner(ctx) : resolvedOwner;
  const params = [];
  const ownerSql = eventTypesOwnerSql(owner, "t", params);
  const result = await pool.query(
    `select t.id, t.kind, t.key, t.label, t.default_expects, t.icon_key, t.color_key, t.sort_order, t.owner_scope,
            (select coalesce(array_agg(l.field_id order by l.position, l.field_id), '{}')
               from calendar.event_type_fields l
               join calendar.event_fields f on f.id = l.field_id and f.archived_at is null
              where l.event_type_id = t.id) as default_field_ids
       from calendar.event_types t
      where ${ownerSql} and t.archived_at is null
      order by t.sort_order, t.label, t.id`,
    params,
  );
  return result.rows.map((r) => ({
    id: r.id, kind: r.kind, key: r.key, label: r.label, defaultExpects: r.default_expects || [], iconKey: r.icon_key, sortOrder: r.sort_order, ownerScope: r.owner_scope,
    // K2b-1a (T2, additive): the type's colour and its live default details.
    colorKey: r.color_key, defaultFieldIds: (r.default_field_ids || []).map(String),
  }));
}

// GET /:id — a coach who may manage the event gets everything; a coach who
// reads it through the calendar's own scope (the structural relation or a
// target athlete in scope on some day of the event) gets the reduced view.
// The athlete workspace reads events only through GET /api/calendar (D21);
// everyone else gets the one 404.
export async function getEvent(ctx, eventId) {
  if (ctx.type !== "coach" || !isUuid(eventId)) throw notFound();
  const row = (await pool.query(EVENT_VIEW_SQL, [eventId.toLowerCase()])).rows[0];
  if (!row) throw notFound();
  if (eventWriteBasis(ctx, eventOwnerOfRow(row)) !== null) return managerViewOf(pool, ctx, row);
  const params = [eventId.toLowerCase()];
  const candidate = calendarScheduleCandidateSql(ctx, "e", "calendar.event_targets", params, "e.day", "coalesce(e.end_day, e.day)", "event_id");
  const readable = (await pool.query(`select 1 from calendar.events e where e.id = $1 and (${candidate})`, params)).rowCount > 0;
  if (!readable) throw notFound();
  return reducedViewOf(row, ctx, pool);
}

// ---------------------------------------------------------------------------
// The checks shared by create and update (inside the transaction)
// ---------------------------------------------------------------------------
async function resolveType(client, owner, eventTypeId) {
  const params = [eventTypeId];
  const ownerSql = eventTypesOwnerSql(owner, "t", params);
  const row = (await client.query(
    // FOR SHARE (K2b-1a): a type archived in Settings meanwhile is waited for
    // and then not available (the 400), never the trigger's refusal as a 500.
    `select t.id, t.kind, t.default_expects, to_jsonb(t) -> 'default_questions' as default_questions
       from calendar.event_types t where t.id = $1 and ${ownerSql} and t.archived_at is null for share of t`,
    params,
  )).rows[0];
  if (!row) throw bad("type_not_available", "This event type is not available in this workspace.");
  return row;
}

const scheduleNotAvailable = () => bad("schedule_not_available", "This schedule is not available in this workspace.");

// A referenced schedule belongs to the event's owner or to the owner team's
// club — whoever writes, the platform admin included (whose workspace rule
// below reaches every schedule): a club-owned event references the club's
// schedules, a team-owned event the team's or its club's, a private coach's
// event the coach's own.
function scheduleBelongsToOwner(owner, row) {
  if (owner.scope === "club") return row.owner_scope === "club" && String(row.owner_club_id) === owner.clubId;
  if (owner.scope === "team") {
    return (row.owner_scope === "team" && String(row.owner_team_id) === owner.teamId)
      || (row.owner_scope === "club" && owner.teamClubId !== null && String(row.owner_club_id) === owner.teamClubId);
  }
  return row.owner_scope === "user" && String(row.owner_user_id) === owner.userId;
}

// The referenced schedules (plan 1.1, option a): each must exist, belong to
// the event's owner (above) and be manageable in the ACTIVE workspace — both
// through the external schedules' own workspace-bound rule (the test
// schedule shares the owner columns, so the same predicate applies; the Tests
// module's account-wide canManageSchedule would let an admin of two clubs
// reach the other club's schedule from this workspace); a test schedule only
// on a `test` kind. Every refusal is the one answer, whatever the reason.
async function checkScheduleRefs(client, ctx, owner, { externalScheduleId, testScheduleId, kind }) {
  const scope = externalScheduleScopeForWorkspace(ctx.workspace, { user: { id: ctx.userId } });
  const usable = (row) => Boolean(row) && scope.type !== null && canManageExternalScheduleInScope(scope, row) && scheduleBelongsToOwner(owner, row);
  if (externalScheduleId) {
    const row = (await client.query(`select owner_scope, owner_user_id, owner_club_id, owner_team_id from training_load.external_schedules where id = $1`, [externalScheduleId])).rows[0];
    if (!usable(row)) throw scheduleNotAvailable();
  }
  if (testScheduleId) {
    if (kind !== "test") throw conflict("schedule_kind_mismatch", "A test schedule can be referenced only by an event of kind test.");
    const row = (await client.query(`select owner_scope, owner_user_id, owner_club_id, owner_team_id from tests.test_schedules where id = $1`, [testScheduleId])).rows[0];
    if (!usable(row)) throw scheduleNotAvailable();
  }
}

const SCHEDULE_UNIQUE_CONSTRAINTS = new Set(["events_one_planned_per_external_schedule", "events_one_planned_per_test_schedule"]);
const TIMEZONE_CONSTRAINT = "events_timezone_iana";
const SESSION_LINK_CONSTRAINT = "event_session_links_one_live_per_slot";
const ACTIVITY_LINK_CONSTRAINT = "event_activity_links_one_live_per_activity";
const REQUEST_KEY_CONSTRAINT = "event_requests_one_per_key";

// ---------------------------------------------------------------------------
// The command (calendarCommandRunner.js)
// ---------------------------------------------------------------------------
const EVENT_ROW_FOR_WRITE_SQL = `
  select e.*, t.club_id as owner_team_club_id, coalesce(t.is_active, true) as owner_team_active,
         coalesce(c.is_active, true) as owner_club_active, coalesce(tc.is_active, true) as owner_team_club_active, et.kind as event_kind
    from calendar.events e
    join calendar.event_types et on et.id = e.event_type_id
    left join public.teams t on t.id = e.owner_team_id
    left join public.clubs c on c.id = e.owner_club_id
    left join public.clubs tc on tc.id = t.club_id
   where e.id = $1`;

// The answer of a saved request, read again now: the stored result holds
// ids and the command's own counts only (never a name or a note), so a
// replay or a verification after an unconfirmed COMMIT re-reads the event
// as the caller may see it today and repeats the first answer's counts.
async function answerOf(queryable, ctx, stored, extra) {
  const view = await readEventView(queryable, ctx, stored.eventId);
  if (!view) throw notFound();
  return { status: stored.httpStatus || 200, body: { event: view, ...(stored.counts || {}), ...extra } };
}

// The event commands' use of the calendar's one runner
// (calendarCommandRunner.js, T3): who may write and the locks of plan 4.3
// (the writer lock, then the event row FOR UPDATE with the right decided
// again on the locked row), the replay bound to the event, the request and
// change rows, the constraint names this service maps.
async function runEventCommand(ctx, { requestKey, canonical, eventId }, apply) {
  if (ctx.type !== "coach") throw eventId ? notFound() : forbidden();
  const operation = canonical.operation;
  return runCalendarCommand({
    userId: ctx.userId, requestKey, operation, label: "calendar", subject: `${operation} on event ${eventId ?? "(new)"}`,
    requestsTable: "calendar.event_requests", requestKeyConstraint: REQUEST_KEY_CONSTRAINT,
    // v93: a deleted event's request keys stay spent (its create's above all).
    spentKeysTable: "calendar.event_deleted_request_keys",
    busyMessage: "The event is being changed. Try again.", hooks: testHooks,
    async prepare(client, { recovery = false } = {}) {
      let owner;
      let basis;
      let row = null;
      if (eventId) {
        row = (await client.query(EVENT_ROW_FOR_WRITE_SQL, [eventId])).rows[0];
        if (!row) throw notFound();
        owner = eventOwnerOfRow(row);
        basis = eventWriteBasis(ctx, owner);
        if (!basis) throw notFound();
      } else {
        owner = eventOwnerForWorkspace(ctx);
        if (!owner) {
          if (ctx.workspace?.type === "platform") throw new EventError(403, "workspace_required", "Open the club's workspace to create or change its events.");
          throw forbidden();
        }
        if (owner.scope === "team") {
          owner.teamClubId = await teamClubId(client, owner.teamId);
          if (!owner.teamClubId) throw notFound();
        }
        basis = eventWriteBasis(ctx, owner);
        if (!basis) throw forbidden();
      }
      const hash = requestHash(canonical, { eventId, owner });
      if (!recovery && testHooks.beforeLocks) await testHooks.beforeLocks({ client, operation });
      try {
        await client.query(`select calendar.lock_event_writer_checked($1, $2, $3, $4, $5, $6)`,
          [ctx.userId, owner.scope, eventOwnerId(owner), basis, ctx.workspace.type, ctx.workspace.scopeId]);
      } catch (error) {
        if (error?.code === "42501") throw eventId ? notFound() : forbidden();
        throw error;
      }
      if (eventId) {
        // FOR NO KEY UPDATE (review round 1, H1): every event command still
        // serializes on the row (NO KEY UPDATE conflicts with itself), while a
        // foreign key check from another transaction (FOR KEY SHARE — a
        // Tests materialization writing its skip row) is not blocked, so it
        // can never wait here while it holds the day key this command wants.
        // The key (id) of an event never changes and an event is never deleted.
        row = (await client.query(`${EVENT_ROW_FOR_WRITE_SQL} for no key update of e`, [eventId])).rows[0];
        if (!row) throw notFound();
        if (!recovery && testHooks.afterEventLock) await testHooks.afterEventLock({ client, operation, eventId });
        // The right is decided again on the locked row (an owner never changes,
        // but the team's or the club's activity may have), and the owner is
        // taken from it: lock_event_writer holds a team owner's team FOR SHARE,
        // so its club - whose catalog the command checks against (D41) - is
        // the one of this moment, even when the team moved since the first read.
        owner = eventOwnerOfRow(row);
        if (eventWriteBasis(ctx, owner) !== basis) throw notFound();
      } else if (owner.scope === "team") {
        // The same for a new team event: the team's club read again under the
        // writer lock's FOR SHARE on the team.
        owner.teamClubId = await teamClubId(client, owner.teamId);
        if (!owner.teamClubId) throw notFound();
        if (eventWriteBasis(ctx, owner) !== basis) throw forbidden();
      }
      return { hash, owner, basis, row };
    },
    sameRequest: (prior, prepared) => prior.request_hash === prepared.hash && (!eventId || String(prior.event_id) === String(eventId)),
    answer: (queryable, stored, extra) => answerOf(queryable, ctx, stored, extra),
    apply: ({ client, owner, basis, row, requestId }) => apply({ client, owner, basis, row, requestId }),
    async beforeRequestRow(client, out, prepared) {
      if (testHooks.beforeRequestRow) await testHooks.beforeRequestRow({ client, operation, requestKey, hash: prepared.hash, eventId: out.eventId, userId: ctx.userId });
    },
    async writeRecord({ client, requestId, out, prepared, hash }) {
      const stored = { httpStatus: out.httpStatus, eventId: out.eventId, ...(out.counts ? { counts: out.counts } : {}) };
      await client.query(
        `insert into calendar.event_requests (id, request_key, request_hash, operation, performed_by_user_id, event_id, result)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [requestId, requestKey, hash, operation, ctx.userId, out.eventId, JSON.stringify(stored)],
      );
      const revision = (await client.query(`select revision from calendar.events where id = $1`, [out.eventId])).rows[0].revision;
      await client.query(
        `insert into calendar.event_changes (event_id, kind, basis, performed_by_user_id, reason, details, request_id, revision)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [out.eventId, operation, prepared.basis, ctx.userId, out.reason ?? null, JSON.stringify(out.details || {}), requestId, revision],
      );
    },
    async beforeCommit(client, out) {
      if (testHooks.beforeCommit) await testHooks.beforeCommit({ client, operation, eventId: out.eventId });
    },
    respond: (out) => ({ status: out.httpStatus, body: out.body }),
    // K2b-2a-1: the realtime event of the in-app notifications, only after the
    // COMMIT (9.1.6).
    afterCommit(out) {
      const emit = testHooks.emitRealtime ?? emitRealtimeEvent;
      for (const userId of out.notifyUserIds || []) emit(userId, "notifications_changed", { type: "calendar_question" });
    },
    mapError(error) {
      if (error?.code === "23514" && error.constraint === "event_questions_switch") return Q.questionsOff();
      if (error?.code === "23514" && error.constraint === "events_rpe_question_link") return rpeFromQuestion();
      if (error?.code === "23505" && error.constraint === "event_questions_one_live_per_kind") return questionAlreadyAsked();
      // The time zone is checked by events_before_write alone (one scan of
      // pg_timezone_names per write, the invariant where it holds).
      if (error?.code === "23514" && error.constraint === TIMEZONE_CONSTRAINT) return bad("invalid_timezone", "timezone must be an IANA time zone name.");
      if (error?.code === "23505" && SCHEDULE_UNIQUE_CONSTRAINTS.has(error.constraint)) {
        return conflict("schedule_already_referenced", "Another planned event already refers to this schedule.");
      }
      // A slot or an activity linked by a concurrent command to another
      // event meanwhile (the pre-check under the plan locks saw it free).
      if (error?.code === "23505" && error.constraint === SESSION_LINK_CONSTRAINT) {
        return conflict("session_already_attached", "One of these sessions is already attached to another event.");
      }
      if (error?.code === "23505" && error.constraint === ACTIVITY_LINK_CONSTRAINT) {
        return conflict("activity_already_attached", "This activity is already attached to another event.");
      }
      if (error?.code === "23514" && VALUE_CONSTRAINTS.has(error.constraint)) return invalidValue(null);
      if (error?.code === "23514" && error.constraint === "events_location_usable") return bad("location_not_available", LOCATION_NOT_AVAILABLE);
      if (error?.code === "23514" && error.constraint === "event_selected_fields_max") return bad("invalid_fields", `fieldIds must be a list of at most ${MAX_EVENT_FIELDS} ids.`);
      return null;
    },
  });
}



// ---------------------------------------------------------------------------
// The commands
// ---------------------------------------------------------------------------
const scalarDetail = (v) => (v === undefined ? null : Array.isArray(v) ? v.map(String) : v);

export async function createEvent(ctx, body) {
  const { requestKey, canonical } = validateCreateBody(body);
  return runEventCommand(ctx, { requestKey, canonical, eventId: null }, async ({ client, owner }) => {
    const type = await resolveType(client, owner, canonical.eventTypeId);
    const expects = canonical.expects ?? (type.default_expects || []);
    await checkScheduleRefs(client, ctx, owner, { externalScheduleId: canonical.externalScheduleId, testScheduleId: canonical.testScheduleId, kind: type.kind });
    const targets = await resolveEventTargets(client, owner, canonical.targets, canonical.day);
    // K2b-1b: the place and the details, both of the owner's club (D24, D27).
    const club = ownerClubOf(owner);
    const locationId = canonical.locationId ?? null;
    if (locationId) await lockOwnPlace(client, club, locationId);
    const fieldIds = canonical.fieldIds ?? await typeDefaultFieldIds(client, type.id);
    if (canonical.fieldIds) await lockOwnLiveFields(client, club, canonical.fieldIds);
    // K2b-2a-1: the questions (sent, or the type's defaults while the switch
    // is on) and a Day off's effect — every lock before the first write.
    const ev = { title: canonical.title, day: canonical.day, endDay: canonical.endDay, startTime: canonical.startTime, endTime: canonical.endTime, timezone: canonical.timezone };
    const state = await lockQuestionState(client, { eventId: null, clubId: club });
    // K2c-2-B (2.3.3 step 6): the sessions, as the attach takes them - decided
    // on an unlocked read over the targets just resolved (no event row yet),
    // the plans FOR SHARE in ascending id, read and judged again under them.
    // Every check before the first write: a refusal leaves nothing.
    let linkSessions = null;
    if (canonical.sessions) {
      const ids = canonical.sessions.logicalSessionIds;
      const unlocked = await readLinkableSessions(client, ctx, null, ids, { targets });
      if (!allLinkable(owner, unlocked, ids)) throw sessionNotAvailable();
      // RPE-1 (plan 9.2, path 1): linked sessions are the event's RPE channel,
      // so a manual RPE schedule in the same body is refused (before any lock
      // of a plan, nothing written).
      if (canonical.externalScheduleId) throw rpeFromSessions();
      await lockPlansForShare(client, unlocked.map((x) => x.plan_id));
      linkSessions = await readLinkableSessions(client, ctx, null, ids, { targets });
      judgeSessionsForLink(owner, { day: canonical.day, end_day: canonical.endDay }, linkSessions, ids, null);
      if (testHooks.afterSessionLocks) await testHooks.afterSessionLocks({ client, operation: "create" });
    }
    let plan = null;
    let dayOffCandidates = [];
    if (!state.installed && canonical.questions) throw Q.questionsOff();
    if (state.installed) {
      if (canonical.questions && !state.enabled) throw Q.questionsOff();
      const explicit = canonical.questions !== undefined;
      const desired = explicit ? canonical.questions
        : (state.enabled ? Q.typeQuestions(type).map((kind) => ({ kind, window: { kind: "after_event" } })) : []);
      plan = await planQuestions(client, {
        state, ev, desired, explicit, moved: false, eventId: null,
        extIdNow: canonical.externalScheduleId, extIdSentInBody: Boolean(canonical.externalScheduleId),
        sessionsLinked: Boolean(linkSessions),
      });
      const dayOffSpan = type.kind === "day_off" ? { from: canonical.day, to: canonical.endDay || canonical.day } : null;
      dayOffCandidates = await lockDaysAndDayOff(client, { clubId: club, enabled: state.enabled, wellnessDays: plan.wellnessDays, dayOffSpan });
    }
    const qev = questionEventOf(owner, ev, targets);
    const externalScheduleId = plan ? await applyRpeBeforeEventWrite(client, ctx, plan, qev, canonical.externalScheduleId) : canonical.externalScheduleId;
    const inserted = await client.query(
      `insert into calendar.events (owner_scope, owner_user_id, owner_club_id, owner_team_id, event_type_id, title, day, end_day, start_time, end_time,
                                    timezone, location, expects, notes, external_schedule_id, test_schedule_id, created_by_user_id, location_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning id`,
      [owner.scope, owner.userId, owner.clubId, owner.teamId, type.id, canonical.title, canonical.day, canonical.endDay, canonical.startTime, canonical.endTime,
        canonical.timezone, canonical.location, expects, canonical.notes, externalScheduleId, canonical.testScheduleId, ctx.userId,
        locationId],
    );
    const eventId = inserted.rows[0].id;
    await insertTargets(client, eventId, targets);
    await writeEventFields(client, eventId, fieldIds);
    if (linkSessions) await insertSessionLinks(client, eventId, ctx.userId, linkSessions);
    const questions = plan ? await applyQuestionsAfterEventWrite(client, ctx, plan, qev, eventId, club) : null;
    const dayOffCancelled = await Q.cancelReachedByDayOff(client, eventId, dayOffCandidates);
    const view = await readEventView(client, ctx, eventId);
    const questionCounts = questions ? { questionsAsked: questions.asked, questionsSkipped: questions.skipped, dayOffCancelled } : null;
    const linkCounts = linkSessions ? { attached: linkSessions.length, alreadyAttached: 0, alignment: null } : null;
    const counts = questionCounts || linkCounts ? { ...(linkCounts || {}), ...(questionCounts || {}) } : null;
    return {
      eventId, httpStatus: 201, body: { event: view, ...(counts || {}) }, ...(counts ? { counts } : {}),
      notifyUserIds: questions?.notifyUserIds || [],
      details: {
        eventTypeId: type.id, kind: type.kind, day: canonical.day, endDay: canonical.endDay, startTime: canonical.startTime, endTime: canonical.endTime,
        timezone: canonical.timezone, expects, targetIds: targets.map((t) => t.id), targetKinds: targets.map((t) => t.kind),
        externalScheduleId, testScheduleId: canonical.testScheduleId,
        locationId, fieldIds, ...questionDetails(questions, dayOffCancelled),
        ...(linkSessions ? { sessions: linkSessions.length, planIds: [...new Set(linkSessions.map((x) => String(x.plan_id)))].sort() } : {}),
      },
    };
  });
}

// One multi-row INSERT for the targets (the pattern of PR #215: one
// statement per set, not one per row under the locks).
async function insertTargets(client, eventId, targets) {
  if (!targets.length) return;
  await client.query(
    `insert into calendar.event_targets (event_id, target_kind, target_athlete_id, target_team_id, target_club_id)
     select $1, t.kind, case when t.kind = 'athlete' then t.id end, case when t.kind = 'team' then t.id end, case when t.kind = 'club' then t.id end
       from unnest($2::text[], $3::uuid[]) as t(kind, id)`,
    [eventId, targets.map((t) => t.kind), targets.map((t) => t.id)],
  );
}

async function requireOpenAndCurrent(client, ctx, row, expectedRevision) {
  if (row.status === "cancelled") throw conflict("event_cancelled", "This event is cancelled and cannot be changed.", { current: await readEventView(client, ctx, row.id) });
  if (row.revision !== expectedRevision) throw conflict("event_changed", "This event was changed meanwhile. Reload it and try again.", { current: await readEventView(client, ctx, row.id) });
}

export async function updateEvent(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateUpdateBody(body);
  const f = canonical.fields;
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, owner, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    const next = {
      eventTypeId: f.eventTypeId ?? row.event_type_id,
      title: "title" in f ? f.title : row.title,
      day: "day" in f ? f.day : dateStr(row.day),
      endDay: "endDay" in f ? f.endDay : dateStr(row.end_day),
      startTime: "startTime" in f ? f.startTime : timeStr(row.start_time),
      endTime: "endTime" in f ? f.endTime : timeStr(row.end_time),
      timezone: "timezone" in f ? f.timezone : row.timezone,
      location: "location" in f ? f.location : row.location,
      notes: "notes" in f ? f.notes : row.notes,
      externalScheduleId: "externalScheduleId" in f ? f.externalScheduleId : row.external_schedule_id,
      testScheduleId: "testScheduleId" in f ? f.testScheduleId : row.test_schedule_id,
    };
    checkDaysAndTimes(next);
    // A change of the days never strands a link (K2a-1b): every live session
    // and activity link (the activity's canonical survivor, ADR-001, as the
    // read shows it) stays on one of the event's days, or nothing is written
    // and the coach detaches them first. Counted under the event's lock,
    // which every link command takes first.
    if (next.day !== dateStr(row.day) || String(next.endDay ?? "") !== String(dateStr(row.end_day) ?? "")) {
      const outside = (await client.query(
        `select (select count(*)::int from calendar.event_session_links l
                  where l.event_id = $1 and l.ended_at is null and (l.day < $2::date or l.day > $3::date))
              + (select count(*)::int from calendar.event_activity_links l
                   join training.activities a on a.id = training.resolve_canonical_activity_id(l.activity_id)
                  where l.event_id = $1 and l.ended_at is null
                    and (a.occurred_local_date < $2::date or a.occurred_local_date > $3::date)) as n`,
        [row.id, next.day, next.endDay || next.day],
      )).rows[0].n;
      if (outside > 0) {
        throw conflict("links_outside_event", "Some linked sessions or activities are outside the new days. Detach them first.", { count: outside });
      }
    }
    let kind = row.event_kind;
    let typeChanged = false;
    if (String(next.eventTypeId) !== String(row.event_type_id)) {
      const type = await resolveType(client, owner, next.eventTypeId);
      kind = type.kind;
      typeChanged = true;
    }
    const expects = "expects" in f ? f.expects : (row.expects || []);
    // Only a reference that is set or changed is validated (the database's
    // rule as well), plus the test schedule when the type changed (its kind
    // rule): the other reference, unchanged, may point at a schedule the
    // Tests module deleted since, and must never block this write.
    const extChanged = String(next.externalScheduleId ?? "") !== String(row.external_schedule_id ?? "");
    const testChanged = String(next.testScheduleId ?? "") !== String(row.test_schedule_id ?? "");
    if (extChanged || testChanged || (typeChanged && next.testScheduleId)) {
      await checkScheduleRefs(client, ctx, owner, {
        externalScheduleId: extChanged ? next.externalScheduleId : null,
        testScheduleId: testChanged || typeChanged ? next.testScheduleId : null,
        kind,
      });
    }
    // K2b-2a-1: the questions and a Day off's effect, every lock before the
    // first write (9.1.4). An event that moves (its days, times, zone or
    // targets) moves its live questions, or is refused once one is answered.
    const club0 = ownerClubOf(owner);
    const state = await lockQuestionState(client, { eventId: row.id, clubId: club0 });
    if (!state.installed && "questions" in f) throw Q.questionsOff();
    let qplan = null;
    let dayOffCandidates = [];
    const nowTargets = state.installed ? await currentTargets(client, row.id) : [];
    const targetKey = (list) => list.map((t) => `${t.kind}:${String(t.id).toLowerCase()}`).sort().join(",");
    const targetsMoved = "targets" in f && targetKey(f.targets.map((t) => ({ kind: t.kind, id: t.id }))) !== targetKey(nowTargets);
    const daysMoved = next.day !== dateStr(row.day) || String(next.endDay ?? "") !== String(dateStr(row.end_day) ?? "");
    const moved = daysMoved || targetsMoved || String(next.startTime ?? "") !== String(timeStr(row.start_time) ?? "")
      || String(next.endTime ?? "") !== String(timeStr(row.end_time) ?? "") || next.timezone !== row.timezone;
    // H2 (review round 1): while an RPE question is live, the event's RPE
    // schedule changes only through that question.
    const liveRpe = state.live.find((q) => q.kind === "rpe");
    if (liveRpe && "externalScheduleId" in f && String(f.externalScheduleId ?? "") !== String(liveRpe.external_schedule_id)) throw rpeFromQuestion();
    // RPE-1 (plan 9.2, path 2): an event with a live session link takes no new
    // manual RPE schedule (clearing it, or keeping the stored one, is allowed).
    // Read under the event row lock, which every writer of the links holds.
    if ("externalScheduleId" in f && f.externalScheduleId && extChanged && await Q.hasLiveSessionLinks(client, row.id)) throw rpeFromSessions();
    if (state.installed) {
      if ("questions" in f && !state.enabled) throw Q.questionsOff();
      qplan = await planQuestions(client, {
        state, ev: { ...next }, desired: "questions" in f ? f.questions : null, explicit: "questions" in f, moved, eventId: row.id,
        extIdNow: "externalScheduleId" in f ? null : row.external_schedule_id,
        extIdSentInBody: "externalScheduleId" in f && Boolean(f.externalScheduleId),
      });
      const dayOffSpan = kind === "day_off" && (daysMoved || targetsMoved || typeChanged) ? { from: next.day, to: next.endDay || next.day } : null;
      // Review round 1: a Day off that moves or stops being one also takes the
      // day keys of its old span, so a materialization of an old day waits
      // and sees the committed state.
      const oldDayOffSpan = row.event_kind === "day_off" && (daysMoved || targetsMoved || typeChanged)
        ? { from: dateStr(row.day), to: dateStr(row.end_day) || dateStr(row.day) } : null;
      dayOffCandidates = await lockDaysAndDayOff(client, { clubId: club0, enabled: state.enabled, wellnessDays: qplan.wellnessDays, dayOffSpan, oldDayOffSpan });
    }
    const before = await readEventView(client, ctx, row.id);
    // K2b-1b, finding 6 (option A) and T8: every edit by a manager of the
    // event's club now leaves nothing of another club on it — another club's
    // chosen details are detached and another club's place is cleared (a
    // team moved, D41). Audited by flags only, never by the other club's ids.
    const club = ownerClubOf(owner);
    const foreignFieldsDetached = (await client.query(
      `delete from calendar.event_selected_fields s
         using calendar.event_fields f, calendar.events e left join public.teams t on t.id = e.owner_team_id
        where s.event_id = $1 and f.id = s.field_id and e.id = s.event_id and (${eventShowsFieldSql("e", "t", "f")}) is not true`,
      [row.id],
    )).rowCount;
    const foreignPlaceCleared = Boolean(row.location_id) && before.locationId === null;
    // The place: a library place OR the one-off text; choosing one clears the
    // other unless the body sends both (refused by the validation).
    let locationId = foreignPlaceCleared ? null : (row.location_id ? String(row.location_id) : null);
    if ("locationId" in f) {
      locationId = f.locationId;
      if (f.locationId && !("location" in f)) next.location = null;
    }
    if ("location" in f && f.location && !("locationId" in f)) locationId = null;
    if (locationId && next.location) throw bad("invalid_location", BOTH_PLACES);
    if (locationId && locationId !== before.locationId) await lockOwnPlace(client, club, locationId);
    // The details: a NEW entry is a live detail of the club now; a kept one
    // may be archived (plan 2.6). Nothing else changes the list — a change of
    // the type included (18.7).
    if ("fieldIds" in f) {
      const kept = new Set(before.fields.map((x) => x.fieldId));
      await lockOwnLiveFields(client, club, f.fieldIds.filter((id) => !kept.has(id)));
      await writeEventFields(client, row.id, f.fieldIds);
    }
    let targets = null;
    if ("targets" in f) targets = await resolveEventTargets(client, owner, f.targets, next.day);
    else if (next.day !== dateStr(row.day)) {
      // The day moved: the existing targets are judged again on the new day.
      await resolveEventTargets(client, owner, before.targets.map((t) => ({ kind: t.kind, id: String(t.id) })), next.day);
    }
    const qev = qplan ? questionEventOf(owner, next, targets ?? nowTargets) : null;
    if (qplan) next.externalScheduleId = await applyRpeBeforeEventWrite(client, ctx, qplan, qev, next.externalScheduleId);
    await client.query(
      `update calendar.events
          set event_type_id = $2, title = $3, day = $4, end_day = $5, start_time = $6, end_time = $7, timezone = $8, location = $9,
              expects = $10, notes = $11, external_schedule_id = $12, test_schedule_id = $13, location_id = $14, revision = revision + 1
        where id = $1`,
      [row.id, next.eventTypeId, next.title, next.day, next.endDay, next.startTime, next.endTime, next.timezone, next.location,
        expects, next.notes, next.externalScheduleId, next.testScheduleId, locationId],
    );
    if (targets) {
      await client.query(`delete from calendar.event_targets where event_id = $1`, [row.id]);
      await insertTargets(client, row.id, targets);
    }
    const questions = qplan ? await applyQuestionsAfterEventWrite(client, ctx, qplan, qev, row.id, club0) : null;
    const dayOffCancelled = await Q.cancelReachedByDayOff(client, row.id, dayOffCandidates);
    const after = await readEventView(client, ctx, row.id);
    const details = {};
    for (const key of ["eventTypeId", "title", "day", "endDay", "startTime", "endTime", "timezone", "location", "locationId", "externalScheduleId", "testScheduleId"]) {
      if (String(before[key] ?? "") !== String(after[key] ?? "")) details[key] = [scalarDetail(before[key]), scalarDetail(after[key])];
    }
    const fieldIdsBefore = before.fields.map((x) => x.fieldId);
    const fieldIdsAfter = after.fields.map((x) => x.fieldId);
    if (JSON.stringify(fieldIdsBefore) !== JSON.stringify(fieldIdsAfter)) { details.fieldIdsBefore = fieldIdsBefore; details.fieldIdsAfter = fieldIdsAfter; }
    if (foreignFieldsDetached) details.foreignFieldsDetached = foreignFieldsDetached;
    if (foreignPlaceCleared) details.foreignPlaceCleared = true;
    if (JSON.stringify(before.expects) !== JSON.stringify(after.expects)) { details.expectsBefore = before.expects; details.expectsAfter = after.expects; }
    if ((before.notes ?? null) !== (after.notes ?? null)) details.notesChanged = true;
    if (targets) {
      details.targetsBefore = before.targets.map((t) => String(t.id));
      details.targetsAfter = after.targets.map((t) => String(t.id));
    }
    Object.assign(details, questionDetails(questions, dayOffCancelled));
    const counts = questions && (questions.asked.length || questions.ended.length || questions.skipped.length || dayOffCancelled)
      ? { questionsAsked: questions.asked, questionsEnded: questions.ended, questionsSkipped: questions.skipped, dayOffCancelled } : null;
    return {
      eventId: row.id, httpStatus: 200, body: { event: after, ...(counts || {}) }, ...(counts ? { counts } : {}), details,
      notifyUserIds: questions?.notifyUserIds || [],
    };
  });
}

// ---------------------------------------------------------------------------
// K2b-1b: places, details and values (plan section 18)
// ---------------------------------------------------------------------------
const FIELD_NOT_AVAILABLE = "One of these details is not available in this workspace.";
const invalidValue = (fieldId) => new EventError(400, "invalid_value", "This value is not valid for its detail.", fieldId ? { fieldId } : undefined);
// v51's guards behind the service's own checks (K2b-1b): reached only by a
// race the locks do not order, answered as the same refusals.
const VALUE_CONSTRAINTS = new Set(["event_field_values_kind", "event_field_values_bounds", "event_field_values_option"]);
const LOCATION_NOT_AVAILABLE = "This place is not available in this workspace.";

// The club whose catalog the owner's events use NOW: a club event's club, a
// team event's team's club; none for a private coach (the system details, no
// places, D33).
function ownerClubOf(owner) {
  if (owner.scope === "club") return owner.clubId;
  if (owner.scope === "team") return owner.teamClubId;
  return null;
}

// A live place of the club, FOR SHARE (an archive waits behind the write);
// a missing, foreign or archived place is the one 400.
async function lockOwnPlace(client, club, locationId) {
  const row = club ? (await client.query(
    `select id from calendar.locations where id = $1 and owner_club_id = $2 and archived_at is null for share`, [locationId, club],
  )).rows[0] : null;
  if (!row) throw bad("location_not_available", LOCATION_NOT_AVAILABLE);
}

// Live details of the club (the system set for a private coach), FOR SHARE in
// ascending id; a missing, foreign, system (on a club event) or archived id
// is the one 400.
async function lockOwnLiveFields(client, club, fieldIds) {
  if (!fieldIds.length) return;
  const sorted = [...fieldIds].sort();
  const rows = (await client.query(
    club
      ? `select f.id from calendar.event_fields f where f.id = any($1::uuid[]) and f.archived_at is null
           and f.owner_scope = 'club' and f.owner_club_id = $2 order by f.id for share`
      : `select f.id from calendar.event_fields f where f.id = any($1::uuid[]) and f.archived_at is null
           and f.owner_scope = 'system' order by f.id for share`,
    club ? [sorted, club] : [sorted],
  )).rows;
  if (rows.length !== sorted.length) throw bad("field_not_available", FIELD_NOT_AVAILABLE);
}

// A type's live default details, in their order (the type is the owner's,
// held FOR SHARE by resolveType, so its list does not change meanwhile). The
// details are held FOR SHARE in ascending id, as every detail lock: one
// archived meanwhile is waited for and left out (the archived test is checked
// again on the locked row), never a refusal of the selection's guard.
async function typeDefaultFieldIds(client, typeId) {
  const rows = (await client.query(
    `select l.field_id, l.position from calendar.event_type_fields l
       join calendar.event_fields f on f.id = l.field_id and f.archived_at is null
      where l.event_type_id = $1 order by f.id for share of f`,
    [typeId],
  )).rows;
  return rows.sort((x, y) => x.position - y.position || String(x.field_id).localeCompare(String(y.field_id))).map((r) => String(r.field_id));
}

// An event's list rewritten by difference (as a type's list in 1a): the
// entries left out removed (their values stay, v51), the kept ones moved,
// the new ones added. Three statements.
async function writeEventFields(client, eventId, fieldIds) {
  await client.query(`delete from calendar.event_selected_fields where event_id = $1 and not (field_id = any($2::uuid[]))`, [eventId, fieldIds]);
  await client.query(
    `update calendar.event_selected_fields s set position = f.ord - 1
       from unnest($2::uuid[]) with ordinality as f(id, ord)
      where s.event_id = $1 and s.field_id = f.id and s.position <> f.ord - 1`,
    [eventId, fieldIds],
  );
  await client.query(
    `insert into calendar.event_selected_fields (event_id, field_id, position)
     select $1, f.id, f.ord - 1 from unnest($2::uuid[]) with ordinality as f(id, ord)
      where not exists (select 1 from calendar.event_selected_fields x where x.event_id = $1 and x.field_id = f.id)`,
    [eventId, fieldIds],
  );
}

// POST /:id/fields — the coach's values of the event's details (D39: the
// event's managers only). One value per detail, by its kind; null clears
// (the row stays: a detail once answered stays answered, plan 2.3).
export function validateSetFieldsBody(body) {
  const requestKey = requestKeyOf(body);
  const expectedRevision = revisionField(body);
  const raw = body?.values;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_EVENT_FIELDS) {
    throw bad("invalid_values", `values must be a list of 1 to ${MAX_EVENT_FIELDS} { fieldId, value }.`);
  }
  const values = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || !isUuid(entry.fieldId)) throw bad("invalid_values", "Every value needs a fieldId (UUID).");
    const fieldId = entry.fieldId.toLowerCase();
    if (values.some((v) => v.fieldId === fieldId)) throw bad("invalid_values", "A detail is named twice.");
    const value = entry.value === undefined ? null : entry.value;
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) throw invalidValue(fieldId);
    values.push({ fieldId, value });
  }
  values.sort((a, b) => a.fieldId.localeCompare(b.fieldId));
  return { requestKey, canonical: { operation: "set_fields", expectedRevision, values } };
}

export async function setEventFields(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateSetFieldsBody(body);
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    const ids = canonical.values.map((v) => v.fieldId);
    // Chosen on the event AND of the event's club now (D41: another club's
    // detail on a moved team's event is refused, 18.1) — FOR SHARE in
    // ascending id, as a value's own guard takes it.
    const fields = (await client.query(
      `select f.id, f.value_kind, f.min_value, f.max_value
         from calendar.event_selected_fields s
         join calendar.events e on e.id = s.event_id
         left join public.teams t on t.id = e.owner_team_id
         join calendar.event_fields f on f.id = s.field_id
        where s.event_id = $1 and f.id = any($2::uuid[]) and ${eventShowsFieldSql("e", "t", "f")}
        order by f.id for share of f`,
      [row.id, ids],
    )).rows;
    if (fields.length !== ids.length) throw bad("field_not_available", FIELD_NOT_AVAILABLE);
    const fieldById = new Map(fields.map((r) => [String(r.id), r]));
    const current = new Map((await client.query(
      `select field_id, option_id, num_nonnulls(option_id, number_value, scale_value, bool_value, text_value) as filled
         from calendar.event_field_values where event_id = $1 and field_id = any($2::uuid[])`, [row.id, ids],
    )).rows.map((r) => [String(r.field_id), r]));
    const chosenOptions = canonical.values.filter((v) => fieldById.get(v.fieldId).value_kind === "choice" && v.value !== null);
    for (const v of chosenOptions) if (!isUuid(v.value)) throw invalidValue(v.fieldId);
    const liveOptions = new Map(chosenOptions.length ? (await client.query(
      `select id, field_id from calendar.event_field_options where id = any($1::uuid[]) and archived_at is null`,
      [chosenOptions.map((v) => v.value.toLowerCase())],
    )).rows.map((r) => [String(r.id), String(r.field_id)]) : []);
    const cleared = [];
    for (const v of canonical.values) {
      const field = fieldById.get(v.fieldId);
      const columns = { option_id: null, number_value: null, scale_value: null, bool_value: null, text_value: null };
      if (v.value === null) {
        if (current.get(v.fieldId)?.filled > 0) cleared.push(v.fieldId);
      } else if (field.value_kind === "choice") {
        const optionId = v.value.toLowerCase();
        // A hidden option kept as it is passes; a new choice is a live option of this detail (D30).
        const unchanged = current.get(v.fieldId)?.option_id && String(current.get(v.fieldId).option_id) === optionId;
        if (!unchanged && liveOptions.get(optionId) !== v.fieldId) throw invalidValue(v.fieldId);
        columns.option_id = optionId;
      } else if (field.value_kind === "number") {
        const n = v.value;
        const min = field.min_value === null ? null : Number(field.min_value);
        const max = field.max_value === null ? null : Number(field.max_value);
        if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) >= 1e9 || Math.round(n * 1000) / 1000 !== n
          || (min !== null && n < min) || (max !== null && n > max)) throw invalidValue(v.fieldId);
        columns.number_value = n;
      } else if (field.value_kind === "scale_1_5") {
        if (!Number.isInteger(v.value) || v.value < 1 || v.value > 5) throw invalidValue(v.fieldId);
        columns.scale_value = v.value;
      } else if (field.value_kind === "yes_no") {
        if (typeof v.value !== "boolean") throw invalidValue(v.fieldId);
        columns.bool_value = v.value;
      } else {
        const text = typeof v.value === "string" ? v.value.trim() : null;
        if (!text || /[\r\n]/.test(text) || !boundedText(text, 200)) throw invalidValue(v.fieldId);
        columns.text_value = text;
      }
      if (current.has(v.fieldId)) {
        await client.query(
          `update calendar.event_field_values
              set option_id = $3, number_value = $4, scale_value = $5, bool_value = $6, text_value = $7, updated_by_user_id = $8
            where event_id = $1 and field_id = $2`,
          [row.id, v.fieldId, columns.option_id, columns.number_value, columns.scale_value, columns.bool_value, columns.text_value, ctx.userId],
        );
      } else if (v.value !== null) {
        await client.query(
          `insert into calendar.event_field_values (event_id, field_id, option_id, number_value, scale_value, bool_value, text_value, updated_by_user_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [row.id, v.fieldId, columns.option_id, columns.number_value, columns.scale_value, columns.bool_value, columns.text_value, ctx.userId],
        );
      }
    }
    await bumpRevision(client, row.id);
    const view = await readEventView(client, ctx, row.id);
    // The change row names the details, never a value (plan 2.2).
    return { eventId: row.id, httpStatus: 200, body: { event: view }, details: { fieldIds: ids, cleared } };
  });
}

export async function cancelEvent(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateCancelBody(body);
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, owner, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    // K2b-2a-1 (plan 3.5): the live questions end with the event, their
    // schedules cancelled; the answers stay. Locked before the first write.
    const qstate = await lockQuestionState(client, { eventId: row.id, clubId: ownerClubOf(owner) });
    // Review round 1: a cancelled Day off also takes the day keys of its span.
    const cancelDays = qstate.live.filter((q) => q.kind === "wellness").map((q) => Q.dateOnly(q.window_date));
    if (row.event_kind === "day_off") cancelDays.push(...Q.daysBetween(dateStr(row.day), dateStr(row.end_day) || dateStr(row.day)));
    await Q.lockWellnessDays(client, ownerClubOf(owner), cancelDays);
    for (const q of qstate.live) await Q.endQuestion(client, q, ctx.userId, "event_cancelled");
    // A cancelled event is final and takes no link command, so its live
    // links end with it, in the same transaction (K2a-1b): the slots and the
    // activities are free for another event at once, and nothing stays
    // linked to an event no one can change.
    const sessionLinksEnded = (await client.query(
      `update calendar.event_session_links set ended_at = now(), ended_by_user_id = $2 where event_id = $1 and ended_at is null`,
      [row.id, ctx.userId],
    )).rowCount;
    const activityLinksEnded = (await client.query(
      `update calendar.event_activity_links set ended_at = now(), ended_by_user_id = $2 where event_id = $1 and ended_at is null`,
      [row.id, ctx.userId],
    )).rowCount;
    await client.query(
      `update calendar.events
          set status = 'cancelled', cancelled_at = now(), cancelled_by_user_id = $2, cancel_reason = $3, revision = revision + 1
        where id = $1`,
      [row.id, ctx.userId, canonical.reason],
    );
    const after = await readEventView(client, ctx, row.id);
    const counts = { linksEnded: { sessions: sessionLinksEnded, activities: activityLinksEnded } };
    return {
      eventId: row.id, httpStatus: 200, body: { event: after, ...counts }, counts, reason: canonical.reason,
      details: {
        status: ["planned", "cancelled"], sessionLinksEnded, activityLinksEnded,
        ...(qstate.live.length ? { questionsEnded: qstate.live.map((q) => String(q.id)).sort() } : {}),
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Delete (v93, docs/runbooks/calendar-event-delete-v93.md): an event that holds nothing is deleted for good, by
// whoever may cancel it (the same right, decided the same way: runEventCommand's writer lock and the event's lock).
// Nothing attached: no session or activity link (ended ones included), no question for athletes, no skipped
// assignment, no detail value, no referenced RPE or test schedule - the database decides it under the event's
// lock (calendar.delete_event and the deletion log's insert guard) and each class is its own stable 409. A missing
// event and one the caller may not delete are the one 404. The request record is the deletion-log row: a replay of
// the same key answers "deleted" again (authorized again on the owner the log kept), and after a COMMIT whose
// answer was lost the log is looked for by the key - never "not deleted" when the outcome is not known.
// ---------------------------------------------------------------------------
export function validateDeleteBody(body) {
  const requestKey = requestKeyOf(body);
  const expectedRevision = revisionField(body);
  return { requestKey, canonical: { operation: "delete", expectedRevision } };
}

const DELETE_LOG_OWNER_SQL = `
  select l.event_id, l.request_hash, l.owner_scope, l.owner_user_id, l.owner_club_id, l.owner_team_id,
         t.club_id as owner_team_club_id, coalesce(t.is_active, true) as owner_team_active,
         coalesce(c.is_active, true) as owner_club_active, coalesce(tc.is_active, true) as owner_team_club_active
    from calendar.event_deletion_log l
    left join public.teams t on t.id = l.owner_team_id
    left join public.clubs c on c.id = l.owner_club_id
    left join public.clubs tc on tc.id = t.club_id
   where l.performed_by_user_id = $1 and l.request_key = $2 and l.event_id = $3`;

// The refusals of the database, by the class of what is attached (no id, no count).
export const DELETE_ATTACHED_CODES = Object.freeze({
  event_delete_has_trainings: ["event_has_trainings", "This event has linked trainings, so it can't be deleted. Cancel it instead."],
  event_delete_has_activities: ["event_has_activities", "This event has linked activities, so it can't be deleted. Cancel it instead."],
  event_delete_has_questions: ["event_has_questions", "This event has questions for athletes, so it can't be deleted. Cancel it instead."],
  event_delete_has_assignments: ["event_has_assignments", "This event changed athletes' assignments, so it can't be deleted. Cancel it instead."],
  event_delete_has_details: ["event_has_details", "This event has entered details, so it can't be deleted. Cancel it instead."],
  event_delete_has_schedule: ["event_has_schedule", "This event refers to an RPE or test schedule, so it can't be deleted. Cancel it instead."],
});

export async function deleteEvent(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateDeleteBody(body);
  if (ctx.type !== "coach") throw notFound();
  const id = eventId.toLowerCase();
  // The owner a deletion of THIS key by THIS user kept (a replay, a second request racing the first): the event is
  // gone, so the right is decided again on the owner the log holds.
  const ownDeletionOwner = async (client) => {
    const log = (await client.query(DELETE_LOG_OWNER_SQL, [ctx.userId, requestKey, id])).rows[0];
    return log ? eventOwnerOfRow(log) : null;
  };
  return runCalendarCommand({
    userId: ctx.userId, requestKey, operation: "delete", label: "calendar", subject: `delete on event ${id}`,
    requestsTable: "calendar.event_deletion_log", requestKeyConstraint: "event_deletion_log_one_per_key",
    busyMessage: "The event is being changed. Try again.", hooks: testHooks,
    async prepare(client, { recovery = false } = {}) {
      let row = (await client.query(EVENT_ROW_FOR_WRITE_SQL, [id])).rows[0] || null;
      let owner = row ? eventOwnerOfRow(row) : await ownDeletionOwner(client);
      if (!owner) throw notFound();
      const basis = eventWriteBasis(ctx, owner);
      if (!basis) throw notFound();
      const hash = requestHash(canonical, { eventId: id, owner });
      if (!recovery && testHooks.beforeLocks) await testHooks.beforeLocks({ client, operation: "delete" });
      try {
        await client.query(`select calendar.lock_event_writer_checked($1, $2, $3, $4, $5, $6)`,
          [ctx.userId, owner.scope, eventOwnerId(owner), basis, ctx.workspace.type, ctx.workspace.scopeId]);
      } catch (error) {
        if (error?.code === "42501") throw notFound();
        throw error;
      }
      if (row) {
        // The lock of every event command (NO KEY UPDATE, runEventCommand): a Tests materialization's foreign key
        // check is not blocked by it, so it never waits here holding a day key this command takes next. The delete
        // itself (calendar.delete_event) takes FOR UPDATE after those keys.
        row = (await client.query(`${EVENT_ROW_FOR_WRITE_SQL} for no key update of e`, [id])).rows[0] || null;
        if (row) {
          if (!recovery && testHooks.afterEventLock) await testHooks.afterEventLock({ client, operation: "delete", eventId: id });
          owner = eventOwnerOfRow(row);
          if (eventWriteBasis(ctx, owner) !== basis) throw notFound();
        } else if (!(await ownDeletionOwner(client))) {
          // Deleted meanwhile by another request.
          throw notFound();
        }
      }
      return { hash, owner, basis, row };
    },
    sameRequest: (prior, prepared) => prior.request_hash === prepared.hash && String(prior.event_id) === id,
    answer: async (_queryable, stored, extra) => ({ status: stored.httpStatus || 200, body: { deleted: true, eventId: stored.eventId, ...extra } }),
    async apply({ client, owner, row }) {
      if (!row) throw notFound();
      if (row.revision !== canonical.expectedRevision) {
        throw conflict("event_changed", "This event was changed meanwhile. Reload it and try again.", { current: await readEventView(client, ctx, row.id) });
      }
      // A Day off's span: the day keys a cancel takes too (calendarQuestions.js), after the event's lock and before
      // its FOR UPDATE, so a materialization that read the Day off finishes first and its skip row refuses the delete.
      if (row.event_kind === "day_off") await Q.lockWellnessDays(client, ownerClubOf(owner), Q.daysBetween(dateStr(row.day), dateStr(row.end_day) || dateStr(row.day)));
      return { eventId: row.id, httpStatus: 200, body: { deleted: true, eventId: row.id } };
    },
    async beforeRequestRow(client, out, prepared) {
      if (testHooks.beforeRequestRow) await testHooks.beforeRequestRow({ client, operation: "delete", requestKey, hash: prepared.hash, eventId: out.eventId, userId: ctx.userId });
    },
    async writeRecord({ client, out, prepared, hash }) {
      await client.query(
        `select calendar.delete_event_checked($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [out.eventId, canonical.expectedRevision, ctx.userId, prepared.basis, requestKey, hash,
          JSON.stringify({ httpStatus: 200, eventId: out.eventId }), ctx.workspace.type, ctx.workspace.scopeId],
      );
    },
    async beforeCommit(client, out) {
      if (testHooks.beforeCommit) await testHooks.beforeCommit({ client, operation: "delete", eventId: out.eventId });
    },
    respond: (out) => ({ status: out.httpStatus, body: out.body }),
    mapError(error) {
      if (error?.code === "23514" && DELETE_ATTACHED_CODES[error.constraint]) {
        const [code, message] = DELETE_ATTACHED_CODES[error.constraint];
        return conflict(code, message);
      }
      if (error?.code === "23514" && error.constraint === "event_delete_revision") return conflict("event_changed", "This event was changed meanwhile. Reload it and try again.");
      if ((error?.code === "23514" && error.constraint === "event_delete_no_event") || error?.code === "42501") return notFound();
      return null;
    },
  });
}

// ---------------------------------------------------------------------------
// The link commands (K2a-1b; plan sections 2.1 (a), 2.2, 2.3 and 3.2)
// ---------------------------------------------------------------------------
export const MAX_LINKED_SESSIONS = 200;

export function uuidListField(body, field, code, { max }) {
  const raw = body?.[field];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > max) throw bad(code, `${field} must be a list of 1 to ${max} ids.`);
  const out = new Set();
  for (const value of raw) {
    if (!isUuid(value)) throw bad(code, `${field} must hold UUIDs.`);
    out.add(value.toLowerCase());
  }
  return [...out].sort();
}
export function booleanField(body, field, code) {
  if (!(field in (body || {})) || body[field] === undefined) return false;
  if (typeof body[field] !== "boolean") throw bad(code, `${field} must be true or false.`);
  return body[field];
}

export function validateAttachSessionsBody(body) {
  return {
    requestKey: requestKeyOf(body),
    canonical: {
      operation: "attach_sessions", expectedRevision: revisionField(body),
      logicalSessionIds: uuidListField(body, "logicalSessionIds", "invalid_sessions", { max: MAX_LINKED_SESSIONS }),
      alignSessions: booleanField(body, "alignSessions", "invalid_align"),
      confirmDisableWithResults: booleanField(body, "confirmDisableWithResults", "invalid_confirm"),
    },
  };
}
export function validateDetachSessionsBody(body) {
  return {
    requestKey: requestKeyOf(body),
    canonical: {
      operation: "detach_sessions", expectedRevision: revisionField(body),
      linkIds: uuidListField(body, "linkIds", "invalid_links", { max: MAX_LINKED_SESSIONS }),
    },
  };
}
// The standalone alignment is audited with its own kind, `align_sessions`
// (K2b-1a, T1: v51 adds it to v49's two CHECKs; the details say `align`).
export function validateAlignSessionsBody(body) {
  return {
    requestKey: requestKeyOf(body),
    canonical: {
      operation: "align_sessions", expectedRevision: revisionField(body),
      confirmDisableWithResults: booleanField(body, "confirmDisableWithResults", "invalid_confirm"),
    },
  };
}
export function validateActivityLinkBody(body, operation) {
  const activityId = uuidField(body, "activityId", "invalid_activity");
  if (!activityId) throw bad("invalid_activity", "activityId is required.");
  return { requestKey: requestKeyOf(body), canonical: { operation, expectedRevision: revisionField(body), activityId } };
}

const sessionNotAvailable = () => bad("session_not_available", "One of these sessions is not available in this workspace.");
const activityNotAvailable = () => bad("activity_not_available", "This activity is not available in this workspace.");
const linkNotAvailable = () => bad("link_not_available", "One of these links is not a live link of this event.");

// The athlete `athleteExpr` is a target of the event `eventParam` ON THE DAY
// `dayExpr`: directly, or a member of a target team or club that day — the
// calendar's one membership rule (readScheduleTargetAthletes).
// A plan or an activity may be linked only inside the event owner's own tree
// (security review of K2a-1b): the owner itself, a team event's club, or a
// club event's teams — the owners whose managers can always see the event
// and detach the link again. A private coach's plan of a club athlete, a
// sibling team's or another club's, a system or unresolved one never folds
// under the event, whoever asks (a platform administrator included); it is
// answered like an id the caller cannot see. `holder` carries the stored
// owner columns and, for a team owner, `owner_team_club_id`.
function withinEventOwner(owner, holder) {
  const scope = holder?.owner_scope;
  const same = (a, b) => a != null && b != null && String(a) === String(b);
  if (owner.scope === "user") return scope === "user" && same(holder.owner_user_id, owner.userId);
  if (owner.scope === "team") {
    return (scope === "team" && same(holder.owner_team_id, owner.teamId))
      || (scope === "club" && same(holder.owner_club_id, owner.teamClubId));
  }
  if (owner.scope === "club") {
    return (scope === "club" && same(holder.owner_club_id, owner.clubId))
      || (scope === "team" && same(holder.owner_team_club_id, owner.clubId));
  }
  return false;
}

// The plans FOR SHARE in ascending id: a Builder save, delete or batch sync
// of one of them takes its row FOR UPDATE first, so the two serialize and
// the sessions are resolved again after the lock (whatever the Builder did
// meanwhile is what the link sees).
async function lockPlansForShare(client, planIds) {
  const ids = [...new Set(planIds.filter(Boolean).map(String))].sort();
  if (ids.length) await client.query(`select id from plans.plans where id = any($1::uuid[]) order by id for share`, [ids]);
}

// The published sessions named by logical session id, with what the attach
// and the alignment decide on: the viewer's calendar scope on the session's
// day, the event's targets on that day, the plan's stored owner, the flags,
// the workspace switch, and the event a live link of the slot already names.
// `lockSessions` takes the rows FOR UPDATE in ascending id (the alignment's
// write).
// `targets` (a create, K2c-2-B): the resolved targets `[{ kind, id }]` judge
// "targeted" instead of a stored event (`eventId` is then null).
async function readLinkableSessions(client, ctx, eventId, logicalSessionIds, { lockSessions = false, targets = null } = {}) {
  const params = [logicalSessionIds, targets ? targets.map((t) => t.kind) : eventId];
  const scope = calendarAthleteScopeSql(ctx, "ath", params, "pd.date");
  let targeted;
  if (targets) {
    const of = (kind) => targets.map((t) => (t.kind === kind ? String(t.id) : null));
    params.push(of("athlete"), of("team"), of("club"));
    const n = params.length;
    targeted = targetsAthleteSql(
      `unnest($2::text[], $${n - 2}::uuid[], $${n - 1}::uuid[], $${n}::uuid[]) as tg(target_kind, target_athlete_id, target_team_id, target_club_id) where true`,
      "ath.id", "pd.date",
    );
  } else {
    targeted = eventTargetsAthleteSql("$2::uuid", "ath.id", "pd.date");
  }
  const result = await client.query(
    `select ps.logical_session_id, ps.id as session_id, ps.name as session_name, ps.am_pm, ps.bta, ps.session_order,
            ps.rpe_enabled, ps.training_load_enabled, pd.date as day, p.id as plan_id, p.athlete_id,
            pwo.owner_scope, pwo.owner_user_id, pwo.owner_club_id, pwo.owner_team_id, ot.club_id as owner_team_club_id,
            (${scope}) as in_scope, (${targeted}) as targeted,
            training_load.planned_rpe_actionable(p.id, pd.date, true, true, ps.rpe_explicit) as switch_on,
            sl.event_id as linked_event_id, sl.id as slot_link_id,
            (sl.id is not null and sl.logical_session_id_at_link is distinct from ps.logical_session_id) as slot_link_orphaned
       from plans.plan_sessions ps
       join plans.plan_days pd on pd.id = ps.plan_day_id
       join plans.plans p on p.id = pd.plan_id
       join public.athletes ath on ath.id = p.athlete_id
       -- The live link of the session's slot (at most one, event_session_links_one_live_per_slot). Its
       -- logical_session_id_at_link tells whether it is this session's link or an orphan of a session that
       -- was removed or moved (the link identity guard).
       left join lateral (
         select l.id, l.event_id, l.logical_session_id_at_link from calendar.event_session_links l
          where l.plan_id = p.id and l.day = pd.date and l.am_pm is not distinct from ps.am_pm
            and l.bta is not distinct from ps.bta and l.session_order = ps.session_order and l.ended_at is null
       ) sl on true
       left join training_load.plan_workspace_ownership pwo on pwo.plan_id = p.id
       left join public.teams ot on ot.id = pwo.owner_team_id
      where ps.logical_session_id = any($1::uuid[]) and ${WEEKLY_PLAN_SESSION_FILTER_SQL}
      order by ps.id${lockSessions ? " for update of ps" : ""}`,
    params,
  );
  return result.rows;
}

// Every named id is one published session the caller's scope sees on its
// day, of a plan inside the event owner's tree; a missing, foreign,
// out-of-scope, unpublished or other-owner id is the one answer.
function allLinkable(owner, sessions, logicalSessionIds) {
  const found = new Set(sessions.filter((x) => x.in_scope === true && withinEventOwner(owner, x)).map((x) => String(x.logical_session_id)));
  return sessions.length === logicalSessionIds.length && logicalSessionIds.every((id) => found.has(id));
}

// The checks of a link under the plan locks, in one order for the attach and
// a create (K2c-2-B): available, on the event's days, every athlete a target
// that day, no live link of the slot to another event (`eventId` null: a new
// event, so any live link is another event's).
function judgeSessionsForLink(owner, days, sessions, logicalSessionIds, eventId) {
  if (!allLinkable(owner, sessions, logicalSessionIds)) throw sessionNotAvailable();
  if (sessions.some((x) => !inEventDays(days, dateStr(x.day)))) {
    throw conflict("session_outside_event", "A session must be on one of the event's days.");
  }
  const notTargeted = sessions.filter((x) => x.targeted !== true).length;
  if (notTargeted) throw conflict("athlete_not_targeted", "An athlete of these sessions is not a target of this event on that day.", { count: notTargeted });
  if (sessions.some((x) => x.linked_event_id && (!eventId || String(x.linked_event_id) !== String(eventId)))) {
    throw conflict("session_already_attached", "One of these sessions is already attached to another event.");
  }
}

// One multi-row INSERT of the slot-key links (K2a-1b; the attach and a create).
async function insertSessionLinks(client, eventId, userId, fresh) {
  await client.query(
    `insert into calendar.event_session_links (event_id, plan_id, day, am_pm, bta, session_order, logical_session_id_at_link, session_name_at_link, linked_by_user_id)
     select $1, x.plan_id, x.day, x.am_pm, x.bta, x.session_order, x.logical_session_id, x.session_name, $2
       from unnest($3::uuid[], $4::date[], $5::text[], $6::text[], $7::int[], $8::uuid[], $9::text[])
            as x(plan_id, day, am_pm, bta, session_order, logical_session_id, session_name)`,
    [eventId, userId, fresh.map((x) => x.plan_id), fresh.map((x) => dateStr(x.day)), fresh.map((x) => x.am_pm),
      fresh.map((x) => x.bta), fresh.map((x) => Number(x.session_order) || 0), fresh.map((x) => x.logical_session_id),
      fresh.map((x) => linkName(x.session_name))],
  );
}

async function bumpRevision(client, eventId) {
  await client.query(`update calendar.events set revision = revision + 1 where id = $1`, [eventId]);
}

function inEventDays(row, day) {
  return day >= dateStr(row.day) && day <= (dateStr(row.end_day) || dateStr(row.day));
}

// D20, option A: the linked sessions' flags follow the event's `expects` —
// an event expecting RPE turns Training Load tracking and RPE on, one that
// does not turns RPE off (tracking left as it is); written through the one
// write path of the Training Load quick toggles (plannedSessionFlags.js),
// only on plans the active workspace MANAGES (the stored
// plan_workspace_ownership, canManagePlanTrainingLoadInScope — a plan the
// scope only reads is `notAllowed` and its gap stays). Turning RPE off on a
// session that already has results needs `confirmDisableWithResults` (the
// quick toggles' gate): without it nothing is written and the answer is 409
// has_existing_results. The workspace planned-RPE switch is never touched;
// a session whose switch is off is counted `switchOff` (it asks once the
// switch is on). The sessions arrive locked FOR UPDATE. Every session of one
// command gets the same flags (RPE on: tracking and RPE; RPE off: RPE alone,
// tracking left as each row has it, its edit-draft copy included), so one
// call of the shared function writes them all: the statements do not grow
// with the number of sessions.
async function alignLinkedSessions(client, ctx, eventRow, sessions, confirmDisableWithResults) {
  const expectsRpe = (eventRow.expects || []).includes("rpe");
  const scope = externalScheduleScopeForWorkspace(ctx.workspace, { user: { id: ctx.userId } });
  const outcome = { direction: expectsRpe ? "rpe_on" : "rpe_off", changed: 0, unchanged: 0, notAllowed: 0, switchOff: 0 };
  const want = expectsRpe ? { trainingLoadEnabled: true, rpeEnabled: true } : { rpeEnabled: false };
  const toWrite = [];
  for (const session of sessions) {
    // `switchOff` counts the sessions that follow the event after this
    // command (already aligned or written now) whose workspace switch is off.
    const switchOff = expectsRpe && !session.switch_on;
    const follows = expectsRpe ? session.training_load_enabled === true && session.rpe_enabled === true : session.rpe_enabled !== true;
    if (follows) {
      outcome.unchanged += 1;
      if (switchOff) outcome.switchOff += 1;
      continue;
    }
    const ownership = { owner_scope: session.owner_scope, owner_user_id: session.owner_user_id, owner_club_id: session.owner_club_id, owner_team_id: session.owner_team_id };
    if (scope.type === null || !canManagePlanTrainingLoadInScope(scope, ownership)) {
      outcome.notAllowed += 1;
      continue;
    }
    toWrite.push(session);
    if (switchOff) outcome.switchOff += 1;
  }
  if (!expectsRpe && !confirmDisableWithResults && toWrite.length) {
    const counted = await client.query(
      `select count(*)::int as n from training_load.session_feedback where logical_session_id = any($1::uuid[])`,
      [toWrite.map((session) => session.logical_session_id)],
    );
    if (counted.rows[0].n > 0) {
      throw conflict("has_existing_results", "Some of these sessions already have RPE results. Confirm to stop asking for RPE.", { resultCount: counted.rows[0].n });
    }
  }
  if (toWrite.length) {
    await writePublishedSessionFlags(client, {
      sessions: toWrite.map((session) => ({ sessionId: session.session_id, planId: session.plan_id, logicalSessionId: session.logical_session_id })),
      ...want,
    });
  }
  outcome.changed = toWrite.length;
  return outcome;
}

// POST /:id/sessions — attach planned sessions (a planned card's
// `links.logicalSessionIds`): one slot-key link per session (plan section
// 2.2), the session's athlete a target of the event on that day, the session
// on one of the event's days, inside the caller's calendar scope and of a
// plan inside the event owner's tree (withinEventOwner); a slot already
// linked to this event for this same session is kept (idempotent), a slot
// that holds this event's link of another session (an orphan: the linked one
// was removed or moved, the link identity guard) is re-linked to the session
// named, and a slot linked to another event is a 409. `alignSessions: true`
// aligns the named sessions' flags (D20).
export async function attachSessions(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateAttachSessionsBody(body);
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, owner, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    // K2b-2a-1 (plan 2.1): linked sessions take over the event's RPE while
    // nobody answered its own RPE question; once somebody did, no link.
    const qstate = await lockQuestionState(client, { eventId: row.id, clubId: ownerClubOf(owner) });
    const liveRpe = qstate.live.find((q) => q.kind === "rpe") || null;
    if (liveRpe && (await Q.answeredCount(client, liveRpe)) > 0) {
      throw conflict("rpe_already_answered", "Athletes have already answered this event's RPE. Remove the session link or keep the event's own RPE.");
    }
    // RPE-1 (plan 9.2, path 3): a manual RPE schedule (not a live question's)
    // is the event's RPE channel; sessions are not linked over it. Decided
    // before the session read and the plans' locks.
    if (row.external_schedule_id && !(liveRpe && String(liveRpe.external_schedule_id) === String(row.external_schedule_id))) throw rpeAlreadyLinked();
    // Decided first on an unlocked read, so a refused id never takes (or
    // waits on) a lock of a plan the caller may not link; then the plans of
    // the linkable sessions FOR SHARE in ascending id, and the sessions read
    // and judged again under those locks (what the Builder did meanwhile is
    // what the link sees).
    const unlocked = await readLinkableSessions(client, ctx, row.id, canonical.logicalSessionIds);
    if (!allLinkable(owner, unlocked, canonical.logicalSessionIds)) throw sessionNotAvailable();
    await lockPlansForShare(client, unlocked.map((x) => x.plan_id));
    const sessions = await readLinkableSessions(client, ctx, row.id, canonical.logicalSessionIds, { lockSessions: canonical.alignSessions });
    judgeSessionsForLink(owner, row, sessions, canonical.logicalSessionIds, row.id);
    // The link identity guard: a slot that still holds THIS event's link of a
    // session removed or moved since (an orphan) is re-linked to the session
    // now named: the orphan is ended by this coach in the same command, then the
    // new link is written. A live link of this very session stays (idempotent).
    const orphans = sessions.filter((x) => x.linked_event_id && x.slot_link_orphaned);
    if (orphans.length) {
      await client.query(
        // event_id repeats the judge's rule here: only THIS event's link is ever ended.
        `update calendar.event_session_links set ended_at = now(), ended_by_user_id = $2
          where id = any($1::uuid[]) and event_id = $3 and ended_at is null`,
        [[...new Set(orphans.map((x) => String(x.slot_link_id)))].sort(), ctx.userId, row.id],
      );
    }
    const fresh = sessions.filter((x) => !x.linked_event_id || x.slot_link_orphaned);
    if (fresh.length) await insertSessionLinks(client, row.id, ctx.userId, fresh);
    const alignment = canonical.alignSessions ? await alignLinkedSessions(client, ctx, row, sessions, canonical.confirmDisableWithResults) : null;
    if (liveRpe) {
      await Q.endQuestion(client, liveRpe, ctx.userId, "replaced_by_sessions");
      await client.query(
        `update calendar.events set revision = revision + 1,
                external_schedule_id = case when external_schedule_id = $2 then null else external_schedule_id end
          where id = $1`,
        [row.id, liveRpe.external_schedule_id],
      );
    } else {
      await bumpRevision(client, row.id);
    }
    const view = await readEventView(client, ctx, row.id);
    const details = {
      sessions: fresh.length, alreadyAttached: sessions.length - fresh.length,
      planIds: [...new Set(fresh.map((x) => String(x.plan_id)))].sort(),
      ...(orphans.length ? { orphansEnded: orphans.length, endedLinkIds: [...new Set(orphans.map((x) => String(x.slot_link_id)))].sort() } : {}),
      ...(liveRpe ? { questionsEnded: [String(liveRpe.id)], rpeReplacedBySessions: true } : {}),
    };
    if (alignment) Object.assign(details, { align: alignment.direction, aligned: alignment.changed, notAllowed: alignment.notAllowed, switchOff: alignment.switchOff });
    const counts = { attached: fresh.length, alreadyAttached: sessions.length - fresh.length, alignment };
    return { eventId: row.id, httpStatus: 200, body: { event: view, ...counts }, counts, details };
  });
}

// The name kept on the link for information (v49's CHECK: the text rule, at
// most 120 characters; a longer or unprintable name is not kept).
function linkName(name) {
  const value = String(name ?? "").trim();
  return value && boundedText(value, 120) ? value : null;
}

// POST /:id/sessions/detach — end live session links of this event by their
// ids (the manager view's `sessionLinks[].id`; an orphaned link included).
// The flags of the sessions are left as they are.
export async function detachSessions(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateDetachSessionsBody(body);
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    const planIds = (await client.query(
      `select plan_id from calendar.event_session_links where id = any($1::uuid[]) and event_id = $2 and ended_at is null`,
      [canonical.linkIds, row.id],
    )).rows.map((r) => r.plan_id);
    await lockPlansForShare(client, planIds);
    const links = (await client.query(
      `select id from calendar.event_session_links where id = any($1::uuid[]) and event_id = $2 and ended_at is null order by id for update`,
      [canonical.linkIds, row.id],
    )).rows;
    if (links.length !== canonical.linkIds.length) throw linkNotAvailable();
    await client.query(
      `update calendar.event_session_links set ended_at = now(), ended_by_user_id = $2 where id = any($1::uuid[])`,
      [canonical.linkIds, ctx.userId],
    );
    await bumpRevision(client, row.id);
    const view = await readEventView(client, ctx, row.id);
    const counts = { detached: links.length };
    return { eventId: row.id, httpStatus: 200, body: { event: view, ...counts }, counts, details: { sessions: links.length, linkIds: canonical.linkIds } };
  });
}

// POST /:id/sessions/align — align every live linked session of the event
// (not an orphaned link) to its `expects` (D20, option A).
export async function alignSessions(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateAlignSessionsBody(body);
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    // RPE-1 (plan 9.2, path 4, O3): an align that turns RPE on for the linked
    // sessions is refused while a manual RPE schedule is the event's channel;
    // turning RPE off stays allowed (it only reduces).
    if ((row.expects || []).includes("rpe") && await hasManualRpeReference(client, row)) throw rpeAlreadyLinked();
    const linked = (await client.query(
      `select l.plan_id, ps.logical_session_id
         from calendar.event_session_links l
         join plans.plans p on p.id = l.plan_id
         join plans.plan_days pd on pd.plan_id = p.id and pd.date = l.day
         join plans.plan_sessions ps on ps.plan_day_id = pd.id and ps.am_pm is not distinct from l.am_pm
                                    and ps.bta is not distinct from l.bta and ps.session_order = l.session_order
                                    -- The link identity guard: never align a session the link was not made for.
                                    and ps.logical_session_id = l.logical_session_id_at_link
         join calendar.events e on e.id = l.event_id
        where l.event_id = $1 and l.ended_at is null and l.day between e.day and coalesce(e.end_day, e.day)
          and ${WEEKLY_PLAN_SESSION_FILTER_SQL}`,
      [row.id],
    )).rows;
    if (!linked.length) throw conflict("nothing_to_align", "This event has no linked session to align.");
    await lockPlansForShare(client, linked.map((r) => r.plan_id));
    const logicalIds = [...new Set(linked.map((r) => String(r.logical_session_id)))].sort();
    // Under the plan locks: only the sessions still linked to this event.
    const sessions = (await readLinkableSessions(client, ctx, row.id, logicalIds, { lockSessions: true }))
      .filter((x) => String(x.linked_event_id) === String(row.id) && !x.slot_link_orphaned);
    if (!sessions.length) throw conflict("nothing_to_align", "This event has no linked session to align.");
    const alignment = await alignLinkedSessions(client, ctx, row, sessions, canonical.confirmDisableWithResults);
    await bumpRevision(client, row.id);
    const view = await readEventView(client, ctx, row.id);
    return {
      eventId: row.id, httpStatus: 200, body: { event: view, alignment }, counts: { alignment },
      details: { align: alignment.direction, aligned: alignment.changed, unchanged: alignment.unchanged, notAllowed: alignment.notAllowed, switchOff: alignment.switchOff },
    };
  });
}

// The event a live link of this activity names — or a link of an activity
// merged into it (ADR-001: such a link names this one) — this event's own
// first, then the oldest, so a merge never lets the survivor take a second
// event (independent review of PR #313, MEDIUM-1). Read after the activity's
// row lock in a statement of its own: READ COMMITTED gives it a snapshot
// taken after the lock, so a merge that committed while the command waited
// is seen (the narrow re-reviews of PR #313). Only after the read scope and
// the owner's tree, so the 409 never reaches a caller who may not read the
// activity.
async function linkedEventOf(client, activityId, eventId) {
  const result = await client.query(
    `select l.event_id from calendar.event_activity_links l
      where l.activity_id in (select x.activity_id from training.activity_alias_ids($1::uuid) x) and l.ended_at is null
      order by (l.event_id = $2::uuid) desc, l.linked_at, l.id
      limit 1`,
    [activityId, eventId],
  );
  return result.rows[0]?.event_id ?? null;
}

// POST /:id/activities — attach an activity by hand (so `device_data` can be
// met): a canonical activity inside the caller's calendar read scope and the
// event owner's tree (withinEventOwner), on one of the event's days, with at
// least one participant who is a target of the event that day; already
// linked to this event is kept, to another is a 409 (`linkedEventOf`). The
// activity row is locked FOR SHARE after the event.
export async function attachActivity(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateActivityLinkBody(body, "attach_activity");
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, owner, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    const params = [canonical.activityId, row.id];
    const scope = calendarActivityScopeSql(ctx, "a", params);
    const targeted = eventTargetsAthleteSql("$2::uuid", "ap.athlete_id", "a.occurred_local_date");
    const readActivity = async (lock) => (await client.query(
      `select a.id, a.lifecycle_state, a.occurred_local_date, (${scope}) as in_scope,
              a.owner_scope, a.owner_user_id, a.owner_club_id, a.owner_team_id, ot.club_id as owner_team_club_id,
              exists (select 1 from training.activity_participants ap
                       where ap.activity_id = a.id and ap.merge_status = 'canonical' and ${targeted}) as targeted
         from training.activities a
         left join public.teams ot on ot.id = a.owner_team_id
        where a.id = $1${lock ? `
          for share of a` : ""}`,
      params,
    )).rows[0];
    // Inside the caller's read scope and the event owner's tree, decided on
    // an unlocked read first (a refused id never takes or waits on the
    // activity's lock), then again under the row lock.
    const linkable = (x) => x && x.in_scope === true && withinEventOwner(owner, x);
    if (!linkable(await readActivity(false))) throw activityNotAvailable();
    const activity = await readActivity(true);
    if (!linkable(activity)) throw activityNotAvailable();
    if (activity.lifecycle_state === "superseded") throw conflict("activity_superseded", "This activity was merged into another one. Reload and try again.");
    if (!inEventDays(row, dateStr(activity.occurred_local_date))) throw conflict("activity_outside_event", "The activity must be on one of the event's days.");
    if (activity.targeted !== true) throw conflict("activity_not_targeted", "No participant of this activity is a target of this event on that day.");
    const linkedEventId = await linkedEventOf(client, activity.id, row.id);
    if (linkedEventId && String(linkedEventId) !== String(row.id)) {
      throw conflict("activity_already_attached", "This activity is already attached to another event.");
    }
    const fresh = !linkedEventId;
    if (fresh) {
      await client.query(
        `insert into calendar.event_activity_links (event_id, activity_id, link_method, linked_by_user_id) values ($1, $2, 'manual', $3)`,
        [row.id, activity.id, ctx.userId],
      );
    }
    await bumpRevision(client, row.id);
    const view = await readEventView(client, ctx, row.id);
    return { eventId: row.id, httpStatus: 200, body: { event: view, attached: fresh }, counts: { attached: fresh }, details: { activityId: activity.id, attached: fresh } };
  });
}

// POST /:id/activities/detach — end this event's live link of an activity
// (named by the canonical id the read shows, ADR-001).
export async function detachActivity(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const { requestKey, canonical } = validateActivityLinkBody(body, "detach_activity");
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, row }) => {
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    const links = (await client.query(
      `select l.id from calendar.event_activity_links l
        where l.event_id = $1 and l.ended_at is null and training.resolve_canonical_activity_id(l.activity_id) = $2
        order by l.id for update`,
      [row.id, canonical.activityId],
    )).rows;
    if (!links.length) throw linkNotAvailable();
    await client.query(
      `update calendar.event_activity_links set ended_at = now(), ended_by_user_id = $2 where id = any($1::uuid[])`,
      [links.map((l) => l.id), ctx.userId],
    );
    await bumpRevision(client, row.id);
    const view = await readEventView(client, ctx, row.id);
    return { eventId: row.id, httpStatus: 200, body: { event: view, detached: links.length }, counts: { detached: links.length }, details: { activityId: canonical.activityId } };
  });
}

// ---------------------------------------------------------------------------
// K2b-2a-1: Ask athletes (plan docs/ai/central-calendar-k2b2-plan.md, 9.1)
// ---------------------------------------------------------------------------
// The calendar's question tables come with migration v81. A database without
// it (the shared GPEXE fixture's suites) runs every event command exactly as
// before: the check is one catalog read, cached once it is true.
let questionsInstalledCache = false;
async function questionsInstalled(client) {
  if (questionsInstalledCache) return true;
  const ok = (await client.query(`select to_regclass('calendar.event_questions') is not null as ok`)).rows[0].ok;
  if (ok) questionsInstalledCache = true;
  return ok;
}

// Steps 2-5 of the lock order (calendarQuestions.js header).
async function lockQuestionState(client, { eventId, clubId }) {
  if (!(await questionsInstalled(client))) return { installed: false, enabled: false, live: [] };
  const enabled = await Q.lockSwitch(client, clubId);
  const live = await Q.lockLiveQuestions(client, eventId);
  await Q.lockQuestionSchedules(client, live);
  return { installed: true, enabled, live };
}

function questionEventOf(owner, ev, targets) {
  return {
    title: ev.title, day: ev.day, endDay: ev.endDay || null, startTime: ev.startTime || null, endTime: ev.endTime || null, timezone: ev.timezone,
    ownerScope: owner.scope,
    ownerUserId: owner.scope === "user" ? owner.userId : null,
    ownerClubId: owner.scope === "club" ? owner.clubId : null,
    ownerTeamId: owner.scope === "team" ? owner.teamId : null,
    targets: targets.map((t) => ({ kind: t.kind, id: String(t.id) })),
  };
}

const questionAlreadyAsked = () => conflict("question_already_asked", "This event already asks this question.");
const rpeFromQuestion = () => conflict("rpe_from_question", "This event already asks athletes for RPE. Remove that question first.");
const rpeFromSessions = () => conflict("rpe_from_sessions", "RPE comes from the linked sessions.");

// RPE-1 (plan 9.2.1): the event names an RPE schedule that no live RPE
// question of it names (a schedule set by hand). Read under the event row
// lock, which every question command holds as well.
async function hasManualRpeReference(client, row) {
  if (!row.external_schedule_id) return false;
  if (!(await questionsInstalled(client))) return true;
  return !(await client.query(
    `select exists (select 1 from calendar.event_questions
                     where event_id = $1 and kind = 'rpe' and ended_at is null and external_schedule_id = $2) as asked`,
    [row.id, row.external_schedule_id],
  )).rows[0].asked;
}
const rpeAlreadyLinked = () => conflict("rpe_already_linked", "This event already collects RPE through another schedule.");
const questionsAnswered = () => conflict("questions_answered", "Athletes have already answered this event's questions.");
const wellnessAlreadyScheduled = () => conflict("wellness_already_scheduled", "Today's WELLNESS already covers this day.");
const wellnessNotAvailable = () => conflict("wellness_not_available", "The WELLNESS questionnaire is not available.");

// The plan of a command's questions, decided BEFORE any write (every lock is
// taken here): which live questions end (and why), which are asked (new or a
// move's replacement), and the club's day keys.
//   desired   [{ kind, window }] the event's questions after the command;
//             null keeps the live ones (moved with the event when `moved`)
//   explicit  the desired list was sent (a refusal is an error, not a skip)
async function planQuestions(client, { state, ev, desired, explicit, moved, eventId, extIdNow, extIdSentInBody, sessionsLinked = false }) {
  const plan = { end: [], ask: [], skipped: [] };
  const live = state.live;
  const wanted = desired ?? live.map((q) => ({ kind: q.kind, window: Q.windowOfRow(q) }));
  for (const q of live) {
    const want = wanted.find((w) => w.kind === q.kind);
    if (!want) {
      plan.end.push({ q, reason: (await Q.answeredCount(client, q)) > 0 ? "closed_early" : "removed" });
      continue;
    }
    const win = Q.computeWindow(ev, want.window);
    if (Q.sameWindow(q, win) && !moved) continue;
    if ((await Q.answeredCount(client, q)) > 0) throw questionsAnswered();
    if (!state.enabled) {
      // The switch was turned off since the question was asked: a move of
      // the event ends it instead of asking again (nothing was answered).
      plan.end.push({ q, reason: "removed" });
      continue;
    }
    plan.end.push({ q, reason: "moved" });
    plan.ask.push({ kind: q.kind, win, replaces: q.id });
  }
  for (const want of wanted) {
    if (live.some((q) => q.kind === want.kind)) continue;
    if (!state.enabled) {
      if (explicit) throw Q.questionsOff();
      continue;
    }
    let win;
    try {
      win = Q.computeWindow(ev, want.window);
    } catch (error) {
      if (explicit) throw error;
      plan.skipped.push(want.kind);
      continue;
    }
    if (want.kind === "rpe") {
      let refusal = null;
      // `sessionsLinked`: a create that links sessions (K2c-2-B, 2.3.7) - the
      // link is the event's RPE channel before its row exists.
      if (sessionsLinked || await Q.hasLiveSessionLinks(client, eventId)) refusal = rpeFromSessions();
      else if (extIdSentInBody || (extIdNow && !live.some((q) => q.kind === "rpe" && String(q.external_schedule_id) === String(extIdNow)))) refusal = rpeAlreadyLinked();
      if (refusal) {
        if (explicit) throw refusal;
        plan.skipped.push(want.kind);
        continue;
      }
    } else {
      const active = (await client.query(
        `select exists (select 1 from tests.test_versions where id = $1 and status = 'active') as ok`, [Q.WELLNESS_TEST_VERSION_ID],
      )).rows[0].ok;
      if (!active) {
        if (explicit) throw wellnessNotAvailable();
        plan.skipped.push(want.kind);
        continue;
      }
    }
    plan.ask.push({ kind: want.kind, win, replaces: null, explicit });
  }
  // The club's day keys: every WELLNESS asked AND every WELLNESS ended
  // (review round 1, db M1: a removal races a materialization that already
  // chose covered_by_event otherwise).
  plan.wellnessDays = [
    ...plan.ask.filter((a) => a.kind === "wellness").map((a) => a.win.date),
    ...plan.end.filter((e) => e.q.kind === "wellness").map((e) => Q.dateOnly(e.q.window_date)),
  ];
  return plan;
}

// The writes that must come before the event row's own update: the RPE
// questions that end and the RPE schedules asked (the event row names its RPE
// schedule, events.external_schedule_id). Returns the event's RPE schedule
// after the command.
async function applyRpeBeforeEventWrite(client, ctx, plan, qev, extIdNow) {
  let extId = extIdNow ? String(extIdNow) : null;
  for (const { q, reason } of plan.end.filter((e) => e.q.kind === "rpe")) {
    await Q.endQuestion(client, q, ctx.userId, reason);
    if (["removed", "moved", "replaced_by_sessions"].includes(reason) && extId === String(q.external_schedule_id)) extId = null;
  }
  for (const ask of plan.ask.filter((a) => a.kind === "rpe")) {
    try {
      ask.schedule = await Q.writeQuestionSchedule(client, qev, "rpe", ask.win, ctx.userId);
    } catch (error) {
      if (error?.code === "no_athletes" && ask.explicit === false) { ask.skip = true; plan.skipped.push("rpe"); continue; }
      throw error;
    }
    extId = ask.schedule.externalScheduleId;
  }
  return extId;
}

// After the event row and its targets: the WELLNESS ends and asks (the day
// checked against the event's audience now), every new question row and its
// notifications. Returns { asked, ended, notifyUserIds, skipped }.
async function applyQuestionsAfterEventWrite(client, ctx, plan, qev, eventId, clubId) {
  for (const { q, reason } of plan.end.filter((e) => e.q.kind === "wellness")) {
    await Q.endQuestion(client, q, ctx.userId, reason);
  }
  const asked = [];
  const notify = new Set();
  for (const ask of plan.ask) {
    if (ask.skip) continue;
    if (ask.kind === "wellness") {
      if (await Q.wellnessAlreadyScheduled(client, { eventId, clubId, day: ask.win.date })) {
        if (ask.explicit === false) { plan.skipped.push("wellness"); continue; }
        throw wellnessAlreadyScheduled();
      }
      try {
        ask.schedule = await Q.writeQuestionSchedule(client, qev, "wellness", ask.win, ctx.userId);
      } catch (error) {
        if (error?.code === "no_athletes" && ask.explicit === false) { plan.skipped.push("wellness"); continue; }
        throw error;
      }
    }
    const row = await Q.insertQuestionRow(client, { eventId, kind: ask.kind, schedule: ask.schedule, win: ask.win, userId: ctx.userId, replacesQuestionId: ask.replaces });
    asked.push(row);
    const ids = await Q.notifyQuestion(client, {
      eventId, question: row, title: qev.title, win: ask.win, actorUserId: ctx.userId,
      type: ask.replaces ? "calendar_question_moved" : "calendar_question_asked",
    });
    ids.forEach((id) => notify.add(id));
  }
  return {
    asked: asked.map((r) => String(r.id)).sort(),
    ended: plan.end.map((e) => String(e.q.id)).sort(),
    endReasons: plan.end.map((e) => e.reason),
    skipped: [...new Set(plan.skipped)].sort(),
    notifyUserIds: [...notify],
  };
}

// The Day off's lock step (9.1.4 step 6) for a planned day_off event of a club
// whose switch is on: the club's day keys of its span (with the WELLNESS
// days), then the open WELLNESS assignments it may cancel.
async function lockDaysAndDayOff(client, { clubId, enabled, wellnessDays, dayOffSpan, oldDayOffSpan = null }) {
  const days = [...wellnessDays];
  if (dayOffSpan && enabled && clubId) days.push(...Q.daysBetween(dayOffSpan.from, dayOffSpan.to));
  if (oldDayOffSpan && clubId) days.push(...Q.daysBetween(oldDayOffSpan.from, oldDayOffSpan.to));
  await Q.lockWellnessDays(client, clubId, days);
  if (dayOffSpan && enabled && clubId) return Q.lockDayOffCandidates(client, clubId, dayOffSpan.from, dayOffSpan.to);
  return [];
}

function questionDetails(result, dayOffCancelled) {
  const details = {};
  if (result?.asked?.length) details.questionsAsked = result.asked;
  if (result?.ended?.length) { details.questionsEnded = result.ended; details.questionEndReasons = result.endReasons; }
  if (result?.skipped?.length) details.questionsSkipped = result.skipped;
  if (dayOffCancelled) details.dayOffCancelled = dayOffCancelled;
  return details;
}

function eventShapeOfRow(row) {
  return {
    title: row.title, day: dateStr(row.day), endDay: dateStr(row.end_day), startTime: timeStr(row.start_time), endTime: timeStr(row.end_time),
    timezone: row.timezone,
  };
}

async function currentTargets(client, eventId) {
  return (await client.query(
    `select target_kind as kind, coalesce(target_athlete_id, target_team_id, target_club_id) as id from calendar.event_targets where event_id = $1`,
    [eventId],
  )).rows;
}

// --- The three question commands (9.1.3): POST /:id/questions,
// /:id/questions/:qid/remove, /:id/questions/:qid/move. While the club's
// switch is off (or v81 is absent) they are the identical 404.
export function validateAskBody(body) {
  const requestKey = requestKeyOf(body);
  const expectedRevision = revisionField(body);
  const question = Q.validateQuestion({ kind: body?.kind, window: body?.window });
  return { requestKey, canonical: { operation: "ask_question", expectedRevision, kind: question.kind, window: question.window } };
}
export function validateRemoveBody(body, questionId) {
  return { requestKey: requestKeyOf(body), canonical: { operation: "remove_question", expectedRevision: revisionField(body), questionId } };
}
export function validateMoveBody(body, questionId) {
  return {
    requestKey: requestKeyOf(body),
    canonical: { operation: "move_question", expectedRevision: revisionField(body), questionId, window: Q.validateWindow(body?.window) },
  };
}

async function questionCommand(ctx, eventId, { requestKey, canonical }, decide, { whileOff = false } = {}) {
  return runEventCommand(ctx, { requestKey, canonical, eventId: eventId.toLowerCase() }, async ({ client, owner, row }) => {
    const clubId = ownerClubOf(owner);
    const state = await lockQuestionState(client, { eventId: row.id, clubId });
    // Ask and move are the 404 while the switch is off; remove keeps working
    // for what exists (review round 1, the manager's decision).
    if (!state.installed || (!state.enabled && !whileOff)) throw notFound();
    await requireOpenAndCurrent(client, ctx, row, canonical.expectedRevision);
    const ev = eventShapeOfRow(row);
    const desired = decide(state.live);
    const plan = await planQuestions(client, { state, ev, desired, explicit: true, moved: false, eventId: row.id, extIdNow: row.external_schedule_id, extIdSentInBody: false });
    await lockDaysAndDayOff(client, { clubId, enabled: state.enabled, wellnessDays: plan.wellnessDays, dayOffSpan: null });
    const qev = questionEventOf(owner, ev, await currentTargets(client, row.id));
    const extId = await applyRpeBeforeEventWrite(client, ctx, plan, qev, row.external_schedule_id);
    await client.query(`update calendar.events set external_schedule_id = $2, revision = revision + 1 where id = $1`, [row.id, extId]);
    const result = await applyQuestionsAfterEventWrite(client, ctx, plan, qev, row.id, clubId);
    const view = await readEventView(client, ctx, row.id);
    const counts = { questionsAsked: result.asked, questionsEnded: result.ended };
    return {
      eventId: row.id, httpStatus: 200, body: { event: view, ...counts }, counts,
      details: questionDetails(result, 0), notifyUserIds: result.notifyUserIds,
    };
  });
}

export async function askQuestion(ctx, eventId, body) {
  if (!isUuid(eventId)) throw notFound();
  const parsed = validateAskBody(body);
  const { kind, window } = parsed.canonical;
  return questionCommand(ctx, eventId, parsed, (live) => {
    if (live.some((q) => q.kind === kind)) throw questionAlreadyAsked();
    return [...live.map((q) => ({ kind: q.kind, window: Q.windowOfRow(q) })), { kind, window }];
  });
}

export async function removeQuestion(ctx, eventId, questionId, body) {
  if (!isUuid(eventId) || !isUuid(questionId)) throw notFound();
  const parsed = validateRemoveBody(body, questionId.toLowerCase());
  return questionCommand(ctx, eventId, parsed, (live) => {
    if (!live.some((q) => String(q.id) === parsed.canonical.questionId)) throw notFound();
    return live.filter((q) => String(q.id) !== parsed.canonical.questionId).map((q) => ({ kind: q.kind, window: Q.windowOfRow(q) }));
  }, { whileOff: true });
}

export async function moveQuestion(ctx, eventId, questionId, body) {
  if (!isUuid(eventId) || !isUuid(questionId)) throw notFound();
  const parsed = validateMoveBody(body, questionId.toLowerCase());
  return questionCommand(ctx, eventId, parsed, (live) => {
    if (!live.some((q) => String(q.id) === parsed.canonical.questionId)) throw notFound();
    return live.map((q) => ({ kind: q.kind, window: String(q.id) === parsed.canonical.questionId ? parsed.canonical.window : Q.windowOfRow(q) }));
  });
}
