// Preview of one GPEXE import candidate (in-app import, phase F1; preview
// version 3 since 9-B): what an approved import would write or change, per
// athlete and per value, and why anything is left out. Nothing is written: the importer runs every
// statement of a real import under the team's import lock, and the
// transaction is then rolled back, so the preview is exactly what the
// approval in F2 would do against the same state.
//
// Owner decisions 2026-09-18:
//   * participation and the GPS measurement are shown separately; a missing
//     value is never a zero;
//   * "GPS was not worn / not valid" is only stated when the GPEXE data says
//     so (or, later, a coach enters it) — an athlete of the team with no
//     GPEXE row is "no GPS record, participation unknown", nothing more;
//   * an athlete who needs manual review (e.g. two tracks in one session) or
//     is not linked to an OptiMove athlete is left out with that reason and
//     does not stop the others.
import crypto from "node:crypto";
import { buildGpexeImportPlan, classifyMappedPlan, GpexeMappingError, leftOutReason, mappedMetricSpecs } from "./gpexeImportMapper.js";
import { teamSessionTimezone } from "./gpexeTeamTimezoneRead.js";
import { ImportBindingNotActiveError, prepareImportMapping } from "./gpexeImportMapping.js";
import { importGpexePlanLocked, lockTeamForImport, GpexeImportError } from "./gpexeImportWriter.js";
import { calculatedForOccasions } from "./calculatedValues.js";
import { canonicalDecimal, compareDecimal } from "./sourceMetricExtractors.js";
import { rangeWords } from "./sourceConditionRules.js";
import { resolveSessionType } from "./gpexeSessionType.js";

// 2: changesToImported (phase F2). 3: values through mapping activations (9-B,
// J17 section 4): each value names its activation, mapping version, canonical
// variable, source field and source value; values left out are listed with
// their reason (C110); the preview hash binds the activation set.
export const PREVIEW_VERSION = 3;

// Switch condition 2 (J17 section 9): the server-side bounds of every
// transaction that takes the team import lock to run the importer - the
// approval (gpexeImportService.approveCandidate) and the check-time preview
// (buildCandidatePreview). Set as SET LOCAL right after BEGIN, before the
// first lock, so they end with the transaction and never stay on a pooled
// connection:
//   * lock_timeout bounds every lock wait (the approver's role and grant rows,
//     the candidate row, the team's advisory import lock, the importer's own
//     rows): 55P03;
//   * statement_timeout bounds every statement: 57014. PostgreSQL does not
//     apply it to the deferred trigger and constraint work a COMMIT runs, so
//     the approval fires that work first with SET CONSTRAINTS ALL IMMEDIATE
//     (a bounded statement before the COMMIT); the COMMIT itself keeps the
//     approval's 15 s client bound on its answer;
//   * idle_in_transaction_session_timeout ends a session whose transaction
//     waits on the client (FATAL 25P03; the connection is closed).
// Every server-side wait is then bounded; the approval and the check map
// 55P03 / 57014 / 40P01 before a COMMIT to their own stable codes, nothing
// written. These are server bounds only: a statement whose answer is lost on
// the network is bounded by TCP and the deployed request timeout, not here
// (only the approval's COMMIT has a client-side bound). The statement bound is far above the measured cost
// (backend/tests/gpexe-import-bounds-9-0.test.mjs, "Arm A1 commits under the
// production bounds"), and the lock bound is longer than a normal check-time
// preview holds the team lock.
export const IMPORT_LOCK_TIMEOUT_MS = 5_000;
export const IMPORT_STATEMENT_TIMEOUT_MS = 10_000;
export const IMPORT_IDLE_IN_TRANSACTION_MS = 10_000;
const DEFAULT_IMPORT_BOUNDS = Object.freeze({
  lockTimeoutMs: IMPORT_LOCK_TIMEOUT_MS,
  statementTimeoutMs: IMPORT_STATEMENT_TIMEOUT_MS,
  idleInTransactionMs: IMPORT_IDLE_IN_TRANSACTION_MS,
});
let importBounds = DEFAULT_IMPORT_BOUNDS;
// Tests shorten the bounds (whole milliseconds, 1 to 600000); null restores them.
export function setImportTransactionBoundsForTests(bounds) {
  if (!bounds) {
    importBounds = DEFAULT_IMPORT_BOUNDS;
    return;
  }
  const next = { ...DEFAULT_IMPORT_BOUNDS, ...bounds };
  for (const value of Object.values(next)) {
    if (!Number.isInteger(value) || value < 1 || value > 600_000) throw new Error("import transaction bounds must be whole milliseconds, 1 to 600000");
  }
  importBounds = Object.freeze(next);
}
export function importTransactionBounds() {
  return importBounds;
}
// One round trip; set_config(..., true) is SET LOCAL.
// The import outcomes that write a new occasion (gpexeImportWriter.js importResult); "unchanged" and the "*_already_recorded"
// outcomes point to an occasion that was there before.
const WRITES_AN_OCCASION = new Set(["created", "corrected", "supplemented", "needs_review", "stale_resend_ignored", "manual_kept", "manual_replaced"]);

export async function setImportTransactionBounds(client, remainingMs = null) {
  const b = importBounds;
  await client.query(
    `select set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true),
            set_config('idle_in_transaction_session_timeout', $3, true)`,
    [`${Math.min(b.lockTimeoutMs, remainingMs ?? b.lockTimeoutMs)}ms`, `${b.statementTimeoutMs}ms`, `${b.idleInTransactionMs}ms`],
  );
}
// A bounded wait before a COMMIT: a lock not granted in time, a statement
// ended by its bound, or a deadlock the server broke.
const IMPORT_WAIT_CODES = new Set(["55P03", "57014", "40P01"]);
export function isImportWaitError(error) {
  return IMPORT_WAIT_CODES.has(error?.code);
}
// The server ended the session (the idle-in-transaction bound, an
// administrator's kill, a shutdown), or the connection is gone: the open
// transaction ended with it, nothing of it committed.
const SESSION_ENDED_CODES = new Set(["25P03", "57P01", "57P02", "57P03"]);
export function isSessionEndedError(error) {
  return SESSION_ENDED_CODES.has(error?.code)
    || /Connection terminated|not queryable|Client was closed/i.test(String(error?.message ?? ""));
}

