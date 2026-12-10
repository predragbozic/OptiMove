// Training Activity — the canonical identity layer connecting planned
// Weekly sessions, external RPE assignments, and Metrics Core events/
// participants/segments to one shared "this actually happened"
// activity/participant identity. Mounted at /api/training-activity (see
// server.js), alongside the existing /api/training-load and
// /api/training-load/metrics routers — a separate module, not folded
// into either.
//
// No frontend and no Metric Library/manual-entry UI, AC/CH computation,
// or Athlete Context are part of this router — those are explicitly out
// of scope for this delivery. Every SECURITY-sensitive DB function in
// migrations_v2's training_activity_v4 migration (reparent, merge, the 2
// group materializers) is called ONLY from trainingActivityMaterialize.js
// — never directly from a route — and every one of those service
// functions resolves and checks workspace authorization before doing
// anything, exactly like the rest of this app's write paths.
import { Router } from "express";
import { athleteTrainingLoadAllowed } from "../athleteTrainingLoadLicence.js";
import { coachModuleGate, viewEntryGate } from "../moduleView.js";
import { can } from "../permissions.js";
import { resolveActiveWorkspace } from "../workspace.js";
import { isPoolCheckoutTimeout, POOL_CHECKOUT_TIMEOUT } from "../db.js";
import { resolveActivityWorkspaceScope, activityScopeForWorkspace } from "../trainingActivityAccess.js";
import {
  materializeActivityParticipant, materializeGroupFromExternalOccurrence, materializeGroupFromMetricEvent,
  acceptMatchSuggestion, dismissMatchSuggestion, reparentActivityParticipant, mergeActivityParticipants,
} from "../trainingActivityMaterialize.js";
import { athleteHasRecordedSessions, getCanonicalActivityResults, listActivities } from "../trainingActivityResults.js";
import { getActivityRoster, RosterError } from "../activityRoster.js";
import { setActivityInjury } from "../activityInjuryCommands.js";
import { getEstimateProposal, saveEstimate } from "../metricEstimateService.js";
import { getManualValueForm, removeManualValues, restoreMeasuredValues, saveManualValues } from "../manualValueService.js";
import { resolveVariableEditor } from "../canonicalVariableAdminService.js";
import { SourceMetricMappingError } from "../sourceMetricAccess.js";
import {
  clearAthleteDecision, completeRoster, decideAthlete, decideAthletesBulk, reopenRoster,
} from "../activityRosterCommands.js";
import { changeSessionType, setAthleteSessionType } from "../activityTypeChangeService.js";

const router = Router();
const activityTeamViewGate = viewEntryGate("load_team", [
  { method: "GET", path: "/:activityId/roster" },
], { refuse: (_req, _res, next) => next() });
const activityNamedViewGate = viewEntryGate("load_athlete", [
  { method: "GET", path: "/" },
  { method: "GET", path: "/:activityId" },
], { refuse: (_req, _res, next) => next() });
const activityCoachGate = coachModuleGate("load_team", {
  resolve: resolveActiveWorkspace,
  allowed: (authz, scope) => can(authz, "load.view.team", scope),
  refuse(req, res) {
    if (req.path.split("/").filter(Boolean)[1] === "roster") return res.status(404).json({ error: "notFound" });
    return res.status(403).json({ error: "Forbidden" });
  },
});

function activityNamesAllowed(req, scope) {
  return can(req.authz, "load.view.athlete", scope) && can(req.authz, "athletes.view", scope);
}

router.use((req, res, next) => {
  const segments = req.path.split("/").filter(Boolean);
  const rosterRead = req.method === "GET" && segments.length === 2 && segments[1] === "roster";
  const gate = rosterRead ? activityTeamViewGate : activityNamedViewGate;
  return gate(req, res, error => {
    if (error || req.moduleView || rosterRead) return next(error);
    return activityCoachGate(req, res, next);
  });
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// Same shape as trainingLoadMetrics.js's own validTimestamp — pins the
// month/day/hour/minute/second to their real valid numeric ranges AND
// requires an explicit zone (Z or a numeric ±HH:MM offset — never a bare
// local time, which would be ambiguous for a stored instant).
const TIMESTAMP_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-][01]\d:[0-5]\d)$/;
const MAX_NAME_LENGTH = 200;
const MAX_REASON_LENGTH = 2000;
const MAX_REQUEST_KEY_LENGTH = 200;

function validUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
// Round 4 fix: year "0000" matched DATE_PATTERN and produced a real,
// non-NaN JS Date (ECMAScript has no concept of "year zero" being
// invalid), so this used to accept it — but Postgres itself has no year
// zero and rejects a literal "0000-01-01" as a raw, unfriendly
// "date/time field value out of range" error. Rejected explicitly here,
// before it can ever reach a DB write.
function validDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  if (value.slice(0, 4) === "0000") return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function validTimestamp(value) {
  if (typeof value !== "string") return false;
  const m = TIMESTAMP_PATTERN.exec(value);
  if (!m) return false;
  const dateOnly = `${m[1]}-${m[2]}-${m[3]}`;
  return validDate(dateOnly);
}
// The standard, reliable way to validate a real IANA timezone string in
// Node without a DB round trip — Intl.DateTimeFormat throws RangeError
// for anything it doesn't recognize, and correctly accepts "UTC".
function validTimezone(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
function validPositiveFiniteInt(value) {
  if (value === undefined || value === null) return true; // absent is fine
  const n = Number(value);
  return Number.isInteger(n) && n > 0;
}
function validMaxLength(value, max) {
  if (value === undefined || value === null) return true;
  return typeof value === "string" && value.length <= max;
}
// The date, in `tz`, that `instantIso` falls on — "en-CA" formats
// year-month-day in exactly YYYY-MM-DD order, which is what this needs.
function localDateInTimezone(instantIso, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instantIso));
}
// Shared by all 3 materialization routes (single-participant, external-
// occurrence group, metric-event group) so their own name/activityTypeKey
// presentation-field validation can never quietly diverge — activityTypeKey
// EXISTENCE/active-state is a DB check and stays in the service layer
// (trainingActivityMaterialize.js's own assertActivityTypeKeyValid, shared
// there for the same reason); this only covers what's checkable without a
// DB round trip.
function validateMaterializePresentation(b) {
  if (!validMaxLength(b?.name, MAX_NAME_LENGTH)) return `name must be at most ${MAX_NAME_LENGTH} characters.`;
  if (b?.activityTypeKey !== undefined && b?.activityTypeKey !== null && (typeof b.activityTypeKey !== "string" || b.activityTypeKey.length > MAX_NAME_LENGTH)) {
    return "Invalid activityTypeKey.";
  }
  return null;
}

function validCursor(raw) {
  if (raw === undefined || raw === null || raw === "") return { cursor: null };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Invalid cursor." };
  }
  if (parsed === null) return { cursor: null };
  if (typeof parsed !== "object" || Array.isArray(parsed)) return { error: "Invalid cursor." };
  if (!validDate(parsed.localDate) || !validUuid(parsed.activityId) || !validUuid(parsed.participantId)) {
    return { error: "Invalid cursor." };
  }
  return { cursor: { localDate: parsed.localDate, activityId: parsed.activityId, participantId: parsed.participantId } };
}

// A controlled response for any error carrying httpStatus (thrown by the
// service layer after its own authorization/validation checks), OR a raw
// P0001 (a plpgsql RAISE EXCEPTION — every CHECK/trigger/business-rule
// violation the training.* functions in migrations_v2's training_activity
// migrations raise, e.g. "refusing to reparent into activity X — it is
// already superseded") — the caller gets the DB's own message as a
// controlled 400, never an opaque 500. 23505 (unique_violation) -> 409, a
// genuine double-submit race. Everything else falls through to
// next(error) -> the app's central error handler.
function respondToServiceError(res, next, error) {
  if (error?.httpStatus) return res.status(error.httpStatus).json({ error: error.message });
  if (error?.code === "P0001") return res.status(400).json({ error: error.message });
  if (error?.code === "23505") return res.status(409).json({ error: "This was already submitted." });
  return next(error);
}

