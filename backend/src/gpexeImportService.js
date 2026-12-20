import { beginApprovalScope, finishApprovalScope, readWithApprovalScope } from "./importApprovalScope.js";
import { RosterError } from "./activityRoster.js";
import { authorizePlayerTypes, applyPlayerTypes } from "./gpexePlayerTypes.js";
// In-app GPEXE import: "Check now", candidates, previews, athlete links,
// approver grants and retention of the raw snapshots (phase F1), and
// approving a candidate, which imports it (phase F2, approveCandidate).
// Only approveCandidate writes measurements, events or activities; the
// preview is a rolled-back dry run. Approving several clean candidates at
// once (Imports phase 4a, approveCandidates) calls approveCandidate for each
// one in turn and writes nothing itself.
//
// GPEXE_IMPORT_APPLY_ENABLED (owner decision 2026-09-18) blocks writing
// results and activities, i.e. approving. It does not block checks: a check
// still records itself and its candidates, which is what makes them
// reviewable. The switch stays off in an environment until a fresh,
// restore-verified backup of it exists (operational gate, recorded in
// docs/runbooks/gpexe-in-app-import.md); nothing here checks or claims a
// backup.
import { isPoolCheckoutTimeout, pool, query } from "./db.js";
import { otherTeamGpsActive, TEAM_GPS_SYSTEMS } from "./teamGps.js";
import { assertSourceTeamUnfenced, DurableSourceWriteBusy, waitForSourceTeam } from "./sourceLocalWriteFence.js";
import { ApprovalTeamGoneError, canApproveGpexeImport, lockApprovalTeam, lockFencedGpexeTeamAuthority } from "./gpexeImportAccess.js";
import { createGpexeClient, GpexeClientError } from "./gpexeClient.js";
import {
  resolveImportSourceFacts, preflightImportSource, openImportSource, importClientFor, legacyImportClientFor, sameImportSource,
  importSourceIdentity, canonicalSourceTeamId, autoInvalidateImportSource, boundImportSideEffect, AUTO_INVALIDATE_BOUND_MS,
  SourceImportResolveError, SourceAdapterError, PATH_SOURCE_CONNECTION, PATH_LEGACY_ENV, isConnectionConfigurationCode, DIAGNOSTIC_MARK,
  projectStoredDetails, DRILL_PARAMETER_EFFECT, drillParameterEffectOfFullBundle, importRefusal,
  assertImportSourceStillUsable, assertLegacyPathStillOpen,
} from "./sourceImportCredentialResolver.js";
import { buildGpexeImportPlan, GpexeMappingError, GPEXE_ATHLETE_ID_PATTERN, isCanonicalGpexeAthleteId, wholeRowHelperValues } from "./gpexeImportMapper.js";
import { teamSessionTimezone } from "./gpexeTeamTimezoneRead.js";
import { candidateReasons, sessionTypeRequired } from "./gpexeImportReasons.js";
import { isSessionTypeKey } from "./gpexeSessionType.js";
import { recordTeamSessionTypeSuggestion } from "./gpexeSessionTypeSuggestion.js";
import { createFieldCollector } from "./sourceFieldInventory.js";
import { PinnedFieldsError, PINNED_FIELDS_SQL, pinnedFieldsFromKeys, readPinnedFields } from "./sourcePinnedFields.js";
import { candidateState } from "./gpexeImportState.js";
import { normalizeImportAudience, projectBlockedCodes, projectPreview } from "./gpexeImportAudience.js";
import {
  blockedByMapping, buildCandidatePreview, canonicalJson, importTransactionBounds, isImportWaitError, isSessionEndedError, previewLocked, setImportTransactionBounds, sha256Hex,
} from "./gpexeImportPreview.js";
import { nativeSourceConnectionStanding, recordNativeSourceConnectUse, sourceProviderCutoverState } from "./sourceConnectionService.js";
import { lockClubCeiling } from "./clubCeilingLock.js";
import { lockTeamForImport, tryLockTeamForImport } from "./gpexeImportWriter.js";
import { prepareImportCheckLinkStanding } from "./gpexeImportCheckLinkAccess.js";
import { ImportBindingNotActiveError, ImportMappingChangedError, prepareImportMapping, readImportBinding } from "./gpexeImportMapping.js";
import { recordImportObservations } from "./activitySourceObservations.js";
import { createCheckMeter, NOOP_CHECK_METER } from "./gpexeCheckTiming.js";

export const RAW_RETENTION_UNAPPROVED_DAYS = 30;
export const RAW_RETENTION_IMPORTED_DAYS = 90;
export const CHECK_WINDOW_DEFAULT_DAYS = 14;
export const CHECK_WINDOW_MAX_DAYS = 31;
// A running check that has not reported progress for this long is treated as
// abandoned (e.g. the server restarted in the middle of it).
export const CHECK_STALE_AFTER_MINUTES = 15;

export function applyEnabled() {
  return process.env.GPEXE_IMPORT_APPLY_ENABLED === "true";
}

const TEAM_SWITCH_OFF_MESSAGE = "Imports are switched off for this team. Nothing was imported. A platform administrator can turn them on (the club administrator too, once the team is in team mode).";
function teamSwitchRefusal() {
  return refusal(409, "team_import_switch_off", TEAM_SWITCH_OFF_MESSAGE);
}

export function applySwitchInfo() {
  const enabled = applyEnabled();
  return {
    enabled,
    message: enabled
      ? "Approved imports can write results and activities in this environment."
      : "Import writing is switched off in this environment: checks and previews are saved, but no result or activity can be written.",
  };
}

// Tests observe when a background check run has fully ended (whatever the
// outcome), instead of waiting an arbitrary time.
let checkRunObserver = null;
export function setCheckRunObserver(observer) {
  checkRunObserver = observer ?? null;
}

// Tests replace the LEGACY GPEXE client (the environment-token path for a
// team without a new source binding); production always builds the real
// one. It is called only on that path: a team with an active binding never
// reaches it (F3c2g, docs/ai/source-connections-f3c2g-discovery.md section 3).
let clientFactory = () => createGpexeClient();
export function setGpexeClientFactory(factory) {
  clientFactory = factory ?? (() => createGpexeClient());
}
// F3c2g test seam: a hold between the unlocked pre-read of the source path and
// the locked read, so a test can create or end a binding in between and prove
// that the two reads must agree (gpexe_change_busy, no check row).
let preReadHold = null;
export function setImportSourcePreReadHoldForTests(fn) { preReadHold = fn ?? null; }
// A check takes each row's max_v from the details answers it reads anyway (one canary row read per
// session; owner order 2026-10-24). The tests turn it off to compare with every row read.
let maxSpeedFromDetailsForTests = null;
export function setCheckMaxSpeedFromDetailsForTests(value) { maxSpeedFromDetailsForTests = typeof value === "boolean" ? value : null; }
// F3c2g test seam: a fault in place of the COMMIT of the check's start
// transaction (the F2 discipline: a sent COMMIT whose answer is lost never
// becomes "nothing was written").
let checkStartCommitFault = null;
export function setCheckStartCommitFaultForTests(fn) { checkStartCommitFault = fn ?? null; }
export const CHECK_START_COMMIT_BOUND_MS = 15_000;
export const CHECK_START_VERIFY_BOUND_MS = 5_000;
// F3c2g: the resolver's refusal as the route's answer — a stable code, the
// precise reason, no fallback, nothing sent.
function unavailableSource(error) {
  const status = error.code === "team_not_available" ? 404 : (error.status === 503 ? 503 : 409);
  if (status === 404) return new GpexeImportServiceError(404, "not_found", "Not found.");
  const out = new GpexeImportServiceError(status, "source_connection_unavailable", error.message);
  out.details = { reason: error.code };
  return out;
}

export class GpexeImportServiceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function parseDay(value, what) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new GpexeImportServiceError(400, "invalid_window", `${what} must be YYYY-MM-DD.`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || isoDay(d) !== value) throw new GpexeImportServiceError(400, "invalid_window", `${what} is not a real date.`);
  return d;
}

export function resolveCheckWindow({ from, to } = {}, now = new Date()) {
  const toDay = to ? parseDay(to, "to") : new Date(`${isoDay(now)}T00:00:00Z`);
  const fromDay = from ? parseDay(from, "from") : new Date(toDay.getTime() - (CHECK_WINDOW_DEFAULT_DAYS - 1) * 86_400_000);
  const days = Math.round((toDay - fromDay) / 86_400_000) + 1;
  if (days < 1) throw new GpexeImportServiceError(400, "invalid_window", "from must not be after to.");
  if (days > CHECK_WINDOW_MAX_DAYS) throw new GpexeImportServiceError(400, "invalid_window", `a check covers at most ${CHECK_WINDOW_MAX_DAYS} days.`);
  if (toDay.getTime() > new Date(`${isoDay(now)}T00:00:00Z`).getTime() + 86_400_000) {
    throw new GpexeImportServiceError(400, "invalid_window", "to is in the future.");
  }
  return { from: isoDay(fromDay), to: isoDay(toDay) };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

// A settings row is an approved pair, not proof that it is still the
// assigned GPS. A never-bound legacy team keeps its existing path.
export async function gpexeAssignmentBlock(teamId, executor = pool) {
  const { rows } = await executor.query(
    `select source_system, state from training_load.source_team_bindings
      where team_id = $1 and source_system = any($2::text[])
      order by (state = 'active') desc limit 1`, [teamId, TEAM_GPS_SYSTEMS],
  );
  const link = rows[0];
  if (!link) return null;
  if (link.state !== "active") return "ended";
  return link.source_system === "gpexe" ? null : "other_gps";
}

export async function getTeamSettings(teamId, executor = pool) {
  const row = (await executor.query(
    `select s.gpexe_team_id, s.configured_at, s.change_reason,
            coalesce(nullif(u.display_name, ''), u.full_name, u.email) as configured_by_name
       from training_load.gpexe_team_settings s join public.users u on u.id = s.configured_by_user_id
      where s.owner_team_id = $1`,
    [teamId],
  )).rows[0];
  return row
    ? { gpexeTeamId: row.gpexe_team_id, configuredAt: row.configured_at, changeReason: row.change_reason, configuredByName: row.configured_by_name }
    : null;
}

// Every value the connection ever had, newest first. Read-only, and read by
// the route only for a platform admin: a row carries the admin's own note,
// which may name another club or team (same reason the current reason is
// admin-only in /status). The history itself is append-only in the database
// (v22 gpexe_team_settings_history_no_update_delete), so nothing here can
// rewrite it.
export const SETTINGS_HISTORY_LIMIT = 50;

export async function listSettingsHistory(teamId) {
  return (await query(
    `select h.gpexe_team_id, h.configured_at, h.change_reason,
            coalesce(nullif(u.display_name, ''), u.full_name, u.email) as configured_by_name
       from training_load.gpexe_team_settings_history h join public.users u on u.id = h.configured_by_user_id
      where h.owner_team_id = $1
      order by h.configured_at desc, h.id desc
      limit $2`,
    [teamId, SETTINGS_HISTORY_LIMIT],
  )).rows.map((r) => ({
    gpexeTeamId: r.gpexe_team_id, configuredAt: r.configured_at, changeReason: r.change_reason, configuredByName: r.configured_by_name,
  }));
}

export const SETTINGS_LOCK_TIMEOUT_MS = 3_000;
const CHANGE_REASON_MAX = 500;

// What makes a team's GPEXE connection unchangeable. A GPEXE athlete id and a
// GPEXE session id mean something only inside one GPEXE team, while the rows
// below are keyed by the OptiMove team alone - so the same link or candidate
// would silently describe a different person or session under another GPEXE
// team. Each entry is read inside the change's own transaction.
const CHANGE_BLOCKERS = [
  ["a session found by a check", `select 1 from training_load.gpexe_import_candidates where owner_team_id = $1 limit 1`],
  ["a check", `select 1 from training_load.gpexe_import_checks where owner_team_id = $1 limit 1`],
  ["a GPEXE athlete linked to an OptiMove athlete", `select 1 from training_load.gpexe_athlete_links where owner_team_id = $1 limit 1`],
  // Defence in depth: an approval references its candidate
  // (v23 candidate_id ... references gpexe_import_candidates on delete
  // restrict) and a candidate that was imported is never deleted (v22
  // protect_gpexe_import_candidate), so the first entry always answers first
  // and no test can make this one answer alone. It stays for the day a
  // candidate may be purged.
  ["an approved import", `select 1 from training_load.gpexe_import_approvals where owner_team_id = $1 limit 1`],
  ["imported GPEXE data", `select 1 from training_load.metric_source_connections c
     where c.source_system = 'gpexe' and c.owner_scope = 'team' and c.owner_team_id = $1
       and (c.state = 'active' or exists (select 1 from training_load.metric_events e where e.source_connection_id = c.id)) limit 1`],
];

function changeReason(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new GpexeImportServiceError(400, "change_reason_required", "Changing the GPEXE team of a team that is already connected needs a reason.");
  }
  const reason = raw.trim();
  if (reason.length > CHANGE_REASON_MAX) {
    throw new GpexeImportServiceError(400, "change_reason_too_long", `A reason is at most ${CHANGE_REASON_MAX} characters.`);
  }
  return reason;
}

// Connecting a team to its GPEXE team, and changing that connection.
//
// One transaction, under the same team import lock an approval takes, so no
// import can commit between the check below and the write. The same value
// again writes nothing at all: no new history row, and the reason of the
// current value is left alone (a reason can never be rewritten without a real
// change). A different value is refused - with nothing written - as soon as
// anything depends on the current one.
const GPEXE_TEAM_BOUND_MESSAGE = "This team is bound to its GPEXE team through a source connection; the GPEXE team cannot be changed while that binding is active.";
// The canonical GPEXE team id (no leading zeros), the comparison v30 makes.
const canonicalGpexeId = (raw) => (typeof raw === "string" && /^[0-9]{1,12}$/.test(raw) ? raw.replace(/^0+(?=[0-9])/, "") : raw);

// J19 U2a (owner decision D2, 2026-11-04): the active admin of the team's club may approve the
// pair for a team of THEIR club. The right is checked again here, inside the transaction, after
// the team import lock and before anything is read or written: the users row and then the
// role row, each FOR SHARE in its own statement (the revocations' order), the club, the team (still active, still of that
// club) and the club's verified GPEXE connection FOR SHARE. Anything missing is the same 404 as
// a team that does not exist, except the connection, which is its own stable refusal. A club
// admin sets a FIRST pair only: changing one stays with a platform admin.
async function assertClubAdminMayApprovePair(client, { userId, clubId, teamId, sessionToken }) {
  // Two statements, so the order is fixed: the users row, then the role row.
  const userRow = await client.query(`select 1 from public.users where id = $1 and is_active = true for share`, [userId]);
  const right = userRow.rowCount
    ? await client.query(`select 1 from public.user_club_roles where user_id = $1 and club_id = $2 and role = 'club_admin' and is_active = true for share`, [userId, clubId])
    : { rowCount: 0 };
  const club = await client.query(`select 1 from public.clubs where id = $1 and coalesce(is_active, true) for share`, [clubId]);
  const team = await client.query(`select 1 from public.teams where id = $1 and club_id = $2 and coalesce(is_active, true) for share`, [teamId, clubId]);
  if (!right.rowCount || !club.rowCount || !team.rowCount) throw new GpexeImportServiceError(404, "notFound", "Not found.");
  const standing = await nativeSourceConnectionStanding(client, {
    userId, sessionToken, basis: "club_admin", workspace: { type: "club", scopeId: String(clubId) },
  }, clubId);
  if (standing === "missing") throw new GpexeImportServiceError(404, "notFound", "Not found.");
  if (standing !== "allowed") throw new GpexeImportServiceError(403, "forbidden", "Only a platform admin may do this.");
  const connection = await client.query(
    `select 1 from training_load.source_credential_connections
      where owner_club_id = $1 and source_system = 'gpexe' and owner_scope = 'club' and state = 'verified' limit 1 for share`,
    [clubId],
  );
  if (!connection.rowCount) {
    throw new GpexeImportServiceError(409, "source_connection_required", "Your club has no verified GPEXE connection yet. Connect and test it under Settings > Source connections first. Nothing was changed.");
  }
}

// A GPEXE team that is already connected to another OptiMove team. A platform admin is told so (stable
// code, no other team named). A club admin gets a NEUTRAL refusal that does not say whether the id is
// paired anywhere: otherwise any numeric id could be probed for existence across clubs.
function takenError(clubAdminClubId) {
  if (clubAdminClubId) {
    return new GpexeImportServiceError(409, "pair_not_available", "This pair could not be approved. Ask a platform administrator. Nothing was changed.");
  }
  return new GpexeImportServiceError(409, "gpexe_team_taken", "This GPEXE team is already connected to another OptiMove team.");
}

export async function setTeamSettings(teamId, input, { fencedAuthority } = {}) {
  if (!fencedAuthority) return setTeamSettingsOnce(teamId, input);
  if (String(fencedAuthority.access?.teamId) !== String(teamId)) throw refusal(404, "notFound", "Not found.");
  try {
    return await waitForSourceTeam(
      (remainingTime) => setTeamSettingsOnce(teamId, input, { fencedAuthority, remainingTime }),
      SETTINGS_LOCK_TIMEOUT_MS,
    );
  } catch (error) {
    if (error instanceof DurableSourceWriteBusy) {
      throw refusal(409, "gpexe_change_busy", "A GPEXE check, import or connection change is running for this team. Try again when it has finished.");
    }
    throw error;
  }
}

async function setTeamSettingsOnce(teamId, { gpexeTeamId, reason, userId, clubAdminClubId = null, sessionToken = null }, {
  fencedAuthority, remainingTime = () => SETTINGS_LOCK_TIMEOUT_MS,
} = {}) {
  if (typeof gpexeTeamId !== "string" || !/^[0-9]{1,12}$/.test(gpexeTeamId)) {
    throw new GpexeImportServiceError(400, "invalid_gpexe_team_id", "gpexeTeamId must be a numeric GPEXE team id.");
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    // A team whose import or check is running must not make this wait forever.
    await client.query(`set local lock_timeout = '${remainingTime()}ms'`);
    if (clubAdminClubId) await lockClubCeiling(client, [clubAdminClubId], "shared");
    const confirmAccess = fencedAuthority
      ? await lockFencedGpexeTeamAuthority(client, { ...fencedAuthority, userId })
      : null;
    await lockTeamForImport(client, teamId);
    if (confirmAccess) await confirmAccess();
    if (clubAdminClubId) await assertClubAdminMayApprovePair(client, { userId, clubId: clubAdminClubId, teamId, sessionToken });
    if (fencedAuthority) {
      remainingTime();
      await assertSourceTeamUnfenced(client, teamId);
    }
    const current = (await client.query(
      `select gpexe_team_id from training_load.gpexe_team_settings where owner_team_id = $1 for update`,
      [teamId],
    )).rows[0];

    // A club admin writes a FIRST pair only: the same GPEXE team in any spelling ("0981" for "981")
    // is the idempotent answer and never overwrites who approved the pair.
    if (current && (current.gpexe_team_id === gpexeTeamId || (clubAdminClubId && canonicalGpexeId(current.gpexe_team_id) === canonicalGpexeId(gpexeTeamId)))) {
      // Idempotent: nothing is written, so nothing is appended to the history.
      const ownResult = clubAdminClubId ? await getTeamSettings(teamId, client) : null;
      await client.query("commit");
      return clubAdminClubId ? ownResult : getTeamSettings(teamId);
    }
    if (clubAdminClubId && current && canonicalGpexeId(current.gpexe_team_id) !== canonicalGpexeId(gpexeTeamId)) {
      throw new GpexeImportServiceError(409, "pair_change_requires_platform_admin", "This team already has an approved GPEXE team. Changing it is done by a platform administrator (Settings > Data sources). Nothing was changed.");
    }
    if (await otherTeamGpsActive(client, teamId, "gpexe")) {
      throw new GpexeImportServiceError(409, "team_already_bound", "This team already has an active GPS system. Nothing was changed.");
    }
    // F3c2e (owner decision 2026-10-04): the settings row is the approved
    // pair a source binding is made of. While the team has an active gpexe
    // binding the approved GPEXE team cannot change (end the binding first,
    // through the F3c2f Unbind). Checked here under the same team lock the bind
    // holds; the v30 trigger is the database's own backstop.
    if (current && canonicalGpexeId(current.gpexe_team_id) !== canonicalGpexeId(gpexeTeamId)) {
      const bound = await client.query(`select 1 from training_load.source_team_bindings where team_id = $1 and source_system = 'gpexe' and state = 'active'`, [teamId]);
      if (bound.rowCount > 0) throw new GpexeImportServiceError(409, "gpexe_team_bound", GPEXE_TEAM_BOUND_MESSAGE);
    }
    // One GPEXE team feeds at most one OptiMove team: the v22 key is on the raw
    // text, so the same team written with a leading zero is refused here as the
    // same conflict the key answers (the approved pair must stay unambiguous).
    const clash = await client.query(
      `select 1 from training_load.gpexe_team_settings where owner_team_id <> $1 and training_load.gpexe_team_id_canonical(gpexe_team_id) = training_load.gpexe_team_id_canonical($2)`,
      [teamId, gpexeTeamId],
    );
    if (clash.rowCount > 0) throw takenError(clubAdminClubId);

    // A change needs a reason; a first connection may carry one and it is
    // kept (an empty or whitespace-only one is refused either way).
    let why = current ? changeReason(reason) : (typeof reason === "string" && reason.trim() ? changeReason(reason) : null);
    for (const [what, sql] of CHANGE_BLOCKERS) {
      if ((await client.query(sql, [teamId])).rowCount) {
        if (current) {
          throw new GpexeImportServiceError(
            409, "gpexe_team_change_blocked",
            `This team already has ${what} from GPEXE team ${current.gpexe_team_id}. A GPEXE athlete or session id means something only inside its own GPEXE team, so the connection is final.`,
          );
        }
        // No connection recorded, yet something of this team already
        // describes one: a first connection would silently adopt it.
        throw new GpexeImportServiceError(
          409, "gpexe_orphan_data",
          `This team already has ${what} from a GPEXE team that is not recorded. Connecting it now would read that as the new team's own data, so it is refused. There is no procedure for clearing it yet: a platform admin has to decide what happens to that data first (docs/runbooks/gpexe-in-app-import.md, "Refusals when connecting or linking").`,
        );
      }
    }

    await client.query(
      `insert into training_load.gpexe_team_settings (owner_team_id, gpexe_team_id, configured_by_user_id, change_reason) values ($1,$2,$3,$4)
       on conflict (owner_team_id) do update set gpexe_team_id = excluded.gpexe_team_id, configured_by_user_id = excluded.configured_by_user_id,
         configured_at = now(), change_reason = excluded.change_reason`,
      [teamId, gpexeTeamId, userId, why],
    );
    if (clubAdminClubId) await recordNativeSourceConnectUse(client);
    const ownResult = clubAdminClubId ? await getTeamSettings(teamId, client) : null;
    await client.query("commit");
    if (clubAdminClubId) return ownResult;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    if (error.code === "23505" && ["gpexe_team_settings_gpexe_team_id_key", "gpexe_team_settings_canonical_team_id_key"].includes(error.constraint)) {
      throw takenError(clubAdminClubId);
    }
    if (error.code === "23514" && error.constraint === "gpexe_team_settings_bound_team_final") throw new GpexeImportServiceError(409, "gpexe_team_bound", GPEXE_TEAM_BOUND_MESSAGE);
    if (error.code === "55P03" || error.code === "40P01") {
      throw new GpexeImportServiceError(409, "gpexe_change_busy", "A GPEXE check, import or connection change is running for this team. Try again when it has finished.");
    }
    if (error instanceof ApprovalTeamGoneError) throw refusal(404, "notFound", "Not found.");
    if (error instanceof DurableSourceWriteBusy || error instanceof GpexeImportServiceError) throw error;
    // Anything else (a database guard firing, a bug): a stable code, and the
    // database's own text never reaches the caller.
    console.error(`[gpexe] the GPEXE team of ${teamId} could not be set: ${formatDbError(error)}`);
    throw new GpexeImportServiceError(500, "internal_error", "The GPEXE team could not be set; nothing was changed.");
  } finally {
    client.release();
  }
  return getTeamSettings(teamId);
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

export const RETENTION_BATCH_SIZE = 200;
// Tests make the snapshot projection step of a retention run fail, to prove a
// failure there keeps the purge count and an earlier step's error.
let projectionFault = null;
export function setProjectionFaultForTests(fn) { projectionFault = fn ?? null; }
// Tests make the identity purge step fail, to prove a later step never hides it.
let identityPurgeFault = null;
export function setIdentityPurgeFaultForTests(fn) { identityPurgeFault = fn ?? null; }
const RETENTION_MAX_BATCHES = 500;

export async function runRetention(triggerSource) {
  const run = (await query(`insert into training_load.gpexe_retention_runs (trigger_source) values ($1) returning id`, [triggerSource])).rows[0];
  try {
    // Short batches until one comes back smaller than the batch size.
    let purged = 0;
    let identitiesPurged = 0;
    let suppressionsPurged = 0;
    // The identity snapshot (v32) is purged by the same runners (the check,
    // the server's schedule and the CLI), first and on its own: a failure of
    // the raw purge never keeps an expired name or date of birth stored.
    // Counted apart from the raw snapshots.
    let identityError = null;
    try {
      if (identityPurgeFault) await identityPurgeFault();
      for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch += 1) {
        const n = (await query(`select training_load.purge_expired_gpexe_athlete_identities($1) as n`, [RETENTION_BATCH_SIZE])).rows[0].n;
        identitiesPurged += n;
        if (n < RETENTION_BATCH_SIZE) break;
      }
    } catch (error) {
      identityError = error;
    }
    // The 24-hour suppressions in their own step: a failure of the identity
    // purge never keeps them, and the run still reports that failure.
    try {
      for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch += 1) {
        const n = (await query(`select training_load.purge_expired_gpexe_athlete_identity_suppressions($1) as n`, [RETENTION_BATCH_SIZE])).rows[0].n;
        suppressionsPurged += n;
        if (n < RETENTION_BATCH_SIZE) break;
      }
    } catch (error) {
      identityError = identityError ?? error;
    }
    for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch += 1) {
      const n = (await query(`select training_load.purge_expired_gpexe_raw($1) as n`, [RETENTION_BATCH_SIZE])).rows[0].n;
      purged += n;
      if (n < RETENTION_BATCH_SIZE) break;
    }
    // v33: checks that stopped reporting are closed as abandoned (every team)
    // and the staged observations of every check that is no longer running
    // (failed, abandoned, an unknown outcome that did not commit) are
    // discarded; its own bounded step, so a failure here never loses the counts.
    let observationsDiscarded = 0;
    let checksAbandoned = 0;
    let observationsError = null;
    try {
      ({ discarded: observationsDiscarded, abandoned: checksAbandoned } = await sweepCheckStaging());
    } catch (error) {
      observationsError = error;
      console.error(`[gpexe] retention: staged observations not discarded (${error?.code ?? error?.name ?? "unknown"})`);
    }
    // Then every snapshot that is still stored and was never imported keeps
    // only the details fields the importer reads (owner order 2026-10-09), in
    // its own step: a failure here never loses the purge count or an earlier
    // step's error.
    let projected = 0;
    let projectionError = null;
    try {
      if (projectionFault) await projectionFault();
      projected = await projectUnimportedSnapshots();
    } catch (error) {
      projectionError = error;
      // A stable code only: never a snapshot, an id, a metric or a value.
      console.error(`[gpexe] retention projection step failed: ${error instanceof ProjectionStepError ? error.code : "projection_failed"}`);
    }
    const stepError = identityError ?? projectionError ?? observationsError;
    await query(
      `update training_load.gpexe_retention_runs set finished_at = now(), purged_count = $2, error_message = $3 where id = $1`,
      [run.id, purged, stepError ? String(stepError.message).slice(0, 300) : null],
    );
    if (stepError) throw Object.assign(stepError, { retentionRunRecorded: true });
    return { runId: run.id, purged, identitiesPurged, suppressionsPurged, projected, observationsDiscarded, checksAbandoned };
  } catch (error) {
    if (!error?.retentionRunRecorded) {
      await query(`update training_load.gpexe_retention_runs set finished_at = now(), error_message = $2 where id = $1`, [run.id, String(error.message).slice(0, 300)]).catch(() => {});
    }
    throw error;
  }
}