// What an approved import does to a result that was ALREADY imported, per
// importer outcome. Every one of these has to be accepted explicitly
// (acceptChanges) before the approval writes anything (owner, 2026-09-18).
// "unchanged" and "*_already_recorded" write nothing and are not listed.
export const CHANGE_TO_IMPORTED = {
  corrected: { effect: "replaces_current_values", newVersionBecomesCurrent: true, message: "GPEXE reports newer values; the imported values are replaced (the old ones stay in the history)." },
  supplemented: { effect: "adds_values_to_imported_result", newVersionBecomesCurrent: true, message: "GPEXE now has more values for this result; they are added, the existing values stay the same." },
  needs_review: { effect: "conflicting_version_flagged", newVersionBecomesCurrent: false, message: "GPEXE reports different values without a newer report time; they are stored as a conflicting version for review, the current values stay." },
  stale_resend_ignored: { effect: "older_or_manual_version_flagged", newVersionBecomesCurrent: false, message: "The current values are older-dated GPEXE data or a manual correction; the GPEXE version is stored flagged, the current values stay." },
  // ST-4 (section 8): values entered or corrected on the roster, kept (the default) or replaced by the approver's choice.
  manual_kept: { effect: "manual_values_kept", newVersionBecomesCurrent: false, message: "Values were entered on the roster for this athlete; they stay, and GPEXE's values are stored flagged." },
  manual_replaced: { effect: "replaces_manual_values", newVersionBecomesCurrent: true, message: "GPEXE's values replace the values entered or corrected on the roster (those stay in the history)." },
};