// Same isAthleteSelf/scope split as trainingLoadMetrics.js's own
// resolveReadContext — resolves the active workspace ONCE per request and
// reuses it for both read-authorization branches.
async function resolveActivityReadContext(req, res) {
  const view = req.moduleView?.module === "load_athlete" ? req.moduleView : null;
  const { workspace } = view || await resolveActiveWorkspace(req.user.id, req.authz);
  if (view) {
    if (!activityNamesAllowed(req, view.scope)) {
      res.status(403).json({ error: "Forbidden" });
      return null;
    }
    const scope = view.scope.type === "club" ? { type: "club", clubId: view.scope.id } : { type: "team", teamId: view.scope.id };
    return { isAthleteSelf: false, athleteId: null, scope, workspace, viewScope: view.scope };
  }
  if (["club", "team"].includes(workspace?.type)
      && !can(req.authz, "load.view.athlete", { type: workspace.type, id: String(workspace.scopeId) })) {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  if (workspace?.type === "athlete") {
    if (!req.authz.athleteId) {
      res.status(403).json({ error: "This account has no athlete profile." });
      return null;
    }
    if (!(await athleteTrainingLoadAllowed(req.authz.athleteId))) {
      res.status(403).json({ error: "Forbidden" });
      return null;
    }
    return { isAthleteSelf: true, athleteId: req.authz.athleteId, scope: { type: null } };
  }
  const scope = activityScopeForWorkspace(workspace, req);
  if (scope.type === null) {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  return { isAthleteSelf: false, athleteId: null, scope, workspace };
}

// 7h-V (C127, J14 O2 (a)): whether this caller may read the names of the
// club variables in a team activity's results - C99's predicate
// (resolveVariableEditor: an active coach of an active team of that club,
// in that team's workspace), with the workspace this request already
// resolved, as R17 asks it for the import preview (routes/gpexeImport.js).
// The team workspace must be the activity's own team. Errors propagate: a
// busy database is the read's stable 503, never a silent "no" that the
// client would cache as a nameless "Metric".
function clubVariableNamesAllowedFor(req, workspace) {
  return async ({ teamId, clubId }) => {
    if (workspace?.type !== "team" || String(workspace.scopeId).toLowerCase() !== String(teamId).toLowerCase()) return false;
    const editor = await resolveVariableEditor(req, workspace);
    return Boolean(editor && editor.view === "coach"
      && String(editor.owner?.clubId).toLowerCase() === String(clubId).toLowerCase()
      && (editor.teamId === undefined || String(editor.teamId).toLowerCase() === String(teamId).toLowerCase()));
  };
}

// A coach-capable workspace is required for every write route below —
// resolved once per request and reused for authorization and the write
// itself.
async function requireActivityWorkspace(req, res) {
  const scope = await resolveActivityWorkspaceScope(req);
  if (scope.type === null) {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  return { ...scope, staffActorId: req.user.id };
}

// ------------------------------------------------------------
// Reads
// ------------------------------------------------------------

router.get("/", async (req, res, next) => {
  try {
    const readContext = await resolveActivityReadContext(req, res);
    if (!readContext) return;
    const { athleteId, dateFrom, dateTo, limit } = req.query;
    if (athleteId !== undefined && !validUuid(athleteId)) return res.status(400).json({ error: "Invalid athleteId." });
    if (!validDate(dateFrom)) return res.status(400).json({ error: "Invalid dateFrom." });
    if (!validDate(dateTo)) return res.status(400).json({ error: "Invalid dateTo." });
    const { cursor, error: cursorError } = validCursor(req.query.cursor);
    if (cursorError) return res.status(400).json({ error: cursorError });
    const result = await listActivities(readContext, { athleteId, dateFrom, dateTo, limit, cursor });
    res.json(result);
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

// An athlete's own summary: whether she has at least one recorded session (the "My training" entry is shown only
// then). An athlete workspace only; for every other caller the route does not exist.
router.get("/self", async (req, res, next) => {
  try {
    const { workspace } = await resolveActiveWorkspace(req.user.id, req.authz);
    if (workspace?.type !== "athlete" || !req.authz.athleteId) return res.status(404).json({ error: "Not found", path: req.originalUrl.split("?")[0] }); // the unknown route's own answer (server.js)
    res.json({ hasRecordedSessions: await athleteTrainingLoadAllowed(req.authz.athleteId) && await athleteHasRecordedSessions(req.authz.athleteId) });
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

router.get("/:activityId", async (req, res, next) => {
  try {
    if (!validUuid(req.params.activityId)) return res.status(400).json({ error: "Invalid activityId." });
    const readContext = await resolveActivityReadContext(req, res);
    if (!readContext) return;
    const result = await getCanonicalActivityResults(readContext, req.params.activityId, {
      clubVariableNamesAllowed: readContext.isAthleteSelf ? undefined : readContext.viewScope
        ? async ({ clubId }) => can(req.authz, "variables.view", readContext.viewScope)
          && (readContext.viewScope.type !== "club" || String(clubId) === readContext.viewScope.id)
        : clubVariableNamesAllowedFor(req, readContext.workspace),
    });
    res.json(result);
  } catch (error) {
    // The C99 check's own read bound (try_again) is the same busy database
    // as a pool checkout timeout: the stable 503 the global handler gives.
    if (error instanceof SourceMetricMappingError && error.code === "try_again" && !res.headersSent) {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({ error: "database_busy", message: "The server is busy right now. Try again in a moment." });
    }
    respondToServiceError(res, next, error);
  }
});

// The team roster of a session on its date (Phase 5a1, read-only; see
// activityRoster.js). A malformed id, a missing activity and every caller
// outside the active-workspace path get the same 404; stable codes only.
router.get("/:activityId/roster", async (req, res, next) => {
  try {
    if (!validUuid(req.params.activityId)) return res.status(404).json({ error: "notFound" });
    const view = req.moduleView?.module === "load_team" ? req.moduleView : null;
    const { workspace } = view || await resolveActiveWorkspace(req.user.id, req.authz);
    if (!view && ["club", "team"].includes(workspace?.type)) {
      const scope = { type: workspace.type, id: String(workspace.scopeId) };
      if (!can(req.authz, "load.view.team", scope) || !can(req.authz, "load.view.athlete", scope)) return res.status(404).json({ error: "notFound" });
    }
    const roster = await getActivityRoster({
      userId: req.user.id, authz: req.authz, workspace,
      viewScope: view?.scope, named: view ? activityNamesAllowed(req, view.scope) : false,
    }, req.params.activityId.toLowerCase());
    res.json(roster);
  } catch (error) {
    if (error instanceof RosterError) {
      if (error.status === 404) return res.status(404).json({ error: "notFound" });
      return res.status(error.status).json({ error: error.code, message: error.message });
    }
    // No free database connection within the checkout bound: the global
    // handler's stable 503 (db.js), never this route's generic 500.
    if (isPoolCheckoutTimeout(error)) return next(error);
    // Logged only. Unlike respondToServiceError above, this route never
    // forwards a database message to the client.
    console.error(`[roster] read of activity ${req.params.activityId} failed: ${error?.code ?? ""} ${error?.message}`);
    res.status(500).json({ error: "internal_error", message: "The roster could not be read." });
  }
});

// Roster commands (Phase 5a2; see activityRosterCommands.js). Same 404 as
// the read for everything outside the active-workspace path; stable codes
// only — a database message is logged, never sent.
function rosterCommandRoute(run) {
  return async (req, res) => {
    try {
      if (!validUuid(req.params.activityId)) return res.status(404).json({ error: "notFound" });
      const { workspace } = await resolveActiveWorkspace(req.user.id, req.authz);
      const ctx = { userId: req.user.id, authz: req.authz, workspace };
      const outcome = await run(ctx, req.params.activityId.toLowerCase(), req);
      res.status(outcome.status).json(outcome.body);
    } catch (error) {
      if (error instanceof RosterError) {
        if (error.status === 404) return res.status(404).json({ error: "notFound" });
        return res.status(error.status).json({ error: error.code, message: error.message, ...(error.details ?? {}) });
      }
      // The database pool had no free connection within its checkout bound
      // (db.js): the command's first step, before anything was written -
      // the roster's own busy answer.
      if (isPoolCheckoutTimeout(error)) {
        console.error(`[db] ${POOL_CHECKOUT_TIMEOUT}: ${req.method} ${String(req.baseUrl || "")}${String(req.route?.path || "")}`);
        return res.status(503).json({ error: "roster_busy", message: "The session is being changed. Try again." });
      }
      console.error(`[roster] ${req.method} ${req.path} failed: ${error?.code ?? ""} ${error?.message}`);
      // Everything that reaches here failed before the COMMIT: a certain
      // rollback. A COMMIT the server refused is a RosterError with the same
      // text; an unknown COMMIT outcome is 503 outcome_unknown.
      res.status(500).json({ error: "internal_error", message: "Nothing was saved. Try again." });
    }
  };
}

router.put("/:activityId/roster/:athleteId/injury", rosterCommandRoute((ctx, activityId, req) =>
  setActivityInjury(ctx, activityId, req.params.athleteId, req.body)));
router.put("/:activityId/roster/:athleteId/decision", rosterCommandRoute((ctx, activityId, req) =>
  decideAthlete(ctx, activityId, req.params.athleteId, req.body)));
router.delete("/:activityId/roster/:athleteId/decision", rosterCommandRoute((ctx, activityId, req) =>
  clearAthleteDecision(ctx, activityId, req.params.athleteId, req.body)));
router.post("/:activityId/roster/decisions", rosterCommandRoute((ctx, activityId, req) =>
  decideAthletesBulk(ctx, activityId, req.body)));
router.post("/:activityId/roster/complete", rosterCommandRoute((ctx, activityId, req) =>
  completeRoster(ctx, activityId, req.body)));
router.post("/:activityId/roster/reopen", rosterCommandRoute((ctx, activityId, req) =>
  reopenRoster(ctx, activityId, req.body)));

// ST-3 (activityTypeChangeService.js): the session's type changed after the import, and an athlete's own type in the
// session. The roster command's shape: the same 404 for everything outside the active-workspace path, stable codes, a
// bounded COMMIT (503 outcome_unknown; the same requestKey is safe to repeat).
router.post("/:activityId/type", rosterCommandRoute((ctx, activityId, req) =>
  changeSessionType(ctx, activityId, req.body)));
router.put("/:activityId/roster/:athleteId/type", rosterCommandRoute((ctx, activityId, req) =>
  setAthleteSessionType(ctx, activityId, req.params.athleteId, req.body)));

// Estimated values for an athlete without GPS data (phase 5b, 6b-B; metricEstimateService.js). Behind ESTIMATES_ENABLED:
// off, both are the identical 404. The proposal reads only; the save is the roster command's shape (stable codes, a bounded
// COMMIT, an unknown outcome 503 outcome_unknown with the same requestKey safe to repeat).
router.get("/:activityId/estimates/proposal", async (req, res) => {
  try {
    if (!validUuid(req.params.activityId)) return res.status(404).json({ error: "notFound" });
    const { workspace } = await resolveActiveWorkspace(req.user.id, req.authz);
    const outcome = await getEstimateProposal({ userId: req.user.id, authz: req.authz, workspace }, req.params.activityId.toLowerCase(), req.query);
    res.status(outcome.status).json(outcome.body);
  } catch (error) {
    if (error instanceof RosterError) {
      if (error.status === 404) return res.status(404).json({ error: "notFound" });
      return res.status(error.status).json({ error: error.code, message: error.message, ...(error.details ?? {}) });
    }
    if (isPoolCheckoutTimeout(error)) {
      console.error(`[db] ${POOL_CHECKOUT_TIMEOUT}: ${req.method} ${String(req.baseUrl || "")}${String(req.route?.path || "")}`);
      return res.status(503).json({ error: "try_again", message: "Try again in a moment." });
    }
    console.error(`[estimate] proposal of activity ${req.params.activityId} failed: ${error?.code ?? ""} ${error?.message}`);
    res.status(500).json({ error: "internal_error", message: "The proposal could not be read." });
  }
});
router.post("/:activityId/estimates", rosterCommandRoute((ctx, activityId, req) =>
  saveEstimate(ctx, activityId, req.body)));

// Manual values on the roster (ST-4; manualValueService.js): the form of one athlete, an entry or a correction, and the
// restore of the measured values. Behind MANUAL_VALUES_ENABLED (on unless "false"): off, the identical 404. The writes are
// the roster command's shape (stable codes, a bounded COMMIT, 503 outcome_unknown with the same requestKey safe to repeat).
router.get("/:activityId/manual-values", rosterCommandRoute((ctx, activityId, req) =>
  getManualValueForm(ctx, activityId, req.query)));
router.post("/:activityId/manual-values", rosterCommandRoute((ctx, activityId, req) =>
  saveManualValues(ctx, activityId, req.body)));
router.post("/:activityId/manual-values/restore", rosterCommandRoute((ctx, activityId, req) =>
  restoreMeasuredValues(ctx, activityId, req.body)));
router.post("/:activityId/manual-values/remove", rosterCommandRoute((ctx, activityId, req) =>
  removeManualValues(ctx, activityId, req.body)));

// ------------------------------------------------------------
// Match suggestions
// ------------------------------------------------------------

router.post("/match-suggestions/:suggestionId/accept", async (req, res, next) => {
  try {
    if (!validUuid(req.params.suggestionId)) return res.status(400).json({ error: "Invalid suggestionId." });
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const result = await acceptMatchSuggestion(scope, { suggestionId: req.params.suggestionId, performedBy: req.user.id, reason: req.body?.reason });
    res.json(result);
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

router.post("/match-suggestions/:suggestionId/dismiss", async (req, res, next) => {
  try {
    if (!validUuid(req.params.suggestionId)) return res.status(400).json({ error: "Invalid suggestionId." });
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const result = await dismissMatchSuggestion(scope, { suggestionId: req.params.suggestionId, performedBy: req.user.id });
    res.json(result);
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

// ------------------------------------------------------------
// Reparent / merge
// ------------------------------------------------------------

router.post("/participants/:participantId/reparent", async (req, res, next) => {
  try {
    if (!validUuid(req.params.participantId)) return res.status(400).json({ error: "Invalid participantId." });
    if (!validUuid(req.body?.toActivityId)) return res.status(400).json({ error: "toActivityId is required." });
    const componentStrategy = req.body?.componentStrategy;
    if (componentStrategy !== undefined && !["none", "clone", "map"].includes(componentStrategy)) {
      return res.status(400).json({ error: "componentStrategy must be one of none, clone, map." });
    }
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const result = await reparentActivityParticipant(scope, {
      participantId: req.params.participantId, toActivityId: req.body.toActivityId, performedBy: req.user.id,
      reason: req.body?.reason, componentStrategy: componentStrategy || "none", componentMapping: req.body?.componentMapping,
    });
    res.json(result);
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

router.post("/participants/:participantId/merge", async (req, res, next) => {
  try {
    if (!validUuid(req.params.participantId)) return res.status(400).json({ error: "Invalid participantId." });
    if (!validUuid(req.body?.targetParticipantId)) return res.status(400).json({ error: "targetParticipantId is required." });
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const result = await mergeActivityParticipants(scope, {
      sourceParticipantId: req.params.participantId, targetParticipantId: req.body.targetParticipantId,
      performedBy: req.user.id, reason: req.body?.reason,
    });
    res.json(result);
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

// ------------------------------------------------------------
// Materialization — internal wiring for a future planned-session/
// external-assignment/metric-event integration to call; not driven by any
// frontend in this delivery.
// ------------------------------------------------------------

router.post("/materialize", async (req, res, next) => {
  try {
    const b = req.body || {};
    if (typeof b.requestKey !== "string" || !b.requestKey) return res.status(400).json({ error: "requestKey is required." });
    if (!validMaxLength(b.requestKey, MAX_REQUEST_KEY_LENGTH)) return res.status(400).json({ error: `requestKey must be at most ${MAX_REQUEST_KEY_LENGTH} characters.` });
    if (b.planLogicalSessionId !== undefined && b.planLogicalSessionId !== null && !validUuid(b.planLogicalSessionId)) return res.status(400).json({ error: "Invalid planLogicalSessionId." });
    if (b.externalAssignmentId !== undefined && b.externalAssignmentId !== null && !validUuid(b.externalAssignmentId)) return res.status(400).json({ error: "Invalid externalAssignmentId." });
    // Returned BEFORE any authorization/DB work — the service itself
    // re-checks this too, but a malformed request should never even reach
    // a transaction.
    if (b.planLogicalSessionId && b.externalAssignmentId) {
      return res.status(400).json({ error: "planLogicalSessionId and externalAssignmentId cannot both be provided." });
    }
    const naturalKey = b.planLogicalSessionId || b.externalAssignmentId;
    const presentationError = validateMaterializePresentation(b);
    if (presentationError) return res.status(400).json({ error: presentationError });
    if (!validMaxLength(b.reason, MAX_REASON_LENGTH)) return res.status(400).json({ error: `reason must be at most ${MAX_REASON_LENGTH} characters.` });

    if (naturalKey) {
      // Identity (athleteId/localDate/timezone/startInstant/endInstant/
      // durationMinutes) is derived AUTHORITATIVELY by the service from
      // the real plan session / external assignment — never trusted from
      // the client. These fields are optional here; if present, only
      // their FORMAT is checked now (the service itself rejects a value
      // that doesn't match the authoritative source). name/activityTypeKey
      // remain pure presentation.
      if (b.athleteId !== undefined && b.athleteId !== null && !validUuid(b.athleteId)) return res.status(400).json({ error: "Invalid athleteId." });
      if (b.localDate !== undefined && b.localDate !== null && !validDate(b.localDate)) return res.status(400).json({ error: "Invalid localDate." });
      if (b.timezone !== undefined && b.timezone !== null && !validTimezone(b.timezone)) return res.status(400).json({ error: "Invalid timezone." });
    } else {
      // Pure manual materialization — every identity/time field is
      // client-supplied and must be fully validated here (Node-side); the
      // DB additionally guards timezone validity and a reversed interval
      // on training.activities itself.
      if (!validUuid(b.athleteId)) return res.status(400).json({ error: "athleteId is required." });
      if (!validDate(b.localDate)) return res.status(400).json({ error: "localDate is required (YYYY-MM-DD)." });
      if (!validTimezone(b.timezone)) return res.status(400).json({ error: "timezone is required and must be a real IANA zone (e.g. UTC, Europe/Belgrade)." });
      if (b.startInstant !== undefined && b.startInstant !== null && !validTimestamp(b.startInstant)) return res.status(400).json({ error: "Invalid startInstant — must be an explicitly-zoned timestamp." });
      if (b.endInstant !== undefined && b.endInstant !== null && !validTimestamp(b.endInstant)) return res.status(400).json({ error: "Invalid endInstant — must be an explicitly-zoned timestamp." });
      if (b.startInstant && b.endInstant && new Date(b.endInstant) < new Date(b.startInstant)) return res.status(400).json({ error: "endInstant cannot be before startInstant." });
      if (!validPositiveFiniteInt(b.durationMinutes)) return res.status(400).json({ error: "durationMinutes must be a positive whole number." });
      if (b.startInstant && localDateInTimezone(b.startInstant, b.timezone) !== b.localDate) {
        return res.status(400).json({ error: "localDate does not match startInstant converted into timezone." });
      }
    }

    const operationKind = b.planLogicalSessionId ? "materialize_from_rpe" : b.externalAssignmentId ? "materialize_from_external" : "materialize_manual";
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const result = await materializeActivityParticipant(scope, {
      requestKey: b.requestKey, requestedBy: req.user.id, operationKind,
      athleteId: b.athleteId, localDate: b.localDate, timezone: b.timezone,
      startInstant: b.startInstant, endInstant: b.endInstant, durationMinutes: b.durationMinutes,
      name: b.name, activityTypeKey: b.activityTypeKey, origin: b.planLogicalSessionId ? "planned_session" : b.externalAssignmentId ? "external_assignment" : "manual",
      planLogicalSessionId: b.planLogicalSessionId, externalAssignmentId: b.externalAssignmentId,
    });
    res.status(201).json(result);
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

router.post("/materialize/external-occurrence/:occurrenceId", async (req, res, next) => {
  try {
    if (!validUuid(req.params.occurrenceId)) return res.status(400).json({ error: "Invalid occurrenceId." });
    const presentationError = validateMaterializePresentation(req.body);
    if (presentationError) return res.status(400).json({ error: presentationError });
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const activityId = await materializeGroupFromExternalOccurrence(scope, {
      occurrenceId: req.params.occurrenceId, activityTypeKey: req.body?.activityTypeKey, name: req.body?.name, performedBy: req.user.id,
    });
    res.status(201).json({ activityId });
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

router.post("/materialize/metric-event/:eventId", async (req, res, next) => {
  try {
    if (!validUuid(req.params.eventId)) return res.status(400).json({ error: "Invalid eventId." });
    const presentationError = validateMaterializePresentation(req.body);
    if (presentationError) return res.status(400).json({ error: presentationError });
    const scope = await requireActivityWorkspace(req, res);
    if (!scope) return;
    const activityId = await materializeGroupFromMetricEvent(scope, {
      eventId: req.params.eventId, activityTypeKey: req.body?.activityTypeKey, name: req.body?.name, performedBy: req.user.id,
    });
    res.status(201).json({ activityId });
  } catch (error) {
    respondToServiceError(res, next, error);
  }
});

export default router;