// A stored snapshot of a candidate that was never imported - pending,
// blocked or superseded - reduced to the details fields the importer reads
// (projectStoredDetails). Runs with every retention run (each check, the
// server's schedule, the CLI), so a snapshot stored before the projections
// keeps no unconsumed metric even when no later check supersedes it. An
// imported candidate is never touched (its record stays as it was approved);
// the row's identity, bundle_hash and retention dates stay. The approval
// recomputes its plan from the snapshot, and the mapper reads only those two
// fields, so the preview of a projected snapshot is the same.
//
// Bounded in time, in what it holds and in what one bad row can cost (owner's
// external reviews of 5bd4ee0 and 8a7cee0 and the narrow reviews after them,
// 2026-10-09), because it runs at the start of every check and in the
// scheduled job:
// - ids are listed in keyset pages (id only, never a snapshot) from a cursor
//   kept across runs in this process, so a large backlog makes progress run
//   after run; each page read is its own short read-only transaction;
// - every row is its own short transaction: it locks and reads ONE snapshot
//   with FOR UPDATE SKIP LOCKED (a row another session holds is skipped,
//   never waited on), writes the projection only if it changed, and commits -
//   at most one row lock and one snapshot at a time;
// - every page and row transaction sets SET LOCAL statement_timeout,
//   lock_timeout and idle_in_transaction_session_timeout (the last ends a
//   transaction whose client vanished, so nothing stays open or locked);
// - the run's budget is checked only BEFORE a new page or row is started:
//   when it is spent, nothing new is sent and the step ends cleanly (no
//   error). An operation that has started runs under its own bounds, never
//   cut by the budget - its checkout and statements together within
//   PROJECTION_OPERATION_BOUND_MS (each statement also under the server's
//   statement_timeout), the COMMIT within PROJECTION_COMMIT_BOUND_MS, a
//   ROLLBACK before a sent COMMIT within PROJECTION_ROLLBACK_BOUND_MS - and
//   reports its real outcome: projection_timeout, projection_commit_unknown
//   or projection_failed. A connection whose statement, COMMIT or ROLLBACK did
//   not answer is closed (release(true)) and never awaited again;
// - a row that fails is not retried in the same run: the cursor moves past
//   it and the run goes on with the next row while the budget lasts, at most
//   PROJECTION_FAILURE_CAP failed rows per run. The failed row stays eligible
//   (its retention dates are not touched) and is tried again when a later run
//   reaches it after the cursor wraps at the end of the list;
// - a run that had a failed row is recorded with a stable code and sentence
//   (projection_commit_unknown before projection_timeout before
//   projection_failed) - never a snapshot, an id, a metric or a value - and
//   runRetention keeps the purge count and an earlier step's error.
// So one run's projection step takes at most PROJECTION_RUN_BUDGET_MS plus one
// started operation (10 + 4 + 5 = 19 s with the defaults), whatever the
// backlog.
export const PROJECTION_STATEMENT_TIMEOUT_MS = 2_000;
export const PROJECTION_LOCK_TIMEOUT_MS = 1_000;
export const PROJECTION_IDLE_IN_TRANSACTION_MS = 5_000;
export const PROJECTION_OPERATION_BOUND_MS = 4_000;
export const PROJECTION_COMMIT_BOUND_MS = 5_000;
export const PROJECTION_ROLLBACK_BOUND_MS = 2_000;
export const PROJECTION_RUN_BUDGET_MS = 10_000;
export const PROJECTION_ID_PAGE = 200;
export const PROJECTION_FAILURE_CAP = 3;
const PROJECTION_DEFAULTS = Object.freeze({
  statementTimeoutMs: PROJECTION_STATEMENT_TIMEOUT_MS,
  lockTimeoutMs: PROJECTION_LOCK_TIMEOUT_MS,
  idleInTransactionMs: PROJECTION_IDLE_IN_TRANSACTION_MS,
  operationBoundMs: PROJECTION_OPERATION_BOUND_MS,
  commitBoundMs: PROJECTION_COMMIT_BOUND_MS,
  rollbackBoundMs: PROJECTION_ROLLBACK_BOUND_MS,
  runBudgetMs: PROJECTION_RUN_BUDGET_MS,
  idPage: PROJECTION_ID_PAGE,
  failureCap: PROJECTION_FAILURE_CAP,
});
let projectionBounds = { ...PROJECTION_DEFAULTS };
// The id after which the next run continues (a process-local cursor; it
// wraps to the start when a run reaches the end of the list).
let projectionCursor = null;
// Tests shorten the bounds and hold the checkout, a statement of a row or of
// a page, the COMMIT or the ROLLBACK (each fault gets that client, and a row
// fault also the row's id - test-only, never logged), and observe every
// checked-out client.
let projectionConnectFault = null;
let projectionStatementFault = null;
let projectionPageFault = null;
let projectionCommitFault = null;
let projectionRollbackFault = null;
let projectionClientObserver = null;
export function setProjectionBoundsForTests(bounds = null, { connectFault = null, statementFault = null, pageFault = null, commitFault = null, rollbackFault = null, clientObserver = null, resetCursor = true } = {}) {
  projectionBounds = { ...PROJECTION_DEFAULTS, ...(bounds ?? {}) };
  projectionConnectFault = connectFault;
  projectionStatementFault = statementFault;
  projectionPageFault = pageFault;
  projectionCommitFault = commitFault;
  projectionRollbackFault = rollbackFault;
  projectionClientObserver = clientObserver;
  if (resetCursor) projectionCursor = null;
}
const PROJECTION_MESSAGES = Object.freeze({
  projection_timeout: "The snapshot projection step ran out of time; the next retention run continues it.",
  projection_commit_unknown: "The snapshot projection step could not confirm its last write; the next retention run continues it.",
  projection_failed: "The snapshot projection step failed; the next retention run continues it.",
});
export class ProjectionStepError extends Error {
  constructor(code) {
    super(PROJECTION_MESSAGES[code] ?? PROJECTION_MESSAGES.projection_failed);
    this.name = "ProjectionStepError";
    this.code = PROJECTION_MESSAGES[code] ? code : "projection_failed";
  }
}
const isProjectionTimeout = (error) => error?.code === "57014" || error?.code === "55P03" || error?.code === "25P03"
  || isPoolCheckoutTimeout(error) || /no answer within/.test(String(error?.message));
const toProjectionError = (error) => (error instanceof ProjectionStepError ? error
  : new ProjectionStepError(isProjectionTimeout(error) ? "projection_timeout" : "projection_failed"));
// The code a run reports when several rows failed.
const PROJECTION_CODE_RANK = Object.freeze({ projection_commit_unknown: 3, projection_timeout: 2, projection_failed: 1 });

export async function projectUnimportedSnapshots() {
  const b = projectionBounds;
  const deadline = Date.now() + b.runBudgetMs;
  const budgetLeft = () => deadline - Date.now() > 0;
  const statementBound = b.statementTimeoutMs + 1_000;

  // One started operation (a page read or a row): its checkout and its
  // statements share its own bound, never the run's budget.
  const operation = () => {
    const ends = Date.now() + b.operationBoundMs;
    const cap = (own) => Math.max(1, Math.floor(Math.min(own, ends - Date.now())));
    return { cap };
  };
  // A connection checked out in time; one that arrives after its bound is
  // closed at once, never kept.
  const connect = async (op) => {
    const connecting = Promise.resolve().then(() => (projectionConnectFault ? projectionConnectFault() : pool.connect()));
    try {
      return await withinBound(connecting, op.cap(statementBound));
    } catch (error) {
      connecting.then((late) => late?.release?.(true), () => {});
      throw toProjectionError(error);
    }
  };
  // The server-side bounds of a row's transaction (the id page sets the same
  // three itself).
  const setLocalBounds = async (run, op) => {
    await run(`set local statement_timeout = '${op.cap(b.statementTimeoutMs)}ms'`);
    await run(`set local lock_timeout = '${Math.max(1, Math.floor(b.lockTimeoutMs))}ms'`);
    await run(`set local idle_in_transaction_session_timeout = '${Math.max(1, Math.floor(b.idleInTransactionMs))}ms'`);
  };
  // G2: the pinned set of this run, read with its first id page; until it is known nothing is projected.
  let pinnedFields = null;
  // The id page: a short read-only transaction. Any failure closes the
  // client (a read: nothing to keep or confirm).
  const readIdPage = async (cursor) => {
    const op = operation();
    const client = await connect(op);
    const onError = () => {};
    client.on("error", onError);
    if (projectionClientObserver) projectionClientObserver(client);
    const run = (text, values) => withinBound(client.query(text, values), op.cap(statementBound));
    try {
      await run("begin isolation level read committed read only");
      await run(`set local statement_timeout = '${op.cap(b.statementTimeoutMs)}ms'`);
      await run(`set local lock_timeout = '${Math.max(1, Math.floor(b.lockTimeoutMs))}ms'`);
      await run(`set local idle_in_transaction_session_timeout = '${Math.max(1, Math.floor(b.idleInTransactionMs))}ms'`);
      if (projectionPageFault) {
        const held = Promise.resolve().then(() => projectionPageFault(client));
        held.catch(() => {});
        await withinBound(held, op.cap(statementBound));
      }
      if (pinnedFields === null) {
        try {
          pinnedFields = pinnedFieldsFromKeys((await run(PINNED_FIELDS_SQL, [])).rows.map((r) => r.source_metric_key));
        } catch (error) {
          if (!(error instanceof PinnedFieldsError)) throw error;
          // The set cannot be read as one (a raw write past route C): this run projects nothing - every stored value
          // stays as the check that read it kept it - says so with the stable code, and leaves the purge to run.
          console.warn(`[gpexe] retention: the pinned set was refused (${error.code}); no snapshot is projected in this run`);
          await run("commit");
          client.removeListener("error", onError);
          client.release();
          return null;
        }
      }
      const rows = (await run(
        `select id from training_load.gpexe_import_candidates
          where raw_bundle is not null and status in ('pending', 'blocked', 'superseded') and ($1::uuid is null or id > $1::uuid)
          order by id limit $2`,
        [cursor, b.idPage],
      )).rows;
      await run("commit");
      client.removeListener("error", onError);
      client.release();
      return rows;
    } catch (error) {
      client.release(true);
      throw toProjectionError(error);
    }
  };
  // One row's transaction: lock and read its snapshot, write the projection
  // if it changed, commit. Returns 1 when it wrote, 0 otherwise.
  const projectOne = async (id) => {
    const op = operation();
    const client = await connect(op);
    // Kept on a closed client too: a late socket error never crashes the process.
    const onError = () => {};
    client.on("error", onError);
    if (projectionClientObserver) projectionClientObserver(client);
    let released = false;
    let commitSent = false;
    const destroy = () => {
      if (released) return;
      released = true;
      client.release(true);
    };
    const run = (text, values) => withinBound(client.query(text, values), op.cap(statementBound));
    try {
      await run("begin isolation level read committed");
      await setLocalBounds(run, op);
      if (projectionStatementFault) {
        const held = Promise.resolve().then(() => projectionStatementFault(client, id));
        held.catch(() => {});
        await withinBound(held, op.cap(statementBound));
      }
      const row = (await run(
        `select raw_bundle from training_load.gpexe_import_candidates
          where id = $1 and raw_bundle is not null and status in ('pending', 'blocked', 'superseded')
          for update skip locked`,
        [id],
      )).rows[0];
      let wrote = 0;
      if (row) {
        const next = projectStoredDetails(row.raw_bundle, pinnedFields);
        if (canonicalJson(next) !== canonicalJson(row.raw_bundle)) {
          // The row is locked by this transaction: the status guard is the
          // last word, never an imported row.
          const done = await run(
            `update training_load.gpexe_import_candidates set raw_bundle = $2
              where id = $1 and status in ('pending', 'blocked', 'superseded')`,
            [id, next],
          );
          wrote = done.rowCount;
        }
      }
      // The COMMIT under its own bound (the F2 discipline): once sent, its
      // outcome may be unknown; the client is then closed and nothing is
      // awaited on it again.
      commitSent = true;
      const committing = Promise.resolve().then(() => (projectionCommitFault ? projectionCommitFault(client) : client.query("commit")));
      committing.catch(() => {});
      try {
        await withinBound(committing, b.commitBoundMs);
      } catch {
        destroy();
        throw new ProjectionStepError("projection_commit_unknown");
      }
      return wrote;
    } catch (error) {
      if (!commitSent) {
        // A bounded ROLLBACK before any COMMIT was sent; a ROLLBACK that does
        // not answer closes the client (the server ends the transaction, and
        // idle_in_transaction_session_timeout ends it if that never arrives).
        const rolling = Promise.resolve().then(() => (projectionRollbackFault ? projectionRollbackFault(client) : client.query("rollback")));
        rolling.catch(() => {});
        try {
          await withinBound(rolling, b.rollbackBoundMs);
        } catch {
          destroy();
        }
      }
      // A statement that timed out or did not answer: never reuse the client.
      if (isProjectionTimeout(error)) destroy();
      throw toProjectionError(error);
    } finally {
      if (!released) {
        released = true;
        client.removeListener("error", onError);
        client.release();
      }
    }
  };

  let projected = 0;
  let failed = 0;
  let failure = null;
  const fail = (error) => {
    failed += 1;
    if (!failure || PROJECTION_CODE_RANK[error.code] > PROJECTION_CODE_RANK[failure.code]) failure = error;
  };
  pages: for (let page = 0; page < RETENTION_MAX_BATCHES; page += 1) {
    // The budget is checked only before something new is started.
    if (!budgetLeft()) break;
    let ids;
    try {
      ids = await readIdPage(projectionCursor);
    } catch (error) {
      // No ids to move past: the step stops here with the page's own outcome.
      fail(error);
      break;
    }
    // G2: the pinned set was refused - nothing is projected in this run, the cursor stays.
    if (ids === null) break;
    if (!ids.length) {
      // The end of the list: the next run starts from the beginning.
      projectionCursor = null;
      break;
    }
    for (const { id } of ids) {
      if (!budgetLeft() || failed >= b.failureCap) break pages;
      try {
        projected += await projectOne(id);
      } catch (error) {
        // Recorded for the run; the row is not retried in this run and the
        // cursor moves past it, so later rows are not starved.
        fail(error);
      }
      projectionCursor = id;
    }
    if (ids.length < b.idPage) {
      // The end of the list, also when the cap was reached on its last row.
      projectionCursor = null;
      break;
    }
    if (failed >= b.failureCap) break;
  }
  if (failure) throw failure;
  return projected;
}

export const RETENTION_INTERVAL_HOURS = 6;