// The acceptance rule for what the importer did to a result that was
// already imported: null when it wrote nothing, the rule otherwise. An
// outcome with no rule stops the preview instead of going unlisted.
export function changeToImportedRule(outcome) {
  if (outcome === "unchanged" || outcome.endsWith("_already_recorded")) return null;
  const rule = CHANGE_TO_IMPORTED[outcome];
  if (!rule) throw new Error(`gpexe preview: outcome ${outcome} on an imported result has no acceptance rule`);
  return rule;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function sha256Hex(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

// The athlete-level reason a GPEXE athlete is not measured/imported, from the
// mapper's anomalies. Only what the data itself shows.
const ATHLETE_ANOMALY = {
  multiple_tracks: { gps: "needs_manual_review", review: true, message: "Recorded on more than one track in this session; needs manual review." },
  stats_invalid: { gps: "not_valid", review: false, message: "GPEXE marks this athlete's statistics as not valid." },
  whole_session_row_count: { gps: "needs_manual_review", review: true, message: "GPEXE has more than one whole-session row for this athlete; needs manual review." },
  // MT-B: the reviewer chose no track of an athlete GPEXE recorded on several tracks. Not a review: the athlete simply has no
  // GPEXE value (no roster observation; the coach gives the state, and an estimate may follow - 6b).
  no_track_by_choice: { gps: "not_used_by_choice", review: false, message: "Left out by choice: GPEXE recorded this athlete on more than one track, and no track is used." },
};

// MT-B: the current track choices of a session's athletes (v67), read under the team lock every previewLocked caller holds -
// the PUT writes under the same lock, so a preview and the approval that recomputes it see one choice. A Map keyed by GPEXE
// athlete id, as buildGpexeImportPlan takes it.
export async function readTrackChoices(client, ownerTeamId, gpexeTeamSessionId) {
  const rows = (await client.query(
    `select c.id, c.gpexe_athlete_id, c.choice, c.chosen_track_id, c.track_set_fingerprint, trim_scale(c.scale_target_minutes)::text as scale_target_minutes
       from training_load.gpexe_track_choices c
      where c.owner_team_id = $1 and c.gpexe_team_session_id = $2
        and not exists (select 1 from training_load.gpexe_track_choices n where n.supersedes_choice_id = c.id)`,
    [ownerTeamId, String(gpexeTeamSessionId)],
  )).rows;
  return new Map(rows.map((r) => [String(r.gpexe_athlete_id), {
    choiceId: String(r.id), kind: r.choice, trackId: r.chosen_track_id ?? null, fingerprint: r.track_set_fingerprint,
    scaleTargetMinutes: r.scale_target_minutes === null ? null : Number(r.scale_target_minutes),
  }]));
}

// The whole-candidate blocks of a mapped import (J17 sections 3 and 6), each
// with one fixed sentence for the two administrators. A coach reads the
// stable sentence instead (gpexeImportAudience.js).
export const BLOCK_MESSAGES = Object.freeze({
  mapping_not_usable: "This session can't be imported through the team's mappings and GPEXE binding as they stand.",
  source_threshold_contract_mismatch: "GPEXE's team thresholds or zones for this session are not the ones a mapping is defined for.",
  // v80: the session's team setting in GPEXE is not the one a column was matched with for this team.
  team_setting_changed: "The team's setting in GPEXE for this session is not the one a column was matched with for this team, so nothing of this session is imported. Set it back in GPEXE, or switch that column off for this team.",
  source_unit_mismatch: "A mapping's source unit is not the proven unit of its GPEXE field.",
  source_shape_mismatch: "GPEXE sent a mapped value in another shape than its field has.",
  no_mapped_values: "No value of this session can be imported: either no mapping switched on for this team gives a value for this session, or every mapped value was left out (see Left out under each athlete).",
  source_instance_held: "Another team's GPEXE source instance holds this GPEXE team.",
  source_instance_changed: "This team's GPEXE source instance names another GPEXE team.",
  session_imported_under_another_instance: "This session was imported earlier under another GPEXE source instance.",
});

// v80 step C0: the plan's section 5 sentence of a session blocked by team_setting_changed, naming both settings.
export function teamSettingChangedText({ teamName, variableLabel, current, matched }) {
  const team = teamName ? `${teamName}'s` : "The team's";
  const owner = teamName ?? "this team";
  const now = current ? `counts ${rangeWords(current)} for this session` : "has no such setting for this session";
  return `${team} setting in GPEXE ${now}; ${variableLabel} counts ${rangeWords(matched)}. Nothing of this session is imported. Set it back in GPEXE, or switch ${variableLabel} off for ${owner}.`;
}

// The plain words of a value left out (C110, form B): the same for every
// viewer; the code itself is for the two administrators only.
const LEFT_OUT_MESSAGES = Object.freeze({
  required_value_missing: "Required value missing.",
  canonical_value_out_of_range: "Outside the variable's limits.",
  missing: "GPEXE has no value for this.",
  threshold_contract: "GPEXE's thresholds do not match this mapping.",
  shape: "GPEXE sent this value in another shape.",
  // MT-D: a scaled athlete's values.
  scaled_by_choice: "Scaled: saved as an estimate after the import.",
  not_scaled: "An average is not scaled; left out for this athlete.",
});

async function activeLinks(client, ownerTeamId) {
  const rows = (await client.query(
    `select gpexe_athlete_id, athlete_id from training_load.gpexe_athlete_links
     where owner_team_id = $1 and unlinked_at is null`,
    [ownerTeamId],
  )).rows;
  return new Map(rows.map((r) => [String(r.gpexe_athlete_id), String(r.athlete_id)]));
}

async function activeTeamAthleteIds(client, ownerTeamId) {
  return (await client.query(
    `select distinct m.athlete_id from public.athlete_memberships m
     join public.athletes a on a.id = m.athlete_id and a.is_active
     where m.team_id = $1 and m.membership_type = 'team' and m.status = 'active'`,
    [ownerTeamId],
  )).rows.map((r) => String(r.athlete_id));
}

// Current imported values of the identities this plan would touch: what
// "old" means in the preview, and the state the preview hash is bound to.
// Keyed by canonical definition (9-B): a value is exact decimal text.
async function currentState(client, ownerTeamId, externalIds) {
  const rows = (await client.query(
    `select si.source_external_id, si.current_occasion_id, o.content_hash, o.entry_method,
            v.metric_definition_id, d.key as definition_key, d.label as definition_label, d.owner_scope as definition_owner_scope,
            v.value_numeric::text as value_numeric, v.unit_at_capture, p.mapping_version_id
     from training_load.metric_source_connections c
     join training_load.metric_source_identities si on si.source_connection_id = c.id
     left join training_load.metric_measurement_occasions o on o.id = si.current_occasion_id
     -- J21: OptiMove's calculated values are no imported fact; the preview compares the imported values only and lists the
     -- calculated ones apart.
     left join training_load.metric_values v on v.occasion_id = o.id and not v.is_derived
     left join training_load.metric_definitions d on d.id = v.metric_definition_id
     left join training_load.metric_value_source_provenance p on p.metric_value_id = v.id
     where c.source_system = 'gpexe' and c.owner_scope = 'team' and c.owner_team_id = $1 and c.state = 'active'
       and si.source_external_id = any($2::text[])`,
    [ownerTeamId, externalIds],
  )).rows;
  const byId = new Map();
  for (const r of rows) {
    if (!byId.has(r.source_external_id)) {
      byId.set(r.source_external_id, {
        currentOccasionId: r.current_occasion_id ? String(r.current_occasion_id) : null,
        contentHash: r.content_hash ?? null,
        entryMethod: r.entry_method ?? null,
        values: new Map(),
      });
    }
    if (r.metric_definition_id) {
      byId.get(r.source_external_id).values.set(String(r.metric_definition_id), {
        value: r.value_numeric === null ? null : canonicalDecimal(r.value_numeric),
        variableKey: r.definition_key,
        label: r.definition_label,
        variableScope: r.definition_owner_scope,
        unit: r.unit_at_capture,
        mappingVersionId: r.mapping_version_id === null ? null : String(r.mapping_version_id),
      });
    }
  }
  return byId;
}

// sessionType (ST-2): what resolveSessionType decided under the caller's locks - the type this import writes (or the
// imported session keeps) and where it comes from. "none" is the blocker session_type_required. A session the import's
// own gates refuse carries nulls: nothing about its type was decided.
function sessionSummary(bundle, plan, sessionType = null) {
  const s = bundle?.teamSession ?? {};
  return {
    gpexeTeamSessionId: s.id !== undefined ? String(s.id) : null,
    categoryName: s.category_name ?? null,
    activityTypeKey: sessionType?.activityTypeKey ?? null,
    activityTypeSource: sessionType?.source ?? null,
    startTimestamp: s.start_timestamp ?? null,
    drillsCount: Number(s.drills_count ?? 0),
    name: plan?.event?.name ?? null,
    occurredLocalDate: plan?.event?.occurredLocalDate ?? null,
    // v62: only for a session whose tracks report several zones - the zone used and the zones reported. A single-zone
    // session's summary (and so its preview hash) is unchanged.
    ...(plan?.event?.timezoneSource === "team" ? { timezone: plan.event.timezone, timezoneSource: "team", trackTimezones: plan.event.trackTimezones } : {}),
  };
}

// The value entries of one result (J17 section 4; decision D13 of 9-B): every
// value the import writes, and every value the result had before, compared
// as exact decimal text. A value the result had that the import does not
// write is left_out (its activation left it out), not_mapped (no activation
// covers its variable at this level any more) or missing_in_gpexe.
function valueEntry(v) {
  return {
    activationId: v.activationId,
    mappingVersionId: v.mappingVersionId,
    metricDefinitionId: String(v.metricDefinitionId),
    variableKey: v.variableKey,
    variableScope: v.variableScope,
    label: v.label,
    unit: v.unit,
    value: v.value,
    sourceMetricKey: v.sourceMetricKey,
    sourceParameterFingerprint: v.sourceParameterFingerprint,
    sourceValue: v.sourceValue,
    sourceUnit: v.sourceUnit,
  };
}
function valueDiff(result, outcome, previous, { specsByDefinitionAtLevel, leftOutDefinitions }) {
  const next = new Map(result.values.map((v) => [String(v.metricDefinitionId), v]));
  const definitions = new Set([...next.keys(), ...(previous ? previous.values.keys() : [])]);
  const entries = [];
  for (const definitionId of definitions) {
    const v = next.get(definitionId) ?? null;
    const prev = previous?.values.get(definitionId) ?? null;
    const prevValue = prev?.value ?? null;
    let change;
    if (outcome === "created") change = "new";
    else if (prevValue === null && v) change = "added";
    else if (prevValue !== null && !v) {
      change = leftOutDefinitions.has(definitionId) ? "left_out" : specsByDefinitionAtLevel.has(definitionId) ? "missing_in_gpexe" : "not_mapped";
    } else if (prevValue !== null && v && compareDecimal(prevValue, v.value) !== 0) change = "changed";
    else change = "same";
    const base = v ? valueEntry(v) : {
      activationId: null, mappingVersionId: prev?.mappingVersionId ?? null, metricDefinitionId: definitionId,
      variableKey: prev?.variableKey ?? null, variableScope: prev?.variableScope ?? null, label: prev?.label ?? null, unit: prev?.unit ?? null,
      value: null, sourceMetricKey: null, sourceParameterFingerprint: null, sourceValue: null, sourceUnit: null,
    };
    entries.push({ ...base, previous: prevValue, change });
  }
  return entries.sort((a, b) => (a.metricDefinitionId < b.metricDefinitionId ? -1 : a.metricDefinitionId > b.metricDefinitionId ? 1 : 0));
}

// 6b-B: the effective estimates of a team's imported event, by its source external id (team_session:<id>).
async function effectiveEstimates(client, ownerTeamId, sourceExternalId) {
  return (await client.query(
    `select o.id as occasion_id, p.athlete_id, v.metric_definition_id
       from training_load.metric_events e
       join training_load.metric_event_participants p on p.event_id = e.id
       join training_load.metric_measurement_occasions o on o.event_participant_id = p.id
       join training_load.metric_values v on v.occasion_id = o.id
      where e.owner_scope = 'team' and e.owner_team_id = $1 and e.source_external_id = $2 and e.source_connection_id is not null
        and o.entry_method = 'estimate' and o.superseded_by_occasion_id is null`,
    [ownerTeamId, sourceExternalId],
  )).rows.map((r) => ({ occasionId: String(r.occasion_id), athleteId: String(r.athlete_id), metricDefinitionId: String(r.metric_definition_id) }));
}

function hashOf(preview, state, activationSet) {
  return sha256Hex(canonicalJson({ preview, state, activations: activationSet ?? [] }));
}

// A session the import's own gates refuse (the mapper's GpexeMappingError):
// nothing about its athletes can be said.
export function blockedByMapping(bundle, error, { activationSet = [], unactivated = [] } = {}) {
  const preview = {
    version: PREVIEW_VERSION, status: "blocked", blocked: { code: error.code, message: error.message },
    session: sessionSummary(bundle, null), counts: {}, changesToImported: [], athletes: [], teamAthletesWithoutGpexeRecord: [], anomalies: [],
    unmappedSourceFields: 0, unactivatedSourceMetrics: [...unactivated], unactivatedSourceMetricCount: unactivated.length,
  };
  return { preview, previewHash: hashOf(preview, [], activationSet), summary: null, invalidExclusions: [] };
}

// Tests hold the check-time preview right after it took the team lock (to
// let a bound end it).
let checkPreviewHold = null;
export function setCheckPreviewHoldForTests(fn) {
  checkPreviewHold = fn ?? null;
}

// Returns { preview, previewHash }. `client` must not be inside a
// transaction: this opens one, takes the team's import lock, reads and locks
// the team's mapping context (J17 steps 3-6), reads everything the preview
// depends on, runs the import, and always rolls back - so the "before" values
// and the outcomes come from one locked snapshot (R10). importPath is the
// check's source identity (sourceImportCredentialResolver.importSourceIdentity):
// a legacy_env check has no binding, so its candidates are mapping_not_usable
// (C2); a binding found ended under the lock throws
// ImportBindingNotActiveError, and a mapping that changed under the locks
// ImportMappingChangedError - the caller fails the check, nothing staged.
export async function buildCandidatePreview(client, { bundle, ownerTeamId, performedByUserId, importPath = null }) {
  // v62: read without the lock here (the session's identity only); previewLocked reads it again under the lock.
  const teamTimezone = await teamSessionTimezone(client, ownerTeamId);
  let gates;
  try {
    gates = buildGpexeImportPlan(bundle, { metricSpecs: [], teamTimezone });
  } catch (error) {
    if (!(error instanceof GpexeMappingError)) throw error;
    return blockedByMapping(bundle, error);
  }
  // DB review F2 (9-B): READ COMMITTED for the read / lock / read-again
  // compare of the mapping rows (steps 4-5), pinned, not left to a default.
  await client.query("begin isolation level read committed");
  try {
    // Switch condition 2: bounded before the team lock (see above).
    await setImportTransactionBounds(client);
    await lockTeamForImport(client, ownerTeamId);
    if (checkPreviewHold) await checkPreviewHold(client);
    const bindingId = importPath?.path === "source_connection" ? importPath.bindingId : null;
    const mapping = await prepareImportMapping(client, {
      teamId: ownerTeamId, bindingId, sessionExternalId: gates.event.sourceExternalId, sourceTeamIdOfBundle: gates.gpexeTeamId,
    });
    if (bindingId && mapping.blockReason === "binding_not_active") throw new ImportBindingNotActiveError();
    const { preview, previewHash } = await previewLocked(client, { bundle, mapping, ownerTeamId, performedByUserId });
    return { preview, previewHash };
  } finally {
    await client.query("rollback").catch(() => {});
  }
}

// The preview for a caller that has begun a transaction, taken
// lockTeamForImport() and prepared the mapping context (prepareImportMapping,
// J17 steps 3-6). It runs the import inside that transaction (in a savepoint)
// and leaves the transaction open: the check-time preview rolls back; the
// approval compares previewHash with the approved one and commits only if
// they are equal. `summary` is the importer's own result (null when nothing
// was run). The plan is built only now, after the locks (J17 step 7).
//
// J20-B: `excludedAthleteIds` (canonical, sorted GPEXE ids, validated by the
// caller) are athletes the coach leaves out of this import. An importable
// athlete in the set is not imported (nothing of it is written) and is listed
// as notImported with the code left_out_by_coach; an id that is not an athlete
// of the session, or that the preview leaves out anyway, is returned in
// `invalidExclusions` and changes nothing (the approval answers preview_changed,
// the subset preview 400 invalid_exclusion). With an empty set this function
// is byte for byte what it was.
//
// ST-2: `activityTypeKey` is the approver's choice of the session type (a key in its canonical shape, validated by the
// caller; undefined = no choice). The type the import writes is decided here, under the caller's locks and before the
// import itself runs (resolveSessionType; the type row FOR SHARE is the last lock taken before the import's own). It is
// part of the preview's session summary and so of the hash. `sessionType.refusal` says the choice cannot be used; the
// caller then writes nothing (the preview returned is the one WITHOUT the choice).
export async function previewLocked(client, { bundle, mapping, ownerTeamId, performedByUserId, excludedAthleteIds = [], activityTypeKey = undefined, replaceManualAthleteIds = [] }) {
  const excluded = new Set(excludedAthleteIds);
  const invalidExclusions = [];
  const activationSet = mapping?.activationSet ?? [];
  const unactivated = mapping?.unactivated ?? [];
  // v62: the team's zone, under the team lock the caller holds; used only for a session whose tracks report several zones.
  const teamTimezone = await teamSessionTimezone(client, ownerTeamId);
  // MT-B: the session's track choices, under the same lock.
  const trackChoices = bundle?.teamSession?.id ? await readTrackChoices(client, ownerTeamId, bundle.teamSession.id) : new Map();
  let gates;
  try {
    gates = buildGpexeImportPlan(bundle, { metricSpecs: [], teamTimezone, trackChoices });
  } catch (error) {
    if (!(error instanceof GpexeMappingError)) throw error;
    return blockedByMapping(bundle, error, { activationSet, unactivated });
  }
  const sessionType = await resolveSessionType(client, {
    ownerTeamId, categoryName: gates.event.categoryName, sourceExternalId: gates.event.sourceExternalId, chosenKey: activityTypeKey,
  });
  gates.event.activityTypeKey = sessionType.activityTypeKey;
  let plan = gates;
  let blocked = null;
  let specs = [];
  const block = (code) => ({ code, message: BLOCK_MESSAGES[code] ?? BLOCK_MESSAGES.mapping_not_usable });
  // G1b-2: a value of one mapped field refused for its shape or GPEXE's unit word names that field and its variable, so an
  // administrator can switch that one mapping off for the team and import the rest (a coach reads the plain sentence).
  const shapeBlock = (all, activationId) => {
    const spec = (all || []).find((x) => x.activationId === activationId) ?? null;
    if (!spec) return block("source_shape_mismatch");
    return { code: "source_shape_mismatch", message: `GPEXE sent "${spec.sourceLabel}" (it fills ${spec.label}) in another shape or unit than its field has. Switch that mapping off for this team to import the other values, or ask a platform administrator to check that GPEXE field.` };
  };
  // v80 step C0: a session whose team setting is not the one a column was matched with names both settings, the variable
  // and the team, in the plan's section 5 sentence (for the two administrators; a coach reads gpexeImportAudience's
  // sentence without numbers or a variable's name). The ranges are GPEXE team settings: no id of any kind.
  const settingBlock = async (all, activationId) => {
    const spec = (all || []).find((x) => x.activationId === activationId) ?? null;
    const changed = (plan.settingChanged || []).find((x) => x.activationId === activationId) ?? null;
    if (!spec || !changed) return block("team_setting_changed");
    const teamName = (await client.query(`select name from public.teams where id = $1`, [ownerTeamId])).rows[0]?.name ?? null;
    const team = typeof teamName === "string" && teamName.trim() !== "" ? teamName : null;
    return {
      code: "team_setting_changed",
      message: teamSettingChangedText({ teamName: team, variableLabel: spec.label, current: changed.current, matched: changed.matched }),
      setting: { teamName: team, variableLabel: spec.label, current: changed.current ?? null, matched: changed.matched ?? null },
    };
  };
  if (!mapping || mapping.block) {
    blocked = block(mapping?.block ?? "mapping_not_usable");
  } else {
    const built = mappedMetricSpecs(mapping.rows, { unitWords: mapping.unitWords });
    if (built.block) blocked = block(built.block);
    else {
      specs = built.specs;
      try {
        plan = buildGpexeImportPlan(bundle, { metricSpecs: specs, teamTimezone, trackChoices, activityTypeKey: sessionType.activityTypeKey });
      } catch (error) {
        if (!(error instanceof GpexeMappingError)) throw error;
        return { ...blockedByMapping(bundle, error, { activationSet, unactivated }), sessionType };
      }
    }
  }

  const links = await activeLinks(client, ownerTeamId);
  const teamAthletes = await activeTeamAthleteIds(client, ownerTeamId);
  const sessionId = String(bundle.teamSession.id);
  const gpexeRowsByAthlete = new Map();
  for (const row of bundle.athleteSessions || []) {
    if (String(row.teamsession) !== sessionId) continue;
    const id = String(row.athlete);
    if (!gpexeRowsByAthlete.has(id)) gpexeRowsByAthlete.set(id, []);
    gpexeRowsByAthlete.get(id).push(row);
  }

  const importable = plan.participants.filter((p) => links.has(p.gpexeAthleteId) && teamAthletes.includes(links.get(p.gpexeAthleteId)) && !excluded.has(p.gpexeAthleteId));
  const externalIds = plan.participants.flatMap((p) => p.results.map((r) => r.externalId));
  const before = await currentState(client, ownerTeamId, externalIds);

  if (!blocked) {
    const classified = classifyMappedPlan(plan, { importableIds: importable.map((p) => p.gpexeAthleteId), activationCount: mapping.rows.length });
    if (classified.block === "source_shape_mismatch") blocked = shapeBlock(specs, classified.activationId);
    else if (classified.block === "team_setting_changed") blocked = await settingBlock(specs, classified.activationId);
    else if (classified.block) blocked = block(classified.block);
  }

  let outcomes = new Map();
  let summary = null;
  const calculatedByResult = new Map();
  // 6b-B (contract rule 6): the estimates this import would replace - effective estimate occasions of the session's event
  // before the import, compared after it. Listed apart, only when there are some (so an existing preview's hash stays as
  // it was), and never part of acceptChanges.
  const estimatesBefore = await effectiveEstimates(client, ownerTeamId, plan.event.sourceExternalId);
  let supersededEstimates = [];
  if (!blocked && importable.length) {
    // A savepoint, so an import refused by an SQL error (e.g. a concurrent
    // connection conflict) leaves the caller's transaction usable and the
    // caller's own reads/commit decision well defined.
    await client.query("savepoint gpexe_preview_import");
    try {
      summary = await importGpexePlanLocked(
        client,
        { ...plan, participants: importable },
        {
          ownerTeamId, performedByUserId, mapping,
          athleteIdByGpexeId: new Map(importable.map((p) => [p.gpexeAthleteId, links.get(p.gpexeAthleteId)])),
          batchFilename: `gpexe import team_session:${sessionId}`,
          replaceManualAthleteIds,
        },
      );
      outcomes = new Map(summary.results.map((r) => [r.externalId, r]));
      // J21 (C142): the calculated values each result would get, or the inputs each one lacks, read inside the savepoint in one
      // statement - only for the occasions this import writes. An unchanged or already-recorded result keeps its occasion as it
      // was (a calculated variable made after it was imported is not added to it: no backfill), so it carries no entry.
      const levelOf = new Map(plan.participants.flatMap((p) => p.results.map((r) => [r.externalId, r.level])));
      const written = summary.results.filter((r) => r.occasionId && WRITES_AN_OCCASION.has(r.outcome));
      const byOccasion = await calculatedForOccasions(client, {
        occasions: written.map((r) => ({ occasionId: String(r.occasionId), level: levelOf.get(r.externalId) })), ownerTeamId,
      });
      for (const r of written) {
        const entries = byOccasion.get(String(r.occasionId));
        if (entries?.length) calculatedByResult.set(r.externalId, entries);
      }
      if (estimatesBefore.length) {
        const still = new Set((await effectiveEstimates(client, ownerTeamId, plan.event.sourceExternalId)).map((e) => e.occasionId));
        supersededEstimates = estimatesBefore.filter((e) => !still.has(e.occasionId)).map(({ occasionId, ...rest }) => rest)
          .sort((a, b) => (a.athleteId < b.athleteId ? -1 : a.athleteId > b.athleteId ? 1 : a.metricDefinitionId < b.metricDefinitionId ? -1 : a.metricDefinitionId > b.metricDefinitionId ? 1 : 0));
      }
    } catch (error) {
      await client.query("rollback to savepoint gpexe_preview_import");
      if (!(error instanceof GpexeImportError)) throw error;
      blocked = { code: error.code, message: error.code in BLOCK_MESSAGES ? BLOCK_MESSAGES[error.code] : error.message };
      if (error.manualAthleteIds) blocked.athleteIds = error.manualAthleteIds;
      // Results imported earlier that this import would leave behind (the
      // athlete is now unlinked, out of the team, or needs manual review):
      // the session waits, and the athletes causing it are named.
      if (error.missingExternalIds) {
        const athleteByRow = new Map((bundle.athleteSessions || []).map((r) => [String(r.id), String(r.athlete)]));
        blocked.gpexeAthleteIds = [...new Set(error.missingExternalIds.map((id) => athleteByRow.get(String(id).split(":")[1])).filter(Boolean))].sort();
        blocked.unknownExternalIds = error.missingExternalIds.filter((id) => !athleteByRow.has(String(id).split(":")[1]));
        // Which OptiMove athlete those earlier results belong to: what the
        // resolution step has to name.
        const owners = (await client.query(
          `select si.source_external_id, p.athlete_id
             from training_load.metric_source_connections c
             join training_load.metric_source_identities si on si.source_connection_id = c.id
             join training_load.metric_measurement_occasions o on o.id = si.current_occasion_id
             join training_load.metric_event_participants p on p.id = o.event_participant_id
            where c.source_system = 'gpexe' and c.owner_scope = 'team' and c.owner_team_id = $1 and c.state = 'active'
              and si.source_external_id = any($2::text[])`,
          [ownerTeamId, error.missingExternalIds],
        )).rows;
        blocked.previousAthleteByGpexeId = {};
        for (const row of owners) {
          const gpexeId = athleteByRow.get(String(row.source_external_id).split(":")[1]);
          if (gpexeId) blocked.previousAthleteByGpexeId[gpexeId] = String(row.athlete_id);
        }
      }
      summary = null;
    }
  }

  const anomaliesByAthlete = new Map();
  for (const a of plan.anomalies) {
    if (!a.gpexeAthleteId) continue;
    if (!anomaliesByAthlete.has(a.gpexeAthleteId)) anomaliesByAthlete.set(a.gpexeAthleteId, []);
    anomaliesByAthlete.get(a.gpexeAthleteId).push(a);
  }
  const participantById = new Map(plan.participants.map((p) => [p.gpexeAthleteId, p]));
  const specByActivation = new Map(specs.map((spec) => [spec.activationId, spec]));
  const counts = { created: 0, unchanged: 0, supplemented: 0, corrected: 0, needs_review: 0, stale_resend_ignored: 0, already_recorded: 0, skippedValues: 0, athletesNotImported: 0, athletesManualReview: 0, changesToImported: 0 };
  // ST-4: the two manual outcomes are counted only when they occur, so every other preview (and its hash) is unchanged.
  const countManual = (outcome) => { counts[outcome] = (counts[outcome] || 0) + 1; };
  const changesToImported = [];

  const athletes = [];
  for (const gpexeAthleteId of [...gpexeRowsByAthlete.keys()].sort((a, b) => Number(a) - Number(b))) {
    const athleteId = links.get(gpexeAthleteId) ?? null;
    const participant = participantById.get(gpexeAthleteId) ?? null;
    const anomaly = (anomaliesByAthlete.get(gpexeAthleteId) || []).map((a) => ({ kind: a.kind, ...(ATHLETE_ANOMALY[a.kind] || {}), detail: a.detail }));
    // MT-B: the athlete's track choice as the plan applied it (a used track, none, or a stale one) - present only then.
    const trackChoice = participant?.trackChoice ?? (anomaliesByAthlete.get(gpexeAthleteId) || []).find((a) => a.trackChoice)?.trackChoice ?? null;
    const blocking = anomaly.find((a) => a.gps);
    const entry = {
      gpexeAthleteId,
      athleteId,
      // GPEXE has a row for this athlete in this session.
      participation: { status: "recorded_by_gpexe" },
      gps: blocking
        ? { status: blocking.gps, reason: { code: blocking.kind, message: blocking.message, source: "gpexe_data" } }
        : { status: "measured", reason: null },
      notImported: null,
      blocksSession: Boolean(blocked?.gpexeAthleteIds?.includes(gpexeAthleteId)),
      results: [],
      skippedValues: [],
      notes: anomaly.filter((a) => !a.gps).map((a) => ({ code: a.kind, detail: a.detail })),
    };
    if (blocking?.review) counts.athletesManualReview += 1;
    if (blocking) entry.notImported = { code: blocking.kind, message: blocking.message };
    else if (!athleteId) entry.notImported = { code: "athlete_not_linked", message: "This GPEXE athlete is not linked to an OptiMove athlete of the team." };
    else if (!teamAthletes.includes(athleteId)) entry.notImported = { code: "athlete_not_in_team", message: "The linked OptiMove athlete is no longer an active member of the team." };
    else if (blocked) entry.notImported = { code: "session_blocked", message: "The whole session is blocked; see the reason above." };
    if (excluded.has(gpexeAthleteId)) {
      // Only an athlete the import would otherwise write can be left out; a left-out athlete is
      // never an anomaly, a missing link or a blocked session (those are reasons of their own).
      if (entry.notImported) invalidExclusions.push(gpexeAthleteId);
      else entry.notImported = { code: "left_out_by_coach", message: "You chose to leave this athlete out of this import." };
    }
    if (entry.notImported) counts.athletesNotImported += 1;

    if (participant) {
      for (const result of participant.results) {
        const outcome = entry.notImported ? null : (outcomes.get(result.externalId)?.outcome ?? null);
        const previous = before.get(result.externalId) ?? null;
        if (outcome) {
          const bucket = outcome.endsWith("_already_recorded") ? "already_recorded" : outcome;
          if (bucket === "manual_kept" || bucket === "manual_replaced") countManual(bucket);
          else counts[bucket] = (counts[bucket] || 0) + 1;
        }
        const atLevel = specs.filter((spec) => spec.levels[result.level]);
        const leftOutHere = plan.leftOut.filter((r) => r.gpexeAthleteId === gpexeAthleteId && r.athleteSessionId === result.athleteSessionId && r.level === result.level);
        const values = valueDiff(result, outcome, previous, {
          specsByDefinitionAtLevel: new Set(atLevel.map((spec) => String(spec.metricDefinitionId))),
          leftOutDefinitions: new Set(leftOutHere.map((r) => specByActivation.get(r.activationId)).filter(Boolean).map((spec) => String(spec.metricDefinitionId))),
        });
        entry.results.push({
          externalId: result.externalId,
          level: result.level,
          drillIndex: result.drillIndex,
          outcome: outcome ?? "not_imported",
          ...(previous?.entryMethod === "manual" && outcome !== "manual_replaced" ? { manualCorrectionKept: true } : {}),
          values,
          // J21: present only when a calculated variable applies, so every other preview (and its hash) is unchanged.
          ...(calculatedByResult.has(result.externalId) ? { calculated: calculatedByResult.get(result.externalId) } : {}),
        });
        // A result imported before that this import would write to: listed
        // on its own, with the values that differ, for acceptChanges.
        // ST-4: a result that meets roster values is listed even when it was never imported before (a roster entry).
        const meetsManual = outcome === "manual_kept" || outcome === "manual_replaced";
        const change = outcome && (previous?.currentOccasionId || meetsManual) ? changeToImportedRule(outcome) : null;
        if (change) {
          changesToImported.push({
            gpexeAthleteId, athleteId, externalId: result.externalId, level: result.level, drillIndex: result.drillIndex,
            outcome, ...change,
            ...(previous?.entryMethod === "manual" && outcome !== "manual_replaced" ? { manualCorrectionKept: true } : {}),
            values: values.filter((v) => v.change !== "same"),
          });
        }
      }
    }
    // The values left out of this athlete (C110 form B, D12): listed for
    // every participant, for information; a Left-out entry never sets
    // notImported and never carries the value.
    for (const record of plan.leftOut.filter((r) => r.gpexeAthleteId === gpexeAthleteId && r.activationId)) {
      const spec = specByActivation.get(record.activationId);
      if (!spec) continue;
      const { reason, sourceReason } = leftOutReason(spec, record);
      counts.skippedValues += 1;
      entry.skippedValues.push({
        level: record.level, drillIndex: record.drillIndex,
        activationId: spec.activationId, mappingVersionId: spec.mappingVersionId, sourceParameterFingerprint: spec.sourceParameterFingerprint,
        variableKey: spec.variableKey, variableScope: spec.variableScope, label: spec.label, unit: spec.unit, sourceMetricKey: spec.sourceMetricKey,
        reason,
        message: LEFT_OUT_MESSAGES[reason] ?? LEFT_OUT_MESSAGES[record.category] ?? LEFT_OUT_MESSAGES.missing,
        sourceReason,
      });
    }
    // D29 (the Rukovodilac's condition, 2026-11-02): an athlete the import keeps
    // whose every mapped value was left out still counts as a participant (the
    // participation is recorded), and is marked so the review never shows that
    // athlete as imported with data - only with the Left-out entries and reasons.
    if (participant && entry.skippedValues.length > 0 && participant.results.every((r) => r.values.length === 0)) entry.allValuesLeftOut = true;
    // MT-0: identical duplicate tracks were taken as one recording; present only then, so every other preview is unchanged.
    if (participant?.duplicateTracks) entry.duplicateTracks = { ...participant.duplicateTracks, ignoredTrackIds: [...participant.duplicateTracks.ignoredTrackIds] };
    // MT-B: present only when the athlete has a current track choice, so every other preview (and its hash) is unchanged.
    if (trackChoice) entry.trackChoice = { ...trackChoice };
    // MT-D: present only for a scale choice, so every other preview (and its hash) is unchanged.
    if (participant?.scaleRecording) entry.scaleRecording = structuredClone(participant.scaleRecording);
    athletes.push(entry);
  }

  // Athletes of the team with no GPEXE row in this session: nothing is known
  // about their participation, and a missing value is not a zero.
  const linkedWithRows = new Set([...gpexeRowsByAthlete.keys()].map((g) => links.get(g)).filter(Boolean));
  const teamAthletesWithoutGpexeRecord = teamAthletes
    .filter((id) => !linkedWithRows.has(id))
    .sort()
    .map((athleteId) => ({ athleteId, participation: { status: "unknown" }, gps: { status: "no_record", reason: null } }));

  // For a session blocked by earlier imported results, one concrete step per
  // athlete that lifts the block. Undoing an earlier import is only rehearsed
  // on disposable databases today; the step says so.
  if (blocked?.code === "identities_missing_from_source") {
    const byId = new Map(athletes.map((a) => [a.gpexeAthleteId, a]));
    const UNDO = "Or a platform admin undoes the earlier import of this session (docs/runbooks/gpexe-undo-imported-session.md; for a persistent database that needs its own approval first), and the session is checked again.";
    // MT-B: a current track or none choice that no longer applies. The entry marks it stale while the athlete still has several
    // tracks that differ; once GPEXE left one track, or its tracks became one recording (MT-0), the entry carries no choice at all.
    const choiceStale = (gpexeAthleteId, entry) => {
      if (entry?.trackChoice) return entry.trackChoice.stale === true;
      const choice = trackChoices.get(gpexeAthleteId);
      return Boolean(entry && choice && (choice.kind === "track" || choice.kind === "none"));
    };
    blocked.resolution = (blocked.gpexeAthleteIds || []).map((gpexeAthleteId) => {
      const entry = byId.get(gpexeAthleteId);
      const stale = choiceStale(gpexeAthleteId, entry);
      const cause = entry?.notImported?.code ?? "missing_in_gpexe";
      const previousAthleteId = blocked.previousAthleteByGpexeId?.[gpexeAthleteId] ?? null;
      let action;
      let step;
      if (cause === "athlete_not_linked") {
        action = "relink_athlete";
        step = `Link GPEXE athlete ${gpexeAthleteId} again to the OptiMove athlete its earlier results belong to (previousAthleteId), then press "Check now".`;
      } else if (cause === "athlete_not_in_team") {
        action = "restore_team_membership";
        step = `Make the OptiMove athlete (previousAthleteId) an active member of the team again, then press "Check now". ${UNDO}`;
      } else if (stale) {
        // MT-B: the athlete's track choice was made for tracks GPEXE has changed since the import.
        action = "undo_and_choose_again";
        step = `GPEXE changed this athlete's tracks after the import. A platform admin undoes the import of this session, then the track is chosen again. ${UNDO}`;
      } else {
        action = "fix_in_gpexe_or_undo";
        step = `Correct this athlete's data in GPEXE (one track, valid statistics), then press "Check now". ${UNDO}`;
      }
      return { gpexeAthleteId, previousAthleteId, cause: action === "undo_and_choose_again" ? "track_choice_stale" : cause, action, step };
    });
    if (blocked.unknownExternalIds?.length) {
      blocked.resolution.push({
        gpexeAthleteId: null, previousAthleteId: null, cause: "missing_in_gpexe", action: "undo_earlier_import",
        step: `GPEXE no longer lists ${blocked.unknownExternalIds.length} earlier imported result(s) of this session at all. ${UNDO}`,
      });
    }
  }

  counts.changesToImported = changesToImported.length;
  const writes = counts.created + counts.supplemented + counts.corrected + counts.needs_review + counts.stale_resend_ignored
    + (counts.manual_kept || 0) + (counts.manual_replaced || 0);
  const status = blocked ? "blocked" : writes > 0 ? "ready" : "no_changes";
  const preview = {
    version: PREVIEW_VERSION,
    status,
    blocked,
    session: sessionSummary(bundle, plan, sessionType),
    thresholdsUsed: plan.thresholdsUsed ? { id: plan.thresholdsUsed.id ?? null } : null,
    counts,
    // Non-empty: the approval must carry acceptChanges = true.
    changesToImported,
    athletes,
    teamAthletesWithoutGpexeRecord,
    anomalies: plan.anomalies.filter((a) => !a.gpexeAthleteId),
    // Section F rows 1-2 (J17 section 4). The rest_v1 snapshot holds only the
    // fields the extractor registry reads (the adapter's BUNDLE_FIELDS), so no
    // field without a source-metric identity reaches it: the count is 0 by
    // construction. The known fields with no open activation on the binding
    // are named for the two administrators (the projection keeps only the
    // count for everyone else).
    unmappedSourceFields: 0,
    unactivatedSourceMetrics: [...unactivated],
    unactivatedSourceMetricCount: unactivated.length,
    // 6b-B: an estimate is replaced by a measured value (never blocks, never acceptChanges).
    ...(supersededEstimates.length ? { supersededEstimates } : {}),
    // ST-4 (section 8): the athletes whose roster values this import meets - entered (entry) or corrected (correction,
    // restore) - and the choice the preview was computed with (keep, the default, or replace). Present only then.
    ...(summary?.manualConflicts?.length ? { manualValues: { athletes: summary.manualConflicts } } : {}),
  };
  // Bound to the state the preview was computed against and to the activation
  // set (J17 step 11): the approval recomputes it under the same locks and
  // refuses if anything differs.
  const state = [...before.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, s]) => [id, s.currentOccasionId, s.contentHash]);
  for (const id of excluded) if (!gpexeRowsByAthlete.has(id)) invalidExclusions.push(id);
  // Keep the approval hash identical for existing single-zone sessions. Mixed sessions
  // already include their zone and provenance in the hashed preview. The display-only
  // single zone comes exclusively from the event resolved by this same mapping.
  const previewHash = hashOf(preview, state, activationSet);
  const forDisplay = plan.event.timezone && !preview.session.timezone
    ? { ...preview, session: { ...preview.session, timezone: plan.event.timezone } }
    : preview;
  return { preview: forDisplay, previewHash, summary, invalidExclusions: [...new Set(invalidExclusions)].sort((a, b) => Number(a) - Number(b)), sessionType };
}