// In the web server process only (see server.js). Timers are unref'd, and a
// failure is logged and recorded in gpexe_retention_runs, never thrown.
export function startGpexeRetentionSchedule({ intervalHours = RETENTION_INTERVAL_HOURS, startupDelayMs = 30_000 } = {}) {
  const tick = (trigger) => runRetention(trigger).catch((error) => console.error(`[gpexe] retention (${trigger}) failed: ${formatDbError(error)}`));
  const first = setTimeout(() => tick("startup"), startupDelayMs);
  first.unref();
  const every = setInterval(() => tick("interval"), intervalHours * 3_600_000);
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

// What a platform admin (and the runbook) watches: expired snapshots that are
// still stored must be 0; the last successful purge must be recent.
export async function retentionStatus() {
  const counts = (await query(
    `select count(*) filter (where raw_bundle is not null)::int as stored,
            count(*) filter (where raw_bundle is not null and raw_expires_at <= now())::int as expired_not_purged,
            min(raw_expires_at) filter (where raw_bundle is not null) as next_expiry
     from training_load.gpexe_import_candidates`,
  )).rows[0];
  const lastOk = (await query(
    `select finished_at, trigger_source, purged_count from training_load.gpexe_retention_runs
     where finished_at is not null and error_message is null order by finished_at desc limit 1`,
  )).rows[0] ?? null;
  const lastFailed = (await query(
    `select finished_at, trigger_source, error_message from training_load.gpexe_retention_runs
     where error_message is not null order by finished_at desc limit 1`,
  )).rows[0] ?? null;
  const identities = (await query(
    `select count(*)::int as stored, count(*) filter (where expires_at <= now())::int as expired_not_purged from training_load.gpexe_athlete_identities`,
  )).rows[0];
  const suppressions = (await query(
    `select count(*) filter (where retry_after <= now())::int as expired_not_purged from training_load.gpexe_athlete_identity_suppressions`,
  )).rows[0];
  return {
    storedIdentities: identities.stored,
    expiredIdentitiesNotPurged: identities.expired_not_purged,
    expiredSuppressionsNotPurged: suppressions.expired_not_purged,
    storedSnapshots: counts.stored,
    expiredNotPurged: counts.expired_not_purged,
    nextExpiry: counts.next_expiry,
    lastSuccessfulRun: lastOk ? { at: lastOk.finished_at, trigger: lastOk.trigger_source, purged: lastOk.purged_count } : null,
    lastFailedRun: lastFailed ? { at: lastFailed.finished_at, trigger: lastFailed.trigger_source, error: lastFailed.error_message } : null,
    healthy: counts.expired_not_purged === 0 && identities.expired_not_purged === 0 && suppressions.expired_not_purged === 0,
  };
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

// F3c2g: the precise code of a failed check stays in the database; on the API
// a code that describes the team's source connection (the resolver's set) is
// shown to an administrator of the platform or of the team's club only. A
// coach sees the stable code and the sentence to contact an administrator —
// the same rule as the 409 of a check start. General source answers and team
// facts are shown to everyone as they are.
export const COACH_CONNECTION_MESSAGE = "The team's source connection cannot be used right now; contact an administrator.";
// A refused answer's sanitized shape description (the adapter's " Diagnostic: "
// suffix) is for an administrator; a coach gets the sentence before it.
function messageFor(message, adminViewer) {
  if (adminViewer || typeof message !== "string") return message;
  const at = message.indexOf(DIAGNOSTIC_MARK);
  return at === -1 ? message : message.slice(0, at);
}
function checkView(row, { adminViewer = false } = {}) {
  const masked = Boolean(row.error_code) && !adminViewer && isConnectionConfigurationCode(row.error_code);
  return {
    id: row.id,
    status: row.status,
    window: { from: row.window_from, to: row.window_to },
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    sessionsSeen: row.sessions_seen,
    candidatesNew: row.candidates_new,
    candidatesChanged: row.candidates_changed,
    candidatesUnchanged: row.candidates_unchanged,
    error: row.error_code
      ? (masked ? { code: "source_connection_unavailable", message: COACH_CONNECTION_MESSAGE } : { code: row.error_code, message: messageFor(row.error_message, adminViewer) })
      : null,
  };
}

export async function getCheck(teamId, checkId, { adminViewer = false } = {}) {
  const row = (await query(`select * from training_load.gpexe_import_checks where id = $1 and owner_team_id = $2`, [checkId, teamId])).rows[0];
  return row ? checkView(row, { adminViewer }) : null;
}

export async function latestCheck(teamId, { adminViewer = false } = {}) {
  const row = (await query(`select * from training_load.gpexe_import_checks where owner_team_id = $1 order by started_at desc limit 1`, [teamId])).rows[0];
  return row ? checkView(row, { adminViewer }) : null;
}

// The team's newest check that succeeded (the coach Imports screen: which days the sessions shown were last found for),
// beside the latest check of any outcome. The same for every viewer of the status; no error and no counts.
export async function lastSucceededCheck(teamId) {
  const row = (await query(
    `select id, window_from, window_to, finished_at from training_load.gpexe_import_checks
      where owner_team_id = $1 and status = 'succeeded' order by started_at desc limit 1`,
    [teamId],
  )).rows[0];
  return row ? { id: row.id, window: { from: row.window_from, to: row.window_to }, finishedAt: row.finished_at } : null;
}

// Starts a check and returns it right away; the fetch runs in the
// background (GPEXE can take minutes). `wait` is for tests and the CLI.
async function preflightCheckSource(executor, teamId) {
  const settings = await getTeamSettings(teamId, executor);
  if (!settings) throw new GpexeImportServiceError(409, "gpexe_team_not_configured", "No GPEXE team is configured for this team yet.");
  // F3c2g: which path this check reads through is decided once, under the
  // team lock below; this unlocked pre-read only fails early and decides
  // whether the legacy client is built at all. A team with an active source
  // binding never builds it, so the environment token is never read for it.
  let preFacts;
  try {
    preFacts = await resolveImportSourceFacts(executor, { teamId });
  } catch (error) {
    if (error instanceof SourceImportResolveError) throw unavailableSource(error);
    throw error;
  }
  let client = null;
  if (preFacts.path === PATH_LEGACY_ENV) {
    try {
      client = clientFactory();
    } catch (error) {
      if (error instanceof GpexeClientError && error.code === "token_missing") {
        throw new GpexeImportServiceError(503, "gpexe_token_missing", "The server has no GPEXE token configured.");
      }
      throw error;
    }
  } else {
    // The key ring is proven BEFORE the check row exists (key_missing answers
    // here, nothing written) — without a decrypt: the plaintext is
    // materialised once, after COMMIT, right before the first request.
    try {
      preflightImportSource(preFacts);
    } catch (error) {
      if (error instanceof SourceImportResolveError) throw unavailableSource(error);
      throw error;
    }
  }
  return { gpexeTeamId: settings.gpexeTeamId, preFacts, client };
}

async function abandonStaleChecks(executor, teamId) {
  await executor.query(
    `update training_load.gpexe_import_checks
        set status = 'failed', finished_at = now(), error_code = 'abandoned',
            error_message = 'The check stopped reporting progress (for example the server restarted).'
      where owner_team_id = $1 and status = 'running' and heartbeat_at < now() - make_interval(mins => $2)`,
    [teamId, CHECK_STALE_AFTER_MINUTES],
  );
}

async function prepareCheckLinkWriter(client, teamId, userId, staffAccess, word) {
  if (!staffAccess) return { takeTeam: () => lockTeamForImport(client, teamId) };
  if (String(staffAccess.teamId) !== String(teamId) || String(staffAccess.userId) !== String(userId)) {
    throw refusal(404, "notFound", "Not found.");
  }
  const confirm = await prepareImportCheckLinkStanding(client, staffAccess, word);
  if (!confirm) throw refusal(404, "notFound", "Not found.");
  return {
    async takeTeam() {
      if (!await confirm.takeTeam()) throw refusal(404, "notFound", "Not found.");
    },
    async requireCurrentSession() {
      if (!await confirm.currentSession()) throw refusal(404, "notFound", "Not found.");
    },
  };
}

async function lockCheckLinkWriter(client, teamId, userId, staffAccess, word) {
  const checked = await prepareCheckLinkWriter(client, teamId, userId, staffAccess, word);
  await checked.takeTeam();
  return checked.requireCurrentSession;
}

async function recordImportCheckLinkUse(client) {
  const { rows: [row] } = await client.query(`
    with first_use as (
      update training_load.import_check_link_bridge_use
         set first_checked_write_at = clock_timestamp()
       where singleton and first_checked_write_at is null
    )
    select exists(select from training_load.import_check_link_bridge_use where singleton) as available
  `);
  if (!row.available) throw new Error("Imports Check and Link bridge evidence is missing");
}

export async function startCheck(teamId, input, { useDurableSourceFence = false, fencedCheckAuthority, checkCutover = false } = {}) {
  if (fencedCheckAuthority && String(fencedCheckAuthority.access?.teamId) !== String(teamId)) {
    throw refusal(404, "notFound", "Not found.");
  }
  if (!fencedCheckAuthority && (!useDurableSourceFence || !input.staffAccess)) return startCheckOnce(teamId, input);
  try {
    return await waitForSourceTeam(
      remainingTime => startCheckOnce(teamId, input, { remainingTime, fencedCheckAuthority, checkCutover }),
      SETTINGS_LOCK_TIMEOUT_MS,
    );
  } catch (error) {
    if (!(error instanceof DurableSourceWriteBusy)) throw error;
    throw new GpexeImportServiceError(409, "gpexe_change_busy", "A GPEXE check, import or connection change is running for this team. Try again when it has finished.");
  }
}

async function startCheckOnce(teamId, { userId, window, wait = false, adminViewer = false, staffAccess = null }, { remainingTime, fencedCheckAuthority, checkCutover = false } = {}) {
  // The check's timing (P0): in memory, one closed-grammar line when the check
  // ends; a start refused before the check row exists writes no line.
  const meter = createCheckMeter();
  // Legacy callers still preflight before acquiring the team lock. The opt-in
  // staff branch first proves authority before inspecting or preparing the source.
  let gpexeTeamId, preFacts, client;
  if (!staffAccess) ({ gpexeTeamId, preFacts, client } = await preflightCheckSource(pool, teamId));

  if (preReadHold) await preReadHold();
  if (!staffAccess && !fencedCheckAuthority) await abandonStaleChecks({ query }, teamId);
  // The check's own GPEXE team is decided here, in a short transaction under
  // the same team import lock a settings change takes, and written on the
  // check row. So a check and a change of the connection can never overlap:
  // whichever takes the lock first wins, and a check that exists then blocks
  // the change. No GPEXE request is made while this transaction is open.
  let row;
  let facts;
  const lockClient = await pool.connect();
  let lockReleased = false;
  let commitSent = false;
  let commitUnanswered = false;
  // The server may end this client while a bounded COMMIT is awaited; the
  // listener keeps that from crashing the process (removed before release).
  const onLockClientError = () => {};
  lockClient.on("error", onLockClientError);
  try {
    // READ COMMITTED is pinned: the locked read below must take its snapshot
    // after the advisory wait, not at the transaction's first statement.
    await lockClient.query("begin isolation level read committed");
    await lockClient.query(`set local lock_timeout = '${remainingTime?.() ?? SETTINGS_LOCK_TIMEOUT_MS}ms'`);
    const cutover = checkCutover ? await sourceProviderCutoverState(lockClient, true) : null;
    const useFence = cutover?.started ?? Boolean(remainingTime);
    const confirmSourcesAccess = useFence && !staffAccess && fencedCheckAuthority
      ? await lockFencedGpexeTeamAuthority(lockClient, { ...fencedCheckAuthority, userId })
      : null;
    const requireCurrentSession = await lockCheckLinkWriter(lockClient, teamId, userId, staffAccess, "import.check");
    if (confirmSourcesAccess) await confirmSourcesAccess();
    if (cutover?.test_only) {
      if (staffAccess) await requireCurrentSession();
      throw new GpexeImportServiceError(409, "try_again", "Import Check is paused while the source connection is being tested.");
    }
    remainingTime?.();
    if (useFence) await assertSourceTeamUnfenced(lockClient, teamId);
    if (staffAccess) ({ gpexeTeamId, preFacts, client } = await preflightCheckSource(lockClient, teamId));
    const locked = (await lockClient.query(
      `select gpexe_team_id from training_load.gpexe_team_settings where owner_team_id = $1`,
      [teamId],
    )).rows[0];
    if (!locked) throw new GpexeImportServiceError(409, "gpexe_team_not_configured", "No GPEXE team is configured for this team yet.");
    gpexeTeamId = locked.gpexe_team_id;
    // F3c2g: the authoritative path, under the same lock a bind, an Unbind, a
    // Test / Reconnect and a Settings change take. A binding that appeared or
    // ended since the pre-read is a change in flight: retry, never a check
    // that half-used either path.
    try {
      facts = await resolveImportSourceFacts(lockClient, { teamId, captureProviderWitness: Boolean(fencedCheckAuthority) });
    } catch (error) {
      // A binding that ended between the pre-read and the lock is a change in
      // flight (retry), like any other disagreement below.
      if (error instanceof SourceImportResolveError && error.code === "binding_ended" && preFacts.path === PATH_SOURCE_CONNECTION) {
        throw new GpexeImportServiceError(409, "gpexe_change_busy", "The team's source binding changed while the check was being started. Try again.");
      }
      if (error instanceof SourceImportResolveError) throw unavailableSource(error);
      throw error;
    }
    if (!sameImportSource(preFacts, facts)) {
      throw new GpexeImportServiceError(409, "gpexe_change_busy", "The team's source binding changed while the check was being started. Try again.");
    }
    if (facts.path === PATH_SOURCE_CONNECTION && facts.sourceTeamId !== canonicalSourceTeamId("gpexe", gpexeTeamId)) {
      throw unavailableSource(new SourceImportResolveError("team_setting_mismatch", "The team's active source binding does not name its approved source team; nothing was read."));
    }
    // v31: the check row records the path it reads through and, on the
    // binding path, the connection, binding, source team and host key — in
    // this same locked INSERT, final from creation. Never a credential.
    if (staffAccess) {
      await requireCurrentSession();
    }
    if (staffAccess || fencedCheckAuthority) await abandonStaleChecks(lockClient, teamId);
    const onConnection = facts.path === PATH_SOURCE_CONNECTION;
    row = (await lockClient.query(
      `insert into training_load.gpexe_import_checks
         (owner_team_id, requested_by_user_id, window_from, window_to, gpexe_team_id, source_path, source_connection_id, source_binding_id, source_team_id, source_host_key)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
      [teamId, userId, window.from, window.to, gpexeTeamId, onConnection ? PATH_SOURCE_CONNECTION : PATH_LEGACY_ENV,
        onConnection ? facts.connectionId : null, onConnection ? facts.bindingId : null, onConnection ? facts.sourceTeamId : null, onConnection ? facts.hostKey : null],
    )).rows[0];
    if (staffAccess) {
      await recordImportCheckLinkUse(lockClient);
      await requireCurrentSession();
    }
    // The COMMIT is awaited under a bound (the F2 discipline): once it was
    // sent, the answer never says "nothing was written" — the row is looked
    // for on a fresh connection below.
    commitSent = true;
    const commit = checkStartCommitFault ? checkStartCommitFault(lockClient) : lockClient.query("commit");
    commit.catch(() => {});
    await boundImportSideEffect(commit, CHECK_START_COMMIT_BOUND_MS);
  } catch (error) {
    if (commitSent) {
      // Nothing more is awaited on this client (a ROLLBACK would queue behind
      // the unanswered COMMIT): it is destroyed, and the server ends the
      // transaction with the connection if the COMMIT had not landed.
      commitUnanswered = true;
      lockClient.removeListener("error", onLockClientError);
      lockClient.release(true);
      lockReleased = true;
      console.error(`[gpexe] the COMMIT of check ${row.id} (team ${teamId}) was not confirmed (${error?.code ?? error?.name ?? ""}); looking for the row`);
    } else {
      await lockClient.query("rollback").catch(() => {});
      if (error instanceof DurableSourceWriteBusy) throw error;
      if (error instanceof ApprovalTeamGoneError) throw refusal(404, "notFound", "Not found.");
      if (error.code === "23505") throw new GpexeImportServiceError(409, "check_already_running", "A check is already running for this team.");
      if (error.code === "55P03" || error.code === "40P01") {
        throw new GpexeImportServiceError(409, "gpexe_change_busy", "A GPEXE check, import or connection change is running for this team. Try again when it has finished.");
      }
      // The database's own refusal of the legacy path for a team that has or
      // had a binding (v31). The resolver decided the legacy path under this
      // very lock, so the guard can only fire when the two disagree — the
      // answer is the same as for any other disagreement: retry, nothing
      // written (a backstop; the application cannot reach it on its own path,
      // so no route test proves it).
      if (error.code === "23514" && error.constraint === "gpexe_import_checks_legacy_path_never_bound") {
        throw new GpexeImportServiceError(409, "gpexe_change_busy", "The team's source binding changed while the check was being started. Try again.");
      }
      if (error instanceof GpexeImportServiceError || error instanceof DurableSourceWriteBusy) throw error;
      console.error(`[gpexe] the check of ${teamId} could not be started: ${formatDbError(error)}`);
      throw new GpexeImportServiceError(500, "internal_error", "The check could not be started; nothing was written.");
    }
  } finally {
    lockClient.removeListener("error", onLockClientError);
    if (!lockReleased) { lockClient.release(); lockReleased = true; }
  }
  // Only an UNANSWERED COMMIT is verified (the flag is set in that branch
  // alone): after a confirmed COMMIT no read may turn the answer into a
  // failure (the F2 rule), and nothing is logged.
  if (commitUnanswered && !(await rowConfirmed(row.id))) {
    meter.outcome("start_unconfirmed", "check_outcome_unknown");
    meter.emit();
    throw new GpexeImportServiceError(503, "check_outcome_unknown", "The database did not confirm the start of this check. Read the team's checks before starting another one; nothing was sent to the source.");
  }

  // F3c2g: the binding path opens its read context only now — after COMMIT,
  // before the first request — and the check row says where the run stopped
  // if that fails (nothing of the environment token is tried instead). The
  // legacy path is wrapped so that a binding appearing mid-run stops it.
  let source = null;
  // I1: the names of the fields this check's answers carry (never a value), written by its finalization.
  let fieldInventory = null;
  if (facts.path === PATH_SOURCE_CONNECTION) {
    try {
      fieldInventory = { collector: createFieldCollector(), connectionId: facts.connectionId };
      // G2: the pinned set, read once before the first request and frozen for this check (a field created while it
      // runs is not kept by it). A name a check cannot keep, or too many, stops the check here.
      let pinnedFields;
      try {
        pinnedFields = await readPinnedFields(query);
      } catch (error) {
        if (error instanceof PinnedFieldsError) throw importRefusal(error.code);
        throw error;
      }
      // A check honours the source's rate limit once (Retry-After within the
      // resolver's maximum); an identity load never waits.
      source = openImportSource(facts, { meter, rateLimitRetry: true, checkBundle: { maxSpeedFromDetails: maxSpeedFromDetailsForTests ?? true }, observeFields: fieldInventory.collector.observe, pinnedFields });
      client = importClientFor(source, { meter });
    } catch (error) {
      const code = error instanceof SourceImportResolveError ? error.code : "internal_error";
      if (!(error instanceof SourceImportResolveError)) console.error(`[gpexe] check ${row.id} could not open its source connection: ${error?.code ?? error?.name ?? ""}`);
      try {
        await query(
          `update training_load.gpexe_import_checks set status = 'failed', finished_at = now(), error_code = $2, error_message = $3 where id = $1 and status = 'running'`,
          [row.id, code, error instanceof SourceImportResolveError ? error.message : "The check could not open its source connection."],
        );
        meter.outcome("failed", code);
        meter.emit();
        return checkView((await query(`select * from training_load.gpexe_import_checks where id = $1`, [row.id])).rows[0], { adminViewer });
      } catch (writeError) {
        // The row stays running until the stale sweep closes it; the answer
        // says so instead of claiming an outcome.
        console.error(`[gpexe] check ${row.id} could not be marked failed (${code}): ${writeError?.code ?? ""}`);
        meter.outcome("unknown", code);
        meter.emit();
        return checkView(row, { adminViewer });
      }
    }
  } else {
    client = legacyImportClientFor(facts, client, { meter });
    meter.untracked();
  }
  const identity = importSourceIdentity(facts);
  console.info(`[gpexe] check ${row.id} of team ${teamId} reads through ${identity.path}${identity.path === PATH_SOURCE_CONNECTION ? ` (connection ${identity.connectionId}, binding ${identity.bindingId}, source team ${identity.sourceTeamId})` : " (GPEXE_API_TOKEN, a team without a source binding)"}`);
  const job = runCheck(row.id, { teamId, userId, gpexeTeamId, window, gpexe: client, source, legacy: facts.path === PATH_LEGACY_ENV ? facts : null, importPath: identity, meter, fieldInventory });
  if (wait) await job;
  else job.catch((error) => console.error(`[gpexe] check ${row.id} failed outside its own handler: ${error?.name}`));
  return checkView(wait ? (await query(`select * from training_load.gpexe_import_checks where id = $1`, [row.id])).rows[0] : row, { adminViewer });
}

// After an unconfirmed COMMIT of a check's start: is the row there? A fresh
// connection, a bounded wait; an unreadable answer counts as "not confirmed".
async function rowConfirmed(checkId) {
  try {
    const r = await boundImportSideEffect(query(`select 1 from training_load.gpexe_import_checks where id = $1`, [checkId]), CHECK_START_VERIFY_BOUND_MS);
    if (r.rowCount === 1) console.warn(`[gpexe] check ${checkId}: the COMMIT of its start was not confirmed, but the row exists; the check runs.`);
    return r.rowCount === 1;
  } catch {
    return false;
  }
}

// Thrown when the check's own row is no longer 'running' (a later check
// closed it as abandoned): this run stops and writes nothing more.
class CheckClosedElsewhere extends Error {}

// Every write to the check row is conditional on it still running, so a run
// that was closed from outside can neither keep going nor end up
// 'succeeded' over an 'abandoned'.
async function heartbeat(checkId, counts) {
  const r = await query(
    `update training_load.gpexe_import_checks
        set heartbeat_at = now(), sessions_seen = $2, candidates_new = $3, candidates_changed = $4, candidates_unchanged = $5
      where id = $1 and status = 'running'`,
    [checkId, counts.sessions, counts.new, counts.changed, counts.unchanged],
  );
  if (r.rowCount === 0) throw new CheckClosedElsewhere();
}

async function runCheck(checkId, options) {
  try {
    return await runCheckBody(checkId, options);
  } finally {
    // The check's one timing line, whatever the outcome (the meter never throws).
    (options.meter ?? NOOP_CHECK_METER).emit();
    if (checkRunObserver) checkRunObserver(checkId);
  }
}

async function runCheckBody(checkId, { teamId, userId, gpexeTeamId, window, gpexe, source = null, legacy = null, importPath = null, meter = NOOP_CHECK_METER, fieldInventory = null }) {
  const counts = { sessions: 0, new: 0, changed: 0, unchanged: 0 };
  // Every heartbeat, timed (the meter never throws; the heartbeat's own error
  // is passed on unchanged).
  const beat = async () => {
    const started = meter.start();
    try {
      await heartbeat(checkId, counts);
    } finally {
      meter.heartbeat(started);
    }
  };
  const alive = beat;
  // The binding path's adapter sends many requests per operation; every
  // response reports progress, as the legacy client does per request, so a
  // slow source never makes a live check look abandoned. This ping never
  // throws: the throwing alive() calls below decide whether the run goes on.
  if (source) source.setRequestProgress(async () => { try { await beat(); } catch { /* alive() decides */ } });
  // Before the one repeat of a rate-limited request: the throwing alive(), so a
  // check closed elsewhere (abandoned) during the wait sends nothing more.
  if (source) source.setBeforeRateLimitRetry(alive);
  try {
    // Every check is also a retention run, so expired snapshots go even when
    // no scheduler ran; a failure here must not stop the check.
    const retentionStarted = meter.start();
    await runRetention("check").catch((error) => console.error(`[gpexe] retention during check failed: ${formatDbError(error)}`));
    meter.retention(retentionStarted);
    const sessions = await gpexe.listTeamSessions({ gpexeTeamId, fromDay: window.from, toDay: window.to, onProgress: alive });
    meter.sessionsFound(sessions.length);
    await alive();
    for (const [index, session] of sessions.entries()) {
      // A heartbeat after every GPEXE request: one slow session must not look
      // like a dead check. The 1-based position in this check's own list (never
      // an id) lets an administrator's description name the session that failed.
      const bundle = await gpexe.fetchSessionBundle({ gpexeTeamId, sessionId: session.id, sessionPosition: index + 1, onProgress: alive });
      await alive();
      // The drill-parameter effect: from the binding path's adapter (it saw the
      // full drill answers), or from the legacy bundle's full drill maps.
      let drillParameterEffect;
      try {
        drillParameterEffect = source ? (bundle[DRILL_PARAMETER_EFFECT] ?? null) : drillParameterEffectOfFullBundle(bundle);
      } catch (error) {
        // A drill answer the guard cannot compare (too deep, too large, a
        // prototype-like key): as on the binding path, the drill set is
        // incomplete - one sentence, no word about the comparison.
        if (error instanceof SourceAdapterError && error.reason === "answer_fingerprint_refused") throw importRefusal("drill_set_incomplete");
        throw error;
      }
      if (drillParameterEffect === "not_distinguishable") {
        throw importRefusal("drill_parameter_effect_not_distinguishable");
      }
      if (!["not_required", "confirmed", "not_observed"].includes(drillParameterEffect)) drillParameterEffect = null;
      const kind = await recordCandidate(checkId, { teamId, userId, bundle, drillParameterEffect, importPath, meter });
      counts.sessions += 1;
      counts[kind] += 1;
      meter.sessionDone(bundle);
      await alive();
    }
    // One atomic finalization publishes what this check saw, supersedes what
    // it replaced or no longer confirms, and marks it succeeded (v33).
    const finalizeStarted = meter.start();
    try {
      await finalizeCheck(checkId, { teamId, window, withdraw: Boolean(source), source, legacy, sessionsSeen: counts.sessions, fieldInventory });
    } finally {
      meter.finalize(finalizeStarted);
    }
    meter.outcome("succeeded");
  } catch (error) {
    if (error instanceof CheckClosedElsewhere) {
      meter.outcome("closed_elsewhere");
      return;
    }
    // A known refusal carries its own stable code and our own sentence (an
    // adapter never passes the source's text on); anything else is logged by
    // name only. On the binding path a refused credential also moves the
    // connection to needs_reconnect (one auto_invalidate audit row, basis
    // system) — and nothing falls back to the environment token.
    const known = error instanceof GpexeClientError || error instanceof SourceAdapterError || error instanceof SourceImportResolveError;
    if (!known) console.error(`[gpexe] check ${checkId} failed: ${formatDbError(error)}`);
    // The stable code the row gets, never a message (the meter writes `other`
    // for a code outside its closed set). A finalization whose COMMIT was not
    // confirmed may have landed: its outcome is unknown, never "failed".
    meter.outcome(known && error.code === "check_finalize_outcome_unknown" ? "unknown" : "failed", known ? error.code : "internal_error");
    await query(
      `update training_load.gpexe_import_checks set status = 'failed', finished_at = now(), error_code = $2, error_message = $3,
              sessions_seen = $4, candidates_new = $5, candidates_changed = $6, candidates_unchanged = $7
        where id = $1 and status = 'running'`,
      [checkId, known ? error.code : "internal_error", known ? error.message : "The check failed on the server.", counts.sessions, counts.new, counts.changed, counts.unchanged],
    );
    // Only after the check's own outcome is written, and never changing it:
    // on the binding path a refused credential (401, source_auth_rejected)
    // moves the connection to needs_reconnect with one auto_invalidate audit
    // row (basis system). A 403 (source_access_refused) keeps the state: one
    // resource the credential may not read is not a refused credential (the
    // F3c2e bind rule for a team it cannot see). Every step inside is bounded
    // (connect, statements, COMMIT, rollback); the outer bound here only
    // detaches the run from a side effect that outlives all of them — the
    // detached work still ends on its own bounds and releases its client.
    if (source && error?.code === "source_auth_rejected") {
      await boundImportSideEffect(autoInvalidateImportSource(source, { errorCode: "source_auth_rejected" }), 3 * AUTO_INVALIDATE_BOUND_MS + 15_000).catch(() => false);
    }
    // v33: nothing of this check was published; its staged observations go.
    await discardCheckObservations(checkId);
  }
}

function sessionStartInstant(bundle) {
  const raw = bundle?.teamSession?.start_timestamp;
  if (typeof raw !== "string") return null;
  const d = new Date(`${raw.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// One session of a check: stage what the check saw (v33). Returns "new",
// "changed" or "unchanged" against the team's published candidates - read
// only, nothing of them changes while the check runs. The observation (the
// snapshot, its hash, the preview, the status it would have, the drill
// effect) is written to gpexe_import_check_observations, bound to this
// running check; the finalization publishes it, or it is discarded with the
// check. So a running, failed or outcome-unknown check never changes a
// published candidate, never shows a new one and never withdraws one.
async function recordCandidate(checkId, { teamId, userId, bundle, drillParameterEffect = null, importPath = null, meter = NOOP_CHECK_METER }) {
  // Timed as staging: the hash here and the read and insert below; as
  // preview: the dry run with its connection (the meter never throws).
  const hashStarted = meter.start();
  const sessionId = String(bundle.teamSession.id);
  const bundleHash = sha256Hex(canonicalJson(bundle));
  meter.staging(hashStarted);

  // The dry run needs its own connection outside any transaction.
  const previewStarted = meter.start();
  let preview;
  let previewHash;
  try {
    const previewClient = await pool.connect();
    // Switch condition 2: the server may end this session while it is checked
    // out (the preview's idle-in-transaction bound, a kill); the listener keeps
    // that from ending the process (removed before release). A bounded wait or
    // an ended session fails the check with a stable code - never a blocked
    // candidate, and nothing of the check is published.
    let sessionLost = false;
    const onPreviewClientError = () => { sessionLost = true; };
    previewClient.on("error", onPreviewClientError);
    try {
      ({ preview, previewHash } = await buildCandidatePreview(previewClient, { bundle, ownerTeamId: teamId, performedByUserId: userId, importPath }));
    } catch (error) {
      // 9-B (D5, D6): the mapping changed between the unlocked read and the
      // registry locks (J17 step 5) - the check fails as busy, nothing staged;
      // the binding the check reads through was found ended under its lock -
      // the check fails as binding_ended, nothing staged.
      if (error instanceof ImportMappingChangedError) throw importRefusal("check_preview_busy");
      if (error instanceof ImportBindingNotActiveError) throw importRefusal("binding_ended");
      if (isImportWaitError(error)) {
        console.error(`[gpexe] check ${checkId}: the preview of a session ended by a bound (${error.code})`);
        throw importRefusal("check_preview_busy");
      }
      if (sessionLost || isSessionEndedError(error)) {
        sessionLost = true;
        console.error(`[gpexe] check ${checkId}: the preview's database session ended (${error?.code ?? "connection"})`);
        throw importRefusal("check_preview_interrupted");
      }
      throw error;
    } finally {
      previewClient.removeListener("error", onPreviewClientError);
      previewClient.release(sessionLost ? true : undefined);
    }
  } finally {
    meter.preview(previewStarted);
  }
  const status = preview.status === "blocked" ? "blocked" : "pending";
  const label = preview.session?.name ?? `GPEXE ${preview.session?.categoryName ?? "session"} ${preview.session?.startTimestamp ?? ""}`.trim();

  // What the published candidates say about this session - the kind this
  // check reports in its counts. A plain read: no lock, no change.
  const stagingStarted = meter.start();
  try {
    const existing = (await query(
      `select bundle_hash from training_load.gpexe_import_candidates where owner_team_id = $1 and gpexe_team_session_id = $2 and import_undone_at is null`,
      [teamId, sessionId],
    )).rows;
    const kind = existing.some((c) => c.bundle_hash === bundleHash) ? "unchanged" : existing.length ? "changed" : "new";
    try {
      await query(
        `insert into training_load.gpexe_import_check_observations
           (check_id, owner_team_id, gpexe_team_session_id, session_started_at, session_label, bundle_hash, raw_bundle, status, preview, preview_hash, drill_parameter_effect)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [checkId, teamId, sessionId, sessionStartInstant(bundle), label, bundleHash, bundle, status, preview, previewHash, drillParameterEffect],
      );
    } catch (error) {
      // The guard refuses an observation for a check that is no longer running
      // (closed as abandoned): this run stops and writes nothing more.
      if (error?.code === "23514" && /is not running/.test(String(error.message))) throw new CheckClosedElsewhere();
      throw error;
    }
    return kind;
  } finally {
    meter.staging(stagingStarted);
  }
}

// Every retention run: a check that stopped reporting for CHECK_STALE_AFTER_MINUTES
// (a restart mid-run) is closed as abandoned - the rule startCheck applies to
// its own team, here for every team - and then the staging of every check
// that is no longer running is discarded, so a dead check's staging never
// outlives the next retention run, whether or not its team ever checks again.
// One short transaction under server-side bounds (statement 2 s, lock 1 s,
// idle 5 s) and a client bound: a held row ends this step with a stable code,
// never a hang, and the run goes on (the purge count is kept).
export const CHECK_STAGING_SWEEP_BOUND_MS = 5_000;
async function sweepCheckStaging() {
  const client = await pool.connect();
  // A late socket error (the server ending the connection, the idle timeout's
  // kill, a reset after release(true)) never crashes the process.
  const onError = () => {};
  client.on("error", onError);
  let destroyed = false;
  try {
    return await withinBound((async () => {
      await client.query("begin");
      await client.query("set local statement_timeout = '2s'");
      await client.query("set local lock_timeout = '1s'");
      await client.query("set local idle_in_transaction_session_timeout = '5s'");
      // A stale row another transaction holds (a finalization of the same
      // check) is skipped, never waited on: the rest of the sweep goes on.
      const abandoned = (await client.query(
        `update training_load.gpexe_import_checks
            set status = 'failed', finished_at = now(), error_code = 'abandoned',
                error_message = 'The check stopped reporting progress (for example the server restarted).'
          where id in (select id from training_load.gpexe_import_checks
                        where status = 'running' and heartbeat_at < now() - make_interval(mins => $1)
                          for update skip locked)`,
        [CHECK_STALE_AFTER_MINUTES],
      )).rowCount;
      const discarded = (await client.query(
        `delete from training_load.gpexe_import_check_observations o using training_load.gpexe_import_checks k
          where k.id = o.check_id and k.status <> 'running'`,
      )).rowCount;
      await client.query("commit");
      return { abandoned, discarded };
    })(), CHECK_STAGING_SWEEP_BOUND_MS);
  } catch (error) {
    // A server answer (a lock or statement timeout, a constraint): the aborted
    // transaction is rolled back and the connection returned. No answer within
    // a bound: the connection is closed, never returned.
    const answered = typeof error?.code === "string" && !/^no answer within/.test(String(error?.message));
    if (answered) {
      try {
        await withinBound(client.query("rollback"), 2_000);
      } catch {
        destroyed = true;
        client.release(true);
      }
    } else {
      destroyed = true;
      client.release(true);
    }
    throw error;
  } finally {
    if (!destroyed) {
      client.removeListener("error", onError);
      client.release();
    }
  }
}

// The staged observations of a check that did not succeed are discarded -
// bounded, best effort; the retention run removes what is left. Never for a
// check that is still running.
export const CHECK_OBSERVATIONS_DISCARD_BOUND_MS = 5_000;
async function discardCheckObservations(checkId) {
  try {
    await withinBound(query(
      `delete from training_load.gpexe_import_check_observations o using training_load.gpexe_import_checks k
        where o.check_id = $1 and k.id = o.check_id and k.status <> 'running'`,
      [checkId],
    ), CHECK_OBSERVATIONS_DISCARD_BOUND_MS);
  } catch (error) {
    console.error(`[gpexe] check ${checkId}: staged observations not discarded (${error?.code ?? error?.name ?? "unknown"}); the retention run removes them`);
  }
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

function snapshotState(row) {
  if (row.raw_purged_at) return { available: false, reason: "purged", expiresAt: row.raw_expires_at };
  if (new Date(row.raw_expires_at).getTime() <= Date.now()) return { available: false, reason: "expired", expiresAt: row.raw_expires_at };
  return { available: true, reason: null, expiresAt: row.raw_expires_at };
}

// Why this candidate cannot be approved right now (the approval checks the
// same things again, under its locks). Whether the viewer may approve is the
// status route's viewer.canApprove.
function approvalBlockers(row, snapshot, preview) {
  const blockers = [];
  if (!applyEnabled()) blockers.push("import_switch_off");
  // U2 (v56): the team's own switch; absent row = off.
  if (row.team_switch_on !== true) blockers.push("team_import_switch_off");
  if (row.status === "superseded") blockers.push(row.superseded_by_check_id ? "not_confirmed_for_import" : "superseded_by_newer_data");
  if (row.status === "imported") blockers.push(row.import_undone_at ? "import_undone" : "already_imported");
  if (row.status === "blocked") blockers.push("blocked");
  if (!snapshot.available) blockers.push("snapshot_expired_check_again");
  if (preview && preview.status === "no_changes") blockers.push("nothing_to_import");
  // ST-2: no session type is decided for this session; the approval needs the approver's choice (activityTypeKey).
  if (row.status === "pending" && sessionTypeRequired(preview)) blockers.push("session_type_required");
  // v33: a candidate of a check that has not (atomically) succeeded, one
  // waiting to reappear, or one without a confirmed drill-parameter effect.
  // One generic word: never the proof or the reason.
  if ((row.status === "pending" || row.status === "blocked") && !candidateRowActionable(row)) blockers.push("not_confirmed_for_import");
  return blockers;
}

// The list's and the batch's in-memory form of the approval gate (the row
// carries last_seen_check_status from the same statement); approveCandidate
// and the database decide again under their locks.
function candidateRowActionable(row) {
  return row.last_seen_check_status === "succeeded"
    && ["not_required", "confirmed"].includes(row.drill_parameter_effect);
}

// J17 section 6.1: every summary is projected for the request's audience
// level; D10: a blocked candidate's preview hash is returned to a platform
// admin only (it cannot be approved, and the hash of a preview whose code is
// hidden must not let anyone test guesses of that code).
function candidateSummary(row, audience = "other") {
  const level = normalizeImportAudience(audience);
  const snapshot = snapshotState(row);
  const preview = snapshot.available ? row.preview : null;
  const blockedForHash = row.status === "blocked" || preview?.status === "blocked";
  const summary = {
    id: row.id,
    gpexeTeamSessionId: row.gpexe_team_session_id,
    label: row.session_label,
    sessionStartedAt: row.session_started_at,
    sessionTimezone: row.imported_timezone ?? preview?.session?.timezone ?? null,
    status: row.status,
    previewStatus: preview?.status ?? null,
    // The hash of the stored preview this summary describes (Imports phase
    // 4a): a batch approval sends it back, so it imports only what was seen.
    previewHash: preview && !(blockedForHash && level !== "platform") ? row.preview_hash : null,
    counts: preview?.counts ?? null,
    // D5, additive: how many GPEXE athletes the session recorded (linked or not) and how many drills it has, from the
    // stored preview the list already reads - no id or name, null when the snapshot is gone. A session the mapper's own
    // gates refused (blockedByMapping) lists no athlete at all: its count is unknown, never 0.
    athleteCount: Array.isArray(preview?.athletes) && !(preview.status === "blocked" && preview.athletes.length === 0) ? preview.athletes.length : null,
    drillsCount: Number.isInteger(preview?.session?.drillsCount) ? preview.session.drillsCount : null,
    // ST-2, additive: the session type an import would write as the stored preview decided it (the team's suggestion, or
    // the imported session's own type); null while a type has to be chosen (the blocker session_type_required) or the
    // snapshot is gone. A key, never a label: the labels are the session-types route's.
    suggestedActivityTypeKey: typeof preview?.session?.activityTypeKey === "string" ? preview.session.activityTypeKey : null,
    // The approval must carry acceptChanges = true when this is > 0.
    changesToImported: preview ? (preview.changesToImported?.length ?? 0) : null,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    importedAt: row.imported_at,
    // U5 (v57): an imported session whose import was undone is history, never "Imported" and never approvable.
    importUndoneAt: row.import_undone_at ?? null,
    supersededByCandidateId: row.superseded_by_candidate_id,
    // v33: superseded by a complete, successful check that no longer confirmed it.
    supersededByCheckId: row.superseded_by_check_id ?? null,
    snapshot,
    approvalBlockers: approvalBlockers(row, snapshot, preview),
    // Phase 2b, additive: why the session is blocked and what keeps it out of
    // "Ready to import", from the stored preview - the list needs no
    // per-candidate read for them. Null / empty when the snapshot is gone.
    ...candidateReasons(row.status, preview),
  };
  // The Imports state (gpexeImportState.js), from the summary's own facts before the audience projection (which changes
  // only blockedSourceCode, a code the state never reads): the same word for every audience.
  summary.state = candidateState(summary);
  return projectBlockedCodes(summary, level);
}

const CANDIDATE_COLUMNS = `id, gpexe_team_session_id, session_label, session_started_at, status, preview, preview_hash,
  first_seen_at, last_seen_at, imported_at, superseded_by_candidate_id, raw_expires_at, raw_purged_at,
  superseded_by_check_id, drill_parameter_effect, import_undone_at,
  coalesce((select s.enabled from training_load.gpexe_team_import_switch s where s.owner_team_id = gpexe_import_candidates.owner_team_id), false) as team_switch_on,
  (select k.status from training_load.gpexe_import_checks k
    where k.id = gpexe_import_candidates.last_seen_check_id and k.owner_team_id = gpexe_import_candidates.owner_team_id) as last_seen_check_status`;

// The list and review only need the event's zone for a confirmed import. Older
// single-zone previews omitted it. Restrict the lookup to this very candidate,
// approval and team. Never inspect a raw bundle or infer a zone from the label.
// The aggregate UTC calendar continues to use only CANDIDATE_COLUMNS.
const CANDIDATE_WITH_ZONE = `${CANDIDATE_COLUMNS}, case
  when status = 'imported' and import_undone_at is null then (
    select e.event_timezone_snapshot
      from training_load.gpexe_import_approvals a
      join training_load.metric_events e on e.id = a.metric_event_id
       and e.owner_scope = 'team' and e.owner_team_id = a.owner_team_id
     where a.candidate_id = gpexe_import_candidates.id
       and a.owner_team_id = gpexe_import_candidates.owner_team_id
  ) end as imported_timezone`;

export const CANDIDATE_LIST_LIMIT = 200;
export const CANDIDATE_LIST_WINDOW_MAX_DAYS = 31;
export const CALENDAR_WINDOW_MAX_DAYS = 42;
export const CALENDAR_ROW_CAP = 500;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// Tests lower the two row caps to prove truncated without writing hundreds of candidates.
let listLimit = CANDIDATE_LIST_LIMIT;
let calendarCap = CALENDAR_ROW_CAP;
export function setCandidateListCapsForTests({ list = CANDIDATE_LIST_LIMIT, calendar = CALENDAR_ROW_CAP } = {}) {
  listLimit = list;
  calendarCap = calendar;
}

// A window of whole UTC days, from and to inclusive (a session's day is the UTC day of session_started_at, the day the
// check window and the withdrawal compare, and the frontend's sessionDay). Null when neither bound is given (unless
// required); a refusal
// (400 invalid_window) for one bound alone, a date that is not a real day, from after to, or more than maxDays days.
export function parseDayWindow(from, to, maxDays, { required = false } = {}) {
  const given = (v) => v !== undefined && v !== null && v !== "";
  if (!required && !given(from) && !given(to)) return null;
  const day = (v) => {
    const m = typeof v === "string" ? DAY.exec(v) : null;
    if (!m) return null;
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return new Date(ms).toISOString().slice(0, 10) === v ? ms : null;
  };
  const a = given(from) ? day(from) : null;
  const b = given(to) ? day(to) : null;
  const span = a === null || b === null ? null : (b - a) / 86_400_000 + 1;
  if (span === null || span < 1 || span > maxDays) {
    throw refusal(400, "invalid_window", `Choose dates from and to (YYYY-MM-DD), at most ${maxDays} days.`);
  }
  return { from, to, startIso: new Date(a).toISOString(), endIso: new Date(b + 86_400_000).toISOString() };
}

// The candidate list (newest first). truncated is true when more than CANDIDATE_LIST_LIMIT rows match: one more row is
// read to know it, and never returned. With a window, only the sessions of its UTC days.
export async function readCandidateList(teamId, { includeSuperseded = false, audience, window = null } = {}) {
  const rows = (await query(
    `select ${CANDIDATE_WITH_ZONE} from training_load.gpexe_import_candidates
     where owner_team_id = $1 and ($2 or (status <> 'superseded' and import_undone_at is null))
       and ($3::timestamptz is null or (session_started_at >= $3::timestamptz and session_started_at < $4::timestamptz))
     order by session_started_at desc nulls last, first_seen_at desc limit $5`,
    [teamId, includeSuperseded, window?.startIso ?? null, window?.endIso ?? null, listLimit + 1],
  )).rows;
  const truncated = rows.length > listLimit;
  return { candidates: rows.slice(0, listLimit).map((row) => candidateSummary(row, audience)), truncated };
}

export async function listCandidates(teamId, options = {}) {
  return (await readCandidateList(teamId, options)).candidates;
}

// The preview keys the state rule reads (candidateSummary through candidateReasons and approvalBlockers): the status,
// the blocked code, the session type, the changes to imported results, and per athlete only the GPS status and the
// not-imported code. Never the values, names or ids (a test proves the trimmed and the full row give the same state).
const CALENDAR_PREVIEW = `case when preview is null then null else jsonb_build_object(
    'status', preview->'status',
    'blocked', jsonb_build_object('code', preview->'blocked'->'code'),
    'session', jsonb_build_object('categoryName', preview->'session'->'categoryName', 'activityTypeSource', preview->'session'->'activityTypeSource'),
    'changesToImported', case when jsonb_typeof(preview->'changesToImported') = 'array'
      then (select coalesce(jsonb_agg(null::jsonb), '[]'::jsonb) from jsonb_array_elements(preview->'changesToImported')) end,
    'athletes', case when jsonb_typeof(preview->'athletes') = 'array'
      then (select coalesce(jsonb_agg(jsonb_build_object(
              'athleteId', case when a->>'athleteId' is null then null else true end,
              'gps', jsonb_build_object('status', a->'gps'->'status'),
              'notImported', jsonb_build_object('code', a->'notImported'->'code'))), '[]'::jsonb)
            from jsonb_array_elements(preview->'athletes') a) end) end as preview`;

// The Imports calendar: one statement for the window's UTC days. Per day the states of its first three sessions in start
// order (chips) and the count of each state; only days with a session that is shown; replaced and withdrawn versions and
// undone imports are never read. truncated when more than CALENDAR_ROW_CAP sessions fall in the window.
export async function readCandidateCalendar(teamId, window, { audience } = {}) {
  const columns = CANDIDATE_COLUMNS.replace(/(^|\s)preview,/, "$1");
  const rows = (await query(
    `select ${columns}, ${CALENDAR_PREVIEW},
            to_char(session_started_at at time zone 'UTC', 'YYYY-MM-DD') as session_day
       from training_load.gpexe_import_candidates
      where owner_team_id = $1 and status <> 'superseded' and import_undone_at is null
        and session_started_at >= $2::timestamptz and session_started_at < $3::timestamptz
      order by session_started_at, first_seen_at, id limit $4`,
    [teamId, window.startIso, window.endIso, calendarCap + 1],
  )).rows;
  const truncated = rows.length > calendarCap;
  const days = new Map();
  for (const row of rows.slice(0, calendarCap)) {
    const state = candidateSummary(row, audience).state;
    if (state === "hidden") continue;
    let day = days.get(row.session_day);
    if (!day) {
      day = { day: row.session_day, chips: [], counts: { needs: 0, ready: 0, imported: 0, out: 0 } };
      days.set(row.session_day, day);
    }
    if (day.chips.length < 3) day.chips.push(state);
    day.counts[state] += 1;
  }
  return { from: window.from, to: window.to, days: [...days.values()], truncated };
}

// Tests make reading a candidate fail, to prove the approval route never
// hides a committed import behind that failure.
let candidateReadFault = null;
export function setCandidateReadFaultForTests(fault) {
  candidateReadFault = fault ?? null;
}

function approvalView(row) {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    approvedAt: row.approved_at,
    approvedByUserId: row.approved_by_user_id,
    basis: row.approval_basis,
    changesToImported: row.changes_to_imported,
    changesAccepted: row.changes_accepted,
    // J20-B: who was left out of this import (GPEXE ids; [] = nobody) and the hash of the subset preview.
    excludedAthleteIds: row.excluded_athlete_ids ?? [],
    subsetHash: row.subset_hash ?? null,
    import: { eventId: row.metric_event_id, activityId: row.activity_id, importBatchId: row.import_batch_id, counts: row.import_counts },
  };
}

const APPROVAL_COLUMNS = `id, candidate_id, approved_at, approved_by_user_id, approval_basis, changes_to_imported, changes_accepted,
  metric_event_id, activity_id, import_batch_id, import_counts, excluded_athlete_ids, subset_hash`;

// One approval of the team, by id: what "was it imported?" is checked
// against when an approval's outcome is uncertain.
export async function getApproval(teamId, approvalId) {
  const row = (await query(`select ${APPROVAL_COLUMNS} from training_load.gpexe_import_approvals where id = $1 and owner_team_id = $2`, [approvalId, teamId])).rows[0];
  return row ? approvalView(row) : null;
}

// audience: the request's level (J17 section 6.1; missing is "other").
// namesClubVariables: R17's predicate, asked with the stored preview only when
// the level is "other" (a function, so it runs lazily), or a boolean.
//
// J20-B: `previewOverride` is a preview computed for this candidate and not stored (the subset preview, or the one a refused
// subset approval carries). It goes through the SAME projection as the stored one - this is the only place a preview is
// projected for an audience - and nothing is read from or written to the candidate's stored preview.
export async function getCandidate(teamId, candidateId, { audience, namesClubVariables = false, previewOverride = undefined } = {}) {
  if (candidateReadFault) await candidateReadFault(candidateId);
  const row = (await query(`select ${CANDIDATE_WITH_ZONE} from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2`, [candidateId, teamId])).rows[0];
  if (!row) return null;
  const level = normalizeImportAudience(audience);
  const summary = candidateSummary(row, level);
  const stored = summary.snapshot.available ? (previewOverride ?? row.preview) : null;
  const names = level === "other" && stored
    ? (typeof namesClubVariables === "function" ? await namesClubVariables(stored) : namesClubVariables === true)
    : false;
  const preview = stored ? projectPreview(stored, level, { namesClubVariables: names }) : null;
  // Names are read now, for the team's own athletes only; the stored preview
  // carries ids, not names.
  let athletes = {};
  if (preview) {
    const ids = [...new Set([
      ...preview.athletes.map((a) => a.athleteId).filter(Boolean),
      ...preview.teamAthletesWithoutGpexeRecord.map((a) => a.athleteId),
    ])];
    if (ids.length) {
      const named = (await query(
        `select a.id, coalesce(nullif(a.display_name, ''), a.full_name) as name from public.athletes a
         where a.id = any($1::uuid[])
           and exists (select 1 from public.athlete_memberships m where m.athlete_id = a.id and m.team_id = $2 and m.membership_type = 'team')`,
        [ids, teamId],
      )).rows;
      athletes = Object.fromEntries(named.map((r) => [r.id, { name: r.name }]));
    }
  }
  // An imported candidate names its approval (who, when, what was written).
  const approvalRow = row.status === "imported"
    ? (await query(`select ${APPROVAL_COLUMNS} from training_load.gpexe_import_approvals where candidate_id = $1 and owner_team_id = $2`, [candidateId, teamId])).rows[0]
    : null;
  // The review's link context (R12): each GPEXE athlete's helper values from
  // the stored snapshot, independent of any activation - the three helper
  // fields of every row of the session and whether it is a drill row.
  let helperValues = {};
  if (stored) {
    const rows = (await query(
      `select r.row->>'athlete' as athlete, (r.row->'drill' is not null and jsonb_typeof(r.row->'drill') <> 'null') as is_drill,
              jsonb_build_object('total_time', r.row->'total_time', 'total_distance', r.row->'total_distance', 'max_v', r.row->'max_v') as helper
         from training_load.gpexe_import_candidates c
         cross join lateral jsonb_array_elements(
           case when jsonb_typeof(c.raw_bundle->'athleteSessions') = 'array' then c.raw_bundle->'athleteSessions' else '[]'::jsonb end
         ) as r(row)
        where c.id = $1 and c.owner_team_id = $2 and r.row->>'teamsession' = c.gpexe_team_session_id and r.row->>'athlete' ~ $3`,
      [candidateId, teamId, GPEXE_ATHLETE_ID_PATTERN],
    )).rows;
    helperValues = helperValuesOf(rows, stored);
  }
  return { ...summary, preview, athletes, helperValues, approval: approvalRow ? approvalView(approvalRow) : null };
}

// ---------------------------------------------------------------------------
// Athlete links
// ---------------------------------------------------------------------------

function mapTriggerError(error, fallbackCode) {
  if (error instanceof GpexeImportServiceError) return error;
  // No free database connection within the checkout bound (db.js): the
  // write's first step, nothing written - the route answers try_again.
  if (isPoolCheckoutTimeout(error)) return error;
  if (error.code === "23505") return new GpexeImportServiceError(409, "already_linked", "This GPEXE athlete or this OptiMove athlete is already linked in this team.");
  if (error.code === "42501") return new GpexeImportServiceError(403, "forbidden", "Not allowed.");
  if (error.code === "P0001") return new GpexeImportServiceError(409, fallbackCode, "The change was refused by the database rules.");
  // Any other database code (a constraint nobody mapped, a bug): a stable
  // answer, and the database's own text stays in the log.
  console.error(`[gpexe] ${fallbackCode}: unmapped database error ${formatDbError(error)}`);
  return new GpexeImportServiceError(500, "internal_error", "The change failed on the server; nothing was written.");
}

// The team's source athletes (Imports phase 3a): every GPEXE athlete the
// team's available snapshots (not purged, not expired) have seen, plus every GPEXE athlete the team has an
// active link for, once each - what a whole-team linking screen needs.
// Read-only, from stored data only (no GPEXE call), one SQL statement
// whatever the number of candidates or athletes.
//
// "Last seen" is deterministic: the newest session by session date among
// the team's candidates whose snapshot is still available - not purged and
// not expired, the same rule snapshotState() applies everywhere else (v22:
// an expired snapshot is gone for the app before the purge removes it); the
// tie-break among rows of the same date is a current version before a
// superseded one, then the later last_seen_at, then the larger candidate id.
//
// A session the mapper refused (unsupported category, invalid statistics,
// inconsistent data) is stored blocked with a preview that names no athlete.
// Its raw snapshot's athleteSessions[].athlete is used only as a fallback
// (owner decision (b), 2026-09-24): it adds a GPEXE athlete who appears in no
// available preview at all, with lastSeen from the newest available refused
// session (candidateStatus "blocked", evidence "raw_snapshot") and no helper
// values. It never replaces a preview sighting or its values, and it obeys
// the same availability, team and tie-break rules. Only a canonical GPEXE
// athlete id (GPEXE_ATHLETE_ID_PATTERN) is accepted, from a preview entry and
// from a raw row alike; anything else is ignored, never reinterpreted.
//
// Helper values for telling athletes apart (R12, 9-B): the athlete's own
// whole-session row of that sighting in the stored snapshot, read through the
// three athlete_session extractors in the source units (s, m, m/s) and shown
// converted for display only (min, m, km/h) - independent of any mapping
// activation, so an unmapped or blocked session still shows them. Only for a
// preview sighting of an athlete the import measured (gps "measured") with
// exactly one whole-session row; the number of drills is a property of the
// session (lastSeen.sessionDrillsCount, from the raw snapshot's own field). A
// value the source did not give is null, never a zero. GPEXE names are never
// stored, so none is returned; the OptiMove name comes only from the
// confirmed link.
export const SOURCE_ATHLETE_UNITS = Object.freeze({ duration: "min", distance: "m", maxSpeed: "km/h" });

const NO_VALUES = Object.freeze({ duration: null, distance: null, maxSpeed: null });

// The helper values of one sighting from its snapshot rows; a raw-only
// sighting, an athlete the import did not measure, or not exactly one
// whole-session row gives nulls.
export function sourceAthleteHelperValues(entry, wholeRows) {
  if (!entry || entry.gps?.status !== "measured" || !Array.isArray(wholeRows) || wholeRows.length !== 1) return { ...NO_VALUES };
  const raw = wholeRowHelperValues(wholeRows[0]);
  return {
    duration: raw.totalTime === null ? null : raw.totalTime / 60,
    distance: raw.totalDistance,
    maxSpeed: raw.maxV === null ? null : raw.maxV * 3.6,
  };
}

// The session's drill count from the raw snapshot's own field, which
// arrives as text: only a plain non-negative integer counts (Number("")
// would be 0, an invented number).
function sessionDrillsCount(raw) {
  return typeof raw === "string" && /^\d{1,9}$/.test(raw.trim()) ? Number(raw.trim()) : null;
}

export async function listSourceAthletes(teamId) {
  const rows = (await query(
    `with available as (
       select c.id as candidate_id, c.gpexe_team_session_id, c.session_started_at, c.session_label, c.status, c.last_seen_at,
              c.preview, c.raw_bundle
         from training_load.gpexe_import_candidates c
        where c.owner_team_id = $1 and c.raw_purged_at is null and c.raw_expires_at > now() and c.preview is not null
     ),
     sighting as (
       select c.candidate_id, c.gpexe_team_session_id, c.session_started_at, c.session_label, c.status, c.last_seen_at,
              c.preview->'session'->>'categoryName' as session_type, a.entry->>'gpexeAthleteId' as gpexe_athlete_id, a.entry,
              'preview' as evidence
         from available c
         cross join lateral jsonb_array_elements(c.preview->'athletes') as a(entry)
        where a.entry->>'gpexeAthleteId' ~ $2
     ),
     latest as (
       select distinct on (gpexe_athlete_id) *
         from sighting
        order by gpexe_athlete_id, session_started_at desc nulls last, (status <> 'superseded') desc, last_seen_at desc, candidate_id desc
     ),
     -- Fallback: athletes named only by the raw rows of a refused (blocked)
     -- session, never seen in any available preview.
     raw_sighting as (
       select c.candidate_id, c.gpexe_team_session_id, c.session_started_at, c.session_label, c.status, c.last_seen_at,
              c.raw_bundle->'teamSession'->>'category_name' as session_type, r.row->>'athlete' as gpexe_athlete_id, null::jsonb as entry,
              'raw_snapshot' as evidence
         from available c
         -- The guard sits inside the function's argument: a LATERAL function
         -- runs before the WHERE clause, so a non-array value would raise
         -- there instead of being filtered. Anything but an array is treated
         -- as no rows.
         cross join lateral jsonb_array_elements(
           case when jsonb_typeof(c.raw_bundle->'athleteSessions') = 'array' then c.raw_bundle->'athleteSessions' else '[]'::jsonb end
         ) as r(row)
        where c.status = 'blocked'
          and r.row->>'teamsession' = c.gpexe_team_session_id
          and r.row->>'athlete' ~ $2
          and not exists (select 1 from sighting p where p.gpexe_athlete_id = r.row->>'athlete')
     ),
     latest_raw as (
       select distinct on (gpexe_athlete_id) *
         from raw_sighting
        order by gpexe_athlete_id, session_started_at desc nulls last, last_seen_at desc, candidate_id desc
     ),
     seen as (
       select * from latest
       union all
       select * from latest_raw
     ),
     link as (
       select l.id as link_id, l.gpexe_athlete_id, l.athlete_id, l.linked_at,
              coalesce(nullif(a.display_name, ''), a.full_name) as athlete_name,
              exists (select 1 from public.athlete_memberships m
                       where m.athlete_id = l.athlete_id and m.team_id = $1 and m.membership_type = 'team' and m.status = 'active') as athlete_active
         from training_load.gpexe_athlete_links l
         join public.athletes a on a.id = l.athlete_id
        where l.owner_team_id = $1 and l.unlinked_at is null
     )
     select coalesce(s.gpexe_athlete_id, k.gpexe_athlete_id) as gpexe_athlete_id,
            s.candidate_id, s.gpexe_team_session_id, s.session_started_at, s.session_label, s.session_type,
            s.status as candidate_status, s.last_seen_at, s.entry, s.evidence,
            (select c2.raw_bundle->'teamSession'->>'drills_count' from training_load.gpexe_import_candidates c2
              where c2.id = s.candidate_id and c2.owner_team_id = $1) as raw_drills_count,
            -- R12: the athlete's whole-session rows of that sighting, only
            -- the three helper fields (the array guard as above).
            (select coalesce(jsonb_agg(jsonb_build_object('total_time', r.row->'total_time', 'total_distance', r.row->'total_distance', 'max_v', r.row->'max_v')), '[]'::jsonb)
               from training_load.gpexe_import_candidates c3
               cross join lateral jsonb_array_elements(
                 case when jsonb_typeof(c3.raw_bundle->'athleteSessions') = 'array' then c3.raw_bundle->'athleteSessions' else '[]'::jsonb end
               ) as r(row)
              where c3.id = s.candidate_id and c3.owner_team_id = $1 and s.evidence = 'preview'
                and r.row->>'athlete' = s.gpexe_athlete_id and r.row->>'teamsession' = s.gpexe_team_session_id
                and (r.row->'drill' is null or jsonb_typeof(r.row->'drill') = 'null')) as whole_rows,
            k.link_id, k.athlete_id, k.linked_at, k.athlete_name, k.athlete_active
       from seen s
       full outer join link k on k.gpexe_athlete_id = s.gpexe_athlete_id
      order by length(coalesce(s.gpexe_athlete_id, k.gpexe_athlete_id)), coalesce(s.gpexe_athlete_id, k.gpexe_athlete_id)`,
    // $2: the one canonical-id rule, bound as a parameter so the SQL text
    // never carries an interpolated value.
    [teamId, GPEXE_ATHLETE_ID_PATTERN],
  )).rows;
  return rows.map((r) => ({
    gpexeAthleteId: r.gpexe_athlete_id,
    status: !r.link_id ? "unlinked" : r.athlete_active ? "linked" : "linked_inactive",
    link: r.link_id ? { id: r.link_id, athleteId: r.athlete_id, athleteName: r.athlete_name, linkedAt: r.linked_at } : null,
    lastSeen: r.candidate_id ? {
      candidateId: r.candidate_id, gpexeTeamSessionId: r.gpexe_team_session_id, sessionStartedAt: r.session_started_at,
      sessionLabel: r.session_label, sessionType: r.session_type, candidateStatus: r.candidate_status, lastSeenAt: r.last_seen_at,
      evidence: r.evidence, sessionDrillsCount: sessionDrillsCount(r.raw_drills_count),
    } : null,
    values: r.candidate_id && r.entry ? sourceAthleteHelperValues(r.entry, r.whole_rows) : { ...NO_VALUES },
  }));
}

// R12 for one candidate: per GPEXE athlete of the stored preview, the helper
// values of its one whole-session row (sourceAthleteHelperValues) and how
// many drill rows the athlete has.
function helperValuesOf(rows, preview) {
  const byAthlete = new Map();
  for (const r of rows) {
    if (!byAthlete.has(r.athlete)) byAthlete.set(r.athlete, { whole: [], drillRows: 0 });
    const entry = byAthlete.get(r.athlete);
    if (r.is_drill) entry.drillRows += 1;
    else entry.whole.push(r.helper);
  }
  const out = {};
  for (const athlete of preview.athletes ?? []) {
    const found = byAthlete.get(athlete.gpexeAthleteId);
    out[athlete.gpexeAthleteId] = { ...sourceAthleteHelperValues(athlete, found?.whole ?? []), drillRows: found?.drillRows ?? 0 };
  }
  return out;
}

export async function listAthleteLinks(teamId) {
  return (await query(
    `select l.id, l.gpexe_athlete_id, l.athlete_id, l.linked_at, coalesce(nullif(a.display_name, ''), a.full_name) as athlete_name
     from training_load.gpexe_athlete_links l join public.athletes a on a.id = l.athlete_id
     where l.owner_team_id = $1 and l.unlinked_at is null order by l.gpexe_athlete_id`,
    [teamId],
  )).rows.map((r) => ({ id: r.id, gpexeAthleteId: r.gpexe_athlete_id, athleteId: r.athlete_id, athleteName: r.athlete_name, linkedAt: r.linked_at }));
}

// A link says which OptiMove athlete a GPEXE athlete number belongs to, and
// that number means something only inside the team's own GPEXE team. So both
// writes take the same team import lock a connection change takes: a link
// made while a change is being decided would otherwise be invisible to its
// guard and end up describing a different GPEXE team's athlete
// (db-reviewer, 2026-09-20).
async function writeUnderTeamLock(teamId, { userId, staffAccess }, write) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local lock_timeout = '${SETTINGS_LOCK_TIMEOUT_MS}ms'`);
    const requireCurrentSession = await lockCheckLinkWriter(client, teamId, userId, staffAccess, "import.link");
    const result = await write(client);
    if (staffAccess && result) {
      await recordImportCheckLinkUse(client);
      await requireCurrentSession();
    }
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    if (error.code === "55P03" || error.code === "40P01") {
      throw new GpexeImportServiceError(409, "gpexe_change_busy", "A GPEXE check, import or connection change is running for this team. Try again when it has finished.");
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function linkAthlete(teamId, { gpexeAthleteId, athleteId, userId, staffAccess = null }) {
  // Refused before any lock or write: "0104" would otherwise become a second
  // athlete next to "104".
  if (!isCanonicalGpexeAthleteId(gpexeAthleteId)) throw new GpexeImportServiceError(400, "invalid_gpexe_athlete_id", "gpexeAthleteId must be a canonical numeric GPEXE athlete id: \"0\" or digits without a leading zero, at most 12.");
  try {
    return await writeUnderTeamLock(teamId, { userId, staffAccess }, async (client) => {
      // A GPEXE athlete number belongs to a GPEXE team: without the team's
      // connection there is nothing it could mean.
      const connected = (await client.query(`select 1 from training_load.gpexe_team_settings where owner_team_id = $1`, [teamId])).rowCount;
      if (!connected) throw new GpexeImportServiceError(409, "gpexe_team_not_configured", "No GPEXE team is configured for this team yet, so a GPEXE athlete cannot be linked.");
      const row = (await client.query(
        `insert into training_load.gpexe_athlete_links (owner_team_id, gpexe_athlete_id, athlete_id, linked_by_user_id) values ($1,$2,$3,$4) returning id`,
        [teamId, gpexeAthleteId, athleteId, userId],
      )).rows[0];
      return { id: row.id };
    });
  } catch (error) {
    if (error instanceof GpexeImportServiceError) throw error;
    throw mapTriggerError(error, "athlete_not_in_team");
  }
}

export async function unlinkAthlete(teamId, { linkId, userId, staffAccess = null }) {
  try {
    return await writeUnderTeamLock(teamId, { userId, staffAccess }, async (client) => {
      const r = await client.query(
        `update training_load.gpexe_athlete_links set unlinked_at = now(), unlinked_by_user_id = $3
          where id = $1 and owner_team_id = $2 and unlinked_at is null returning id`,
        [linkId, teamId, userId],
      );
      return r.rowCount === 1;
    });
  } catch (error) {
    // Same as linkAthlete: a database rule that refuses this is answered with
    // a stable code, never with the database's own text.
    if (error instanceof GpexeImportServiceError) throw error;
    throw mapTriggerError(error, "link_not_removed");
  }
}

// ---------------------------------------------------------------------------
// Individual approval rights. Both club actions use the same team and actor locks.
// ---------------------------------------------------------------------------

// Intersect with the live club directory in the route, without returning
// any audit or account details.
export async function activeClubApprovers(teamId, clubId, checkId, actor) {
  // The optional receipt and the active set are from the same snapshot.
  // Return no audit information about other people or earlier grants.
  const result = await query(
    `select g.id, g.user_id, g.revoked_at is null as active
       from training_load.gpexe_import_approvers g
       join public.teams t on t.id = g.owner_team_id and t.club_id = $2 and coalesce(t.is_active,true)
      where g.owner_team_id = $1 and (g.revoked_at is null or (g.id = $3 and g.revoked_by_user_id = $4))`,
    [teamId, clubId, checkId ?? null, actor],
  );
  return result.rows.map(row => ({ id: row.id, userId: row.user_id, active: row.active }));
}

export async function listApprovers(teamId) {
  return (await query(
    `select g.id, g.user_id, coalesce(nullif(u.display_name, ''), u.full_name, u.email) as user_name, g.granted_at, g.grant_reason,
            g.revoked_at, g.revoke_reason
     from training_load.gpexe_import_approvers g join public.users u on u.id = g.user_id
     where g.owner_team_id = $1 order by g.granted_at desc`,
    [teamId],
  )).rows.map((r) => ({
    id: r.id, userId: r.user_id, userName: r.user_name, grantedAt: r.granted_at, grantReason: r.grant_reason,
    revokedAt: r.revoked_at, revokeReason: r.revoke_reason, active: r.revoked_at === null,
  }));
}

function requireReason(reason) {
  if (typeof reason !== "string" || !reason.trim()) throw new GpexeImportServiceError(400, "reason_required", "A reason is required.");
  return reason.trim();
}

let clubCommitForTests;
export function setClubApprovalCommitForTests(commit, timeoutMs) {
  clubCommitForTests = commit ? { commit, timeoutMs } : null;
}

async function changeClubApproval(teamId, coachId, actor, authority, write) {
  const { access } = authority;
  if (access.teamId !== teamId || access.platformAdmin || access.workspace?.type !== "club"
      || coachId.toLowerCase() === String(actor).toLowerCase()) throw new ApprovalTeamGoneError();
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("begin");
    await client.query(`set local lock_timeout = '${SETTINGS_LOCK_TIMEOUT_MS}ms'`);
    // v92 place zero. A first custom permission layer has no row to
    // lock yet. Its writer takes shared, so serialize this brief change
    // against it. Never wait for a running import under the club lock.
    await lockClubCeiling(client, [access.clubId], "exclusive");
    const confirm = await lockFencedGpexeTeamAuthority(client, { ...authority, userId: actor });
    if (!await tryLockTeamForImport(client, teamId)) {
      throw new GpexeImportServiceError(409, "gpexe_change_busy", "Refresh team access and try again.");
    }
    await confirm();
    const person = await client.query("select 1 from public.users where id=$1 and is_active for share", [coachId]);
    if (!person.rowCount) throw new ApprovalTeamGoneError();
    const coach = await client.query(
      `select 1 from public.user_team_roles where user_id=$1 and team_id=$2 and role='team_coach' and is_active
        for share`, [coachId, teamId],
    );
    await client.query("select set_config('optimove.permission_actor', $1 || ':' || pg_current_xact_id()::text, true)", [actor]);
    const result = await write(client, coach.rowCount > 0);
    await confirm();
    try {
      const committing = clubCommitForTests ? clubCommitForTests.commit(client) : client.query("commit");
      await withinBound(committing, clubCommitForTests?.timeoutMs ?? COMMIT_ANSWER_TIMEOUT_MS);
    } catch {
      // This connection cannot prove whether COMMIT succeeded. Discard
      // it and let GPS systems reconcile the exact change by reading.
      broken = true;
      throw new GpexeImportServiceError(503, "right_outcome_unknown", "Check the individual import right before trying again.");
    }
    return result;
  } catch (error) {
    if (broken) throw error;
    await withinBound(client.query("rollback"), 2000).catch(() => { broken = true; });
    if (error.code === "55P03" || error.code === "40P01") {
      throw new GpexeImportServiceError(409, "gpexe_change_busy", "Refresh team access and try again.");
    }
    throw error;
  } finally {
    client.release(broken);
  }
}

async function grantForClub(teamId, params, authority) {
  const [, coachId, actor] = params;
  return changeClubApproval(teamId, coachId, actor, authority, async (client, coaching) => {
    if (!coaching) throw new ApprovalTeamGoneError();
    // A grant supplies the pilot basis only. Do not give someone an Undo
    // basis when their current team permissions cannot approve imports.
    const permitted = await client.query(
      "select public.user_has_permission($1, 'import.approve', 'team', $2) as allowed", [coachId, teamId],
    );
    if (permitted.rows[0]?.allowed !== true) {
      throw new GpexeImportServiceError(409, "coach_approval_unavailable", "This coach's team permissions do not allow import approval.");
    }
    // Same lock as v56, even before the first switch row exists.
    await client.query("select pg_advisory_xact_lock(hashtextextended('team_import_switch:' || $1::uuid::text, 0))", [teamId]);
    const mode = await client.query(
      "select mode from training_load.gpexe_team_import_switch where owner_team_id = $1 for share", [teamId],
    );
    if (mode.rows[0]?.mode === "team" || await otherTeamGpsActive(client, teamId, "gpexe")) {
      throw new GpexeImportServiceError(409, "team_access_changed", "Review the current team's GPS and approval settings.");
    }
    return client.query(INSERT_APPROVER, params);
  });
}

const INSERT_APPROVER = `insert into training_load.gpexe_import_approvers
  (owner_team_id, user_id, granted_by_user_id, grant_reason) values ($1,$2,$3,$4) returning id`;

export async function grantApprover(teamId, { userId, grantedByUserId, reason, clubAuthority = null }) {
  const params = [teamId, userId, grantedByUserId, requireReason(reason)];
  try {
    const result = clubAuthority
      ? await grantForClub(teamId, params, clubAuthority)
      : await query(INSERT_APPROVER, params);
    return { id: result.rows[0].id };
  } catch (error) {
    if (error instanceof ApprovalTeamGoneError) throw new GpexeImportServiceError(404, "notFound", "Not found.");
    if (error.code === "23505") throw new GpexeImportServiceError(409, "already_granted", "This coach already holds an active grant for this team.");
    throw mapTriggerError(error, "grantee_not_team_coach");
  }
}

export async function revokeApprover(teamId, { grantId, revokedByUserId, reason, clubAuthority = null }) {
  const params = [grantId, teamId, revokedByUserId, requireReason(reason)];
  const update = `update training_load.gpexe_import_approvers set revoked_at = now(), revoked_by_user_id = $3, revoke_reason = $4
        where id = $1 and owner_team_id = $2 and revoked_at is null returning id`;
  try {
    if (!clubAuthority) return (await query(update, params)).rowCount === 1;
    const { coachId, onTeam, visible } = clubAuthority;
    return await changeClubApproval(teamId, coachId, revokedByUserId, clubAuthority, async (client, coaching) => {
      // A replacement grant has its own id. Never revoke it on a stale
      // confirmation, even when the user and the team still match.
      if (coaching !== onTeam) throw new ApprovalTeamGoneError();
      const grant = await client.query(
        `select 1 from training_load.gpexe_import_approvers
          where id=$1 and owner_team_id=$2 and user_id=$3 and revoked_at is null for update`,
        [grantId, teamId, coachId],
      );
      if (!grant.rowCount || !await visible(client)) throw new ApprovalTeamGoneError();
      return (await client.query(update, params)).rowCount === 1;
    });
  } catch (error) {
    if (error instanceof ApprovalTeamGoneError || (clubAuthority && error.code === "42501")) {
      throw new GpexeImportServiceError(404, "notFound", "Not found.");
    }
    throw mapTriggerError(error, "revoke_refused");
  }
}

// ---------------------------------------------------------------------------
// Approval and import (phase F2)
// ---------------------------------------------------------------------------

// Tests look inside the approval transaction right after the import ran and
// before the preview hash is compared (the rows are there, uncommitted).
let approvalObserver = null;
export function setApprovalObserver(observer) {
  approvalObserver = observer ?? null;
}

// Tests replace the approval's COMMIT (e.g. commit and then lose the
// answer, or lose the connection before it), to prove what the caller is
// told when the outcome of the commit is not known.
let approvalCommit = null;
// How long the approval waits for the answer to its COMMIT. Past this the
// outcome is unknown: the connection is closed and the approval is looked
// for on another one (resolveUncertainCommit). A COMMIT itself is short;
// this only has to cover a slow disk or network, not the import.
export const COMMIT_ANSWER_TIMEOUT_MS = 15_000;
let commitAnswerTimeoutMs = COMMIT_ANSWER_TIMEOUT_MS;
export function setApprovalCommitForTests(commit, { timeoutMs = COMMIT_ANSWER_TIMEOUT_MS } = {}) {
  approvalCommit = commit ?? null;
  commitAnswerTimeoutMs = timeoutMs;
}

// The check after an unconfirmed COMMIT runs exactly when the database may
// be unreachable, so it is bounded: past this, the answer is 503
// import_outcome_unknown instead of a request that hangs.
export const UNCERTAIN_COMMIT_CHECK_TIMEOUT_MS = 5_000;
let uncertainCommitCheckTimeoutMs = UNCERTAIN_COMMIT_CHECK_TIMEOUT_MS;
// Tests make that check fail or hang (the fault gets the check's own
// connection, e.g. to run a query that never answers), and shorten its bound.
let uncertainCommitCheckFault = null;
export function setUncertainCommitCheckForTests({ fault = null, timeoutMs = UNCERTAIN_COMMIT_CHECK_TIMEOUT_MS } = {}) {
  uncertainCommitCheckFault = fault;
  uncertainCommitCheckTimeoutMs = timeoutMs;
}

// Is the approval committed? Bounded as a whole, and it never leaves a pool
// connection behind: getting a connection and the query share one deadline;
// a connection that arrives after the deadline is closed at once, and one
// whose query did not answer in time is closed instead of returned.
async function approvalIsCommitted(approvalId, teamId, ms) {
  const deadline = Date.now() + ms;
  const left = () => Math.max(1, deadline - Date.now());
  const connecting = pool.connect();
  let client;
  try {
    client = await withinBound(connecting, left());
  } catch (error) {
    connecting.then((late) => late.release(true), () => {});
    throw error;
  }
  let broken = false;
  try {
    if (uncertainCommitCheckFault) {
      const fault = Promise.resolve().then(() => uncertainCommitCheckFault(client));
      fault.catch(() => {});
      await withinBound(fault, left());
    }
    const answer = client.query({
      text: `select a.excluded_athlete_ids, a.subset_hash from training_load.gpexe_import_approvals a
               join training_load.gpexe_import_candidates c on c.id = a.candidate_id
              where a.id = $1 and a.owner_team_id = $2 and c.status = 'imported'`,
      values: [approvalId, teamId],
      query_timeout: left(),
    });
    answer.catch(() => {});
    // J20-B: the recorded set and subset hash come back with the proof, so the answer after a lost COMMIT
    // names what was really left out (null = not found).
    const found = await withinBound(answer, left());
    return found.rowCount === 1 ? { excludedAthleteIds: found.rows[0].excluded_athlete_ids, subsetHash: found.rows[0].subset_hash } : null;
  } catch (error) {
    broken = true;
    throw error;
  } finally {
    client.release(broken ? true : undefined);
  }
}

function withinBound(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// The COMMIT was sent but its answer did not arrive: the import may or may
// not be in the database. Never "nothing was imported". The approval row is
// looked for on another connection: found, the import IS committed and the
// caller is told so; not found (it may not be visible yet, or never will
// be) or not readable, the caller gets 503 import_outcome_unknown with how
// to check. Approving again is safe either way (an imported candidate
// answers 409 already_imported).
async function resolveUncertainCommit(teamId, candidateId, { approvalId, result, commitError }) {
  console.error(`[gpexe] approval ${approvalId} of candidate ${candidateId}: the COMMIT was not confirmed (${formatDbError(commitError)}); checking whether it is in the database`);
  let found = null;
  try {
    found = await approvalIsCommitted(approvalId, teamId, uncertainCommitCheckTimeoutMs);
  } catch (error) {
    console.error(`[gpexe] checking approval ${approvalId} after an unconfirmed COMMIT failed: ${formatDbError(error)}`);
  }
  if (found) {
    return {
      ...result,
      commitConfirmation: "verified_after_commit_error",
      approval: { ...result.approval, excludedAthleteIds: found.excludedAthleteIds, subsetHash: found.subsetHash },
    };
  }
  throw refusal(503, "import_outcome_unknown",
    "The database did not confirm the import, and it could not be verified yet. It may or may not have been imported; do not assume either. Check the candidate or the approval before doing anything else.",
    {
      verify: {
        candidateId,
        candidateHref: reviewAgain(teamId, candidateId).href,
        approvalId,
        approvalHref: `/api/training-load/gpexe/teams/${teamId}/approvals/${approvalId}`,
        imported: "The approval exists and the candidate's status is 'imported' (with this approval).",
        notImported: "The approval does not exist (404) and the candidate is still 'pending'.",
        retry: "Approving again is safe: an imported candidate answers 409 already_imported, a pending one is approved normally.",
      },
    });
}

// Where a caller whose preview is out of date reviews the candidate again.
function reviewAgain(teamId, candidateId) {
  return { candidateId, href: `/api/training-load/gpexe/teams/${teamId}/candidates/${candidateId}` };
}

function refusal(status, code, message, details) {
  const error = new GpexeImportServiceError(status, code, message);
  if (details) error.details = details;
  return error;
}

function previewChanged(teamId, candidateId, message, extra = {}) {
  return refusal(409, "preview_changed", message, { reviewAgain: reviewAgain(teamId, candidateId), ...extra });
}

// The preview recomputed under the approval's locks differs from the one
// that was approved, and the approval was rolled back. The candidate gets
// the recomputed preview, so the next review shows what an import would do
// now, unless somebody refreshed it in the meantime.
async function storeRefreshedPreview(candidateId, { expectedPreviewHash, preview, previewHash }) {
  await query(
    `update training_load.gpexe_import_candidates
        set preview = $3, preview_hash = $4, preview_computed_at = now(), status = $5
      where id = $1 and preview_hash = $2 and status in ('pending', 'blocked') and raw_bundle is not null`,
    [candidateId, expectedPreviewHash, preview, previewHash, preview.status === "blocked" ? "blocked" : "pending"],
  );
}

const HASH = /^[0-9a-f]{64}$/;

// J17 step 10 (D20): what a log line may say about a database or importer
// error - its SQLSTATE or code, constraint, table, routine and the name of the
// PL/pgSQL function it came from. Never its message, detail, hint, where or a
// stack: the v13 and T6 messages can carry a value or a definition id.
const PLPGSQL_FUNCTION = /PL\/pgSQL function ([a-z_][a-z0-9_.]*)\(/;
export function dbErrorFields(error) {
  const fn = typeof error?.where === "string" ? PLPGSQL_FUNCTION.exec(error.where)?.[1] ?? null : null;
  return {
    code: typeof error?.code === "string" ? error.code : null,
    constraint: typeof error?.constraint === "string" ? error.constraint : null,
    table: typeof error?.table === "string" ? error.table : null,
    routine: typeof error?.routine === "string" ? error.routine : null,
    fn,
    name: typeof error?.name === "string" ? error.name : null,
  };
}
export function formatDbError(error) {
  const f = dbErrorFields(error);
  return Object.entries(f).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`).join(" ") || "error";
}

// Approves one candidate as a whole and imports it, in ONE transaction, in
// the order of contract J17 (phase 9, 9-B):
//   1. the caller's right (canApproveGpexeImport), read UNLOCKED on the
//      transaction's client - a fast refusal only; the right that counts is
//      the one locked at 6b;
//   2. the candidate, FOR UPDATE: pending, snapshot not expired, the stored
//      preview is the one the caller reviewed, and every change to an
//      already imported result is accepted (acceptChanges);
//   3. the team's import lock; then (2a) the team and its club FOR SHARE and
//      still the club the route resolved (R16: else the identical 404);
//   4. (step 3) the binding the candidate's last check read through; (steps
//      4-6) the open activations and their mapping rows FOR SHARE in the
//      order T2b -> T3 -> T4 -> definitions -> T5, read again and compared
//      (a change since the preview is preview_changed), the scope
//      capabilities (R11) and the team's source instance (T7);
//   5. (6b) the approver's right FOR SHARE (lock_gpexe_import_approver) - a
//      right revoked meanwhile is 403, nothing written;
//   6. the import itself and the preview recomputed from what it did
//      (previewLocked); the recomputed hash must equal the approved one,
//      otherwise EVERYTHING is rolled back, including what the import had
//      written, and the caller is sent back to review the candidate;
//   7. the approval row and the candidate becoming 'imported' (its snapshot
//      kept 90 more days); the deferred work fired under the statement bound;
//      commit - once it is sent, the outcome is never "nothing was imported".
// Nothing is written before the import in step 6, and nothing survives a refusal.
// What the roster learns from a preview (Phase 5a1): an athlete is
// "unusable" only when GPEXE's own data says so (two tracks, statistics not
// valid, several whole-session rows) AND the GPEXE athlete is linked to an
// OptiMove athlete; an unlinked source athlete is never turned into one. An
// athlete is "imported" when this import wrote or already had his results.
const GPEXE_UNUSABLE_REASON = { needs_manual_review: "needs_manual_review", not_valid: "marked_invalid_by_source" };
export function gpexeRosterObservations(preview) {
  const unusable = [];
  const imported = [];
  for (const athlete of preview?.athletes ?? []) {
    if (!athlete.athleteId) continue;
    const reasonCode = GPEXE_UNUSABLE_REASON[athlete.gps?.status];
    if (reasonCode) {
      unusable.push({ athleteId: athlete.athleteId, reasonCode, adapterReason: athlete.gps?.reason?.code ?? null });
    } else if (!athlete.notImported && (athlete.results ?? []).some((r) => r.outcome && r.outcome !== "not_imported")) {
      imported.push(athlete.athleteId);
    }
  }
  return { unusable, imported };
}

// v33: actionable = the candidate's last sighting is a check of this team
// that succeeded (the finalization is the only writer of last_seen_check_id,
// so it is the last successfully finalized check), and its drill-parameter
// effect allows it.
async function candidateActionable(client, row, teamId) {
  if (!["not_required", "confirmed"].includes(row.drill_parameter_effect)) return false;
  const seen = (await client.query(`select status from training_load.gpexe_import_checks where id = $1 and owner_team_id = $2`, [row.last_seen_check_id, teamId])).rows[0];
  return seen?.status === "succeeded";
}

// ---------------------------------------------------------------------------
// The finalization of a check (owner order 2026-10-11, condition 6; v33)
// ---------------------------------------------------------------------------
// A check stages what it saw, session by session, in
// gpexe_import_check_observations while it runs; no candidate row changes
// before this. An approval needs the candidate's last_seen check to be a
// 'succeeded' check of the team (application and database), and
// last_seen_check_id is written only here - so it always names the last
// successfully finalized check. This one transaction makes the check's
// results the team's state:
//   1. applies every observation whose content a candidate row already has:
//      an imported row gets the sighting only; a pending / blocked /
//      superseded row is refreshed (snapshot, preview, status, drill effect)
//      and (re)published with this check as its last sighting, both
//      superseded_by fields cleared - a reappearance takes effect only here;
//   2. inserts a candidate for every observation of new content;
//   3. supersedes, by the candidate the check saw, every older pending /
//      blocked candidate of the same session;
//   4. on a complete read (the binding path reads the whole list), supersedes
//      BY THE CHECK every pending / blocked candidate of the team whose
//      session day lies in the check's exact [from, to] window and whose last
//      sighting IS DISTINCT FROM this check - a session the complete list no
//      longer confirms (imported rows and rows outside the window untouched);
//   5. projects the snapshots it superseded (owner order 2026-10-09);
//   6. deletes the check's observations and marks the check succeeded - the
//      publication.
// Locks: the check row, then the candidate rows in scope (by id), then the
// team import lock (try-lock): the approval takes its candidate before the team
// lock and never the check row, so there is no cycle. A busy lock, a timeout or
// any error before the COMMIT rolls everything back (nothing published, nothing
// superseded) and fails the check with a stable code; the COMMIT is bounded and
// never repeated - an unanswered one is verified on a new connection.
export const CHECK_FINALIZE_COMMIT_BOUND_MS = 15_000;
export const CHECK_FINALIZE_VERIFY_BOUND_MS = 5_000;
export const CHECK_FINALIZE_ROLLBACK_BOUND_MS = 2_000;
// Every statement before the COMMIT is also bounded on the client (above the
// server's 10 s statement_timeout), and the server ends a transaction left
// idle for 5 s: a stalled finalization never keeps the team import lock or the
// candidate rows (owner's standard for transactions holding them, PR #149).
export const CHECK_FINALIZE_STATEMENT_BOUND_MS = 12_000;
export const CHECK_FINALIZE_IDLE_TIMEOUT_MS = 5_000;
let finalizeCommitFault = null;
let finalizeBeforeLocks = null;
let finalizeBeforeCommit = null;
let finalizeCommitBoundMs = CHECK_FINALIZE_COMMIT_BOUND_MS;
let finalizeStatementBoundMs = CHECK_FINALIZE_STATEMENT_BOUND_MS;
let finalizeIdleTimeoutMs = CHECK_FINALIZE_IDLE_TIMEOUT_MS;
let finalizeCalls = 0;
// Tests only: a seam before the locks (to hold a lock exactly then), before the
// COMMIT, in place of the COMMIT, shorter or longer bounds, and a call count.
export function setCheckFinalizeForTests({
  commit = null, beforeLocks = null, beforeCommit = null, commitBoundMs = CHECK_FINALIZE_COMMIT_BOUND_MS,
  statementBoundMs = CHECK_FINALIZE_STATEMENT_BOUND_MS, idleTimeoutMs = CHECK_FINALIZE_IDLE_TIMEOUT_MS,
} = {}) {
  finalizeCommitFault = commit;
  finalizeBeforeLocks = beforeLocks;
  finalizeBeforeCommit = beforeCommit;
  finalizeCommitBoundMs = commitBoundMs;
  finalizeStatementBoundMs = Number.isInteger(statementBoundMs) && statementBoundMs > 0 ? statementBoundMs : CHECK_FINALIZE_STATEMENT_BOUND_MS;
  finalizeIdleTimeoutMs = Number.isInteger(idleTimeoutMs) && idleTimeoutMs > 0 ? idleTimeoutMs : CHECK_FINALIZE_IDLE_TIMEOUT_MS;
  finalizeCalls = 0;
}
export const checkFinalizeCallsForTests = () => finalizeCalls;
const finalizeError = (code) => importRefusal(code);
const isFinalizeBusy = (error) => ["55P03", "40P01", "57014"].includes(error?.code) || isPoolCheckoutTimeout(error)
  || /a GPEXE check, import or connection change is running/.test(String(error?.message));

// I1 (v72): one upsert of the names a check saw, under the check's own writer marker. The inventory never decides a check:
// the write runs in a savepoint with its own short lock_timeout, and any refusal (a lock held by another team's finalization
// of the same connection, a CHECK, a missing table) rolls back to that savepoint, logs a code only and lets the check
// publish. Only a lost connection (no answer within the bound) still ends the finalization, as for every statement.
// A database without v72 records nothing; the probe runs once per process and is reset when the table goes missing.
const FIELD_INVENTORY_LOCK_TIMEOUT = "300ms";
// The finalization's own lock_timeout, restored after the inventory's savepoint (one value, L2).
const FINALIZE_LOCK_TIMEOUT = "2s";
let fieldInventoryTable = null;
async function writeFieldInventory(run, checkId, fieldInventory, isDestroyed) {
  const rows = fieldInventory?.collector?.rows?.() ?? [];
  if (!rows.length || !fieldInventory.connectionId) return;
  if (fieldInventoryTable === null) {
    fieldInventoryTable = Boolean((await run(`select to_regclass('training_load.source_field_observations') is not null as present`)).rows[0]?.present);
  }
  if (!fieldInventoryTable) return;
  await run("savepoint field_inventory");
  try {
    await run(`set local lock_timeout = '${FIELD_INVENTORY_LOCK_TIMEOUT}'`);
    await run(`select set_config('optimove.field_inventory_check', $1 || ':' || pg_current_xact_id()::text, true)`, [checkId]);
    await run(
      `insert into training_load.source_field_observations
         (source_connection_id, api_family, endpoint, field_name, value_kind, unit_word, answers_seen, first_seen_check_id, last_seen_check_id)
       select $1, 'rest_v1', f.endpoint, f.field_name, f.value_kind,
              case when training_load.source_metric_unit_token_ok(f.unit_word) then f.unit_word end,
              f.answers, $2, $2
         from unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::int[]) as f(endpoint, field_name, value_kind, unit_word, answers)
       on conflict (source_connection_id, endpoint, field_name) do update
         set value_kind = excluded.value_kind,
             unit_word = coalesce(excluded.unit_word, training_load.source_field_observations.unit_word),
             answers_seen = training_load.source_field_observations.answers_seen + excluded.answers_seen,
             last_seen_check_id = excluded.last_seen_check_id,
             last_seen_at = greatest(training_load.source_field_observations.last_seen_at, now())`,
      [fieldInventory.connectionId, checkId, rows.map((r) => r.endpoint), rows.map((r) => r.name), rows.map((r) => r.kind), rows.map((r) => r.unitWord), rows.map((r) => r.answers)],
    );
    await run(`select set_config('optimove.field_inventory_check', '', true)`);
    // Back to the finalization's own bound before the release (a SET LOCAL inside a released savepoint stays in force), so
    // every statement of this try can still roll back to the savepoint.
    await run(`set local lock_timeout = '${FINALIZE_LOCK_TIMEOUT}'`);
    await run("release savepoint field_inventory");
  } catch (error) {
    if (isDestroyed()) throw error;
    // The savepoint's rollback also undoes its lock_timeout and the marker.
    await run("rollback to savepoint field_inventory");
    if (error?.code === "42P01") fieldInventoryTable = null;
    console.error(`[gpexe] check ${checkId}: the field inventory was not recorded (${error?.code ?? error?.name ?? "unknown"})`);
  }
}

async function finalizeCheck(checkId, { teamId, window, withdraw, source = null, legacy = null, sessionsSeen, fieldInventory = null }) {
  finalizeCalls += 1;
  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    throw finalizeError(isFinalizeBusy(error) ? "check_finalize_busy" : "check_finalize_failed");
  }
  const onError = () => {};
  client.on("error", onError);
  let destroyed = false;
  let commitSent = false;
  const destroy = () => { if (!destroyed) { destroyed = true; client.release(true); } };
  // A statement without an answer within its bound: the connection is closed
  // (the server rolls the transaction back), never awaited again.
  const run = async (sql, params) => {
    try {
      return await withinBound(client.query(sql, params), finalizeStatementBoundMs);
    } catch (error) {
      if (/^no answer within/.test(String(error?.message))) destroy();
      throw error;
    }
  };
  try {
    await run("begin isolation level read committed");
    await run(`set local lock_timeout = '${FINALIZE_LOCK_TIMEOUT}'`);
    await run("set local statement_timeout = '10s'");
    await run("select set_config('idle_in_transaction_session_timeout', $1, true)", [`${finalizeIdleTimeoutMs}ms`]);
    if (finalizeBeforeLocks) await finalizeBeforeLocks();
    const check = (await run(
      `select status from training_load.gpexe_import_checks where id = $1 and owner_team_id = $2 for update`,
      [checkId, teamId],
    )).rows[0];
    if (!check || check.status !== "running") throw new CheckClosedElsewhere();
    await run(
      `select id from training_load.gpexe_import_candidates
        where owner_team_id = $1
          and (gpexe_team_session_id in (select o.gpexe_team_session_id from training_load.gpexe_import_check_observations o
                                          where o.check_id = $2 and o.owner_team_id = $1)
               or ($3::boolean and status in ('pending', 'blocked') and session_started_at is not null
                   and (session_started_at at time zone 'UTC')::date between $4::date and $5::date))
        order by id for update`,
      [teamId, checkId, Boolean(withdraw), window.from, window.to],
    );
    await run(`select training_load.hold_gpexe_team_lock($1, 'check finalization')`, [teamId]);
    // The run's own facts once more, inside this transaction and under the
    // team lock (an Unbind, a Reconnect and a team move take the same lock, so
    // none of them lands between this read and the COMMIT; a team or club
    // archive does not - switch condition 5): the binding
    // still active, its connection verified with the same credential, the
    // team still active in its club - or, on the legacy path, still no
    // binding. A change fails the check with its precise code; nothing is
    // published or withdrawn.
    const executor = { query: run };
    if (source) await assertImportSourceStillUsable(source, executor);
    else if (legacy) await assertLegacyPathStillOpen(legacy, executor);
    // What the run recorded must be exactly what is staged: an observation
    // missing here would read as "not seen" and withdraw a listed session.
    // Fail-closed: nothing is published.
    const staged = (await run(
      `select count(*)::int as n from training_load.gpexe_import_check_observations where check_id = $1 and owner_team_id = $2`,
      [checkId, teamId],
    )).rows[0].n;
    if (staged !== sessionsSeen) throw Object.assign(new Error("the staged observations do not match the sessions the run recorded"), { code: "observations_incomplete" });
    // 1. Content a candidate row already has. Imported: the sighting only.
    await run(
      `update training_load.gpexe_import_candidates c
          set last_seen_check_id = $2, last_seen_at = now()
         from training_load.gpexe_import_check_observations o
        where o.check_id = $2 and o.owner_team_id = $1
          and c.owner_team_id = o.owner_team_id and c.gpexe_team_session_id = o.gpexe_team_session_id and c.bundle_hash = o.bundle_hash
          and c.status = 'imported' and c.import_undone_at is null`,
      [teamId, checkId],
    );
    // Pending, blocked or superseded: refreshed and (re)published - the
    // snapshot restarts its 30 days, the preview is the one computed against
    // today's state, a superseded row returns with both superseded_by cleared.
    await run(
      `update training_load.gpexe_import_candidates c
          set status = o.status, superseded_by_candidate_id = null, superseded_by_check_id = null,
              raw_bundle = o.raw_bundle, raw_purged_at = null, raw_expires_at = now() + make_interval(days => $3),
              preview = o.preview, preview_hash = o.preview_hash, preview_computed_at = now(),
              session_started_at = o.session_started_at, session_label = o.session_label, drill_parameter_effect = o.drill_parameter_effect,
              last_seen_check_id = $2, last_seen_at = now()
         from training_load.gpexe_import_check_observations o
        where o.check_id = $2 and o.owner_team_id = $1
          and c.owner_team_id = o.owner_team_id and c.gpexe_team_session_id = o.gpexe_team_session_id and c.bundle_hash = o.bundle_hash
          and c.status <> 'imported'`,
      [teamId, checkId, RAW_RETENTION_UNAPPROVED_DAYS],
    );
    // 2. New content: a new candidate, first and last seen by this check.
    const published = (await run(
      `insert into training_load.gpexe_import_candidates
         (owner_team_id, gpexe_team_session_id, session_started_at, session_label, bundle_hash, raw_bundle, raw_expires_at,
          status, preview, preview_hash, preview_computed_at, first_seen_check_id, last_seen_check_id, drill_parameter_effect)
       select o.owner_team_id, o.gpexe_team_session_id, o.session_started_at, o.session_label, o.bundle_hash, o.raw_bundle, now() + make_interval(days => $3),
              o.status, o.preview, o.preview_hash, now(), $2, $2, o.drill_parameter_effect
         from training_load.gpexe_import_check_observations o
        where o.check_id = $2 and o.owner_team_id = $1
          and not exists (select 1 from training_load.gpexe_import_candidates c
                           where c.owner_team_id = o.owner_team_id and c.gpexe_team_session_id = o.gpexe_team_session_id and c.bundle_hash = o.bundle_hash
                             and c.import_undone_at is null)
       returning id`,
      [teamId, checkId, RAW_RETENTION_UNAPPROVED_DAYS],
    )).rows;
    // 3. Older content of a session the check saw, replaced by what it saw.
    const byCandidate = (await run(
      `update training_load.gpexe_import_candidates c
          set status = 'superseded', superseded_by_candidate_id = cur.id
         from training_load.gpexe_import_candidates cur
        where cur.owner_team_id = $1 and cur.last_seen_check_id = $2
          and c.owner_team_id = $1 and c.gpexe_team_session_id = cur.gpexe_team_session_id and c.id <> cur.id
          and c.status in ('pending', 'blocked') and c.last_seen_check_id is distinct from $2
        returning c.id`,
      [teamId, checkId],
    )).rows;
    // 4. A session of the window the complete list no longer confirms.
    const byCheck = withdraw ? (await run(
      `update training_load.gpexe_import_candidates
          set status = 'superseded', superseded_by_check_id = $2
        where owner_team_id = $1 and status in ('pending', 'blocked') and last_seen_check_id is distinct from $2
          and session_started_at is not null
          and (session_started_at at time zone 'UTC')::date between $3::date and $4::date
        returning id`,
      [teamId, checkId, window.from, window.to],
    )).rows : [];
    // 5. What was superseded keeps only the consumed fields and (G2) the pinned set, read in this transaction.
    const supersededIds = [...byCandidate, ...byCheck].map((r) => r.id);
    if (supersededIds.length) {
      let pinnedFields;
      try {
        pinnedFields = pinnedFieldsFromKeys((await run(PINNED_FIELDS_SQL, [])).rows.map((r) => r.source_metric_key));
      } catch (error) {
        if (error instanceof PinnedFieldsError) throw finalizeError("check_finalize_failed");
        throw error;
      }
      const rows = (await run(
        `select id, raw_bundle from training_load.gpexe_import_candidates where id = any($1::uuid[]) and status = 'superseded' and raw_bundle is not null`,
        [supersededIds],
      )).rows;
      for (const row of rows) {
        const projected = projectStoredDetails(row.raw_bundle, pinnedFields);
        if (canonicalJson(projected) !== canonicalJson(row.raw_bundle)) {
          await run(`update training_load.gpexe_import_candidates set raw_bundle = $2 where id = $1 and status = 'superseded'`, [row.id, projected]);
        }
      }
    }
    // 5b. I1: the names of the fields this check's answers carried, in the same COMMIT (a failed check records none).
    await writeFieldInventory(run, checkId, fieldInventory, () => destroyed);
    // 6. The publication: the observations are applied, the check succeeded.
    await run(`delete from training_load.gpexe_import_check_observations where check_id = $1 and owner_team_id = $2`, [checkId, teamId]);
    void published;
    const done = await run(
      `update training_load.gpexe_import_checks set status = 'succeeded', finished_at = now() where id = $1 and status = 'running'`,
      [checkId],
    );
    if (done.rowCount !== 1) throw new CheckClosedElsewhere();
    if (finalizeBeforeCommit) await finalizeBeforeCommit(client);
    commitSent = true;
    const committing = Promise.resolve().then(() => (finalizeCommitFault ? finalizeCommitFault(client) : client.query("commit")));
    committing.catch(() => {});
    try {
      await withinBound(committing, finalizeCommitBoundMs);
    } catch {
      // Never awaited or repeated on this connection: the outcome is read on a new one.
      destroy();
      let status = null;
      try {
        status = (await withinBound(query(`select status from training_load.gpexe_import_checks where id = $1`, [checkId]), CHECK_FINALIZE_VERIFY_BOUND_MS)).rows[0]?.status ?? null;
      } catch { /* unknown */ }
      if (status === "succeeded") return { withdrawn: byCheck.length, supersededByCandidate: byCandidate.length, verifiedAfterCommitError: true };
      throw finalizeError("check_finalize_outcome_unknown");
    }
    return { withdrawn: byCheck.length, supersededByCandidate: byCandidate.length };
  } catch (error) {
    if (!commitSent && !destroyed) {
      try { await withinBound(client.query("rollback"), CHECK_FINALIZE_ROLLBACK_BOUND_MS); } catch { destroy(); }
    }
    if (error instanceof CheckClosedElsewhere || error instanceof SourceImportResolveError) throw error;
    const code = isFinalizeBusy(error) ? "check_finalize_busy" : "check_finalize_failed";
    console.error(`[gpexe] check ${checkId} finalization ended as ${code} (${error?.code ?? error?.name ?? "unknown"})`);
    throw finalizeError(code);
  } finally {
    if (!destroyed) {
      client.removeListener("error", onError);
      client.release();
    }
  }
}

// Switch condition 2: the answer to a bounded wait before the COMMIT. The
// route's own try_again sentence, with what was (not) done.
const APPROVAL_TRY_AGAIN = "Another check, import or change of this team was running, or the server was busy. Nothing was imported; try again in a moment.";

// J20-B: the set of athletes left out of an import, in its one canonical form (canonical GPEXE ids,
// de-duplicated, sorted numerically, at most MAX_EXCLUDED), or a 400. Nothing about the set is
// ever ignored: garbage must not change a hash. `undefined` and [] are the same (nobody left out).
export const MAX_EXCLUDED_ATHLETES = 60;
export function canonicalExcludedAthleteIds(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw refusal(400, "invalid_excluded_athlete", "excludedAthleteIds must be a list of GPEXE athlete ids.");
  if (value.length > MAX_EXCLUDED_ATHLETES) throw refusal(400, "invalid_excluded_athlete", `At most ${MAX_EXCLUDED_ATHLETES} athletes can be left out of one import.`);
  for (const id of value) {
    if (typeof id !== "string" || !isCanonicalGpexeAthleteId(id)) throw refusal(400, "invalid_excluded_athlete", "excludedAthleteIds must hold only GPEXE athlete ids.");
  }
  return [...new Set(value)].sort((a, b) => Number(a) - Number(b));
}

// The exclusion checked against the candidate's own stored preview: an id that is not an athlete of the
// session is invalid_excluded_athlete; one the preview already leaves out is invalid_exclusion (the client
// has the wrong screen); leaving out every athlete the import would write is no_importable_athlete.
function checkExclusionAgainstPreview(preview, excluded) {
  if (!excluded.length) return;
  const byId = new Map((preview?.athletes ?? []).map((a) => [String(a.gpexeAthleteId), a]));
  for (const id of excluded) {
    if (!byId.has(id)) throw refusal(400, "invalid_excluded_athlete", "A GPEXE athlete you chose to leave out is not an athlete of this session.");
  }
  for (const id of excluded) {
    if (byId.get(id).notImported) throw refusal(400, "invalid_exclusion", "A GPEXE athlete you chose to leave out is already left out of this import.");
  }
  // An athlete whose results were imported earlier cannot be left out: the earlier results would be left behind (the writer refuses
  // that) and a change to them could not be accepted without them. Only an athlete whose every result is new (`created`) can go.
  for (const id of excluded) {
    // ST-4: a result kept beside a roster entry (manual_kept) is new too - leaving its athlete out writes nothing and leaves nothing behind.
    if ((byId.get(id).results ?? []).some((r) => r.outcome && r.outcome !== "created" && r.outcome !== "manual_kept" && r.outcome !== "not_imported")) {
      throw refusal(400, "invalid_exclusion", "A GPEXE athlete you chose to leave out was imported before; it can't be left out of a later version of this session.");
    }
  }
  const remaining = [...byId.values()].filter((a) => !a.notImported && !excluded.includes(String(a.gpexeAthleteId)));
  if (!remaining.length) throw refusal(409, "no_importable_athlete", "Leaving these athletes out would leave nobody to import.");
}

// ST-2: the approver's choice of the session type, in its one canonical form: undefined (no choice) or a key in the
// shape of a session type key, else a 400. Whether the key is a type offered to the team is decided under the locks
// (409 session_type_not_offered - one answer for an unknown, another club's and an archived type).
// ST-4 (section 8): the athletes whose roster values the approver replaces with GPEXE's ("Use GPEXE's values"); every
// other athlete the import meets keeps them (the default). OptiMove athlete ids, sorted, at most 60.
const MAX_REPLACED_MANUAL = 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function canonicalReplaceManual(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_REPLACED_MANUAL || value.some((id) => typeof id !== "string" || !UUID_RE.test(id))) {
    throw refusal(400, "invalid_manual_choice", `replaceManualAthleteIds must be a list of at most ${MAX_REPLACED_MANUAL} athlete ids.`);
  }
  return [...new Set(value.map((id) => id.toLowerCase()))].sort();
}

// The choice checked against the candidate's own stored preview: only an athlete the preview names under manualValues,
// and only where it offers the replacement (replaceAvailable).
function checkManualChoiceAgainstPreview(preview, replaced) {
  if (!replaced.length) return;
  const named = new Set((preview?.manualValues?.athletes || []).map((a) => String(a.athleteId)));
  if (replaced.some((id) => !named.has(id))) {
    throw refusal(400, "invalid_manual_choice", "Only an athlete whose values entered or corrected on the roster this import meets can be given GPEXE's values.");
  }
  // Fail-closed: GPEXE's values replace roster values only where the preview offers it (a whole-session result).
  const offered = new Set((preview.manualValues.athletes || []).filter((a) => a.replaceAvailable === true).map((a) => String(a.athleteId)));
  if (replaced.some((id) => !offered.has(id))) {
    throw refusal(400, "manual_replace_unavailable", "GPEXE sent only drill results for a chosen athlete, so the values entered on the roster are kept; nothing was imported.");
  }
}

export function canonicalChosenSessionType(value) {
  if (value === undefined || value === null) return undefined;
  if (!isSessionTypeKey(value)) throw refusal(400, "invalid_activity_type_key", "activityTypeKey must be the key of a session type.");
  return value;
}

function sessionTypeRefusal(code) {
  return code === "session_type_fixed"
    ? refusal(409, "session_type_fixed", "This session is already imported with its own session type; nothing was imported. Change the type on the session itself.")
    : refusal(409, "session_type_not_offered", "The chosen session type is not offered to this team any more; nothing was imported. Choose again.");
}
const SESSION_TYPE_REQUIRED = "Choose the session type before importing this session.";

export async function approveCandidate(teamId, candidateId, input, { checkDurableFence = false } = {}) {
  if (!checkDurableFence) return approveCandidateOnce(teamId, candidateId, input);
  try {
    return await waitForSourceTeam(
      (remainingTime) => approveCandidateOnce(teamId, candidateId, input, remainingTime),
      importTransactionBounds().lockTimeoutMs,
    );
  } catch (error) {
    if (error instanceof DurableSourceWriteBusy) throw refusal(409, "try_again", APPROVAL_TRY_AGAIN);
    throw error;
  }
}

function playerChoices(rows) {
  if (rows === undefined) return [];
  const invalid = () => refusal(400, "invalid_athlete_types", "Check the individual session types.");
  if (!Array.isArray(rows) || rows.length > 100) throw invalid();
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row.athleteId !== "string" || !UUID_RE.test(row.athleteId) ||
        !isSessionTypeKey(row.activityTypeKey) ||
        Object.keys(row).some(key => !["athleteId", "activityTypeKey", "proof"].includes(key)) ||
        (row.proof !== undefined && (row.activityTypeKey !== "rtp_session" ||
          typeof row.proof !== "string" || !HASH.test(row.proof)))) throw invalid();
    const athleteId = row.athleteId.toLowerCase();
    if (seen.has(athleteId)) throw invalid();
    seen.add(athleteId);
    return { athleteId, activityTypeKey: row.activityTypeKey, proof: row.proof };
  }).sort((a, b) => a.athleteId.localeCompare(b.athleteId));
}

async function approveCandidateOnce(teamId, candidateId, { userId, previewHash, acceptChanges, expectedClubId = undefined, excludedAthleteIds = undefined, subsetHash = undefined, activityTypeKey = undefined, replaceManualAthleteIds = undefined, approvalScope = undefined, athleteTypes, playerContext }, remainingTime = null) {
  const players = playerChoices(athleteTypes);
  const team = { id: teamId, club_id: expectedClubId };
  const playerForbidden = () => refusal(403, "athlete_type_forbidden", "You cannot set player types for this team.");
  let playerBasis;
  let confirmPlayerSession;
  if (typeof previewHash !== "string" || !HASH.test(previewHash)) {
    throw refusal(400, "invalid_preview_hash", "previewHash must be the hash of the preview you reviewed.");
  }
  // J20-B: the set and its hash travel together. Checked before any connection is taken.
  // ST-2: so does the chosen session type. A CHOICE is anything the approver decided beyond the stored preview - athletes
  // left out, a session type - and it is bound by subsetHash, the hash of the preview recomputed with the choice (still
  // called subsetHash for compatibility). The stored preview_hash stays the hash of the team's suggestion.
  const excluded = canonicalExcludedAthleteIds(excludedAthleteIds);
  const chosenType = canonicalChosenSessionType(activityTypeKey);
  // ST-4: the athletes given GPEXE's values instead of the ones entered or corrected on the roster - a choice too.
  const replaced = canonicalReplaceManual(replaceManualAthleteIds);
  const subset = excluded.length > 0;
  const choice = subset || chosenType !== undefined || replaced.length > 0;
  if (choice && (typeof subsetHash !== "string" || !HASH.test(subsetHash))) {
    throw refusal(400, "invalid_subset_hash", "subsetHash must be the hash of the preview of your choice (athletes left out, session type, GPEXE's values over roster values) that you reviewed.");
  }
  if (!choice && subsetHash !== undefined && subsetHash !== null) {
    throw refusal(400, "subset_hash_without_exclusion", "subsetHash is only sent together with a choice (excludedAthleteIds, activityTypeKey or replaceManualAthleteIds).");
  }
  if (acceptChanges !== undefined && typeof acceptChanges !== "boolean") {
    throw refusal(400, "invalid_accept_changes", "acceptChanges must be true or false.");
  }
  if (!applyEnabled()) throw refusal(409, "import_switch_off", applySwitchInfo().message);

  const assertReviewedCandidate = async (reader, row) => {
    if (!row) throw refusal(404, "notFound", "Not found.");
    if (row.status === "imported" && row.import_undone_at) throw refusal(409, "import_undone", "The import of this session was undone; find new sessions again to review it.");
    if (row.status === "imported") throw refusal(409, "already_imported", "This candidate has already been imported.");
    if (row.status === "superseded" && !row.superseded_by_candidate_id) {
      throw refusal(409, "candidate_not_actionable", "This session is not confirmed for import yet; find new sessions again.");
    }
    if (row.status === "superseded") {
      throw refusal(409, "superseded_by_newer_data", "GPEXE has newer data for this session; review the newer candidate.",
        { reviewAgain: reviewAgain(teamId, row.superseded_by_candidate_id) });
    }
    if (row.status === "blocked") throw refusal(409, "blocked", "This session is blocked; the preview names the reason and the step that lifts it.");
    // v33: only a candidate of a check that atomically succeeded, and (two or
    // more drills) with a confirmed drill-parameter effect, is actionable. The
    // database's approval trigger refuses the rest whoever writes it; this is
    // the readable answer first. One generic sentence: no proof or reason.
    if (!(await candidateActionable(reader, row, teamId))) {
      throw refusal(409, "candidate_not_actionable", "This session is not confirmed for import yet; find new sessions again.");
    }
    if (!snapshotState(row).available) throw refusal(409, "snapshot_expired_check_again", "The GPEXE data of this candidate has expired; press \"Check now\" again.");
    if (row.preview_hash !== previewHash) {
      throw previewChanged(teamId, candidateId, "The preview was recomputed after you reviewed it; review the candidate again.");
    }
    if (row.preview?.status === "no_changes") throw refusal(409, "nothing_to_import", "This candidate would write nothing.");
    // ST-2: a session without a decided type is imported only with the approver's choice. Decided again under the locks.
    if (sessionTypeRequired(row.preview) && chosenType === undefined) throw refusal(409, "session_type_required", SESSION_TYPE_REQUIRED);
    checkExclusionAgainstPreview(row.preview, excluded);
    checkManualChoiceAgainstPreview(row.preview, replaced);
    const changesToImported = row.preview?.changesToImported?.length ?? 0;
    if (changesToImported > 0 && acceptChanges !== true) {
      throw refusal(409, "changes_need_acceptance",
        `This import changes ${changesToImported} already imported result(s); accept them explicitly (acceptChanges).`,
        { changesToImported });
    }

    return changesToImported;
  };
  let reviewedRow;
  if (approvalScope) {
    try {
      reviewedRow = await readWithApprovalScope(pool, approvalScope, candidateId, async reader => {
    const row = (await reader.query(
      `select id, gpexe_team_session_id, bundle_hash, raw_bundle, raw_expires_at, raw_purged_at, status,
              superseded_by_candidate_id, preview, preview_hash, last_seen_check_id, drill_parameter_effect, import_undone_at
         from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2`,
      [candidateId, teamId],
    )).rows[0];
        await assertReviewedCandidate(reader, row);
        return row;
      });
    } catch (error) {
      if (error?.code === "42501") throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
      if (error?.code === "55000" && error.message === "team_import_switch_off") throw teamSwitchRefusal();
      throw error;
    }
  }

  const client = await pool.connect();
  let refreshed = null;
  // commitSent: no ROLLBACK after the COMMIT was sent. commitUncertain: the
  // COMMIT got no answer, so this connection is not returned to the pool.
  let commitSent = false;
  let commitUncertain = false;
  let released = false;
  // Switch condition 2: the server may end this session while it is checked
  // out (the idle-in-transaction bound, a kill). Without a listener that
  // 'error' event would end the process; with it, the next statement fails
  // and the transaction is gone with the session (removed before release).
  let sessionLost = false;
  const onClientError = () => { sessionLost = true; };
  client.on("error", onClientError);
  try {
    // DB review F2 (9-B): steps 4-5 read, lock, read again and compare, which
    // needs a fresh snapshot per statement - READ COMMITTED, pinned here
    // rather than left to the server's default.
    await client.query("begin isolation level read committed");
    // Switch condition 2: every wait before the COMMIT is bounded by the
    // server (lock, statement, idle in transaction), set before the first
    // lock; the COMMIT keeps only its own 15 s client bound (COMMIT_ANSWER_TIMEOUT_MS), and its deferred work is
    // fired before it by SET CONSTRAINTS ALL IMMEDIATE (below).
    await setImportTransactionBounds(client, remainingTime?.() ?? null);
    try {
      // Scoped approval already takes this lock before any row lock. Cover
      // native workspaces where the scope migration is not activated yet.
      if (players.length && !approvalScope && ["team", "club"].includes(playerContext?.workspace?.type) && expectedClubId) {
        await lockClubCeiling(client, [expectedClubId], "shared");
      }
      await beginApprovalScope(client, approvalScope, candidateId);
    } catch (error) {
      if (error?.code === "42501") throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
      throw error;
    }
    // J17 step 1: the approver's right, UNLOCKED, for the early 403. The
    // role, grant and user rows are locked only at step 6b, after every
    // registry row (R5).
    const unlocked = await canApproveGpexeImport({ query: (text, params) => client.query(text, params) }, userId, teamId);
    if (!unlocked.hasRight) throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
    if (!unlocked.switchOn) throw teamSwitchRefusal();

    // The candidate, FOR UPDATE, and the existing refusals.
    const row = (await client.query(
      `select id, gpexe_team_session_id, bundle_hash, raw_bundle, raw_expires_at, raw_purged_at, status, session_started_at,
              superseded_by_candidate_id, preview, preview_hash, last_seen_check_id, drill_parameter_effect, import_undone_at
         from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2 for update`,
      [candidateId, teamId],
    )).rows[0];
    if (approvalScope && (!row || row.status !== reviewedRow.status
      || row.superseded_by_candidate_id !== reviewedRow.superseded_by_candidate_id
      || row.preview_hash !== reviewedRow.preview_hash || row.import_undone_at !== reviewedRow.import_undone_at)) {
      throw previewChanged(teamId, candidateId, "The candidate changed while it was read; review it again.");
    }
    const changesToImported = await assertReviewedCandidate(client, row);

    // J17 step 2: the team import lock, first among the importer's own locks.
    await lockTeamForImport(client, teamId);
    // Step 2a (R16): the team and its club FOR SHARE - archived, or moved to
    // another club since the route's check, is the identical 404.
    await lockApprovalTeam(client, teamId, expectedClubId);
    // Step 3: the binding the candidate's last check read through, FOR SHARE.
    // A legacy_env check, or a binding that is missing, ended or of another
    // team: the refreshed preview is blocked mapping_not_usable, stored, and
    // the caller reviews again (only this step short-circuits, D36).
    const lastCheck = (await client.query(
      `select source_path, source_binding_id from training_load.gpexe_import_checks where id = $1 and owner_team_id = $2`,
      [row.last_seen_check_id, teamId],
    )).rows[0];
    const bindingId = lastCheck?.source_path === "source_connection" && lastCheck.source_binding_id ? String(lastCheck.source_binding_id) : null;
    const binding = bindingId ? await readImportBinding(client, { teamId, bindingId }) : null;
    if (!binding) {
      const blocked = await previewLocked(client, { bundle: row.raw_bundle, mapping: { block: "mapping_not_usable", rows: [], activationSet: [], unactivated: [] }, ownerTeamId: teamId, performedByUserId: userId });
      // J20-B: an approval with a choice never stores a refreshed preview (the full hash is the candidate's; the next full review recomputes it).
      if (!choice) refreshed = { expectedPreviewHash: row.preview_hash, preview: blocked.preview, previewHash: blocked.previewHash };
      throw previewChanged(teamId, candidateId, "This session can no longer be imported through the team's source binding; nothing was imported. Review the candidate again.");
    }
    // Steps 4-6: the activations, the registry locks and their re-check, the
    // Metrics Core source instance FOR UPDATE and its T7 keys. A difference
    // under the locks is preview_changed with nothing stored (D5).
    let mapping;
    try {
      let gates = null;
      try {
        const teamTimezone = await teamSessionTimezone(client, teamId);
        gates = buildGpexeImportPlan(row.raw_bundle, { metricSpecs: [], teamTimezone });
      } catch (error) {
        if (!(error instanceof GpexeMappingError)) throw error;
      }
      mapping = gates
        ? await prepareImportMapping(client, { teamId, bindingId, sessionExternalId: gates.event.sourceExternalId, sourceTeamIdOfBundle: gates.gpexeTeamId })
        : { block: null, rows: [], activationSet: [], unactivated: [], binding, connection: null };
    } catch (error) {
      if (error instanceof ImportMappingChangedError) {
        throw previewChanged(teamId, candidateId, "The team's mappings changed while the import read them; nothing was imported. Review the candidate again.");
      }
      throw error;
    }
    // Step 6b: the approver's rights FOR SHARE, after every registry row (R5).
    // A right revoked since step 1 is 42501 -> 403, nothing written. The
    // approval row's basis and grant come from this locked result.
    let right;
    try {
      right = (await client.query(
        approvalScope
          ? "select basis, grant_id from training_load.import_approve_scope_right($1,$2,$3,false) limit 1"
          : "select basis, grant_id from training_load.lock_gpexe_import_approver($1,$2) limit 1",
        approvalScope ? [userId, teamId, candidateId] : [userId, teamId],
      )).rows[0];
    } catch (error) {
      if (error?.code === "42501") throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
      // U2 (v56): the team's switch, decided under its FOR SHARE lock.
      if (error?.code === "55000" && /team_import_switch_off|team_import_pilot_mode/.test(String(error.message))) {
        if (/team_import_pilot_mode/.test(String(error.message))) throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
        throw teamSwitchRefusal();
      }
      throw error;
    }
    if (remainingTime) {
      remainingTime();
      await assertSourceTeamUnfenced(client, teamId);
    }
    if (players.length) {
      if (!playerContext || playerContext.userId !== userId || !expectedClubId) throw playerForbidden();
      try {
        if (!approvalScope) confirmPlayerSession = await lockFencedGpexeTeamAuthority(client, playerContext);
        playerBasis = await authorizePlayerTypes(client, playerContext, team);
      } catch (error) {
        if (error instanceof RosterError || error?.code === "42501") throw playerForbidden();
        throw error;
      }
      if (!playerBasis) throw playerForbidden();
    }
    // Steps 7-11: the plan, the classification and the import, inside the
    // preview (previewLocked); a block there is a blocked preview, refused at
    // step 12 below as a changed preview.
    const fresh = await previewLocked(client, { bundle: row.raw_bundle, mapping, ownerTeamId: teamId, performedByUserId: userId, excludedAthleteIds: excluded, activityTypeKey: chosenType, replaceManualAthleteIds: replaced });
    if (approvalObserver) await approvalObserver({ client, candidateId, freshPreviewHash: fresh.previewHash });
    // ST-2: the chosen type against the types offered to the team NOW, decided inside previewLocked under the type row's
    // FOR SHARE (an archive waits for this transaction). A stale choice writes nothing and stores nothing.
    if (fresh.sessionType?.refusal) throw sessionTypeRefusal(fresh.sessionType.refusal);

    // Step 12: the hash compared again. A full approval compares the candidate's hash and, if it differs,
    // stores the recomputed preview for the next review (as before). A subset approval compares the SUBSET
    // hash against the preview recomputed with the set, re-validates the set against the athletes recomputed
    // under the lock (an id that disappeared or became left-out is a changed preview, not a validation
    // error), and NEVER stores anything: the list, the batch and other coaches rely on the stored full preview.
    // ST-2: a session type chosen without leaving anybody out is bound the same way (the choice preview against
    // subsetHash, never against the stored hash, and nothing stored).
    if (choice && fresh.preview.status === "no_changes" && !fresh.invalidExclusions.length) {
      throw refusal(409, "nothing_to_import", subset ? "The athletes that remain would write nothing." : "This candidate would write nothing.");
    }
    if (choice) {
      if (fresh.invalidExclusions.length || fresh.previewHash !== subsetHash || fresh.preview.status !== "ready" || !fresh.summary
          || (fresh.preview.changesToImported?.length ?? 0) !== changesToImported) {
        // The recomputed choice preview travels in the body only (the route projects it for the audience); it is never stored.
        throw previewChanged(teamId, candidateId, "What this import would do has changed since the preview was made; nothing was imported. Review the candidate again.",
          { subsetPreview: fresh.preview, subsetHash: fresh.previewHash, excludedAthleteIds: excluded, ...(chosenType !== undefined ? { activityTypeKey: chosenType } : {}),
            ...(replaced.length ? { replaceManualAthleteIds: replaced } : {}) });
      }
    } else if (fresh.previewHash !== previewHash || fresh.preview.status !== "ready" || !fresh.summary) {
      refreshed = { expectedPreviewHash: row.preview_hash, preview: fresh.preview, previewHash: fresh.previewHash };
      throw previewChanged(teamId, candidateId, "What this import would do has changed since the preview was made; nothing was imported. Review the candidate again.");
    }
    // ST-2: never an import without a session type, whatever the hashes said (the recomputed preview is the judge).
    if (sessionTypeRequired(fresh.preview)) throw refusal(409, "session_type_required", SESSION_TYPE_REQUIRED);

    // The approval row, the candidate imported, the observations.
    // ST-2: subset_hash is stored only with athletes left out - v59's CHECK pairs the column with excluded_athlete_ids,
    // and ST-2 has no migration. A session type chosen without leaving anybody out is bound by subsetHash above all the
    // same; what it wrote is on the activity (its type, its creator), and a later change of it is in the correction log.
    const summary = fresh.summary;
    if (players.length) {
      try {
        await applyPlayerTypes(client, playerContext, team, playerBasis, {
          id: candidateId, sessionStartedAt: row.session_started_at, previewHash: row.preview_hash,
          suggestedActivityTypeKey: row.preview?.session?.activityTypeKey, preview: fresh.preview,
        }, summary.activityId, players);
      } catch (error) {
        if (error?.code === "42501") throw playerForbidden();
        if (error instanceof RosterError) {
          throw refusal(409, "athlete_type_changed", "Player types changed. Reopen the session and review your choices. Nothing was imported.");
        }
        throw error;
      }
    }
    const approval = (await client.query(
      `insert into training_load.gpexe_import_approvals
         (candidate_id, owner_team_id, gpexe_team_session_id, bundle_hash, preview_hash, approved_by_user_id, approval_basis,
          approver_grant_id, changes_to_imported, changes_accepted, metric_event_id, activity_id, import_batch_id, import_counts,
          excluded_athlete_ids, subset_hash${replaced.length ? ", replaced_manual_athlete_ids" : ""})
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16${replaced.length ? ",$17" : ""}) returning id, approved_at`,
      [candidateId, teamId, row.gpexe_team_session_id, row.bundle_hash, previewHash, userId, right.basis, right.grant_id,
        changesToImported, changesToImported > 0, summary.eventId, summary.activityId, summary.importBatchId, summary.counts,
        // ST-4 (v88's pair rule): the choice hash is stored with athletes left out or roster values replaced.
        // (The column is named only with a replacement: an approval without one is the row it always was, v88 or not.)
        excluded, subset || replaced.length ? subsetHash : null, ...(replaced.length ? [replaced] : [])],
    )).rows[0];
    await client.query(
      `update training_load.gpexe_import_candidates
          set status = 'imported', imported_at = now(), raw_expires_at = now() + make_interval(days => $2)
        where id = $1`,
      [candidateId, RAW_RETENTION_IMPORTED_DAYS],
    );
    // Phase 5a1: the roster's "No usable device record", in this same
    // transaction (after the team import lock): a linked athlete whose GPEXE
    // record the import left out as unusable gets an open observation; an
    // athlete this import did write resolves his.
    await recordImportObservations(client, {
      activityId: summary.activityId,
      sourceConnectionId: summary.connectionId,
      ...gpexeRosterObservations(fresh.preview),
      adapterRef: { approvalId: approval.id, candidateId },
    });
    // ST-2: the type the import wrote (or the imported session keeps), as decided under the locks; never a preview.
    const typeWritten = { activityTypeKey: fresh.sessionType?.activityTypeKey ?? null, source: fresh.sessionType?.source ?? null };
    const result = {
      outcome: "imported",
      commitConfirmation: "confirmed",
      approval: { id: approval.id, approvedAt: approval.approved_at, basis: right.basis, changesAccepted: changesToImported, excludedAthleteIds: excluded, subsetHash: subset || replaced.length ? subsetHash : null,
        ...(replaced.length ? { replacedManualAthleteIds: replaced } : {}) },
      import: {
        eventId: summary.eventId, activityId: summary.activityId, importBatchId: summary.importBatchId, counts: summary.counts,
        // ST-2: the session type of the imported session and where it came from (choice, team_suggestion, imported_session).
        activityTypeKey: typeWritten.activityTypeKey, activityTypeSource: typeWritten.source,
      },
    };
    // ST-2: the team's suggestion for this source category follows the approver's choice - after the COMMIT is confirmed,
    // in its own short transaction, best effort (recordTeamSessionTypeSuggestion never throws and never touches the import).
    const rememberChoice = async () => {
      if (fresh.sessionType?.source !== "choice") return;
      // The import is committed: nothing here may turn its answer into a failure.
      try {
        await recordTeamSessionTypeSuggestion({ teamId, userId, categoryName: fresh.preview.session?.categoryName ?? null, activityTypeKey: fresh.sessionType.activityTypeKey });
      } catch { /* best effort */ }
    };
    // Switch condition 2: the deferred trigger and constraint work runs now,
    // as a statement the server bounds. PostgreSQL does not apply
    // statement_timeout to the deferred work a COMMIT runs (measured on
    // PostgreSQL 16; gpexe-import-bounds-9-0.test.mjs test 6a), so it is fired here, before
    // the COMMIT: a bounded wait or a refusal is still "nothing written". The
    // COMMIT that follows only ends the transaction and keeps its own client
    // bound (COMMIT_ANSWER_TIMEOUT_MS) and resolveUncertainCommit.
    await finishApprovalScope(client, approvalScope, candidateId);
    if (confirmPlayerSession) await confirmPlayerSession();
    await client.query("set constraints all immediate");
    // From here on "nothing was imported" can no longer be said: once the
    // COMMIT is sent, a missing answer is an unknown outcome.
    commitSent = true;
    const committing = Promise.resolve().then(() => (approvalCommit ? approvalCommit(client) : client.query("commit")));
    committing.catch(() => {}); // a COMMIT that loses the race may still fail later
    try {
      // An answer that never comes is bounded like a lost one.
      await withinBound(committing, commitAnswerTimeoutMs);
    } catch (commitError) {
      commitUncertain = true;
      // The connection is not trusted any more: close it first (this also
      // ends a COMMIT still waiting on it), then look on another one. An
      // error the COMMIT itself raised (57014 from the statement bound on its
      // deferred trigger work included) is resolved the same way, never
      // answered try_again: it may have landed.
      released = true;
      client.removeListener("error", onClientError);
      client.release(true);
      // Returns only when the approval was found committed (else it throws import_outcome_unknown).
      const verified = await resolveUncertainCommit(teamId, candidateId, { approvalId: approval.id, result, commitError });
      await rememberChoice();
      return verified;
    }
    // The COMMIT is confirmed: the approval's connection goes back to the pool BEFORE the suggestion takes one of its own
    // (db review of ST-2), so an approval never holds one connection while it waits for another.
    released = true;
    client.removeListener("error", onClientError);
    client.release();
    await rememberChoice();
    return result;
  } catch (error) {
    if (!commitSent) await client.query("rollback").catch(() => {});
    if (refreshed && !approvalScope) {
      await storeRefreshedPreview(candidateId, refreshed)
        .catch((e) => console.error(`[gpexe] storing the refreshed preview of ${candidateId} failed: ${formatDbError(e)}`));
    }
    if (error instanceof DurableSourceWriteBusy || error instanceof GpexeImportServiceError) throw error;
    if (approvalScope && error?.code === "55000" && error.message === "team_import_switch_off") throw teamSwitchRefusal();
    if (approvalScope && error?.code === "42501") throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
    if (error instanceof ApprovalTeamGoneError) throw refusal(404, "notFound", "Not found.");
    // Switch condition 2: a wait the server bounded before the COMMIT (a lock
    // not granted in time, a statement ended by its bound, a deadlock), or a
    // session the server ended (the idle bound) - the transaction rolled
    // back, nothing was written. The COMMIT's own errors never reach here
    // (resolveUncertainCommit above).
    if (!commitSent && (isImportWaitError(error) || sessionLost || isSessionEndedError(error))) {
      if (!isImportWaitError(error)) sessionLost = true;
      console.error(`[gpexe] approval of candidate ${candidateId} stopped before its COMMIT (${error?.code ?? "connection"}); nothing was imported`);
      throw refusal(409, "try_again", APPROVAL_TRY_AGAIN);
    }
    // Anything else (a database guard firing, a bug) is logged here and
    // answered with a stable code; its text never reaches the caller.
    // Only the error's code and the database's own field names - never its
    // message, detail or stack, which can carry a value or an id (J17 step 10).
    console.error(`[gpexe] approval of candidate ${candidateId} failed: ${formatDbError(error)}`);
    throw refusal(500, "internal_error", "The approval failed on the server; nothing was imported.");
  } finally {
    // A connection whose COMMIT went unanswered, or whose session the server
    // ended, is not trusted again.
    if (!released) {
      client.removeListener("error", onClientError);
      client.release(commitUncertain || sessionLost ? true : undefined);
    }
  }
}

// ---------------------------------------------------------------------------
// J20-A1: recompute the whole candidate's preview now (J20 section 5.0)
// ---------------------------------------------------------------------------
// A link writes only gpexe_athlete_links; the candidate keeps the preview of
// its last check, so a review made before a link stays stale until a check.
// This recomputes the preview under the approval's own lock order (candidate
// row FOR UPDATE, then the team's import lock) and stores it with the same
// compare-and-set a refused approval uses - ON THE ROUTE'S OWN CLIENT, in the
// same transaction (the pool-level storeRefreshedPreview would wait for the
// row lock this transaction holds). The approval compares the client's hash
// with the stored one, so a hash that was returned but not stored could never
// be approved. Nothing but the candidate's derived columns is written; the
// approver-rights lock (6b) is not taken.
let recomputeCommit = null;
let recomputeCommitTimeoutMs = COMMIT_ANSWER_TIMEOUT_MS;
export function setRecomputeCommitForTests(commit, { timeoutMs = COMMIT_ANSWER_TIMEOUT_MS } = {}) {
  recomputeCommit = commit ?? null;
  recomputeCommitTimeoutMs = timeoutMs;
}
let recomputeObserver = null;
export function setRecomputeObserverForTests(observer) {
  recomputeObserver = observer ?? null;
}
const RECOMPUTE_MIN_INTERVAL_MS = 3_000;
let recomputeMinIntervalMs = RECOMPUTE_MIN_INTERVAL_MS;
const recomputeSeen = new Map();
export function setRecomputeIntervalForTests(ms) {
  recomputeMinIntervalMs = ms ?? RECOMPUTE_MIN_INTERVAL_MS;
  recomputeSeen.clear();
}

async function storeRefreshedPreviewOn(client, candidateId, { expectedPreviewHash, preview, previewHash }) {
  return (await client.query(
    `update training_load.gpexe_import_candidates
        set preview = $3, preview_hash = $4, preview_computed_at = now(), status = $5
      where id = $1 and preview_hash is not distinct from $2 and status in ('pending', 'blocked') and raw_bundle is not null`,
    [candidateId, expectedPreviewHash, preview, previewHash, preview.status === "blocked" ? "blocked" : "pending"],
  )).rowCount;
}

// One recompute per team in flight per instance: a team manager who is not an
// approver cannot queue N of them on the candidate row and the team lock (the
// pool and the approvers' waits). Answered before a connection is taken.
const recomputeInFlight = new Set();

export async function recomputeCandidatePreview(teamId, candidateId, { userId, expectedClubId = undefined, staffAccess = null }) {
  if (recomputeInFlight.has(String(teamId))) {
    throw refusal(409, "try_again", "The review of this team is being updated right now; try again in a moment.");
  }
  recomputeInFlight.add(String(teamId));
  try {
    return await recomputeCandidatePreviewOnce(teamId, candidateId, { userId, expectedClubId, staffAccess });
  } finally {
    recomputeInFlight.delete(String(teamId));
  }
}

async function recomputeCandidatePreviewOnce(teamId, candidateId, { userId, expectedClubId = undefined, staffAccess = null }) {
  const client = await pool.connect();
  let commitSent = false;
  let commitUncertain = false;
  let released = false;
  let sessionLost = false;
  const onClientError = () => { sessionLost = true; };
  client.on("error", onClientError);
  try {
    // A fast refusal only; the values read under the row lock below are the
    // authoritative ones.
    const early = (await client.query(
      `select status, preview_hash, gpexe_team_session_id from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2`,
      [candidateId, teamId],
    )).rows[0];
    if (!early) throw refusal(404, "notFound", "Not found.");
    // The same stored hash asked for again within the interval is a repeat,
    // not a deliberate step (the key holds the stored hash, the team's link set and - MT-B - the session's current track
    // choices, so a link or a choice is a deliberate step and is not throttled).
    const linkSet = (await client.query(
      `select md5(coalesce(string_agg(id::text || ':' || coalesce(unlinked_at::text, ''), ',' order by id), '')) as fingerprint
         from training_load.gpexe_athlete_links where owner_team_id = $1`, [teamId])).rows[0].fingerprint;
    const choiceSet = (await client.query(
      `select md5(coalesce(string_agg(c.id::text, ',' order by c.id), '')) as fingerprint
         from training_load.gpexe_track_choices c
        where c.owner_team_id = $1 and c.gpexe_team_session_id = $2
          and not exists (select 1 from training_load.gpexe_track_choices n where n.supersedes_choice_id = c.id)`,
      [teamId, early.gpexe_team_session_id])).rows[0].fingerprint;
    const key = `${candidateId}:${early.preview_hash}:${linkSet}:${choiceSet}`;
    const nowMs = Date.now();
    const last = recomputeSeen.get(key);
    const throttled = last !== undefined && nowMs - last < recomputeMinIntervalMs;
    if (!staffAccess && throttled) {
      throw refusal(409, "try_again", "The review was updated a moment ago; try again in a few seconds.");
    }

    await client.query("begin isolation level read committed");
    await setImportTransactionBounds(client);
    const confirmStaffWriter = staffAccess
      ? await prepareCheckLinkWriter(client, teamId, userId, staffAccess, "import.check")
      : null;
    const row = (await client.query(
      `select id, gpexe_team_session_id, bundle_hash, raw_bundle, raw_expires_at, raw_purged_at, status,
              superseded_by_candidate_id, preview, preview_hash, last_seen_check_id, drill_parameter_effect, import_undone_at
         from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2 for update`,
      [candidateId, teamId],
    )).rows[0];
    if (!row) throw refusal(404, "notFound", "Not found.");
    if (staffAccess) {
      await confirmStaffWriter.takeTeam();
      if (throttled) throw refusal(409, "try_again", "The review was updated a moment ago; try again in a few seconds.");
    }
    if (row.status === "imported") throw refusal(409, row.import_undone_at ? "import_undone" : "already_imported", row.import_undone_at
      ? "The import of this session was undone; find new sessions again to review it."
      : "This candidate has already been imported.");
    if (row.status === "superseded") {
      if (row.superseded_by_candidate_id) {
        throw refusal(409, "superseded_by_newer_data", "GPEXE has newer data for this session; review the newer candidate.",
          { reviewAgain: reviewAgain(teamId, row.superseded_by_candidate_id) });
      }
      throw refusal(409, "candidate_not_actionable", "This session is not confirmed for import yet; find new sessions again.");
    }
    if (!(await candidateActionable(client, row, teamId))) {
      throw refusal(409, "candidate_not_actionable", "This session is not confirmed for import yet; find new sessions again.");
    }
    if (!snapshotState(row).available || row.raw_bundle == null) {
      throw refusal(409, "snapshot_expired_check_again", "The GPEXE data of this candidate has expired; press \"Check now\" again.");
    }

    if (!staffAccess) {
      await lockTeamForImport(client, teamId);
      await lockApprovalTeam(client, teamId, expectedClubId);
    } else if (expectedClubId !== undefined && expectedClubId !== staffAccess.clubId) {
      throw refusal(404, "notFound", "Not found.");
    }
    const lastCheck = (await client.query(
      `select source_path, source_binding_id from training_load.gpexe_import_checks where id = $1 and owner_team_id = $2`,
      [row.last_seen_check_id, teamId],
    )).rows[0];
    const bindingId = lastCheck?.source_path === "source_connection" && lastCheck.source_binding_id ? String(lastCheck.source_binding_id) : null;
    const binding = bindingId ? await readImportBinding(client, { teamId, bindingId }) : null;
    let fresh;
    // previewLocked leaves the real import's writes in the open transaction
    // (the approval commits them; a check rolls everything back). Here the
    // transaction commits the candidate's derived columns only, so the import
    // runs inside a savepoint of our own and is rolled back to it before the
    // compare-and-set. The savepoint is opened BEFORE prepareImportMapping,
    // which writes the Metrics Core source instance's T7 keys (insert or
    // update of metric_source_connections) the first time a team is mapped:
    // those writes must not survive a recompute (nothing but the candidate's
    // derived columns is stored). The price: rolling back to a savepoint
    // releases the locks taken after it, so the registry locks are NOT held
    // through the compare-and-set. The stored preview is advisory; the
    // approval recomputes under its own locks and is authoritative (J20 5.0).
    await client.query("savepoint j20_recompute_preview");
    if (!binding) {
      fresh = await previewLocked(client, { bundle: row.raw_bundle, mapping: { block: "mapping_not_usable", rows: [], activationSet: [], unactivated: [] }, ownerTeamId: teamId, performedByUserId: userId });
    } else {
      let mapping;
      try {
        let gates = null;
        try {
          const teamTimezone = await teamSessionTimezone(client, teamId);
          gates = buildGpexeImportPlan(row.raw_bundle, { metricSpecs: [], teamTimezone });
        } catch (error) {
          if (!(error instanceof GpexeMappingError)) throw error;
        }
        mapping = gates
          ? await prepareImportMapping(client, { teamId, bindingId, sessionExternalId: gates.event.sourceExternalId, sourceTeamIdOfBundle: gates.gpexeTeamId })
          : { block: null, rows: [], activationSet: [], unactivated: [], binding, connection: null };
      } catch (error) {
        if (error instanceof ImportMappingChangedError) {
          throw previewChanged(teamId, candidateId, "The team's mappings changed while the review was updated; try again.");
        }
        throw error;
      }
      fresh = await previewLocked(client, { bundle: row.raw_bundle, mapping, ownerTeamId: teamId, performedByUserId: userId });
    }
    await client.query("rollback to savepoint j20_recompute_preview");
    await client.query("release savepoint j20_recompute_preview");
    if (recomputeObserver) await recomputeObserver({ client, candidateId });

    if (confirmStaffWriter) await confirmStaffWriter.requireCurrentSession();
    const stored = await storeRefreshedPreviewOn(client, candidateId, {
      expectedPreviewHash: row.preview_hash, preview: fresh.preview, previewHash: fresh.previewHash,
    });
    if (stored !== 1) throw previewChanged(teamId, candidateId, "The review changed while it was updated; read it again.");
    if (staffAccess) await recordImportCheckLinkUse(client);

    await client.query("set constraints all immediate");
    if (confirmStaffWriter) await confirmStaffWriter.requireCurrentSession();
    commitSent = true;
    const committing = Promise.resolve().then(() => (recomputeCommit ? recomputeCommit(client) : client.query("commit")));
    committing.catch(() => {});
    try {
      await withinBound(committing, recomputeCommitTimeoutMs);
    } catch (commitError) {
      commitUncertain = true;
      released = true;
      client.removeListener("error", onClientError);
      client.release(true);
      console.error(`[gpexe] recompute of candidate ${candidateId}: the COMMIT was not confirmed (${formatDbError(commitError)}); checking the stored hash`);
      let storedHash = null;
      try {
        const check = await withinBound(query(
          `select preview_hash from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2`, [candidateId, teamId]), uncertainCommitCheckTimeoutMs);
        storedHash = check.rows[0]?.preview_hash ?? null;
      } catch (error) {
        console.error(`[gpexe] checking candidate ${candidateId} after an unconfirmed recompute COMMIT failed: ${formatDbError(error)}`);
      }
      if (storedHash !== fresh.previewHash) {
        throw refusal(503, "outcome_unknown",
          "The database did not confirm the update of the review, and it could not be verified yet. Update the review again.",
          { reviewAgain: reviewAgain(teamId, candidateId) });
      }
    }
    recomputeSeen.delete(key);
    recomputeSeen.set(key, Date.now());
    if (recomputeSeen.size > 500) recomputeSeen.delete(recomputeSeen.keys().next().value);
    return { previewHash: fresh.previewHash, previousPreviewHash: row.preview_hash };
  } catch (error) {
    if (!commitSent) await client.query("rollback").catch(() => {});
    if (error instanceof GpexeImportServiceError) throw error;
    if (error instanceof ApprovalTeamGoneError) throw refusal(404, "notFound", "Not found.");
    if (!commitSent && (isImportWaitError(error) || sessionLost || isSessionEndedError(error))) {
      if (!isImportWaitError(error)) sessionLost = true;
      console.error(`[gpexe] recompute of candidate ${candidateId} stopped before its COMMIT (${error?.code ?? "connection"}); nothing was changed`);
      throw refusal(409, "try_again", "Another check, import or change of this team was running, or the server was busy. Nothing was changed; try again in a moment.");
    }
    console.error(`[gpexe] recompute of candidate ${candidateId} failed: ${formatDbError(error)}`);
    throw refusal(500, "internal_error", "The review could not be updated on the server; nothing was changed.");
  } finally {
    if (!released) {
      client.removeListener("error", onClientError);
      client.release(commitUncertain || sessionLost ? true : undefined);
    }
  }
}

// ---------------------------------------------------------------------------
// J20-B: the preview of a subset (J20 section 5.1) - stores nothing at all
// ---------------------------------------------------------------------------
// The preview of the candidate with `excludedAthleteIds` left out, for the
// deliberate Review step that precedes a subset approval. Its audience is the
// approval's (the approver's right, O4), not the team's: a subset preview
// exists only to be approved. It takes the approval's own lock order (candidate
// row FOR UPDATE, then the team's import lock, then the binding and the mapping
// context) under the 9-0 bounds, runs the import inside the transaction and ROLLS
// EVERYTHING BACK - there is no compare-and-set and nothing of the candidate row
// changes, so the stored full preview and its hash stay byte for byte as they
// were (the list, the batch and other coaches rely on them). A lost answer is
// harmless: there is nothing to confirm. Throttled per user and team.
//
// ST-2: the same route previews a chosen session type (activityTypeKey), alone or together with athletes left out; the
// hash it answers (subsetHash) is the hash of the preview with every choice of the body.
export async function previewCandidateSubset(teamId, candidateId, { userId, excludedAthleteIds, activityTypeKey = undefined, replaceManualAthleteIds = undefined, expectedClubId = undefined }) {
  const excluded = canonicalExcludedAthleteIds(excludedAthleteIds);
  const chosenType = canonicalChosenSessionType(activityTypeKey);
  const replaced = canonicalReplaceManual(replaceManualAthleteIds);
  if (!excluded.length && chosenType === undefined && !replaced.length) {
    throw refusal(400, "invalid_excluded_athlete", "Name a choice: athletes to leave out (excludedAthleteIds), a session type (activityTypeKey) or athletes given GPEXE's values (replaceManualAthleteIds).");
  }
  // Its own in-flight set (a member without the approver right must not hold the slot of A1's recompute), and the interval slot is
  // taken only once the approver right is confirmed (a refused request does not use it up).
  if (recomputeInFlight.has(String(teamId)) || subsetInFlight.has(String(teamId))) {
    throw refusal(409, "try_again", "The review of this team is being updated right now; try again in a moment.");
  }
  const key = `subset:${teamId}:${userId}`;
  const last = recomputeSeen.get(key);
  if (last !== undefined && Date.now() - last < recomputeMinIntervalMs) {
    throw refusal(409, "try_again", "The review was updated a moment ago; try again in a few seconds.");
  }
  const takeSlot = () => {
    recomputeSeen.delete(key);
    recomputeSeen.set(key, Date.now());
    if (recomputeSeen.size > 500) recomputeSeen.delete(recomputeSeen.keys().next().value);
  };
  // The in-flight slot is taken only once the approver right is confirmed (see takeSlot below), so a member without the right never holds it.
  let held = false;
  const holdSlot = () => {
    if (recomputeInFlight.has(String(teamId)) || subsetInFlight.has(String(teamId))) {
      throw refusal(409, "try_again", "The review of this team is being updated right now; try again in a moment.");
    }
    subsetInFlight.add(String(teamId));
    held = true;
    takeSlot();
  };
  try {
    return await previewCandidateSubsetOnce(teamId, candidateId, { userId, excluded, chosenType, replaced, expectedClubId, takeSlot: holdSlot });
  } finally {
    if (held) subsetInFlight.delete(String(teamId));
  }
}

const subsetInFlight = new Set();
async function previewCandidateSubsetOnce(teamId, candidateId, { userId, excluded, chosenType, replaced = [], expectedClubId, takeSlot }) {
  const client = await pool.connect();
  let sessionLost = false;
  const onClientError = () => { sessionLost = true; };
  client.on("error", onClientError);
  try {
    await client.query("begin isolation level read committed");
    await setImportTransactionBounds(client);
    const unlocked = await canApproveGpexeImport({ query: (text, params) => client.query(text, params) }, userId, teamId);
    if (!unlocked.hasRight) throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
    takeSlot();
    const row = (await client.query(
      `select id, gpexe_team_session_id, bundle_hash, raw_bundle, raw_expires_at, raw_purged_at, status,
              superseded_by_candidate_id, preview, preview_hash, last_seen_check_id, drill_parameter_effect, import_undone_at
         from training_load.gpexe_import_candidates where id = $1 and owner_team_id = $2 for update`,
      [candidateId, teamId],
    )).rows[0];
    if (!row) throw refusal(404, "notFound", "Not found.");
    if (row.status === "imported") throw refusal(409, row.import_undone_at ? "import_undone" : "already_imported", row.import_undone_at
      ? "The import of this session was undone; find new sessions again to review it."
      : "This candidate has already been imported.");
    if (row.status === "superseded") {
      if (row.superseded_by_candidate_id) {
        throw refusal(409, "superseded_by_newer_data", "GPEXE has newer data for this session; review the newer candidate.",
          { reviewAgain: reviewAgain(teamId, row.superseded_by_candidate_id) });
      }
      throw refusal(409, "candidate_not_actionable", "This session is not confirmed for import yet; find new sessions again.");
    }
    if (row.status === "blocked") throw refusal(409, "blocked", "This session is blocked; the preview names the reason and the step that lifts it.");
    if (!(await candidateActionable(client, row, teamId))) {
      throw refusal(409, "candidate_not_actionable", "This session is not confirmed for import yet; find new sessions again.");
    }
    if (!snapshotState(row).available || row.raw_bundle == null) {
      throw refusal(409, "snapshot_expired_check_again", "The GPEXE data of this candidate has expired; press \"Check now\" again.");
    }
    checkExclusionAgainstPreview(row.preview, excluded);
    checkManualChoiceAgainstPreview(row.preview, replaced);

    await lockTeamForImport(client, teamId);
    await lockApprovalTeam(client, teamId, expectedClubId);
    const lastCheck = (await client.query(
      `select source_path, source_binding_id from training_load.gpexe_import_checks where id = $1 and owner_team_id = $2`,
      [row.last_seen_check_id, teamId],
    )).rows[0];
    const bindingId = lastCheck?.source_path === "source_connection" && lastCheck.source_binding_id ? String(lastCheck.source_binding_id) : null;
    const binding = bindingId ? await readImportBinding(client, { teamId, bindingId }) : null;
    let fresh;
    if (!binding) {
      fresh = await previewLocked(client, { bundle: row.raw_bundle, mapping: { block: "mapping_not_usable", rows: [], activationSet: [], unactivated: [] }, ownerTeamId: teamId, performedByUserId: userId, excludedAthleteIds: excluded, activityTypeKey: chosenType });
    } else {
      let mapping;
      try {
        let gates = null;
        try {
          const teamTimezone = await teamSessionTimezone(client, teamId);
          gates = buildGpexeImportPlan(row.raw_bundle, { metricSpecs: [], teamTimezone });
        } catch (error) {
          if (!(error instanceof GpexeMappingError)) throw error;
        }
        mapping = gates
          ? await prepareImportMapping(client, { teamId, bindingId, sessionExternalId: gates.event.sourceExternalId, sourceTeamIdOfBundle: gates.gpexeTeamId })
          : { block: null, rows: [], activationSet: [], unactivated: [], binding, connection: null };
      } catch (error) {
        if (error instanceof ImportMappingChangedError) {
          throw previewChanged(teamId, candidateId, "The team's mappings changed while the review was read; try again.");
        }
        throw error;
      }
      fresh = await previewLocked(client, { bundle: row.raw_bundle, mapping, ownerTeamId: teamId, performedByUserId: userId, excludedAthleteIds: excluded, activityTypeKey: chosenType, replaceManualAthleteIds: replaced });
    }
    // ST-2: a chosen type that is not offered to the team now (or a session that keeps its own) is refused with its own code.
    if (fresh.sessionType?.refusal) throw sessionTypeRefusal(fresh.sessionType.refusal);
    // A set that leaves the session blocked (an athlete imported earlier, a mapping that changed) is refused here with its own code,
    // never handed to the coach as a review that can only fail at the approval.
    if (fresh.preview.status === "blocked") {
      throw refusal(409, "subset_blocked", "This session can't be imported right now; nothing was changed. Update the review and choose again.");
    }
    if (fresh.preview.status === "no_changes") {
      throw refusal(409, "nothing_to_import", excluded.length ? "The athletes that remain would write nothing." : "This candidate would write nothing.");
    }
    // The set re-validated against the athletes recomputed under the lock.
    if (fresh.invalidExclusions.length) {
      throw refusal(400, "invalid_exclusion", "A GPEXE athlete you chose to leave out cannot be left out of this import.");
    }
    // ST-2: athletes left out of a session that still has no type - the answer says a type has to be chosen with them.
    if (sessionTypeRequired(fresh.preview)) throw refusal(409, "session_type_required", SESSION_TYPE_REQUIRED);
    const result = {
      excludedAthleteIds: excluded,
      // The chosen session type as sent (undefined = no choice); the preview's session names the type the import writes.
      ...(chosenType !== undefined ? { activityTypeKey: chosenType } : {}),
      ...(replaced.length ? { replaceManualAthleteIds: replaced } : {}),
      // The candidate's stored full hash: what the approval sends as previewHash (the route names it).
      fullHash: row.preview_hash,
      subsetHash: fresh.previewHash,
      preview: fresh.preview,
    };
    await client.query("rollback");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    if (error instanceof GpexeImportServiceError) throw error;
    if (error instanceof ApprovalTeamGoneError) throw refusal(404, "notFound", "Not found.");
    if (isImportWaitError(error) || sessionLost || isSessionEndedError(error)) {
      if (!isImportWaitError(error)) sessionLost = true;
      console.error(`[gpexe] subset preview of candidate ${candidateId} stopped (${error?.code ?? "connection"}); nothing was changed`);
      throw refusal(409, "try_again", "Another check, import or change of this team was running, or the server was busy. Nothing was changed; try again in a moment.");
    }
    console.error(`[gpexe] subset preview of candidate ${candidateId} failed: ${formatDbError(error)}`);
    throw refusal(500, "internal_error", "The review could not be read on the server; nothing was changed.");
  } finally {
    client.removeListener("error", onClientError);
    client.release(sessionLost ? true : undefined);
  }
}

// ---------------------------------------------------------------------------
// Batch approval (Imports phase 4a)
// ---------------------------------------------------------------------------

// At most this many candidates per request. Each candidate is its own
// approval (approveCandidate: its own transaction, locks, recomputed
// preview and COMMIT), run one after another on the request, so the
// request lasts about the sum of its approvals. An unconfirmed COMMIT can
// add COMMIT_ANSWER_TIMEOUT_MS + UNCERTAIN_COMMIT_CHECK_TIMEOUT_MS once, and
// then the batch stops. The ceiling was ten (owner, 2026-09-24) and is fifty
// since the owner's decision D5 of 2026-11-04 (J19 U1), together with the time
// budget below that keeps the request inside the client's and the proxy's bounds;
// see the runbook.
export const BATCH_APPROVE_MAX = 50;

// J19 U1 (D5, R5): fifty approvals one after another take longer than ten, so
// the batch has a time budget. It is checked before each candidate except the
// first; when it is spent, the rest are returned as not_attempted with the code
// batch_time_budget (nothing started, nothing written for them), and repeating
// the request is safe: an imported candidate answers already_imported. The
// budget (45 s) plus one approval's own COMMIT wait (15 s) stays below the
// client's 90 s bound, which stays below the hosting proxy's 100 s. Lock waits
// inside an approval are bounded separately (see the runbook); the failure mode
// of an overrun is a lost answer, which the client shows as "Result not
// confirmed" and which repeating resolves.
export const BATCH_TIME_BUDGET_MS = 45_000;
let batchTimeBudgetMs = BATCH_TIME_BUDGET_MS;
export function setBatchTimeBudgetForTests(ms) {
  batchTimeBudgetMs = ms ?? BATCH_TIME_BUDGET_MS;
}

const CANDIDATE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The body of POST /teams/:teamId/imports:
//   { candidateIds: [...], previewHashes: { <candidateId>: <previewHash> } }
// 1 to BATCH_APPROVE_MAX distinct candidate ids, and for each exactly one
// preview hash - the one the approver saw (the list's previewHash), as the
// single approval requires; nothing else. acceptChanges is refused on
// purpose: a change to an already imported result is accepted only one
// candidate at a time, after its review. A malformed id is a 400 here, not
// the 404 a malformed path id gets: it is a field of the body, checked
// before anything is read, and says nothing about any team's candidates.
// Returns [{ candidateId, previewHash }] in the order asked.
export function parseBatchApproveBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw refusal(400, "invalid_body", "The body must be { candidateIds: [...], previewHashes: { <candidateId>: <previewHash> } }.");
  }
  if (Object.hasOwn(body, "acceptChanges")) {
    throw refusal(400, "accept_changes_not_allowed", "Changes to already imported results are accepted one candidate at a time, not in a batch.");
  }
  const unknown = Object.keys(body).filter((key) => key !== "candidateIds" && key !== "previewHashes" && key !== "choices");
  if (unknown.length) throw refusal(400, "unknown_field", `Unknown field: ${unknown[0].slice(0, 40)}.`);
  const ids = body.candidateIds;
  if (!Array.isArray(ids) || !ids.length) throw refusal(400, "candidate_ids_required", "candidateIds must be a non-empty list of candidate ids.");
  if (ids.length > BATCH_APPROVE_MAX) {
    throw refusal(400, "too_many_candidates", `At most ${BATCH_APPROVE_MAX} candidates can be imported in one request.`);
  }
  if (!ids.every((id) => typeof id === "string" && CANDIDATE_ID.test(id))) {
    throw refusal(400, "invalid_candidate_id", "Every candidate id must be a candidate's id.");
  }
  const normal = ids.map((id) => id.toLowerCase());
  if (new Set(normal).size !== normal.length) throw refusal(400, "duplicate_candidate_id", "Each candidate may be listed once.");
  const hashes = body.previewHashes;
  if (!hashes || typeof hashes !== "object" || Array.isArray(hashes)) {
    throw refusal(400, "preview_hashes_required", "previewHashes must give, for every candidate, the hash of the preview you saw.");
  }
  const byId = new Map();
  for (const [key, value] of Object.entries(hashes)) {
    const id = key.toLowerCase();
    if (!normal.includes(id) || byId.has(id)) {
      throw refusal(400, "preview_hashes_mismatch", "previewHashes must name exactly the candidates in candidateIds, once each.");
    }
    if (typeof value !== "string" || !HASH.test(value)) throw refusal(400, "invalid_preview_hash", "Every preview hash must be the hash of the preview you saw.");
    byId.set(id, value);
  }
  if (byId.size !== normal.length) throw refusal(400, "preview_hashes_mismatch", "previewHashes must name exactly the candidates in candidateIds, once each.");
  // ST-2: choices: { <candidateId>: { activityTypeKey, subsetHash } } - optional, only for candidates of candidateIds; a
  // choice is the session type the approver chose for that one session, with the hash of its choice preview (the
  // preview route's subsetHash). Leaving athletes out stays a single approval's matter.
  const choices = new Map();
  if (Object.hasOwn(body, "choices")) {
    const raw = body.choices;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw refusal(400, "invalid_choices", "choices must give, per candidate, { activityTypeKey, subsetHash }.");
    for (const [key, value] of Object.entries(raw)) {
      const id = key.toLowerCase();
      if (!normal.includes(id) || choices.has(id)) throw refusal(400, "invalid_choices", "choices may name only candidates of candidateIds, once each.");
      if (!value || typeof value !== "object" || Array.isArray(value)
          || Object.keys(value).some((k) => k !== "activityTypeKey" && k !== "subsetHash")) {
        throw refusal(400, "invalid_choices", "A choice is { activityTypeKey, subsetHash }.");
      }
      const activityTypeKey = canonicalChosenSessionType(value.activityTypeKey);
      if (activityTypeKey === undefined) throw refusal(400, "invalid_activity_type_key", "A choice names the key of a session type.");
      if (typeof value.subsetHash !== "string" || !HASH.test(value.subsetHash)) throw refusal(400, "invalid_subset_hash", "A choice carries the hash of its choice preview.");
      choices.set(id, { activityTypeKey, subsetHash: value.subsetHash });
    }
  }
  return { candidates: normal.map((candidateId) => ({ candidateId, previewHash: byId.get(candidateId), ...(choices.get(candidateId) ?? {}) })) };
}

// A refusal that holds for every remaining candidate (the switch was turned
// off, the approver lost the right), a failure of the server, or a bounded
// wait (try_again: the team's import lock or the server is busy, and every
// remaining candidate of the batch is the same team's) stops the batch; so
// does notFound (R16: the team or its club archived or moved since the
// route's check - it holds for every remaining candidate of the team); any
// other refusal concerns its candidate only.
const BATCH_STOP_CODES = new Set(["import_switch_off", "team_import_switch_off", "not_an_approver", "internal_error", "try_again", "notFound"]);

function batchResult(candidateId, outcome, code = null, extra = {}) {
  return { candidateId, outcome, code, approvalId: null, ...extra };
}

// Only known, safe detail fields of a refusal; never a message.
function refusedResult(candidateId, code, details = {}) {
  const { reviewAgain: again, changesToImported, reasons, blockedCode } = details;
  return batchResult(candidateId, "refused", code, {
    ...(again ? { reviewAgain: again } : {}),
    // R17 / D11: a count only, never the changes themselves.
    ...(Number.isInteger(changesToImported) && changesToImported >= 0 ? { changesToImported } : {}),
    ...(reasons ? { reasons } : {}),
    ...(blockedCode !== undefined ? { blockedCode } : {}),
  });
}

// Why a candidate is not a clean "Ready" one, from its stored row, or null
// when it is: pending, snapshot available, its stored preview still the one
// the approver saw (previewHash), a ready preview with no change to an
// already imported result and no reason at all (every athlete it would
// import is linked, in the team and needs no manual step). This is only the
// entry test; approveCandidate checks everything again under its locks,
// against the same hash.
// ST-2: `chosen` is true when the batch item carries a session type choice; a session that waits for a type is refused
// without one (session_type_required, its own code) and goes on to the single approval with one.
function batchIneligibility(teamId, candidateId, row, previewHash, chosen = false) {
  if (row.status === "imported" && row.import_undone_at) return refusedResult(candidateId, "import_undone");
  if (row.status === "imported") return batchResult(candidateId, "already_imported", "already_imported", { approvalId: row.approval_id ?? null });
  if (row.status === "superseded" && !row.superseded_by_candidate_id) return refusedResult(candidateId, "candidate_not_actionable");
  if (row.status === "superseded") return refusedResult(candidateId, "superseded_by_newer_data", { reviewAgain: reviewAgain(teamId, row.superseded_by_candidate_id) });
  if (row.status === "blocked") return refusedResult(candidateId, "blocked", { blockedCode: candidateReasons(row.status, snapshotState(row).available ? row.preview : null).blockedCode });
  if (row.status !== "pending") return refusedResult(candidateId, "not_ready");
  if (!candidateRowActionable(row)) return refusedResult(candidateId, "candidate_not_actionable");
  if (!snapshotState(row).available) return refusedResult(candidateId, "snapshot_expired_check_again");
  const preview = row.preview;
  if (!preview || typeof row.preview_hash !== "string" || !HASH.test(row.preview_hash)) return refusedResult(candidateId, "not_ready");
  // Recomputed since the approver saw it (e.g. a later check after a link
  // changed): whatever it says now, it was not seen.
  if (row.preview_hash !== previewHash) return refusedResult(candidateId, "preview_changed", { reviewAgain: reviewAgain(teamId, candidateId) });
  if (preview.status === "no_changes") return refusedResult(candidateId, "nothing_to_import");
  if (preview.status !== "ready") return refusedResult(candidateId, "not_ready", { reviewAgain: reviewAgain(teamId, candidateId) });
  const changesToImported = preview.changesToImported?.length ?? 0;
  if (changesToImported > 0) return refusedResult(candidateId, "changes_need_acceptance", { changesToImported, reviewAgain: reviewAgain(teamId, candidateId) });
  if (sessionTypeRequired(preview) && !chosen) return refusedResult(candidateId, "session_type_required", { reviewAgain: reviewAgain(teamId, candidateId) });
  const reasons = candidateReasons(row.status, preview).reasons.filter((r) => !(chosen && r.code === "session_type_required"));
  if (reasons.length) return refusedResult(candidateId, "not_ready", { reasons, reviewAgain: reviewAgain(teamId, candidateId) });
  return null;
}

async function approvalIdOf(teamId, candidateId, approvalScope) {
  try {
    const row = await readWithApprovalScope(pool, approvalScope, candidateId, async reader => (await reader.query(`select id from training_load.gpexe_import_approvals where candidate_id = $1 and owner_team_id = $2`, [candidateId, teamId])).rows[0]);
    return row?.id ?? null;
  } catch (error) {
    if (approvalScope && error?.code === "55000" && error.message === "team_import_switch_off") throw teamSwitchRefusal();
    if (approvalScope && error?.code === "42501") throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
    console.error(`[gpexe] reading the approval of imported candidate ${candidateId} failed: ${formatDbError(error)}`);
    return null;
  }
}

// One candidate of a batch: the entry test on its stored row, then the
// single approval itself (approveCandidate), bound to the preview hash the
// approver saw, never accepting changes. Never throws: every outcome is a
// result.
async function approveOneOfBatch(teamId, { candidateId, previewHash, activityTypeKey = undefined, subsetHash = undefined }, userId, expectedClubId, approvalScope) {
  let early;
  try {
    const row = await readWithApprovalScope(pool, approvalScope, candidateId, async reader => (await reader.query(
      `select c.status, c.preview, c.preview_hash, c.raw_expires_at, c.raw_purged_at, c.superseded_by_candidate_id,
              c.drill_parameter_effect, c.import_undone_at,
              (select k.status from training_load.gpexe_import_checks k where k.id = c.last_seen_check_id and k.owner_team_id = c.owner_team_id) as last_seen_check_status,
              (select a.id from training_load.gpexe_import_approvals a where a.candidate_id = c.id) as approval_id
         from training_load.gpexe_import_candidates c where c.id = $1 and c.owner_team_id = $2`,
      [candidateId, teamId],
    )).rows[0]);
    early = row ? batchIneligibility(teamId, candidateId, row, previewHash, activityTypeKey !== undefined) : refusedResult(candidateId, "notFound");
  } catch (error) {
    if (approvalScope && error?.code === "55000" && error.message === "team_import_switch_off") return refusedResult(candidateId, "team_import_switch_off");
    if (approvalScope && error?.code === "42501") return refusedResult(candidateId, "not_an_approver");
    console.error(`[gpexe] batch: reading candidate ${candidateId} failed: ${formatDbError(error)}`);
    return refusedResult(candidateId, "internal_error");
  }
  if (early) return early;
  try {
    const done = await approveCandidate(teamId, candidateId, {
      userId, previewHash, acceptChanges: false, expectedClubId, approvalScope,
      ...(activityTypeKey !== undefined ? { activityTypeKey, subsetHash } : {}),
    });
    return batchResult(candidateId, "imported", null, { approvalId: done.approval.id, commitConfirmation: done.commitConfirmation });
  } catch (error) {
    if (!(error instanceof GpexeImportServiceError)) {
      // approveCandidate maps everything inside its transaction; this is what
      // happens before it (e.g. no database connection): nothing was sent.
      console.error(`[gpexe] batch: approving candidate ${candidateId} failed: ${formatDbError(error)}`);
      return refusedResult(candidateId, "internal_error");
    }
    if (error.code === "already_imported") {
      try {
        const approvalId = await approvalIdOf(teamId, candidateId, approvalScope);
        return batchResult(candidateId, "already_imported", "already_imported", { approvalId });
      } catch (readError) {
        return refusedResult(candidateId, readError instanceof GpexeImportServiceError ? readError.code : "internal_error");
      }
    }
    if (error.code === "import_outcome_unknown") {
      const verify = error.details?.verify ?? null;
      return batchResult(candidateId, "import_outcome_unknown", "import_outcome_unknown", { approvalId: verify?.approvalId ?? null, verify });
    }
    return refusedResult(candidateId, error.code, error.details || {});
  }
}

function batchSummary(results) {
  const count = (outcome) => results.filter((r) => r.outcome === outcome).length;
  return {
    requested: results.length,
    imported: count("imported"),
    alreadyImported: count("already_imported"),
    refused: count("refused"),
    unknown: count("import_outcome_unknown"),
    notAttempted: count("not_attempted"),
  };
}

// Approves and imports clean "Ready" candidates of one team (each with the
// preview hash the approver saw), in the order given, one after another - each through approveCandidate, in its own
// transaction; the batch is NOT all-or-nothing. A refusal of one candidate
// does not stop the next; an unknown outcome, a lost right, the switch
// turned off or a server failure stops the batch, and the rest are
// not_attempted. Repeating the same request is safe: an imported candidate
// answers already_imported and nothing is written twice.
//
// Before any candidate: the import switch (the single approval's 409), the
// caller's approver right (its 403), and every id must be a candidate of
// this team (else the same 404 as a missing one, nothing attempted).
export async function approveCandidates(teamId, candidates, { userId, expectedClubId = undefined, approvalScope = undefined }) {
  const candidateIds = candidates.map((c) => c.candidateId);
  if (!applyEnabled()) throw refusal(409, "import_switch_off", applySwitchInfo().message);
  try {
    await readWithApprovalScope(pool, approvalScope, candidateIds[0], async reader => {
      const right = await canApproveGpexeImport({ query: reader.query.bind(reader) }, userId, teamId);
      if (!right.hasRight) throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
      if (!right.switchOn) throw teamSwitchRefusal();
      const owned = (await reader.query(
        `select id from training_load.gpexe_import_candidates where owner_team_id = $2 and id = any($1::uuid[])`,
        [candidateIds, teamId],
      )).rows;
      if (owned.length !== candidateIds.length) throw refusal(404, "notFound", "Not found.");
      });
  } catch (error) {
    if (approvalScope && error?.code === "55000" && error.message === "team_import_switch_off") throw teamSwitchRefusal();
    if (approvalScope && error?.code === "42501") throw refusal(403, "not_an_approver", "You may not approve GPEXE imports for this team.");
    if (error instanceof GpexeImportServiceError) throw error;
    console.error(`[gpexe] batch approval of team ${teamId} could not start: ${formatDbError(error)}`);
    throw refusal(500, "internal_error", "The batch could not be started; nothing was imported.");
  }
  const results = [];
  let stopped = false;
  const batchStarted = Date.now();
  let outOfTime = false;
  for (const candidate of candidates) {
    if (stopped) {
      results.push(batchResult(candidate.candidateId, "not_attempted", outOfTime ? "batch_time_budget" : null));
      continue;
    }
    if (results.length > 0 && Date.now() - batchStarted >= batchTimeBudgetMs) {
      results.push(batchResult(candidate.candidateId, "not_attempted", "batch_time_budget"));
      stopped = true;
      outOfTime = true;
      continue;
    }
    const result = await approveOneOfBatch(teamId, candidate, userId, expectedClubId, approvalScope);
    results.push(result);
    if (result.outcome === "import_outcome_unknown" || (result.outcome === "refused" && BATCH_STOP_CODES.has(result.code))) stopped = true;
  }
  return { results, summary: batchSummary(results) };
}
