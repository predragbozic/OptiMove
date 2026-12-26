import { queuePlannedRpeNotices, emitPlannedRpeNotices } from "../plannedRpeNotices.js";
import { appendBuilderBatchExercises, appendWeeklyBatchSession, appendWeeklyGroupExercise, appendWeeklyGroupNode, patchWeeklyGroupExercise } from "../builderBatchAppend.js";
import { bindExerciseMedia, decorateMediaRows, snapshotExerciseMedia, mediaSelections } from '../exerciseMedia.js';
import { createProgramCoverStore, MAX_PROGRAM_COVER_BYTES, normalizeProgramCover } from "../programCoverStorage.js";
import { programCoverPath } from "./programCovers.js";
import { Router, raw } from "express";
import { createHash, randomUUID } from "crypto";
import { pool, query } from "../db.js";
import { createBuilderTiming } from "../builderTiming.js";
import { confirmBuilderRpeRecovery, refuseBuilderRpeRecovery } from "../builderRpeRecovery.js";
import { assertBuilderRpeActivationProvenance, assertBuilderRpeBatchReplacementProvenance, assertBuilderRpeCopyProvenance, assertBuilderRpeReplacementProvenance, beginBuilderRpeProvenance, hasBuilderRpeSiblingLineage, inspectBuilderRpeSubmitEffects, listBuilderRpeBatchEffects, listBuilderRpeExplicitSessions, listBuilderRpeSiblingLineage, recordBuilderRpeCopyIfTracked, recordBuilderRpeNewLogicalCopies, recordBuilderRpeOpening, recordBuilderRpePlanEffect, recordBuilderRpeSessionEffect, recordBuilderRpeSessionOpening, recordBuilderRpeSyncedCopy, recordBuilderRpeUse } from "../builderRpeProvenance.js";
import { insertRows, loadBuilderDaySessions, loadBuilderSessionContents, copyBuilderSessionContents, deleteBuilderPlanContent, copyBuilderDaySessions, updateBuilderWeeklyDays } from "../builderTreeBatch.js";
import { athleteAccessPredicate, canAccessAllAthletes, canAccessPlan, programViewScopes } from "../access.js";
import { currentProgramWorkspace, privateOrganizationTemplateScopeSql } from "../programTemplateWorkspace.js";
import { emitRealtimeEvent } from "../realtime.js";
import { lockExerciseReuse, assertExerciseReuseAllowed } from "../exerciseAccess.js";
import { clubExerciseWorkspace, exerciseProgramActor, lockExerciseWriter, recordExerciseWriterUse, resolveExerciseWriteWorkspace } from "../exerciseWriteAccess.js";
import { batchEditTestHooks, blockedPlanSessions, blockedSessionIdsOf, blockedSessionsOf, blockedSourceSessions, calendarTrainingEdits, choiceTokenOf, loadWeeklyTree, planSiblingChange, readSiblingFacts, writeSiblingChange } from "../builderBatchEdit.js";
import { completeCopiedExerciseImages, builderExerciseMediaSql } from "../exerciseSnapshotMedia.js";
import { canManagePlanTrainingLoadInScope, externalScheduleScopeForWorkspace, isAthleteInWorkspaceScope, resolveExternalScheduleWorkspaceScope } from "../trainingLoadAccess.js";
import { lockProgramRpeActor, lockProgramRpeSettingsActor, nativeProgramRpeScope, programRpeSettingsOffered, programRpeSettingsRightsStillHold } from "../programRpeSettingsAccess.js";
import { assertProgramAssignmentHeld, assertProgramEditHeld, assertProgramEditOwnership, combinedProgramEditIsChecked, lockProgramEditActor, recordProgramAssignmentUse, recordProgramEditUse, refuseProgramEdit } from "../programEditAccess.js";
import { decoratePlanItemEnglish } from "../planItemEnglish.js";
import { pickFallbackWorkspace, resolveActiveWorkspaceReadOnly } from "../workspace.js";
import { MAX_TEMPLATE_WEEKS, WEEKLY_BLOCK_TYPE, addDays, assignChoiceToken, blockIndexOf, copyTemplateDaySessions, insertTemplateWeeks, isoDate, mondayOf, placeTemplateDays, renumberTemplateWeeks, templateDayLabel, weekdayOf, weekOfIndex, weeklyTemplateFacts } from "../weeklyTemplate.js";

async function resolveBuilderRpeWorkspace(client, req) {
  const { workspace, availableWorkspaces } = await resolveActiveWorkspaceReadOnly(req.user.id, req.authz, client.query.bind(client));
  const scope = externalScheduleScopeForWorkspace(workspace ?? pickFallbackWorkspace(availableWorkspaces), req);
  return workspace ? scope : { ...scope, allowFallback: true };
}

const router = Router();
const programCoverStore = createProgramCoverStore();
let activeBatchGuards = 0;

function withBatchReuseGuard(handler, { measureTiming = false } = {}) {
  return async (req, res, next) => {
    const timing = measureTiming ? createBuilderTiming(res) : null;
    const finishGuard = timing?.startPhase("guard");
    const handle = () => {
      finishGuard?.();
      return handler(req, res, next, timing);
    };
    let client;
    let guard;
    let admitted = false;
    try {
      if (!wantsBatchSync(req, {}) || (req.method === "DELETE" && req.params.planId)) return await handle();
      let context;
      if (req.params.planId) context = await getEditablePlan(req, req.params.planId);
      else if (req.params.targetDayId) context = (await getEditableBlock(req, req.params.targetDayId))?.plan;
      else if (req.route.path === "/nodes/:nodeId/copy") context = (await getEditableSession(req, req.body?.targetSessionId))?.plan;
      else if (req.params.blockId || req.params.dayId) context = (await getEditableBlock(req, req.params.blockId || req.params.dayId))?.plan;
      else if (req.params.sessionId) context = (await getEditableSession(req, req.params.sessionId))?.plan;
      else if (req.params.nodeId) context = (await getEditableNode(req, req.params.nodeId))?.plan;
      else if (req.params.itemId) context = (await getEditableItem(req, req.params.itemId))?.plan;
      if (!context?.builder_batch_id || !wantsBatchSync(req, context)) return await handle();
      if (req.route.path === "/blocks/:blockId/sessions" && canDeferWeeklySession(req, context)) {
        // The source writes an empty session and a durable request only.
        // The normal exercise-reuse guard runs when the group is synchronized.
        req.weeklySessionDeferred = true;
        return await handle();
      }
      const capacity = Math.floor((pool.options.max - 1) / 2);
      if (activeBatchGuards >= capacity) {
        const error = new Error("builderBusy");
        error.status = 503;
        throw error;
      }
      activeBatchGuards += 1;
      admitted = true;
      client = await pool.connect();
      await client.query("begin isolation level read committed");
      await lockExerciseReuse(client);
      const siblings = await client.query(`select 1 from plans.plans sibling
        where sibling.builder_batch_id=$1 and sibling.id<>$2 and sibling.created_by_user_id=$3
          and sibling.status='draft' and coalesce(sibling.is_active,true) and not coalesce(sibling.is_edit_draft,false)
          and exists (select 1 from plans.plans source where source.id=$2 and source.created_by_user_id=$3)
        limit 1`, [context.builder_batch_id, context.id, req.user.id]);
      if (siblings.rowCount) {
        const scope = { planIds: [context.id] };
        if (req.method === "DELETE") {
          if (req.params.itemId) scope.excludeItemIds = [req.params.itemId];
          else if (req.params.nodeId) scope.excludeNodeIds = [req.params.nodeId];
          else if (req.params.sessionId) scope.excludeSessionIds = [req.params.sessionId];
          else if (req.params.blockId) scope.excludeDayIds = [req.params.blockId];
        } else if (req.params.targetDayId) {
          scope.excludeDayIds = [req.params.targetDayId];
          const source = req.params.dayId
            ? await getEditableBlock(req, req.params.dayId)
            : await getCopySourceBlock(req, req.params.blockId);
          if (source) scope.dayIds = [source.id];
        }
        await assertExerciseReuseAllowed(client, req.user.id, scope);
      }
      guard = { active: true };
      req.exerciseReuseGuard = guard;
      return await handle();
    } catch (error) { next(error); }
    finally {
      if (guard) guard.active = false;
      if (client) {
        try { await client.query("rollback"); } catch {}
        client.release();
      }
      if (admitted) activeBatchGuards -= 1;
    }
  };
}

// ------------------------------------------------------------
// training_load.plan_workspace_ownership (migrations_v2/202609040900) -
// a Weekly plan's own STABLE, STORED workspace-ownership snapshot, used
// exclusively by training_load's own planned-RPE master toggle (never
// read anywhere else in Builder itself). Written exactly once, here, at
// the moment a real weekly plan is actually created:
//   - a genuinely NEW plan (POST /plans) or a genuine copy/assign
//     (POST /plans/:planId/duplicate) snapshots the CREATING coach's own
//     currently active workspace, fresh - never inherited from a source
//     plan, even when duplicating one.
//   - an edit-draft (POST /plans/:planId/edit) copies the SOURCE plan's
//     own already-stored snapshot verbatim - it represents the exact
//     same real plan mid-edit, not a new one, and must never silently
//     move to whatever workspace the editing coach happens to be in
//     right now if that ever differs.
// Never re-derived from the athlete's current memberships at read time -
// see that migration's own header for the full reasoning.
async function insertPlanOwnershipSnapshot(client, planId, owner) {
  await client.query(
    `insert into training_load.plan_workspace_ownership (plan_id, owner_scope, owner_user_id, owner_club_id, owner_team_id)
     values ($1,$2,$3,$4,$5)
     on conflict (plan_id) do nothing`,
    [planId, owner.ownerScope, owner.ownerUserId, owner.ownerClubId, owner.ownerTeamId],
  );
}

async function copyPlanOwnershipSnapshot(client, sourcePlanId, newPlanId) {
  await client.query(
    `insert into training_load.plan_workspace_ownership (plan_id, owner_scope, owner_user_id, owner_club_id, owner_team_id)
     select $2, owner_scope, owner_user_id, owner_club_id, owner_team_id
     from training_load.plan_workspace_ownership where plan_id = $1
     on conflict (plan_id) do nothing`,
    [sourcePlanId, newPlanId],
  );
}

// Correction: a genuinely LIVE weekly-plan create/copy/assign must never
// silently mint an owner_scope='unresolved' snapshot the way a legacy
// backfill row can - 'unresolved' exists ONLY as a conservative fallback
// for a pre-existing plan whose real origin can no longer be determined,
// never as something a fresh create should ever intentionally produce.
// Resolves the FULL scope (never just the owner-context shape
// resolveCurrentWorkspaceOwnerContext used to return) so the SAME
// resolved workspace is used for both the target-athlete authorization
// check below and the ownership snapshot itself - one resolveActiveWorkspace
// read per request, exactly like every other hardened workspace resolver
// in this codebase. Returns a controlled 403 (never creates anything) when
// the account has no real manageable workspace active right now.
async function resolveWeeklyPlanOwnerScope(req, res) {
  const scope = await resolveExternalScheduleWorkspaceScope(req);
  if (scope.type === null) {
    res.status(403).json({ error: "You need an active coach workspace to create a weekly plan." });
    return null;
  }
  return scope;
}

// Every requested target athlete must actually belong to the SAME
// resolved workspace scope the new plan(s) are about to be stamped with -
// otherwise a coach sitting in Club A could hand-craft a request naming
// an athlete who only belongs to Club B, and that athlete's plan would
// end up owned by Club A's own RPE settings despite never having been a
// Club A athlete at all. The WHOLE request is rejected on the FIRST
// athlete outside scope - never a partial batch (matches this file's own
// existing conflict-collection style just below each call site).
async function findAthleteOutsideScope(scope, athletes, runQuery = query) {
  for (const athlete of athletes) {
    if (!athlete?.id) continue; // a null target (program/template-only slot) has no athlete to check
    const allowed = await isAthleteInWorkspaceScope(scope, athlete.id, runQuery);
    if (!allowed) return athlete;
  }
  return null;
}
const NODE_TYPES = new Set(["domain", "category", "section"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Shared by POST /plans/:planId/submit (weekly plan / specific program
// draft -> active) and POST /plans/:planId/duplicate (Assign to athlete) -
// the two events that actually put a new/published plan in front of an
// athlete. Writes directly on the CALLER's own open transaction client, so
// the notification and the plan-status change that caused it commit or
// roll back together - never a plan silently activated with no
// notification, or vice versa (see the migration this depends on,
// 202608280900_app_notifications_dedupe_key.sql, for why a bare
// dedupe_key + ON CONFLICT DO NOTHING is enough here - every notification
// this writes is one-shot, never updated in place).
//
// `plans` is an array of { id, athlete_id, name, plan_type, week_start }
// rows - exactly what `returning id, athlete_id, name, plan_type,
// week_start` on the status-flip UPDATE (submit) or the per-target INSERT
// (duplicate/assign) already produces, so callers never need a second
// query just to build this list.
//
// Returns the recipient user ids that got a REAL new notification this
// call, for the caller to emit realtime events for AFTER commit - never
// thrown for a plan with no athlete_id, an athlete with no linked user_id
// (skipped, not fatal - the rest of a multi-athlete batch must never be
// brought down by one athlete's missing account), or a genuine dedupe-key
// conflict (an already-notified retry).
async function notifyPlanAssignments(client, plans, actorUserId) {
  const notifiedUserIds = [];
  for (const plan of plans) {
    if (!plan.athlete_id) continue;
    const athleteResult = await client.query(`select user_id from public.athletes where id = $1`, [plan.athlete_id]);
    const recipientUserId = athleteResult.rows[0]?.user_id;
    if (!recipientUserId) continue;

    const isWeekly = plan.plan_type === "weekly";
    const type = isWeekly ? "weekly_plan_assigned" : "specific_program_assigned";
    const title = isWeekly ? "New weekly plan" : "New program assigned";
    const body = isWeekly ? `${plan.name || "Weekly plan"} · week of ${plan.week_start}` : (plan.name || "Program");
    const metadata = isWeekly
      ? { planId: plan.id, planType: "weekly", weekStart: plan.week_start }
      : { planId: plan.id, planType: "program" };
    // One notification per (event kind, plan) ever - a retried
    // submit/assign for the exact same plan row always resolves to the
    // same dedupe_key, so a second attempt is a guaranteed no-op here
    // regardless of how it was triggered (double click, network retry,
    // two parallel requests). Namespaced (builder:v1:...) so this table's
    // dedupe_key values stay unambiguous if another feature ever writes
    // its own one-shot notifications into the same column.
    const dedupeKey = `builder:v1:${type}:${plan.id}`;
    const inserted = await client.query(
      `insert into public.app_notifications (recipient_user_id, actor_user_id, type, title, body, entity_type, entity_id, metadata, dedupe_key)
       values ($1, $2, $3, $4, $5, 'plan', $6, $7::jsonb, $8)
       on conflict (dedupe_key) where dedupe_key is not null do nothing
       returning id`,
      [recipientUserId, actorUserId, type, title, body, plan.id, JSON.stringify(metadata), dedupeKey],
    );
    if (inserted.rows[0]) notifiedUserIds.push(recipientUserId);
  }
  return notifiedUserIds;
}

function emitPlanAssignedRealtime(userIds) {
  for (const userId of userIds) emitRealtimeEvent(userId, "notifications_changed", { type: "plan_assigned" });
}

async function detectPublishedPlanAddition(client, source, draft) {
  if (source.status !== "active" || !source.athlete_uuid) return null;
  if (source.plan_type === "weekly") {
    const { rows: [change] } = await client.query(`
      select exists (
        select ps.logical_session_id from plans.plan_sessions ps
        join plans.plan_days pd on pd.id = ps.plan_day_id where pd.plan_id = $2
        except
        select ps.logical_session_id from plans.plan_sessions ps
        join plans.plan_days pd on pd.id = ps.plan_day_id where pd.plan_id = $1
      ) as added`, [source.id, draft.id]);
    return change.added ? "weekly_plan_training_added" : null;
  }
  if (draft.builder_edit_tracks_days) {
    const { rows: [change] } = await client.query(`
      select bool_or(date is null and day_order is null) as block_added,
             bool_or(date is not null or day_order is not null) as day_added
      from plans.plan_days
      where plan_id = $1 and builder_edit_source_day_id is null`, [draft.id]);
    if (change.block_added) return "assigned_program_block_added";
    return change.day_added ? "assigned_program_day_added" : null;
  }
  // A draft opened before this migration has no record of the days copied into it.
  const { rows: [change] } = await client.query(`
    select count(*) filter (where plan_id = $2 and date is null and day_order is null)
           > count(*) filter (where plan_id = $1 and date is null and day_order is null) as block_added,
           count(*) filter (where plan_id = $2 and (date is not null or day_order is not null))
           > count(*) filter (where plan_id = $1 and (date is not null or day_order is not null)) as day_added
    from plans.plan_days where plan_id in ($1, $2)`, [source.id, draft.id]);
  if (change.block_added) return "assigned_program_block_added";
  return change.day_added ? "assigned_program_day_added" : null;
}

async function notifyPublishedPlanAddition(client, planId, type, actorUserId, operationId) {
  const titles = {
    weekly_plan_training_added: "Training added to your weekly plan",
    assigned_program_day_added: "New day in your program",
    assigned_program_block_added: "New block in your program",
  };
  const { rows: [notice] } = await client.query(`
    insert into public.app_notifications (recipient_user_id, actor_user_id, type, title, body, entity_type, entity_id, metadata, dedupe_key)
    select a.user_id, $2, $3, $4, p.name, 'plan', p.id,
      jsonb_build_object('planId', p.id, 'planType', p.plan_type, 'weekStart', p.week_start), $5
    from plans.plans p join public.athletes a on a.id = p.athlete_id
    where p.id = $1 and p.status = 'active' and coalesce(p.is_active, true) and a.user_id is not null
    on conflict (dedupe_key) where dedupe_key is not null do nothing
    returning recipient_user_id`, [planId, actorUserId, type, titles[type], `builder:v1:${type}:${planId}:${operationId}`]);
  return notice?.recipient_user_id;
}

router.get("/drafts", async (req, res, next) => {
  try {
    const params = [req.user.id];
    const workspaceFilter = await privateOrganizationTemplateScopeSql(req, params, query);
    const result = await query(
      `select
         case when coalesce(p.is_edit_draft, false) then p.id::text
              else coalesce(p.builder_batch_id::text, p.id::text) end as group_key,
         p.plan_type,
         p.week_start,
         max(p.name) as name,
         bool_or(p.is_template) as is_template,
         max(p.updated_at) as updated_at,
         array_agg(p.id::text order by p.created_at) as plan_ids,
         array_agg(coalesce(a.display_name, a.full_name, concat_ws(' ', a.first_name, a.last_name), a.source_external_id, a.athlete_id::text) order by p.created_at) as athlete_names
       from plans.plans p
       left join public.athletes a on a.id = p.athlete_id
       where p.created_by_user_id = $1
         and ${workspaceFilter}
         and p.source_type in ('builder', 'builder_edit_draft')
         and p.status = 'draft'
         and (coalesce(p.is_active, true) or coalesce(p.is_edit_draft, false))
       group by group_key, p.plan_type, p.week_start
       order by max(p.updated_at) desc`,
      params,
    );
    const drafts = result.rows.map((row) => ({
      groupKey: row.group_key,
      openPlanId: row.plan_ids[0],
      planIds: row.plan_ids,
      planType: row.plan_type,
      weekStart: row.week_start || "",
      name: row.name,
      isTemplate: row.is_template,
      updatedAt: row.updated_at,
      athleteNames: (row.athlete_names || []).filter(Boolean),
    }));
    res.json({ drafts, programCoverUploadAvailable: Boolean(programCoverStore) });
  } catch (error) { next(error); }
});

// K3 (docs/ai/central-calendar-k3-plan.md section 3.1): which of an event's
// athletes already have a weekly plan of a week, so "Plan the training" can
// tell its cases (none / one shared batch / mixed) apart before anything is
// created. Read only.
//
// - The query string is checked before any query: `weekStart` a real date
//   (any day; the week's Monday is used), `athleteIds` 1 to 200 UUIDs
//   (`public.athletes.id`, the calendar's ids), comma-separated.
// - The workspace rule is the create's own (resolveWeeklyPlanOwnerScope and
//   isAthleteInWorkspaceScope, in one statement here): an athlete outside the
//   active workspace, archived or unknown answers `{ athleteId, plannable:
//   false }` and nothing else, whether or not a plan exists.
// - A plannable athlete's plan is the one ensureWeeklySlot (POST /plans)
//   would refuse on: the oldest active, non-edit-draft weekly plan of that
//   week, whoever made it, leaving out the caller's own Builder draft with no
//   session and no day note (which POST /plans deletes and replaces). A plan the caller may not open (getEditablePlan's
//   rule) is `{ editable: false }` only: no id, name, author or status.
export const WEEKLY_PLANS_READ_MAX = 200;
const ATHLETE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidGregorianDate(iso) {
  const date = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
}

function weeklyPlansReadQuery(rawQuery) {
  const weekRaw = typeof rawQuery?.weekStart === "string" ? rawQuery.weekStart.trim() : "";
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(weekRaw) && isValidGregorianDate(weekRaw) ? normalizedWeekStart(weekRaw) : null;
  if (!weekStart) return { error: { code: "invalid_week_start", message: "weekStart must be a valid YYYY-MM-DD date." } };
  const raw = typeof rawQuery?.athleteIds === "string" ? rawQuery.athleteIds : "";
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (!parts.length || parts.length > WEEKLY_PLANS_READ_MAX) {
    return { error: { code: "invalid_athletes", message: `athleteIds must list 1 to ${WEEKLY_PLANS_READ_MAX} athlete ids.` } };
  }
  if (parts.some((part) => !ATHLETE_UUID.test(part))) return { error: { code: "invalid_athletes", message: "athleteIds must be UUIDs." } };
  return { weekStart, athleteIds: [...new Set(parts.map((part) => part.toLowerCase()))] };
}

// The create's workspace rule (isAthleteInWorkspaceScope), for one athlete
// alias, with its parameters appended to `params`.
function athleteInWeeklyScopeSql(scope, alias, params) {
  if (scope.type === "platform") return "true";
  if (scope.type === "club") {
    params.push(scope.clubId);
    return `exists (select 1 from public.athlete_memberships m where m.athlete_id = ${alias}.id and m.membership_type = 'club' and m.status = 'active' and m.club_id = $${params.length})`;
  }
  if (scope.type === "team") {
    params.push(scope.teamId);
    return `exists (select 1 from public.athlete_memberships m where m.athlete_id = ${alias}.id and m.membership_type = 'team' and m.status = 'active' and m.team_id = $${params.length})`;
  }
  if (scope.type === "private_coach") {
    params.push(scope.userId);
    return `exists (select 1 from public.user_athletes ua where ua.athlete_id = ${alias}.id and ua.user_id = $${params.length} and ua.is_active = true)`;
  }
  return "false";
}

// One athlete's answer of GET /weekly-plans from its row (exported for its
// test). Outside the workspace: plannable false and nothing else. A plan the
// caller may not open: `{ editable: false }` only. The branch is reachable:
// when a role is revoked during the request, `req.authz` (read at the start)
// still places the athlete in the workspace while `editable` reads the live
// roles (PR #681's test 10). It is fail-closed: nothing of the plan but
// `editable: false` is answered.
export function weeklyPlansReadAnswer(row) {
  if (row.plannable !== true) return { athleteId: row.athlete_id, plannable: false };
  if (!row.plan_id) return { athleteId: row.athlete_id, plannable: true, plan: null };
  if (row.editable !== true) return { athleteId: row.athlete_id, plannable: true, plan: { editable: false } };
  return {
    athleteId: row.athlete_id,
    plannable: true,
    plan: {
      planId: row.plan_id,
      status: row.status === "draft" ? "draft" : "active",
      batchId: row.builder_batch_id || null,
      mine: row.mine === true,
      editable: true,
      openDraftId: row.open_draft_id || null,
    },
  };
}

router.get("/weekly-plans", async (req, res, next) => {
  try {
    const parsed = weeklyPlansReadQuery(req.query);
    if (parsed.error) return res.status(400).json({ error: parsed.error.code, message: parsed.error.message });
    const scope = await resolveWeeklyPlanOwnerScope(req, res);
    if (!scope) return;
    const views = programViewScopes(req);
    const params = [parsed.athleteIds, parsed.weekStart, req.user.id, canAccessAllAthletes(req), views.clubIds, views.teamIds];
    const inScope = athleteInWeeklyScopeSql(scope, "a", params);
    const result = await query(
      `select k.athlete_id::text as athlete_id,
              (a.id is not null and coalesce(a.is_active, true) and ${inScope}) as plannable,
              p.id as plan_id, p.status, p.builder_batch_id,
              (p.created_by_user_id = $3) as mine,
              (p.id is not null and (p.created_by_user_id = $3 or $4::boolean or ${athleteAccessPredicate("a", "$3", "$5", "$6")})) as editable,
              (select d.id from plans.plans d
                where d.edit_source_plan_id = p.id and d.is_edit_draft = true and d.created_by_user_id = $3
                order by d.updated_at desc limit 1) as open_draft_id
         from unnest($1::uuid[]) with ordinality as k(athlete_id, n)
         left join public.athletes a on a.id = k.athlete_id
         left join lateral (
           select p.id, p.status, p.builder_batch_id, p.created_by_user_id
             from plans.plans p
            where p.plan_type = 'weekly' and p.athlete_id = a.id and p.week_start = $2::date
              and coalesce(p.is_active, true) and not coalesce(p.is_edit_draft, false)
              -- ensureWeeklySlot's skip: the caller's own Builder DRAFT with
              -- no session and no day note is removed by POST /plans, so it
              -- is not reported either (weeklySlotPlanIsFree's rule: a
              -- published plan, or a plan with any session or day note, is
              -- never removed; change the two together).
              and not (
                p.source_type = 'builder' and p.created_by_user_id = $3
                and p.status = 'draft'
                and not exists (select 1 from plans.plan_days pd
                                 where pd.plan_id = p.id
                                   and (nullif(trim(coalesce(pd.day_note, '')), '') is not null
                                        or exists (select 1 from plans.plan_sessions ps where ps.plan_day_id = pd.id)))
              )
            order by p.created_at
            limit 1
         ) p on true
        order by k.n`,
      params,
    );
    const athletes = result.rows.map(weeklyPlansReadAnswer);
    res.set("Cache-Control", "no-store");
    res.json({ weekStart: parsed.weekStart, athletes });
  } catch (error) { next(error); }
});

router.get("/plans/:planId", async (req, res, next) => {
  try {
    const plan = await getEditablePlan(req, req.params.planId);
    if (!plan) return res.status(404).json({ error: "Draft program not found" });
    res.json(await buildDraft(plan, req));
  } catch (error) { next(error); }
});


router.post("/plans/:planId/cover", raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: MAX_PROGRAM_COVER_BYTES }), async (req, res, next) => {
  try {
    const plan = await requirePlan(req, req.params.planId, res);
    if (!plan) return;
    if (plan.plan_type !== "program") return res.status(404).json({ error: "notFound" });
    const store = programCoverStore;
    if (!store) return res.status(503).json({ error: "coverStorageUnavailable" });
    const image = await normalizeProgramCover(req.body);
    if (!image) return res.status(422).json({ error: "invalidCoverImage" });
    const key = "builder-covers/" + randomUUID() + ".webp";
    const url = programCoverPath(plan.id);
    // The reservation survives the write transaction, including a lost COMMIT
    // response. The delayed collector checks committed references before removal.
    await query("insert into plans.builder_cover_objects (object_key) values ($1)", [key]);
    await withProgramPlanEdit(req, plan.id, async (client, current) => {
      if (!isEditableDraftPlan(current)) throw refuseProgramEdit(409, "Open an edit draft to change its cover.");
      const reservation = await client.query(
        "select object_key from plans.builder_cover_objects where object_key = $1 and delete_after > clock_timestamp() for update",
        [key],
      );
      if (!reservation.rowCount) throw Object.assign(new Error("coverUploadExpired"), { status: 409 });
      try { await store.put(key, image); }
      catch { throw Object.assign(new Error("coverStorageUnavailable"), { status: 503 }); }
      await client.query(
        "update plans.plans set builder_cover_key = $2, cover_image_url = $3, updated_at = now() where id = $1",
        [plan.id, key, url],
      );
    });
    return res.json({ coverImageUrl: url });
  } catch (error) { return next(error); }
});

router.patch("/plans/:planId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const plan = await requirePlan(req, req.params.planId, res);
    if (!plan) return;
    await withProgramPlanEdit(req, plan.id, async (client, current) => {
      const name = text(req.body?.name) || (current.plan_type === "weekly" ? `Weekly plan ${current.week_start}` : current.name);
      const coverChanged = req.body?.coverImageUrl !== undefined && req.body.coverImageUrl !== current.cover_image_url;
      const coverImageUrl = coverChanged ? nullableText(req.body.coverImageUrl) : current.cover_image_url;
      await client.query("update plans.plans set name = $2, cover_image_url = $3, builder_cover_key = case when $4 then null else builder_cover_key end, updated_at = now() where id = $1", [plan.id, name, coverImageUrl, coverChanged]);
    });
    return await respondWithDraft(req, res, req.user, plan);
  } catch (error) { next(error); }
}));

// Training Activity Integration 2A: the Weekly plan's own "Training load"
// settings - defaults applied to a BRAND-NEW session only (see POST
// /blocks/:blockId/sessions above), never retroactively to sessions that
// already exist. requestRpeDefault can never be saved true while
// trackTrainingLoadDefault is (or is being set to) false - same invariant
// the per-session CHECK/PATCH routes already enforce, kept consistent at
// the plan level even though nothing currently reads these two columns
// together at write time.
router.patch("/plans/:planId/training-load-settings", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const accessPlan = await requirePlan(req, req.params.planId, res);
    if (!accessPlan) return;
    if (accessPlan.plan_type !== "weekly") return res.status(400).json({ error: "Training Load settings apply only to Weekly plans." });
    if (req.body?.trackTrainingLoadDefault !== undefined && strictBoolean(req.body.trackTrainingLoadDefault) === undefined) {
      return res.status(400).json({ error: "trackTrainingLoadDefault must be true or false." });
    }
    if (req.body?.requestRpeDefault !== undefined && strictBoolean(req.body.requestRpeDefault) === undefined) {
      return res.status(400).json({ error: "requestRpeDefault must be true or false." });
    }

    const scope = await resolveExternalScheduleWorkspaceScope(req);
    client = await pool.connect();
    await client.query("begin");
    const trackRpeEffect = await beginBuilderRpeProvenance(client);
    const plan = await lockBuilderRpeDraft(client, req, res, scope, accessPlan, "Draft program not found");
    if (!plan) { await client.query("rollback"); client.release(); return; }

    const trackTrainingLoadDefault = req.body?.trackTrainingLoadDefault !== undefined ? strictBoolean(req.body.trackTrainingLoadDefault) : plan.track_training_load_default;
    const requestedRpeDefault = req.body?.requestRpeDefault !== undefined ? strictBoolean(req.body.requestRpeDefault) : plan.request_rpe_default;
    const requestRpeDefault = trackTrainingLoadDefault ? requestedRpeDefault : false;
    await client.query(
      "update plans.plans set track_training_load_default = $2, request_rpe_default = $3, updated_at = now() where id = $1",
      [plan.id, trackTrainingLoadDefault, requestRpeDefault],
    );
    if (trackRpeEffect) await recordBuilderRpePlanEffect(client, plan, { trackingEnabled: trackTrainingLoadDefault, rpeEnabled: requestRpeDefault });
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, plan);
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    next(error);
  }
}));

// Three explicit bulk actions over the CURRENTLY OPEN draft's own
// sessions - the only way this feature ever touches an EXISTING session's
// tracking/RPE state in bulk (plan-level defaults above only ever apply
// to a session created AFTER they're saved). Each is a single, targeted
// UPDATE, never a blanket rewrite of every column. All three lock+re-read
// the plan (lockDraftPlanOrReject) before reading plan.track_training_load_
// default/plan.request_rpe_default below - the source values these bulk
// actions apply are always the freshest committed ones, never a pre-lock
// snapshot that a concurrent settings PATCH could have already superseded.
router.post("/plans/:planId/training-load-settings/apply-to-training-sessions", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const accessPlan = await requirePlan(req, req.params.planId, res);
    if (!accessPlan) return;
    if (accessPlan.plan_type !== "weekly") return res.status(400).json({ error: "Training Load settings apply only to Weekly plans." });

    const scope = await resolveExternalScheduleWorkspaceScope(req);
    client = await pool.connect();
    await client.query("begin");
    const recordRpeEffects = await beginBuilderRpeProvenance(client);
    const plan = await lockBuilderRpeDraft(client, req, res, scope, accessPlan, "Draft program not found");
    if (!plan) { await client.query("rollback"); client.release(); return; }

    const changes = await client.query(
      `with before as materialized (
         select ps.id, ps.training_load_enabled, ps.rpe_enabled
         from plans.plan_sessions ps join plans.plan_days pd on ps.plan_day_id=pd.id
         where pd.plan_id=$1 and ps.bta = 'T' order by ps.id for update of ps
       )
       update plans.plan_sessions ps set training_load_enabled = $2, rpe_enabled = $3, updated_at=now()
       from before where ps.id=before.id
       returning ps.id, before.training_load_enabled, before.rpe_enabled,
                 ps.training_load_enabled as tracking_after, ps.rpe_enabled as rpe_after`,
      [plan.id, Boolean(plan.track_training_load_default), Boolean(plan.track_training_load_default) && Boolean(plan.request_rpe_default)],
    );
    if (recordRpeEffects) {
      for (const row of changes.rows) {
        await recordBuilderRpeSessionEffect(client, plan.id, row, { trackingEnabled: row.tracking_after, rpeEnabled: row.rpe_after });
      }
    }
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, plan);
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    next(error);
  }
}));

router.post("/plans/:planId/training-load-settings/turn-off-before-after", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const accessPlan = await requirePlan(req, req.params.planId, res);
    if (!accessPlan) return;
    if (accessPlan.plan_type !== "weekly") return res.status(400).json({ error: "Training Load settings apply only to Weekly plans." });

    const scope = await resolveExternalScheduleWorkspaceScope(req);
    client = await pool.connect();
    await client.query("begin");
    const recordRpeEffects = await beginBuilderRpeProvenance(client);
    const plan = await lockBuilderRpeDraft(client, req, res, scope, accessPlan, "Draft program not found");
    if (!plan) { await client.query("rollback"); client.release(); return; }

    const changes = await client.query(
      `with before as materialized (
         select ps.id, ps.training_load_enabled, ps.rpe_enabled
         from plans.plan_sessions ps join plans.plan_days pd on ps.plan_day_id=pd.id
         where pd.plan_id=$1 and ps.bta in ('B', 'A') order by ps.id for update of ps
       )
       update plans.plan_sessions ps set training_load_enabled = false, rpe_enabled = false, updated_at=now()
       from before where ps.id=before.id
       returning ps.id, before.training_load_enabled, before.rpe_enabled,
                 ps.training_load_enabled as tracking_after, ps.rpe_enabled as rpe_after`,
      [plan.id],
    );
    if (recordRpeEffects) {
      for (const row of changes.rows) {
        await recordBuilderRpeSessionEffect(client, plan.id, row, { trackingEnabled: row.tracking_after, rpeEnabled: row.rpe_after });
      }
    }
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, plan);
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    next(error);
  }
}));

router.post("/plans/:planId/training-load-settings/turn-off-all-rpe", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const accessPlan = await requirePlan(req, req.params.planId, res);
    if (!accessPlan) return;
    if (accessPlan.plan_type !== "weekly") return res.status(400).json({ error: "Training Load settings apply only to Weekly plans." });

    const scope = await resolveExternalScheduleWorkspaceScope(req);
    client = await pool.connect();
    await client.query("begin");
    const recordRpeEffects = await beginBuilderRpeProvenance(client);
    const plan = await lockBuilderRpeDraft(client, req, res, scope, accessPlan, "Draft program not found");
    if (!plan) { await client.query("rollback"); client.release(); return; }

    // Tracking itself is left untouched - this only ever turns RPE off,
    // exactly as labeled; a session that was tracked stays tracked.
    const changes = await client.query(
      `with before as materialized (
         select ps.id, ps.training_load_enabled, ps.rpe_enabled
         from plans.plan_sessions ps join plans.plan_days pd on ps.plan_day_id=pd.id
         where pd.plan_id=$1 and ps.rpe_enabled = true order by ps.id for update of ps
       )
       update plans.plan_sessions ps set rpe_enabled = false, updated_at=now()
       from before where ps.id=before.id
       returning ps.id, before.training_load_enabled, before.rpe_enabled,
                 ps.training_load_enabled as tracking_after, ps.rpe_enabled as rpe_after`,
      [plan.id],
    );
    if (recordRpeEffects) {
      for (const row of changes.rows) {
        await recordBuilderRpeSessionEffect(client, plan.id, row, { trackingEnabled: row.tracking_after, rpeEnabled: row.rpe_after });
      }
    }
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, plan);
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    next(error);
  }
}));

router.post("/plans/:planId/sync-batch", withBatchReuseGuard(async (req, res, next) => {
  try {
    const plan = await requirePlan(req, req.params.planId, res);
    if (!plan) return;
    if (req.body?.keepExerciseChangesLocal === true) {
      await withProgramPlanEdit(req, plan.id, async (client, current) => {
        if (current.status !== "draft" || plan.is_edit_draft) throw refuseProgramEdit(404, "Draft program not found");
        const { pendingToken, itemPatchToken } = req.body;
        const stale = () => Object.assign(new Error("The group update has changed or already finished. Reopen this draft and review it."), {
          status: 409, code: "builder_batch_exercise_conflict",
        });
        if (!pendingToken && !itemPatchToken) throw stale();
        await lockWeeklyGroupPublication(client, current);
        if (itemPatchToken) {
          const saved = await loadWeeklyItemPatchIntent(client.query.bind(client), plan.id);
          if (!saved?.token || saved.token !== itemPatchToken) throw stale();
          await client.query("delete from plans.builder_pending_weekly_item_patches where item_id=any($1::uuid[])", [saved.item_ids || []]);
          await client.query("delete from plans.builder_weekly_working_additions where plan_id=$1", [plan.id]);
        }
        if (pendingToken) {
          const cleared = await client.query(
            "delete from plans.builder_pending_batch_exercises where plan_id=$1 and md5(case when cardinality(session_ids)=0 then array_to_string(item_ids, ',') else array_to_string(session_ids, ',') || '|weekly' end)=$2 returning plan_id",
            [plan.id, pendingToken],
          );
          if (!cleared.rowCount) throw stale();
        }
        return true;
      });
    } else if (plan.builder_batch_id && !plan.is_edit_draft) {
      await syncBatchFromPlan(plan, req, req.exerciseReuseGuard);
    }
    const freshPlan = await getEditablePlan(req, plan.id);
    res.json(await buildDraft(freshPlan || plan, req));
  } catch (error) {
    if (["rpe_sibling_unmatched", "rpe_recovery_required", "builder_batch_exercise_conflict"].includes(error?.code)) return res.status(409).json({ error: error.message, code: error.code });
    if (error?.code === "program_rpe_scope") return res.status(404).json({ error: "Draft program not found" });
    next(error);
  }
}));

router.post("/plans", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const requestedName = text(req.body?.name);
    const athleteExternalIds = requestedAthleteIds(req.body);
    const planType = text(req.body?.planType) === "weekly" ? "weekly" : "program";
    const weekStart = planType === "weekly" ? normalizedWeekStart(req.body?.weekStart) : null;
    if (planType === "program" && !requestedName) return res.status(400).json({ error: "Program name is required." });
    if (planType === "weekly" && !athleteExternalIds.length) return res.status(400).json({ error: "Choose at least one athlete for a weekly plan." });
    if (planType === "weekly" && !weekStart) return res.status(400).json({ error: "Choose a valid date for the weekly plan." });
    // A weekly program template (docs/ai/weekly-program-template-plan.md):
    // a reusable program template made of whole template weeks.
    const weeklyTemplateWeeks = planType === "program" && text(req.body?.templateKind) === "weekly"
      ? Number.parseInt(req.body?.weeks ?? 1, 10)
      : 0;
    if (weeklyTemplateWeeks && athleteExternalIds.length) return res.status(400).json({ error: "A weekly program template is not assigned to an athlete when it is created.", code: "weekly_template_no_athlete" });
    if (planType === "program" && text(req.body?.templateKind) === "weekly" && !(weeklyTemplateWeeks >= 1 && weeklyTemplateWeeks <= MAX_TEMPLATE_WEEKS)) {
      return res.status(400).json({ error: `A weekly program template has 1 to ${MAX_TEMPLATE_WEEKS} weeks.`, code: "weekly_template_weeks" });
    }
    const name = requestedName || `Weekly plan ${weekStart}`;
    const { athletes, missing, archived } = await findRequestedAthletes(athleteExternalIds);
    if (missing.length) return res.status(404).json({ error: `Athlete not found: ${missing.join(", ")}` });
    if (archived.length) return res.status(400).json({ error: `Athlete is archived, restore them first: ${archived.join(", ")}` });
    const targets = athletes.length ? athletes : [null];
    const batchId = targets.length > 1 ? randomUUID() : null;
    const createdIds = [];
    // Resolved ONCE, from the CREATING coach's own currently active
    // workspace - every plan this single request creates (a multi-
    // athlete batch shares one target) gets the SAME real snapshot, never
    // re-resolved per target (see this file's own header comment on
    // training_load.plan_workspace_ownership). A weekly plan with no real
    // coach workspace active is a controlled 403 - it must never be
    // created as owner_scope='unresolved' (see resolveWeeklyPlanOwnerScope's
    // own comment). Every requested target athlete must ALSO actually
    // belong to this same resolved scope - the whole request is rejected,
    // atomically, before anything is created, on the first athlete who
    // doesn't (see findAthleteOutsideScope's own comment) - otherwise a
    // coach in Club A could target an athlete who only belongs to Club B
    // and have that athlete's plan silently stamped owner_club_id=Club A.
    let ownerScope = null;
    if (planType === "weekly") {
      const scope = await resolveWeeklyPlanOwnerScope(req, res);
      if (!scope) return;
      const outsider = await findAthleteOutsideScope(scope, targets);
      if (outsider) return res.status(403).json({ error: `Athlete ${outsider.externalId || outsider.id} is outside your current workspace.` });
      ownerScope = scope;
    }
    client = await pool.connect();
    await client.query("begin");
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    if (ownerScope && (ownerScope.type !== writer.scope.type ||
        nativeProgramRpeScope(ownerScope) !== nativeProgramRpeScope(writer.scope))) {
      throw refuseProgramEdit(409, "Your workspace changed. Open the plan again.");
    }
    const currentTargets = await findAthleteOutsideScope(writer.scope, targets, client.query.bind(client));
    if (currentTargets) throw refuseProgramEdit(404, "Athlete not found.");
    const recordedOwner = writer.scope.ownerContext;

    if (planType === "weekly") {
      const conflicts = [];
      for (const target of targets) {
        const conflict = await ensureWeeklySlot(client, req.user.id, target, weekStart,
          plan => assertProgramEditTargets(client, writer, [plan]));
        if (conflict) conflicts.push(conflict);
      }
      if (conflicts.length) {
        await client.query("rollback");
        client.release();
        client = null;
        return res.status(409).json({ error: conflicts.join(" ") });
      }
    }
    for (const target of targets) {
      const isTemplate = planType === "program" && !target;
      const created = await client.query(
        `insert into plans.plans (plan_type, created_by_user_id, athlete_id, name, note, icon_url, color, cover_image_url, visibility, is_template, status, source_type, week_start, builder_batch_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'private', $9, 'draft', 'builder', $10, $11) returning id`,
        [planType, req.user.id, target?.id || null, name, nullableText(req.body?.note), nullableText(req.body?.iconUrl), nullableText(req.body?.color), nullableText(req.body?.coverImageUrl), isTemplate, weekStart, batchId],
      );
      createdIds.push(created.rows[0].id);
      if (planType === "weekly") await createWeeklyDays(client, created.rows[0].id, weekStart);
      if (recordedOwner) {
        await insertPlanOwnershipSnapshot(client, created.rows[0].id, recordedOwner);
        if (recordRpeOpening) await recordBuilderRpeOpening(client, { planId: created.rows[0].id });
      }
      if (weeklyTemplateWeeks) await insertTemplateWeeks(client, created.rows[0].id, 1, weeklyTemplateWeeks);
    }
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    res.status(201).json(await buildDraft(await getEditablePlan(req, createdIds[0]), req));
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
      // Before the COMMIT (client is cleared right after it): the slot check
      // sets a 2 s lock_timeout for the rest of this transaction, so a lock
      // wait that ran out, or a deadlock, in the slot check, its removal or
      // the inserts after it wrote nothing - try_again, never a 500.
      if (weeklySlotBusy(error)) return res.status(409).json(WEEKLY_SLOT_BUSY_ANSWER);
    }
    next(error);
  }
}));

router.post("/plans/:planId/submit", withBatchReuseGuard(async (req, res, next) => {
  let client;
  const timing = createBuilderTiming(res);
  try {
    const plan = await timing.measure("access", () => requirePlan(req, req.params.planId, res));
    if (!plan) return;
    // Re-editing an already-active plan: applyEditDraft() sets the
    // ORIGINAL plan back to 'active' (it never left that status from the
    // athlete's point of view), never a draft->active transition - this
    // must never reach the notification logic below, and it doesn't:
    // this branch returns before either does.
    if (plan.is_edit_draft && plan.edit_source_plan_id) {
      const updated = await timing.measure("apply", () => applyEditDraft(req, plan, timing));
      if (updated?.alreadyApplied) {
        return res.status(409).json({ error: "This draft was already saved or discarded.", code: "edit_draft_already_applied" });
      }
      if (updated?.calendarConflict) {
        return res.status(409).json({ code: "calendar_training_conflict",
          error: "Nothing was saved. Edit only sessions linked to this event for everyone selected. An athlete's plan may have changed separately." });
      }
      if (updated?.needsChoice) return res.status(409).json(updated.needsChoice);
      if (updated?.sessionsLocked) {
        // Task 5: nothing written; the draft stays for the coach to change.
        return res.status(409).json({ error: "Some sessions can't be removed or moved.", code: "edit_sessions_locked", sessions: updated.sessionsLocked });
      }
      if (updated?.unprovenRpeSibling) {
        return res.status(409).json({ error: "Some sessions could not be matched for Training Load settings. Save only this athlete.", code: "rpe_sibling_unmatched" });
      }
      if (updated?.sourceChanged) {
        return res.status(409).json({ error: "This plan was saved by someone else after you opened it.", code: "source_changed" });
      }
      if (updated?.tryAgain) return res.status(409).json({ error: "The plans are busy. Nothing was saved. Try again.", code: "try_again" });
      const response = await timing.measure("response", () => buildSubmitResponse(req, updated));
      if (updated.batchEdit) response.batchEdit = updated.batchEdit;
      return timing.json(response);
    }
    const shouldSyncBatch = wantsBatchSync(req, plan);
    if (req.body?.weeklyWorkingDraft === true && !shouldSyncBatch) {
      throw Object.assign(new Error("This working draft requires a grouped Save."), { status: 409, code: "builder_batch_exercise_conflict" });
    }
    if (shouldSyncBatch && req.body?.rpeReviewToken !== undefined) throw refuseBuilderRpeRecovery();
    // Non-batch: the empty-draft check stays its OWN separate, quick
    // transaction (removeEmptyDraftOnSubmit, unchanged) - a single plan
    // has no sibling to diverge from, so there is no cross-plan
    // atomicity gap to close for it. The batch case's OWN emptiness
    // check instead lives INSIDE syncAndActivateBatchWithClient below,
    // alongside sync and activation, in the SAME transaction - see that
    // function's own header comment for why (correction round 4).
    if (!shouldSyncBatch) {
      const emptyDraft = await timing.measure("empty_check", () => removeEmptyDraftOnSubmit(req.user, plan, req));
      if (emptyDraft) return timing.json(emptyDraft);
    }

    client = await timing.measure("pool", () => pool.connect());
    await client.query("begin");
    // `and status = 'draft'` on the single-plan UPDATE below (and inside
    // syncAndActivateBatchWithClient's own activation UPDATE) is what
    // makes a retried Submit (double click, network retry) a clean no-op
    // instead of a second notification attempt: a plan already flipped
    // to 'active' by an earlier, successful call to this same route
    // simply isn't returned here the second time, so notifyPlanAssignments
    // never even sees it again. The dedupe_key/ON CONFLICT inside
    // notifyPlanAssignments is the second, DB-level guarantee for the
    // genuine race case (two parallel requests both reading 'draft'
    // before either commits) - `for update` isn't needed on top of that
    // WHERE clause: whichever request's UPDATE commits first is the one
    // that actually matches `status = 'draft'`, the other's UPDATE
    // affects 0 rows once it proceeds.
    //
    // This single-statement UPDATE is ALSO this branch's own half of the
    // shared deterministic lock order lockDraftPlanOrReject documents
    // (its own header comment, above): a plain UPDATE already takes the
    // target row's write lock as part of running, identical in effect to
    // a `select ... for update` taken first - so a concurrent Training
    // Load settings/bulk-action/session PATCH racing this exact Submit
    // for the SAME plan id always serializes correctly against it,
    // whichever of the two reaches the row first.
    let activatedPlans;
    let activationWriter;
    let calendarReceipt;
    if (shouldSyncBatch) {
      const result = await timing.measure("batch", () => syncAndActivateBatchWithClient(client, plan, req, req.exerciseReuseGuard));
      if (result.emptyDraftResponse) {
        await client.query("commit");
        client.release();
        client = null;
        return timing.json(result.emptyDraftResponse);
      }
      activationWriter = result.writer;
      calendarReceipt = result.calendarReceipt;
      if (result.activatedPlans !== null) {
        activatedPlans = result.activatedPlans;
      } else {
        // Not actually part of a real batch (no builder_batch_id, or no
        // longer owned/active) - fall back to the plain single-plan
        // activation below. syncAndActivateBatchWithClient already
        // locked and re-read this exact row (result.sourceRow) - this
        // UPDATE targets the SAME id under the SAME still-held lock,
        // never a second independent one.
        const updated = await client.query(
          `update plans.plans set status = 'active', updated_at = now()
           where id = $1 and status = 'draft'
           returning id, athlete_id, name, plan_type, week_start`,
          [plan.id],
        );
        activatedPlans = updated.rows;
      }
    } else {
      activationWriter = await checkFirstRpeSubmit(client, req, plan.id);
      await lockWeeklyGroupPublication(client, plan);
      await assertCalendarCanLinkBuilderBatch(client, req, plan);
      await assertNoPendingBuilderGroupChanges(client, plan.builder_batch_id);
      await assertNoPendingWeeklyItemPatches(client, plan);
      const updated = await client.query(
        `update plans.plans set status = 'active', updated_at = now()
         where id = $1 and status = 'draft'
         returning id, athlete_id, name, plan_type, week_start`,
        [plan.id],
      );
      activatedPlans = updated.rows;
    }
    await assertExerciseReuseAllowed(client, req.user.id, { planIds: activatedPlans.map((activated) => activated.id), guard: req.exerciseReuseGuard });
    const notifiedUserIds = await timing.measure("notifications", () => notifyPlanAssignments(client, activatedPlans, req.user.id));
    const rpeRecipients = await queuePlannedRpeNotices(client, activatedPlans.filter(p => p.plan_type === "weekly").map(p => p.id), req.user.id);
    if (activatedPlans.length) await recordProgramAssignmentUse(client, activationWriter);
    await client.query("commit");
    client.release();
    client = null;
    // Only after commit - a realtime push implying a notification exists
    // must never fire ahead of the transaction that actually created it.
    emitPlanAssignedRealtime(notifiedUserIds);
    emitPlannedRpeNotices(rpeRecipients);
    timing.json(await timing.measure("response", async () => ({
      ...await buildSubmitResponse(req, await getEditablePlan(req, plan.id)),
      ...(calendarReceipt ? { calendarReceipt } : {}),
    })));
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    if (error?.code === "program_rpe_scope") return res.status(404).json({ error: "Draft program not found" });
    if (["rpe_sibling_unmatched", "rpe_recovery_required", "builder_batch_exercise_conflict"].includes(error?.code)) {
      return res.status(409).json({ error: error.message, code: error.code, ...(error.review ? { review: error.review } : {}) });
    }
    next(error);
  }
}));

router.post("/plans/:planId/duplicate", withBatchReuseGuard(async (req, res, next) => {
  let client;
  const timing = createBuilderTiming(res);
  try {
    const source = await timing.measure("access", () => getCopySource(req, req.params.planId));
    if (!source) return res.status(404).json({ error: "Program or template not found." });
    if (source.is_template && source.can_copy === false && !canAccessAllAthletes(req) && String(source.created_by_user_id) !== String(req.user.id)) {
      return res.status(403).json({ error: "This template cannot be copied." });
    }
    // "Assign to athlete" (business-final) vs plain "Copy" (a working copy,
    // stays draft until the coach finishes it themselves) - both hit this
    // exact route; `intent` is the only thing that tells them apart. Plain
    // Copy is the default (an unrecognized/missing intent is never treated
    // as assign) so nothing about the existing Copy flow changes for a
    // client that doesn't send this field at all.
    const intent = text(req.body?.intent) === "assign" ? "assign" : "copy";
    const targetAthleteExternalIds = requestedAthleteIds(req.body);
    const { athletes: targetAthletes, missing, archived } = await timing.measure("targets", () => findRequestedAthletes(targetAthleteExternalIds));
    if (missing.length) return res.status(404).json({ error: `Athlete not found: ${missing.join(", ")}` });
    if (archived.length) return res.status(400).json({ error: `Athlete is archived, restore them first: ${archived.join(", ")}` });
    if (intent === "assign" && (!source.is_template || source.plan_type !== "program")) {
      return res.status(400).json({ error: "Only a template can be assigned to an athlete." });
    }
    // A weekly program template reaches athletes only through the dated
    // assign into their weekly plans (POST /plans/:id/assign-weekly), never as
    // a specific program (docs/ai/weekly-program-template-plan.md).
    if (targetAthletes.length && source.plan_type === "program" && (await weeklyTemplateFacts(query, source.id))) {
      return res.status(400).json({ error: "A weekly program is assigned from a date into the athletes' weekly plans.", code: "weekly_template_use_dated_assign" });
    }
    if (intent === "assign" && !targetAthletes.length) {
      return res.status(400).json({ error: "Choose at least one athlete to assign this template to." });
    }
    // The picker supplies the first day of the copy. Calendar plans themselves
    // remain Monday-based, so a non-Monday start spans two separate drafts.
    const firstDay = source.plan_type === "weekly" ? isoDate(req.body?.weekStart) : null;
    const targetWeekStart = firstDay && mondayOf(firstDay);
    if (source.plan_type === "weekly" && !targetAthletes.length) return res.status(400).json({ error: "Choose at least one athlete for a weekly plan copy." });
    if (source.plan_type === "weekly" && (!targetWeekStart || firstDay < "2000-01-01" || firstDay > "2099-12-31")) {
      return res.status(400).json({ error: "Choose a start date between 2000 and 2099.", code: "start_date" });
    }

    // A genuine copy/assign of a WEEKLY plan needs the same real,
    // active-workspace authorization as a brand-new create (see
    // resolveWeeklyPlanOwnerScope/findAthleteOutsideScope's own comments
    // on POST /plans above) - every target athlete must belong to the
    // CURRENT active workspace, and a coach with no real workspace active
    // gets a controlled 403 rather than a copy silently landing
    // owner_scope='unresolved'. Checked before any transactional work
    // (including the Assign idempotency claim below) so a rejected
    // request never partially claims that slot.
    let weeklyPlanOwnerScope = null;
    if (source.plan_type === "weekly") {
      weeklyPlanOwnerScope = await timing.measure("workspace", () => resolveWeeklyPlanOwnerScope(req, res));
      if (!weeklyPlanOwnerScope) return;
      const outsider = await timing.measure("scope", () => findAthleteOutsideScope(weeklyPlanOwnerScope, targetAthletes));
      if (outsider) return res.status(403).json({ error: `Athlete ${outsider.externalId || outsider.id} is outside your current workspace.` });
    }

    // "Assign to athlete" is business-final and must be safe against
    // retries/double-clicks/genuine parallel requests. app_notifications'
    // dedupe_key alone (keyed on a plan id) cannot stop a duplicate
    // ASSIGNMENT - each retried request would still build its own brand-new
    // plan id before that key ever comes into play. assignmentRequestId is
    // a client-minted UUID reused across retries of the SAME attempt (see
    // frontend/builder-actions.js's copyAssignmentRequestId) - see
    // migrations_v2/202608290900_builder_assignment_requests.sql for the
    // full mechanism: the request that wins the INSERT below owns the real
    // work, every other caller with the same id blocks on that row via
    // `select ... for update` (a plain row lock) until the owner's
    // transaction resolves, then either replays the stored result (same
    // user, same payload_key) or is rejected with 409 (different user or
    // payload - a reused id is never silently treated as "the same thing").
    let assignmentRequestId = null;
    let payloadKey = null;
    if (intent === "assign") {
      assignmentRequestId = text(req.body?.assignmentRequestId);
      if (!UUID_RE.test(assignmentRequestId)) {
        return res.status(400).json({ error: "assignmentRequestId (a UUID) is required for Assign to athlete." });
      }
      payloadKey = JSON.stringify({
        sourcePlanId: source.id,
        athleteIds: targetAthletes.map((athlete) => athlete.id).slice().sort(),
        weekStart: targetWeekStart || null,
      });
    }

    const targets = targetAthletes.length ? targetAthletes : [null];
    const weekStarts = [targetWeekStart];
    if (firstDay && firstDay !== targetWeekStart) weekStarts.push(addDays(targetWeekStart, 7));
    const destinations = weekStarts.flatMap(weekStart => {
      // Cross-athlete edits must never propagate from one week into the next.
      const batchId = targets.length > 1 ? randomUUID() : null;
      return targets.map(target => ({ target, weekStart, batchId }));
    });
    // "Assign" activates every created copy immediately, in the SAME
    // transaction as the copy itself - there is no intermediate draft state
    // an athlete could ever see for an assigned plan. A plain Copy is
    // unaffected: still always 'draft', exactly as before.
    const status = intent === "assign" ? "active" : "draft";
    const createdIds = [];
    const assignedPlans = [];
    // A genuine copy/assign always gets a FRESH ownership snapshot from
    // the CURRENT active workspace - never inherited from the source
    // plan (see this file's own header comment). Reuses the SAME scope
    // already resolved (and validated against every target athlete)
    // above, rather than a second, independent resolveActiveWorkspace
    // read - a workspace switch landing between the two could otherwise
    // validate targets against workspace A but stamp ownership from
    // workspace B. The provenance bridge also snapshots ordinary program
    // copies when their authoring scope is known.
    let planOwner = source.plan_type === "weekly" ? weeklyPlanOwnerScope.ownerContext : null;
    client = await timing.measure("pool", () => pool.connect());
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req, { requireEdit: intent !== "assign" });
    if (intent === "assign") await assertProgramAssignmentHeld(client, writer, { assigns: true, publishes: true });
    if (recordRpeOpening) {
      const expected = weeklyPlanOwnerScope ?? await resolveBuilderRpeWorkspace(client, req);
      const actor = await lockProgramRpeActor(client, req, expected);
      const currentTargets = [];
      for (const target of targets) {
        if (target?.id) currentTargets.push(await isAthleteInWorkspaceScope(expected, target.id, client.query.bind(client)));
      }
      if (actor && currentTargets.every(Boolean)) planOwner = expected.ownerContext;
      else if (expected.type) throw Object.assign(new Error("Your workspace changed. Open the plan again."), { status: 409 });
    }

    // Source must remain stable until the copied grant upsert finishes.
    await lockCopyTargetPlan(client,source.id);
    const currentSource = await getCopySource(writer.sourceActor, source.id, client.query.bind(client));
    if (!currentSource) throw refuseProgramEdit(404, "Program not found.");
    if (!canCopyFromPlan(writer.sourceActor, currentSource)) throw refuseProgramEdit(403, "This template cannot be copied.");
    if (intent === "assign" && (!currentSource.is_template || currentSource.plan_type !== "program")) {
      throw refuseProgramEdit(400, "Only a template can be assigned to an athlete.");
    }
    if (targetAthletes.length && currentSource.plan_type === "program" &&
        await weeklyTemplateFacts(client.query.bind(client), currentSource.id)) {
      throw refuseProgramEdit(400, "A weekly program is assigned from a date into the athletes' weekly plans.");
    }
    if (await findAthleteOutsideScope(writer.scope, targets, client.query.bind(client))) {
      throw refuseProgramEdit(404, "Athlete not found.");
    }
    Object.assign(source, currentSource);
    const sourceDefaults = (await client.query(
      "select track_training_load_default,request_rpe_default from plans.plans where id=$1", [source.id],
    )).rows[0];

    if (intent === "assign") {
      let claimed = false;
      let replay = null;
      // Bounded, not polling: each failed iteration only happens after a
      // `for update` block released by someone else's commit/rollback, so
      // 3 attempts comfortably covers even a rolled-back predecessor
      // freeing the slot back up for a genuine retry.
      for (let attempt = 0; attempt < 3 && !claimed && !replay; attempt += 1) {
        const inserted = await client.query(
          `insert into public.builder_assignment_requests (id, user_id, source_plan_id, payload_key)
           values ($1, $2, $3, $4)
           on conflict (id) do nothing
           returning id`,
          [assignmentRequestId, req.user.id, source.id, payloadKey],
        );
        if (inserted.rows[0]) { claimed = true; break; }
        const locked = await client.query(
          `select user_id, payload_key, status, result from public.builder_assignment_requests where id = $1 for update`,
          [assignmentRequestId],
        );
        const existing = locked.rows[0];
        if (!existing) continue; // the earlier claimant rolled back entirely - the slot is free again, retry the claim
        if (String(existing.user_id) !== String(req.user.id) || existing.payload_key !== payloadKey) {
          await client.query("rollback");
          client.release();
          client = null;
          return res.status(409).json({ error: "This assignment request id was already used with different parameters." });
        }
        // Same user, same payload: the row can only be sitting here
        // 'completed' with a real result - the claim below only ever
        // commits alongside that result (same transaction), so there is no
        // observable "committed but still pending" state to land on.
        replay = existing.result;
      }
      if (replay) {
        // Only an ordinary program template can be assigned here. Weekly
        // plan copies are always drafts and are the only branch that can
        // remove an empty weekly plan when taking its slot.
        await assertProgramEditAssignmentReplay(client, writer, assignmentRequestId, replay, { dated: false });
        const replayedPlan = await getEditablePlan(writer.actor, replay.planId, client.query.bind(client));
        if (!replayedPlan) throw refuseProgramEdit(404, "Assignment not found.");
        await assertProgramEditOwnership(client, writer.scope, replayedPlan);
        await client.query("commit");
        client.release();
        client = null;
        res.status(201);
        return timing.json({
          ...(await timing.measure("response", () => buildDraft(replayedPlan, { ...req, authz: writer.actor.authz }))),
          assignments: replay.assignments,
        });
      }
      if (!claimed) {
        await client.query("rollback");
        client.release();
        client = null;
        return res.status(409).json({ error: "Could not process this assignment request, please retry." });
      }
    }

    let shiftedDays;
    if (source.plan_type === "weekly") {
      if (weekStarts.length > 1) {
        shiftedDays = new Map(weekStarts.map(week => [week, []]));
        for (const day of await readWeeklyCopyDays(client, source.id)) {
          // Use the slot, not the position among populated days. Older weeks
          // may omit rest days or have an unrelated block_index.
          const date = addDays(firstDay, normalizedWeekday(day.day_order) - 1);
          const order = weekdayOf(date);
          shiftedDays.get(mondayOf(date)).push({ ...day, day_order: order, block_order: order });
        }
      }
      const conflicts = [];
      try {
        for (const {target, weekStart} of destinations) {
          const conflict = await timing.measure("slot", () => ensureWeeklySlot(client, req.user.id, target, weekStart,
            plan => {
              if (plan.id === source.id) throw refuseProgramEdit(409, "Choose a different week from the original.");
              return assertProgramEditTargets(client, writer, [plan]);
            }, { preserveDraft: Boolean(shiftedDays) }));
          if (conflict) conflicts.push(shiftedDays ? `Week of ${weekStart}: ${conflict}` : conflict);
        }
      } catch (error) {
        if (!weeklySlotBusy(error)) throw error;
        await client.query("rollback");
        client.release();
        client = null;
        return res.status(409).json(WEEKLY_SLOT_BUSY_ANSWER);
      }
      if (conflicts.length) {
        await client.query("rollback");
        client.release();
        client = null;
        return res.status(409).json({ error: conflicts.join(" "), ...(shiftedDays ? { code: "weekly_copy_conflict" } : {}) });
      }
    }
    for (const {target, weekStart, batchId} of destinations) {
      const isTemplate = source.plan_type === "program" && !target;
      // Assign keeps the template's own name - the athlete is receiving
      // exactly that program, not "a copy of" it. Only a plain Copy still
      // gets the "copy" suffix, unchanged from before.
      const planName = intent === "assign" ? (source.name || "Program") : `${source.name || "Program"} copy`;
      const created = await client.query(
        // Training Activity Integration 2A: track_training_load_default/
        // request_rpe_default are copied from the SOURCE plan verbatim -
        // duplicate/assign copies a plan's own INTENTIONAL settings, same
        // rule this file's own copyDaySessions/copyProgramTree already
        // apply to every session-level content property. Only a
        // genuinely brand-new plan (POST /plans above) starts at the
        // column default (false/false).
        `insert into plans.plans (plan_type, created_by_user_id, athlete_id, name, note, icon_url, color, visibility, is_template, status, source_type, start_date, duration_days, week_start, builder_batch_id, track_training_load_default, request_rpe_default)
         values ($1, $2, $3, $4, $5, $6, $7, 'private', $8, $9, 'builder', $10, $11, $12, $13, $14, $15)
         returning id`,
        [source.plan_type, req.user.id, target?.id || null, planName, source.note, source.icon_url, source.color, isTemplate, status, source.start_date, source.duration_days, weekStart, batchId, Boolean(sourceDefaults.track_training_load_default), Boolean(sourceDefaults.request_rpe_default)],
      );
      createdIds.push(created.rows[0].id);
      await timing.measure("copy", async () => {
        const planId = created.rows[0].id;
        const copies = source.plan_type === "weekly"
          ? await copyWeeklyPlanTree(client, source.id, planId, weekStart, {
            targetIsNew: true, sourceTree: shiftedDays ? { days: shiftedDays.get(weekStart) } : null,
          })
          : await copyProgramTree(client, source.id, planId);
        if (recordRpeOpening && !planOwner) await assertBuilderRpeCopyProvenance(client, source.id, copies);
        if (planOwner) {
          await insertPlanOwnershipSnapshot(client, planId, planOwner);
          if (recordRpeOpening) await recordBuilderRpeOpening(client, { planId, sourcePlanId: source.id, origin: "copy", copies });
        }
      });
      // target is never null here - intent === "assign" already required at
      // least one real athlete target above, so this loop only ever
      // produces real, athlete-owned rows when it's populating this list.
      if (intent === "assign" && target) {
        assignedPlans.push({ id: created.rows[0].id, athlete_id: target.id, name: planName, plan_type: source.plan_type, week_start: targetWeekStart });
      }
    }
    await client.query(
      `insert into library.program_access (plan_id, user_id, access_type, status, related_plan_id)
       values ($1, $2, 'copied', 'accessed', $3)
       on conflict (plan_id, user_id, access_type)
       do update set related_plan_id = excluded.related_plan_id,
                     status = case when library.program_access.status = 'revoked' then 'accessed' else library.program_access.status end,
                     accessed_at = now(),
                     updated_at = now()`,
      [source.id, req.user.id, createdIds[0]],
    );
    await assertExerciseReuseAllowed(client, req.user.id, { planIds: createdIds, guard: req.exerciseReuseGuard });
    const notifiedUserIds = intent === "assign" ? await notifyPlanAssignments(client, assignedPlans, req.user.id) : [];
    // "assignments" lists every plan this call created (not just the first) -
    // required for a multi-athlete duplicate (e.g. the open-Builder "Assign
    // to athlete" flow, frontend/builder-actions.js) to be able to confirm
    // and link to EACH resulting Specific Program, not only the first one.
    // Purely additive: existing callers of this endpoint only ever read the
    // top-level plan/blocks/batch fields (the first created plan's own
    // draft shape, unchanged), so this doesn't affect them.
    const assignments = destinations.map(({target, weekStart}, index) => ({
      athleteId: target?.externalId || null, planId: createdIds[index], ...(shiftedDays ? { weekStart } : {}),
    }));
    if (intent === "assign") {
      // Marked 'completed' in the SAME transaction/commit as the plans and
      // notifications themselves - a rollback anywhere above undoes the
      // claim too, so a genuinely failed attempt leaves no idempotency
      // trace behind and the same requestId can cleanly retry the real work.
      await client.query(
        `update public.builder_assignment_requests set status = 'completed', result = $2::jsonb, updated_at = now() where id = $1`,
        [assignmentRequestId, JSON.stringify({ planId: createdIds[0], assignments })],
      );
      await recordProgramEditAssignmentEvidence(client, writer, assignmentRequestId, [], []);
      if (assignedPlans.length) await recordProgramAssignmentUse(client, writer);
    }
    await recordProgramEditUse(client, intent !== "assign" && writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    emitPlanAssignedRealtime(notifiedUserIds);
    res.status(201);
    timing.json({ ...(await timing.measure("response", async () => buildDraft(await getEditablePlan(req, createdIds[0]), req))), assignments });
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    next(error);
  }
}));

// Assigning a weekly program template from a date to athletes
// (docs/ai/weekly-program-template-plan.md, section 3.1). Template day k
// (0-based, week order) lands on startDate + k, in that date's Monday-anchored
// weekly plan of each athlete: a new weekly plan where the athlete has none, or
// - after the coach's choice - written into the existing one (Replace) or left
// alone (Skip). A session with results or a live event link is never removed
// (task 5, #702): it stays and the template's sessions of that day follow it.
// A copy, never a link: nothing ties the written plans to the template.
export const weeklyAssignTestHooks = { afterPlanLocks: null };
const MAX_ASSIGN_PLACEMENTS = 400;

// A dated assignment writes athletes' plans, never an editable library template.
// The source must still be readable. Only the author can use their own working
// draft from Builder. Library actions always refer to the saved original.
function weeklySourceAllowed(actor, plan, fromLibrary) {
  if (!plan?.is_template || plan.plan_type !== "program") return false;
  if (fromLibrary && (plan.is_edit_draft || plan.status !== "active")) return false;
  const own = plan.created_by_user_id === actor.user.id;
  if (plan.is_edit_draft) return own && !fromLibrary;
  if (own || canAccessAllAthletes(actor)) return true;
  return plan.visibility === "public" && !["draft", "archived"].includes(plan.status)
    && plan.library_scope !== "workspace";
}

function weeklyAssignmentEnabled(actor, plan, fromLibrary) {
  // The saved-library action always respects the owner's switch. Preserve
  // Builder's existing exception for the author and platform staff.
  if (!fromLibrary && !canCopyFromPlan(actor, plan)) return false;
  return plan.can_assign_to_athlete !== false || (!fromLibrary &&
    (plan.created_by_user_id === actor.user.id || canAccessAllAthletes(actor)));
}

async function weeklyAssignmentSource(actor, planId, runQuery = query) {
  // Match the library's coach view for a dual-role account. Keep the real
  // workspace for private templates and the full actor for every write check.
  if (actor.authz?.isAthlete) {
    const workspace = await currentProgramWorkspace(actor, runQuery);
    if (["team", "club", "private_coach", "platform"].includes(workspace?.type)) {
      return getCopySource({ ...actor, workspace, authz: { ...actor.authz, isAthlete: false } }, planId, runQuery);
    }
  }
  return getCopySource(actor, planId, runQuery);
}

router.post("/plans/:planId/assign-weekly", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const context = req.body?.libraryContext;
    const source = context == null ? await getCopySource(req, req.params.planId)
      : await weeklyAssignmentSource(req, req.params.planId);
    if (!weeklySourceAllowed(req, source, context != null)) return res.status(404).json({ error: "Template not found." });
    if (!weeklyAssignmentEnabled(req, source, context != null)) return res.status(403).json({ error: "This program cannot be assigned.", code: "weekly_assign_disabled" });
    if (!(await weeklyTemplateFacts(query, source.id))) return res.status(400).json({ error: "This plan is not a weekly program template.", code: "not_weekly_template" });
    const startDate = isoDate(req.body?.startDate);
    // A sane range, so a template's last day is still a real date (revizor LOW-2).
    if (!startDate || startDate < "2000-01-01" || startDate > "2099-12-31") return res.status(400).json({ error: "Choose the date the program starts.", code: "start_date" });
    const assignmentRequestId = text(req.body?.assignmentRequestId);
    if (!UUID_RE.test(assignmentRequestId)) return res.status(400).json({ error: "assignmentRequestId (a UUID) is required." });
    const rawChoice = text(req.body?.choice);
    if (rawChoice && !["replace", "skip"].includes(rawChoice)) return res.status(400).json({ error: "Choose Replace or Skip.", code: "choice" });
    const choice = rawChoice || null;
    const requested = await findRequestedAthletes(requestedAthleteIds(req.body));
    const { missing, archived } = requested;
    if (missing.length) return res.status(404).json({ error: `Athlete not found: ${missing.join(", ")}` });
    if (archived.length) return res.status(400).json({ error: `Athlete is archived, restore them first: ${archived.join(", ")}` });
    // One athlete named twice (its athlete id and its source id) is one athlete
    // (revizor LOW-1): otherwise two plans for one week, then plans_weekly_unique.
    const athletes = [...new Map(requested.athletes.map((a) => [String(a.id), a])).values()];
    if (!athletes.length) return res.status(400).json({ error: "Choose at least one athlete." });
    // The same active-workspace rule as every weekly plan create / assign.
    const scope = await resolveWeeklyPlanOwnerScope(req, res);
    if (!scope) return;
    // This snapshot can only reject a stale dialog. The server resolves and
    // locks the actual actor and workspace independently of the client.
    if (context != null && (context.actorId !== req.user.id || context.type !== scope.type ||
        context.scopeId !== nativeProgramRpeScope(scope))) {
      return res.status(409).json({ error: "Your workspace changed. Reload the library.", code: "weekly_assign_context" });
    }
    const outsider = await findAthleteOutsideScope(scope, athletes);
    if (outsider) return res.status(403).json({ error: `Athlete ${outsider.externalId || outsider.id} is outside your current workspace.` });
    const payloadKey = JSON.stringify({ kind: "weekly-template", sourcePlanId: source.id, athleteIds: athletes.map((a) => a.id).sort(), startDate, choice });

    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req, { requireEdit: false });
    if (recordRpeOpening) {
      const actor = await lockProgramRpeActor(client, req, scope);
      const targetsAllowed = [];
      for (const athlete of athletes) {
        targetsAllowed.push(await isAthleteInWorkspaceScope(scope, athlete.id, client.query.bind(client)));
      }
      if (!actor || !targetsAllowed.every(Boolean)) {
        await client.query("rollback");
        client.release();
        client = null;
        return res.status(409).json({ error: "Your workspace changed. Open the plan again." });
      }
    }
    await lockCopyTargetPlan(client, source.id);
    if (scope.type !== writer.scope.type || nativeProgramRpeScope(scope) !== nativeProgramRpeScope(writer.scope)) {
      throw refuseProgramEdit(409, "Your workspace changed. Open the plan again.");
    }
    const runQuery = client.query.bind(client);
    // Keep the original source ACL for Builder. Library uses the scoped
    // coach view. All destination checks continue to use writer.actor.
    const reader = context == null ? writer.sourceActor : writer.actor;
    const liveSource = context == null ? await getCopySource(reader, source.id, runQuery)
      : await weeklyAssignmentSource(reader, source.id, runQuery);
    if (!weeklySourceAllowed(reader, liveSource, context != null) ||
        !(await weeklyTemplateFacts(runQuery, source.id))) {
      throw refuseProgramEdit(404, "Template not found.");
    }
    if (!weeklyAssignmentEnabled(reader, liveSource, context != null)) {
      throw refuseProgramEdit();
    }
    if (await findAthleteOutsideScope(writer.scope, athletes, runQuery)) throw refuseProgramEdit(404, "Athlete not found.");
    Object.assign(source, liveSource);
    const sourceDefaults = (await client.query(
      "select track_training_load_default,request_rpe_default from plans.plans where id=$1", [source.id],
    )).rows[0];
    await assertProgramAssignmentHeld(client, writer, { assigns: true });
    const claim = await claimAssignmentRequest(client, { id: assignmentRequestId, userId: req.user.id, sourcePlanId: source.id, payloadKey });
    if (claim.conflict || claim.failed) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(409).json(claim.conflict
        ? { error: "This assignment request id was already used with different parameters." }
        : { error: "Could not process this assignment request, please retry." });
    }
    if (claim.replay) {
      if (claim.replay.created?.length) await assertProgramAssignmentHeld(client, writer, { publishes: true });
      await assertProgramEditAssignmentReplay(client, writer, assignmentRequestId, claim.replay, { dated: true });
      await client.query("commit");
      client.release();
      client = null;
      return res.status(201).json(claim.replay);
    }
    const templateDays = (await client.query(
      "select id, block_index, day_note from plans.plan_days where plan_id = $1 order by block_index",
      [source.id],
    )).rows;
    const placed = placeTemplateDays(templateDays, startDate);
    const weeks = [...new Set(placed.map((p) => p.weekStart))].sort();
    // One request writes at most MAX_ASSIGN_PLACEMENTS athlete-weeks (one
    // transaction holds every plan lock it takes; db review).
    if (athletes.length * weeks.length > MAX_ASSIGN_PLACEMENTS) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(400).json({ error: "Too many athletes and weeks at once.", code: "assign_too_large", maxPlacements: MAX_ASSIGN_PLACEMENTS });
    }
    // Two assigns to one athlete wait for each other (the week slot is
    // otherwise only read): one transaction-scoped advisory lock per athlete,
    // ascending, before any plan row (per athlete, not per week, so the lock
    // count stays small).
    const slotKeys = athletes.map((a) => `weekly-slot:${a.id}`).sort();
    for (const key of slotKeys) await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
    const athleteIds = athletes.map((a) => a.id);
    const found = (await client.query(
      `select id from plans.plans
       where plan_type = 'weekly' and athlete_id = any($1::uuid[]) and week_start = any($2::date[])
         and coalesce(is_active, true) and not coalesce(is_edit_draft, false)
       order by id`,
      [athleteIds, weeks],
    )).rows.map((r) => r.id);
    // Every existing weekly plan of those athletes in those weeks FOR UPDATE,
    // ascending id - the one multi-plan order (lockBatchPlansForUpdate) -
    // and only then any session row.
    const lockedPlans = found.length ? (await client.query(
      `select id, athlete_id, week_start::text as week_start, created_by_user_id, source_type, status
       from plans.plans where id = any($1::uuid[]) order by id for update`,
      [found],
    )).rows : [];
    if (weeklyAssignTestHooks.afterPlanLocks) await weeklyAssignTestHooks.afterPlanLocks({ client });
    // Membership can make a different workspace's plan readable. Never offer
    // to replace that plan or reuse its slot, even if it is an empty draft.
    // The actual write still rechecks and locks ownership below.
    const ownersByPlan = new Map(found.length ? (await client.query(
      "select * from training_load.plan_workspace_ownership where plan_id=any($1::uuid[])", [found],
    )).rows.map(o => [String(o.plan_id), o]) : []);
    const names = new Map((await client.query(
      `select id, coalesce(display_name, full_name, concat_ws(' ', first_name, last_name), athlete_id) as name from public.athletes where id = any($1::uuid[])`,
      [athleteIds],
    )).rows.map((r) => [String(r.id), r.name]));

    // Classify every (athlete, week).
    const entries = [];
    for (const athlete of [...athletes].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))) {
      for (const weekStart of weeks) {
        const days = placed.filter((p) => p.weekStart === weekStart);
        const entry = { athleteUuid: String(athlete.id), athleteId: athlete.externalId, weekStart, days: days.map((d) => d.date), placed: days, kind: "new", kept: [] };
        let live = lockedPlans.filter((p) => String(p.athlete_id) === String(athlete.id) && p.week_start.slice(0, 10) === weekStart);
        if (live.some(p => !canManagePlanTrainingLoadInScope(writer.scope, ownersByPlan.get(String(p.id))))) {
          entries.push({ ...entry, kind: "existing", cannot: "not_editable" });
          continue;
        }
        // Only this coach's own builder DRAFT with no session and no day note
        // counts as free (it is replaced by the new plan) - the same rule as
        // ensureWeeklySlot's weeklySlotPlanIsFree: a published week, or one
        // with a session without exercises (which can carry results), is
        // never removed here - it is asked about like any other week.
        const remaining = [];
        for (const plan of live) {
          if (plan.source_type === "builder" && plan.status === "draft" && String(plan.created_by_user_id) === String(req.user.id)
            && !(await client.query(
              `select 1 from plans.plan_days pd
               where pd.plan_id = $1
                 and (nullif(trim(coalesce(pd.day_note, '')), '') is not null
                      or exists (select 1 from plans.plan_sessions ps where ps.plan_day_id = pd.id))
               limit 1`,
              [plan.id],
            )).rowCount) {
            entry.emptyPlanIds = [...(entry.emptyPlanIds || []), plan.id];
            continue;
          }
          remaining.push(plan);
        }
        live = remaining;
        if (live.length > 1) { Object.assign(entry, { kind: "existing", cannot: "several_plans" }); entries.push(entry); continue; }
        if (live.length === 1) {
          const plan = live[0];
          entry.kind = "existing";
          entry.planId = String(plan.id);
          entry.planStatus = plan.status;
          // The owner's decision (2026-11-22): Replace may write a week another
          // coach made; the question marks it as not the caller's.
          entry.madeByOther = String(plan.created_by_user_id) !== String(req.user.id);
          if (!(await getEditablePlan(writer.actor, plan.id, runQuery))) { entry.cannot = "not_editable"; entries.push(entry); continue; }
          const openDraft = (await client.query("select 1 from plans.plans where edit_source_plan_id = $1 and is_edit_draft = true limit 1", [plan.id])).rowCount > 0;
          if (openDraft) { entry.cannot = "being_edited"; entries.push(entry); continue; }
          const targetDays = (await client.query("select id, date::text as date from plans.plan_days where plan_id = $1 and date = any($2::date[])", [plan.id, entry.days])).rows;
          entry.targetDays = new Map(targetDays.map((d) => [d.date.slice(0, 10), d.id]));
          // Some older imported plans lack a day row. Never replace a subset
          // and silently lose the sessions for a missing date.
          if (entry.days.some(date => !entry.targetDays.has(date))) {
            entry.cannot = "not_editable";
            entries.push(entry);
            continue;
          }
          const touched = new Set(targetDays.map((d) => String(d.id)));
          const touchedSessions = (await client.query(
            "select ps.id, pd.date::text as date from plans.plan_sessions ps join plans.plan_days pd on pd.id = ps.plan_day_id where pd.id = any($1::uuid[]) order by ps.id",
            [[...touched]],
          )).rows;
          entry.contentDays = [...new Set(touchedSessions.map((r) => r.date.slice(0, 10)))].sort();
          // Every session a Replace would remove is in the choice token, so a
          // session added (or removed) after the question asks again (code review).
          entry.sessionIds = touchedSessions.map((r) => String(r.id));
          // Only for a draft plan nothing is guarded; a published plan's
          // sessions on the touched days: results and live links, rows FOR
          // UPDATE ascending, after every plan lock.
          entry.kept = plan.status === "draft" ? [] : await blockedSessionIdsOf(client, plan.id, (s) => touched.has(String(s.plan_day_id)), "removed");
        }
        entries.push(entry);
      }
    }
    const existing = entries.filter((e) => e.kind === "existing");
    const choiceToken = assignChoiceToken(entries);
    if (existing.length && (!choice || req.body?.choiceToken !== choiceToken)) {
      await client.query("rollback");
      client.release();
      client = null;
      const byAthlete = new Map();
      for (const entry of existing) {
        if (!byAthlete.has(entry.athleteUuid)) byAthlete.set(entry.athleteUuid, { athleteId: entry.athleteId, name: names.get(entry.athleteUuid) || "", weeks: [] });
        byAthlete.get(entry.athleteUuid).weeks.push(entry.cannot
          ? { weekStart: entry.weekStart, days: entry.days, cannot: entry.cannot }
          : { weekStart: entry.weekStart, days: entry.days, contentDays: entry.contentDays, draft: entry.planStatus === "draft", madeByOther: Boolean(entry.madeByOther),
            kept: entry.kept.map((k) => ({ name: k.name, day: k.day, amPm: k.amPm, bta: k.bta, reasons: k.reasons })) });
      }
      return res.status(409).json({
        error: "Some athletes already have plans in these weeks.",
        code: "weekly_assign_conflicts",
        choiceToken,
        newWeeks: entries.length - existing.length,
        athletes: [...byAthlete.values()],
      });
    }

    const editedPlanIds = entries.filter(entry => entry.kind === "existing" && !entry.cannot && choice === "replace").map(entry => entry.planId);
    const removedPlanIds = entries.filter(entry => entry.kind === "new").flatMap(entry => entry.emptyPlanIds || []);
    if (entries.some(entry => entry.kind === "new")) await assertProgramAssignmentHeld(client, writer, { publishes: true });
    const editIds = [...editedPlanIds, ...removedPlanIds];
    if (editIds.length) await assertProgramEditTargets(client, writer, editIds.map(id => ({ id })));
    const lockedSources = recordRpeOpening ? new Set((await client.query(
      `select s.id from plans.plan_sessions s join plans.plan_days d on d.id=s.plan_day_id
       where d.plan_id=$1 order by s.id for share of s`, [source.id],
    )).rows.map(row => row.id)) : null;
    // Write.
    if (recordRpeOpening && entries.some(entry => entry.kind === "new")) await assertBuilderRpeCopyProvenance(client, source.id);
    const created = [];
    const replaced = [];
    const skipped = [];
    const notify = [];
    const addedTrainingRecipients = [];
    const writtenDayIds = [];
    const newPlanIds = [];
    const batchByWeek = new Map();
    for (const weekStart of weeks) {
      if (entries.filter((e) => e.kind === "new" && e.weekStart === weekStart).length > 1) batchByWeek.set(weekStart, randomUUID());
    }
    for (const entry of entries) {
      if (entry.kind === "existing" && (entry.cannot || choice === "skip")) {
        skipped.push({ athleteId: entry.athleteId, weekStart: entry.weekStart, reason: entry.cannot || "has_plan" });
        continue;
      }
      if (entry.kind === "new") {
        for (const emptyId of entry.emptyPlanIds || []) await deletePlanTreeWithClient(client, emptyId);
        const row = (await client.query(
          `insert into plans.plans (plan_type, created_by_user_id, athlete_id, name, note, icon_url, color, visibility, is_template, status, source_type, week_start, builder_batch_id, track_training_load_default, request_rpe_default)
           values ('weekly', $1, $2, $3, $4, $5, $6, 'private', false, 'active', 'builder', $7, $8, $9, $10)
           returning id, athlete_id, name, plan_type, week_start::text as week_start`,
          [req.user.id, entry.athleteUuid, source.name || "Weekly program", source.note, source.icon_url, source.color, entry.weekStart,
            batchByWeek.get(entry.weekStart) || null, Boolean(sourceDefaults.track_training_load_default), Boolean(sourceDefaults.request_rpe_default)],
        )).rows[0];
        await createWeeklyDays(client, row.id, entry.weekStart);
        await insertPlanOwnershipSnapshot(client, row.id, scope.ownerContext);
        const targetDays = (await client.query("select id, date::text as date from plans.plan_days where plan_id = $1", [row.id])).rows;
        entry.targetDays = new Map(targetDays.map((d) => [d.date.slice(0, 10), d.id]));
        const copies = await writeTemplateDays(client, entry, new Map());
        if (recordRpeOpening) await recordBuilderRpeOpening(client, { planId: row.id, sourcePlanId: source.id, origin: "copy", copies, lockedSources });
        newPlanIds.push(row.id);
        created.push({ athleteId: entry.athleteId, weekStart: entry.weekStart, planId: row.id });
        notify.push(row);
        continue;
      }
      // Replace: on each touched day every session goes except the kept ones.
      const keptIds = new Set(entry.kept.map((k) => k.sessionId));
      const keptOrder = new Map();
      const touchedIds = [...entry.targetDays.values()];
      const sessions = (await client.query(
        "select id, plan_day_id, session_order from plans.plan_sessions where plan_day_id = any($1::uuid[]) order by id",
        [touchedIds],
      )).rows;
      for (const session of sessions) {
        if (keptIds.has(String(session.id))) {
          // A day with a kept session renumbers what is copied after it,
          // whatever the kept order is (0 from a paste into an empty day, NULL
          // from an import): the offset is the highest kept order, at least 0
          // (Nezavisni revizor (3), HIGH-1).
          const day = String(session.plan_day_id);
          keptOrder.set(day, Math.max(keptOrder.get(day) ?? 0, Number(session.session_order) || 0));
          continue;
        }
        await client.query("delete from plans.plan_items where plan_session_id = $1", [session.id]);
        await client.query("delete from plans.plan_nodes where plan_session_id = $1", [session.id]);
        await client.query("delete from plans.plan_sessions where id = $1", [session.id]);
      }
      const copies = await writeTemplateDays(client, entry, keptOrder);
      if (recordRpeOpening) await recordBuilderRpeCopyIfTracked(client, { planId: entry.planId, sourcePlanId: source.id, copies, lockedSources });
      writtenDayIds.push(...touchedIds);
      const row = (await client.query(
        "update plans.plans set updated_at = clock_timestamp() where id = $1 returning id, athlete_id, name, plan_type, week_start::text as week_start, status",
        [entry.planId],
      )).rows[0];
      replaced.push({ athleteId: entry.athleteId, weekStart: entry.weekStart, planId: entry.planId, kept: entry.kept.length });
      if (row.status === "active") {
        if (copies.size > sessions.filter((session) => !keptIds.has(String(session.id))).length) {
          const recipient = await notifyPublishedPlanAddition(client, row.id, "weekly_plan_training_added", req.user.id, assignmentRequestId);
          if (recipient) addedTrainingRecipients.push(recipient);
        } else {
          notify.push(row);
        }
      }
    }
    await assertExerciseReuseAllowed(client, req.user.id, { planIds: newPlanIds, dayIds: writtenDayIds, guard: req.exerciseReuseGuard });
    const notifiedUserIds = await notifyPlanAssignments(client, notify, req.user.id);
    const result = { created, replaced, skipped, kept: replaced.reduce((n, r) => n + r.kept, 0) };
    await client.query(
      "update public.builder_assignment_requests set status = 'completed', result = $2::jsonb, updated_at = now() where id = $1",
      [assignmentRequestId, JSON.stringify(result)],
    );
    await recordProgramEditAssignmentEvidence(client, writer, assignmentRequestId, editedPlanIds, removedPlanIds);
    await recordProgramEditUse(client, editIds.length > 0 && writer.checked);
    if (created.length || replaced.length) await recordProgramAssignmentUse(client, writer);
    await client.query("commit");
    client.release();
    client = null;
    emitPlanAssignedRealtime(new Set([...notifiedUserIds, ...addedTrainingRecipients]));
    return res.status(201).json(result);
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    if ((error?.code === "23505" && error?.constraint === "plans_weekly_unique") || error?.code === "40P01" || error?.code === "55P03") {
      return res.status(409).json({ error: "The plans are busy. Nothing was saved. Try again.", code: "try_again" });
    }
    // Never a database's own sentence from this route (it can name a
    // constraint or a row): logged, and answered with the route's own words.
    // Everything was rolled back.
    if (typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)) {
      console.error(error);
      return res.status(500).json({ error: "The program could not be assigned. Nothing was saved.", code: "assign_failed" });
    }
    next(error);
  }

  // The template's days of one (athlete, week) into its target days: the day
  // note when the template day has one, then the sessions after `keptOrder`.
  async function writeTemplateDays(client, entry, keptOrder) {
    const pairs = [];
    for (const day of entry.placed) {
      const targetDayId = entry.targetDays.get(day.date);
      if (!targetDayId) continue;
      if (day.dayNote) await client.query("update plans.plan_days set day_note = $2, updated_at = now() where id = $1", [targetDayId, day.dayNote]);
      const afterKept = keptOrder.has(String(targetDayId));
      pairs.push({ sourceDayId: day.sourceDayId, targetDayId, afterKept, orderOffset: afterKept ? keptOrder.get(String(targetDayId)) : 0 });
    }
    return copyTemplateDaySessions(client, pairs, copyLegacySession);
  }
}));

// The idempotency claim of builder_assignment_requests (the mechanism of
// POST /plans/:id/duplicate's assign, migration 202608290900): the request that
// inserts the row owns the work; another with the same id waits on the row and
// replays its stored result (same user and payload) or is refused.
async function recordProgramEditAssignmentEvidence(client, writer, requestId, editedPlanIds, removedPlanIds) {
  await client.query(
    `insert into plans.program_edit_v109_assignment_evidence(request_id,edited_plan_ids,removed_plan_ids,scope_type,scope_id)
     values($1,$2,$3,$4,$5)`,
    [requestId, editedPlanIds, removedPlanIds, writer.scope.type, nativeProgramRpeScope(writer.scope)],
  );
}

async function assertProgramEditAssignmentReplay(client, writer, requestId, result, { dated }) {
  const { rows: [proof] } = await client.query(
    "select edited_plan_ids,removed_plan_ids,scope_type,scope_id from plans.program_edit_v109_assignment_evidence where request_id=$1",
    [requestId],
  );
  const created = (result.created ?? []).map(entry => ({ id: entry.planId }));
  const replaced = (result.replaced ?? []).map(entry => ({ id: entry.planId }));
  if (proof) {
    if (proof.scope_type !== writer.scope.type || proof.scope_id !== nativeProgramRpeScope(writer.scope)) {
      throw refuseProgramEdit(404, "Assignment not found.");
    }
    if (proof.edited_plan_ids.length || proof.removed_plan_ids.length) assertProgramEditHeld(writer);
  } else if (dated && (created.length || replaced.length)) {
    // Older receipts cannot prove whether creating a plan removed an empty
    // draft. The caller must still hold Edit for those ambiguous results.
    assertProgramEditHeld(writer);
  }
  // In either format, reuse requires current access to every plan the
  // receipt would disclose, even when no content edit was performed.
  await assertProgramEditPlanAccess(client, writer, [...created, ...replaced]);
}

async function claimAssignmentRequest(client, { id, userId, sourcePlanId, payloadKey }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const inserted = await client.query(
      `insert into public.builder_assignment_requests (id, user_id, source_plan_id, payload_key)
       values ($1, $2, $3, $4) on conflict (id) do nothing returning id`,
      [id, userId, sourcePlanId, payloadKey],
    );
    if (inserted.rows[0]) return { claimed: true };
    const existing = (await client.query(
      "select user_id, payload_key, result from public.builder_assignment_requests where id = $1 for update",
      [id],
    )).rows[0];
    if (!existing) continue;
    if (String(existing.user_id) !== String(userId) || existing.payload_key !== payloadKey) return { conflict: true };
    return { replay: existing.result };
  }
  return { failed: true };
}

// Save as template from chosen weekly plans (docs/ai/weekly-program-template-
// plan.md, section 3.2): any weeks the coach may open, in date order, each one
// template week (Monday = Day 1). Content only - sessions and their trees with
// fresh logical ids, day notes; never results, RPE, event links or ids.
export const weeklySaveTestHooks = { afterRights: null };

router.post("/weekly-templates", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const name = text(req.body?.name);
    if (!name) return res.status(400).json({ error: "Template name is required." });
    const planIds = [...new Set((Array.isArray(req.body?.planIds) ? req.body.planIds : []).map(text).filter(Boolean))];
    if (!planIds.length || planIds.length > MAX_TEMPLATE_WEEKS) return res.status(400).json({ error: `Choose 1 to ${MAX_TEMPLATE_WEEKS} weeks.`, code: "weeks" });
    if (!planIds.every((id) => UUID_RE.test(id))) return res.status(404).json({ error: "Weekly plan not found." });
    const sources = [];
    for (const id of planIds) {
      const plan = await getEditablePlan(req, id);
      if (!plan || plan.plan_type !== "weekly" || plan.is_edit_draft) return res.status(404).json({ error: "Weekly plan not found." });
      sources.push(plan);
    }
    sources.sort((a, b) => String(a.week_start).localeCompare(String(b.week_start)) || (String(a.id) < String(b.id) ? -1 : 1));
    if (weeklySaveTestHooks.afterRights) await weeklySaveTestHooks.afterRights({ planIds: sources.map((p) => p.id) });
    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    const owner = recordRpeOpening ? writer.scope.ownerContext : null;
    // The chosen plans stay as they are while they are copied: FOR SHARE,
    // ascending id (a Save takes them FOR UPDATE in the same order).
    const stillThere = await client.query(
      `select id from plans.plans
       where id = any($1::uuid[]) and plan_type = 'weekly' and coalesce(is_active, true) and not coalesce(is_edit_draft, false)
       order by id for share`,
      [sources.map((p) => p.id)],
    );
    // A week removed between the rights check and the lock: nothing is saved.
    if (stillThere.rowCount !== sources.length) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(404).json({ error: "Weekly plan not found." });
    }
    for (const source of sources) {
      if (!await getEditablePlan(writer.sourceActor, source.id, client.query.bind(client))) {
        throw refuseProgramEdit(404, "Weekly plan not found.");
      }
    }
    const created = (await client.query(
      `insert into plans.plans (plan_type, created_by_user_id, athlete_id, name, visibility, is_template, status, source_type)
       values ('program', $1, null, $2, 'private', true, 'draft', 'builder') returning id`,
      [req.user.id, name],
    )).rows[0];
    await insertTemplateWeeks(client, created.id, 1, sources.length);
    const templateDays = new Map((await client.query("select id, block_index from plans.plan_days where plan_id = $1", [created.id])).rows
      .map((d) => [Number(d.block_index), d.id]));
    const pairs = [];
    for (const [position, plan] of sources.entries()) {
      const days = (await client.query("select id, day_order, day_note from plans.plan_days where plan_id = $1 order by day_order, id", [plan.id])).rows;
      for (const day of days) {
        const targetDayId = templateDays.get(blockIndexOf(position + 1, normalizedWeekday(day.day_order)));
        if (day.day_note) await client.query("update plans.plan_days set day_note = $2 where id = $1", [targetDayId, day.day_note]);
        pairs.push({ sourceDayId: day.id, targetDayId, orderOffset: 0 });
      }
    }
    const copies = await copyTemplateDaySessions(client, pairs, copyLegacySession);
    if (owner) {
      await insertPlanOwnershipSnapshot(client, created.id, owner);
      await recordBuilderRpeOpening(client, { planId: created.id });
      await recordBuilderRpeCopyIfTracked(client, { planId: created.id, sourcePlanIds: sources.map(plan => plan.id), copies });
    }
    await assertExerciseReuseAllowed(client, req.user.id, { planIds: [created.id], guard: req.exerciseReuseGuard });
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    // Committed: a failed read never reads as "not saved" (db review).
    try {
      return res.status(201).json(await buildDraft(await getEditablePlan(req, created.id), req));
    } catch {
      return res.status(201).json({ planId: created.id, reload: true });
    }
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    if (error?.code === "40P01" || error?.code === "55P03") return res.status(409).json({ error: "The plans are busy. Nothing was saved. Try again.", code: "try_again" });
    next(error);
  }
}));

router.post("/plans/:planId/edit", withBatchReuseGuard(async (req, res, next) => {
  let client;
  const timing = createBuilderTiming(res);
  try {
    const plan = await timing.measure("access", () => getEditablePlan(req, req.params.planId));
    if (!plan) return res.status(404).json({ error: "Program not found or not editable." });
    if (plan.is_edit_draft) return timing.json(await timing.measure("response", () => buildDraft(plan, req)));
    if (plan.status === "draft" && plan.source_type === "builder" && !plan.edit_source_plan_id) {
      return timing.json(await timing.measure("response", () => buildDraft(plan, req)));
    }

    const existingDraft = await timing.measure("lookup", () => query(
      `select id
       from plans.plans
       where edit_source_plan_id = $1
         and is_edit_draft = true
         and created_by_user_id = $2
       order by updated_at desc
       limit 1`,
      [plan.id, req.user.id],
    ));
    if (existingDraft.rows[0]) {
      return timing.json(await timing.measure("response", async () => buildDraft(await getEditablePlan(req, existingDraft.rows[0].id), req)));
    }

    client = await timing.measure("pool", () => pool.connect());
    await client.query("begin");
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    // docs/ai/builder-batch-edit-plan.md 10.2.3: the live plan's row FOR SHARE
    // before it is copied, so a Save of its batch that holds it FOR UPDATE
    // finishes first and the copy sees what that Save wrote. One row, the only
    // lock this transaction takes before its copy.
    const lockedSource = await client.query(
      `select name, note, icon_url, color, visibility, is_template, start_date, duration_days, week_start,
              track_training_load_default, request_rpe_default
       from plans.plans where id = $1 and coalesce(is_active, true) for share`,
      [plan.id],
    );
    if (!lockedSource.rows[0]) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(404).json({ error: "Program not found or not editable." });
    }
    const currentSource = await getEditablePlan(writer.actor, plan.id, client.query.bind(client));
    if (!currentSource) throw refuseProgramEdit(404, "Program not found or not editable.");
    await assertProgramEditOwnership(client, writer.scope, currentSource);
    // The values the copy writes are the ones read under the lock.
    Object.assign(plan, lockedSource.rows[0]);
    const created = await client.query(
      // Training Activity Integration 2A: track_training_load_default/
      // request_rpe_default are copied VERBATIM from the source plan -
      // this is the SAME real plan mid-edit, not a new one (see this
      // route's own existing comment on training_load.
      // plan_workspace_ownership just below, which follows the identical
      // rule).
      `insert into plans.plans (
        plan_type, created_by_user_id, athlete_id, name, note, icon_url, color, visibility,
        is_template, status, source_type, start_date, duration_days, week_start,
        is_active, is_edit_draft, edit_source_plan_id, builder_batch_id,
        track_training_load_default, request_rpe_default
      )
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft', 'builder_edit_draft', $10, $11, $12, false, true, $13, $14, $15, $16)
       returning id`,
      [
        plan.plan_type, req.user.id, plan.athlete_uuid || null, plan.name, plan.note, plan.icon_url, plan.color,
        plan.visibility || "private", plan.is_template, plan.start_date, plan.duration_days, plan.week_start, plan.id, plan.builder_batch_id || null,
        Boolean(plan.track_training_load_default), Boolean(plan.request_rpe_default),
      ],
    );
    // preserveLogicalId: true - this is the FIRST leg of the live <-> edit-
    // draft round trip (the second leg is applyEditDraft's own call below).
    // A session copied here still represents the SAME real training
    // session the coach is about to edit, not a new one - see
    // copyDaySessions' own comment on why that distinction matters for
    // training_load.session_feedback's stable identity.
    await timing.measure("copy", async () => {
      const draftId = created.rows[0].id;
      const copies = plan.plan_type === "weekly"
        ? await copyWeeklyPlanTree(client, plan.id, draftId, plan.week_start, { preserveLogicalId: true, targetIsNew: true })
        : await copyProgramTree(client, plan.id, draftId, { trackEditDays: true });
      // An older source without an owner snapshot keeps that gap explicit.
      if (plan.plan_type === "weekly" || recordRpeOpening) await copyPlanOwnershipSnapshot(client, plan.id, draftId);
      if (recordRpeOpening) await recordBuilderRpeOpening(client, { planId: draftId, sourcePlanId: plan.id, copies });
    });
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    timing.json(await timing.measure("response", async () => buildDraft(await getEditablePlan(req, created.rows[0].id), req)));
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    next(error);
  }
}));

router.delete("/plans/:planId", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const plan = await requirePlan(req, req.params.planId, res);
    if (!plan) return;
    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const writer = await lockProgramEditActor(client, req);
    const lockedRow = await lockProgramEditTarget(client, writer, plan.id, { deleting: true });
    // Task 5 (docs/ai/builder-batch-edit-plan.md 12.6a): a published plan (of
    // any kind) whose session has results or a live event link made for it is
    // not deleted (rights first: requirePlan's 404 comes before this 409). A
    // draft, and a published plan with no such session, delete as before.
    if (lockedRow && lockedRow.status !== "draft") {
      const blocked = await blockedPlanSessions(client, await loadWeeklyTree(client, plan.id));
      if (blocked.length) {
        await client.query("rollback");
        return res.status(409).json({ error: "This plan has sessions that can't be removed.", code: "plan_sessions_locked", sessions: blocked });
      }
    }
    if (plan.builder_batch_id) {
      const pending = await client.query(
        "select 1 from plans.builder_pending_batch_exercises where plan_id=$1", [plan.id],
      );
      if (pending.rowCount) {
        await client.query("rollback");
        return res.status(409).json({
          error: "This draft has group changes waiting to sync. Resolve them before discarding it.",
          code: "builder_batch_exercise_conflict",
        });
      }
    }
    await deleteBuilderPlanContent(client, plan.id);
    await client.query("delete from plans.plans where id = $1", [plan.id]);
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    res.json({ deleted: true, planId: plan.id });
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} }
    next(error);
  } finally { client?.release(); }
}));

router.post("/plans/:planId/blocks", withBatchReuseGuard(async (req, res, next) => {
  try {
    const plan = await requirePlan(req, req.params.planId, res);
    if (!plan) return;
    let rejection;
    await withProgramPlanEdit(req, plan.id, async (client, current) => {
      const runQuery = client.query.bind(client);
      if (current.plan_type === "weekly") {
        rejection = { error: "Weekly plans already contain seven calendar days." };
        return false;
      }
      if (await weeklyTemplateFacts(runQuery, current.id)) {
        rejection = { error: "A weekly program template changes by whole weeks.", code: "weekly_template_weeks_only" };
        return false;
      }
      const order = await nextOrder("plans.plan_days", "plan_id", current.id, "block_order", runQuery);
      await client.query(
        `insert into plans.plan_days (plan_id, block_index, block_order, block_name, block_type, day_note)
         values ($1, $2, $3, $4, $5, $6)`,
        [current.id, order, order, text(req.body?.name) || `Block ${order}`, text(req.body?.type) || "session", nullableText(req.body?.note)],
      );
    });
    if (rejection) return res.status(400).json(rejection);
    return await respondWithDraft(req, res, req.user, plan, { status: 201 });
  } catch (error) { next(error); }
}));

async function lockProgramEditTarget(client, writer, planId, { deleting = false } = {}) {
  if (deleting) {
    const locked = await client.query("select id from plans.plans where id=$1 for update", [planId]);
    if (!locked.rowCount) throw refuseProgramEdit(404, "Draft program not found");
  } else {
    await lockCopyTargetPlan(client, planId);
  }
  return requireLockedProgramEditTarget(client, writer, planId);
}

async function requireLockedProgramEditTarget(client, writer, planId) {
  assertProgramEditHeld(writer);
  const current = await getEditablePlan(writer.actor, planId, client.query.bind(client));
  if (!current) throw refuseProgramEdit(404, "Draft program not found");
  await assertProgramEditOwnership(client, writer.scope, current);
  return current;
}

async function assertProgramEditTargets(client, writer, plans) {
  assertProgramEditHeld(writer);
  return assertProgramEditPlanAccess(client, writer, plans);
}

async function assertProgramEditPlanAccess(client, writer, plans) {
  const runQuery = client.query.bind(client);
  for (const planId of [...new Set(plans.map(plan => plan.id))].sort()) {
    const current = await getEditablePlan(writer.actor, planId, runQuery);
    if (!current) throw refuseProgramEdit(404, "Draft program not found");
    await assertProgramEditOwnership(client, writer.scope, current);
  }
}

async function withProgramPlanEdit(req, planId, write) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const writer = await lockProgramEditActor(client, req);
    const current = await lockProgramEditTarget(client, writer, planId);
    const result = await write(client, current, writer.actor);
    await recordProgramEditUse(client, result !== false && writer.checked);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function canReadBuilderDraftCover(req, planId) {
  if (!req.authz?.capabilities?.coachWorkspace) return false;
  const client = await pool.connect();
  try {
    await client.query("begin");
    const writer = await lockProgramEditActor(client, req);
    const plan = await lockProgramEditTarget(client, writer, planId);
    return plan.plan_type === "program" && isEditableDraftPlan(plan);
  } catch (error) {
    if ([403, 404].includes(error.status)) return false;
    throw error;
  } finally {
    await client.query("rollback").catch(() => {});
    client.release();
  }
}

async function withProgramChildEdit(req, child, readChild, write) {
  return withProgramPlanEdit(req, child.plan.id, async (client, current, actor) => {
    const refreshed = await readChild(actor, child.id, client.query.bind(client));
    if (!refreshed || refreshed.plan.id !== current.id) throw refuseProgramEdit(404, "Program content not found");
    return write(client, refreshed);
  });
}

// Weekly program templates (docs/ai/weekly-program-template-plan.md): the
// template changes by whole weeks. One transaction each: the exercise-reuse
// lock, then the plan row FOR NO KEY UPDATE (the copy routes' order), the
// facts read under it.
async function changeWeeklyTemplate(req, res, next, change) {
  let client;
  try {
    const plan = await requirePlan(req, req.params.planId, res);
    if (!plan) return;
    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeCopy = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    await lockProgramEditTarget(client, writer, plan.id);
    const facts = await weeklyTemplateFacts(client.query.bind(client), plan.id);
    const outcome = facts
      ? await change(client, plan, facts, recordRpeCopy)
      : { status: 400, body: { error: "This plan is not a weekly program template.", code: "not_weekly_template" } };
    if (outcome?.body) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(outcome.status).json(outcome.body);
    }
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    // Committed: a failed read of the new draft never reads as "not saved"
    // (a retry would add the week twice); the screen reloads it (db review).
    try {
      return await respondWithDraft(req, res, req.user, plan, { status: outcome?.status || 200 });
    } catch {
      return res.status(outcome?.status || 200).json({ planId: plan.id, reload: true });
    }
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    if (error?.code === "40P01" || error?.code === "55P03") return res.status(409).json({ error: "The plan is busy. Nothing was saved. Try again.", code: "try_again" });
    next(error);
  }
}

function weekNumber(value, facts) {
  const week = Number.parseInt(value, 10);
  return Number.isInteger(week) && week >= 1 && week <= facts.weekCount ? week : null;
}
const badWeek = { status: 400, body: { error: "Choose a week of this template.", code: "week_not_found" } };

// Adds a week at the end: empty, or a copy of week `copyFrom` (Duplicate week).
router.post("/plans/:planId/weeks", withBatchReuseGuard((req, res, next) => changeWeeklyTemplate(req, res, next, async (client, plan, facts, recordRpeCopy) => {
  if (facts.weekCount >= MAX_TEMPLATE_WEEKS) return { status: 400, body: { error: `A weekly program template has at most ${MAX_TEMPLATE_WEEKS} weeks.`, code: "weekly_template_weeks" } };
  const copyFrom = req.body?.copyFrom === undefined || req.body?.copyFrom === null || req.body?.copyFrom === "" ? null : weekNumber(req.body.copyFrom, facts);
  if (req.body?.copyFrom !== undefined && req.body?.copyFrom !== null && req.body?.copyFrom !== "" && !copyFrom) return badWeek;
  const week = facts.weekCount + 1;
  await insertTemplateWeeks(client, plan.id, week, week);
  if (copyFrom) {
    const days = (await client.query(
      `select id, block_index, day_note from plans.plan_days where plan_id = $1 and block_index between $2 and $3 order by block_index`,
      [plan.id, blockIndexOf(copyFrom, 1), blockIndexOf(week, 7)],
    )).rows;
    const source = days.filter((d) => weekOfIndex(d.block_index) === copyFrom);
    const target = new Map(days.filter((d) => weekOfIndex(d.block_index) === week).map((d) => [Number(d.block_index) - (week - copyFrom) * 7, d]));
    const pairs = source.map((d) => ({ sourceDayId: d.id, targetDayId: target.get(Number(d.block_index)).id, orderOffset: 0, dayNote: d.day_note }));
    for (const pair of pairs) {
      if (pair.dayNote) await client.query("update plans.plan_days set day_note = $2 where id = $1", [pair.targetDayId, pair.dayNote]);
    }
    const copies = await copyTemplateDaySessions(client, pairs, copyLegacySession);
    if (recordRpeCopy) await recordBuilderRpeCopyIfTracked(client, { planId: plan.id, sourcePlanId: plan.id, copies });
    await assertExerciseReuseAllowed(client, req.user.id, { dayIds: pairs.map((p) => p.targetDayId), guard: req.exerciseReuseGuard });
  }
  return { status: 201 };
})));

// Moves week `week` to position `to` (the others shift).
router.post("/plans/:planId/weeks/:week/move", withBatchReuseGuard((req, res, next) => changeWeeklyTemplate(req, res, next, async (client, plan, facts) => {
  const week = weekNumber(req.params.week, facts);
  const to = weekNumber(req.body?.to, facts);
  if (!week || !to) return badWeek;
  if (week === to) return null;
  const order = Array.from({ length: facts.weekCount }, (_, i) => i + 1).filter((w) => w !== week);
  order.splice(to - 1, 0, week);
  await renumberTemplateWeeks(client, plan.id, order);
  return null;
})));

// Removes a week (never the last one); the later weeks move up.
router.delete("/plans/:planId/weeks/:week", withBatchReuseGuard((req, res, next) => changeWeeklyTemplate(req, res, next, async (client, plan, facts) => {
  const week = weekNumber(req.params.week, facts);
  if (!week) return badWeek;
  if (facts.weekCount === 1) return { status: 400, body: { error: "A weekly program template keeps at least one week.", code: "weekly_template_last_week" } };
  const days = (await client.query(
    "select id from plans.plan_days where plan_id = $1 and block_index between $2 and $3 order by id",
    [plan.id, blockIndexOf(week, 1), blockIndexOf(week, 7)],
  )).rows;
  if (!isDraftPlanRow(plan)) {
    // A published template's sessions: the same guard as every other removal
    // (program sessions carry no results or links today, so it passes).
    const dayIds = new Set(days.map((d) => String(d.id)));
    const locked = await directSessionsLocked(client, plan.id, (s) => dayIds.has(String(s.plan_day_id)), "removed");
    if (locked) return { status: 409, body: { error: SESSIONS_LOCKED_ERROR, code: "edit_sessions_locked", sessions: locked } };
  }
  for (const day of days) await deleteBlockTreeWithClient(client, day.id);
  const order = Array.from({ length: facts.weekCount }, (_, i) => i + 1).filter((w) => w !== week);
  await renumberTemplateWeeks(client, plan.id, order);
  return null;
})));

router.delete("/blocks/:blockId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const block = await getEditableBlock(req, req.params.blockId);
    if (!block) return res.status(404).json({ error: "Program block not found" });
    let rejection;
    await withProgramChildEdit(req, block, getEditableBlock, async (client, current) => {
      const runQuery = client.query.bind(client);
      if (current.plan.plan_type === "weekly") {
        rejection = { status: 400, body: { error: "Weekly plan days cannot be deleted." } };
        return false;
      }
      if (await weeklyTemplateFacts(runQuery, current.plan.id)) {
        rejection = { status: 400, body: { error: "A weekly program template changes by whole weeks.", code: "weekly_template_weeks_only" } };
        return false;
      }
      if (!isDraftPlanRow(current.plan)) {
        const locked = await directSessionsLocked(client, current.plan.id, session => String(session.plan_day_id) === String(current.id), "removed");
        if (locked) {
          rejection = { status: 409, body: { error: SESSIONS_LOCKED_ERROR, code: "edit_sessions_locked", sessions: locked } };
          return false;
        }
      }
      await deleteBlockTreeWithClient(client, current.id);
    });
    if (rejection) return res.status(rejection.status).json(rejection.body);
    return await respondWithDraft(req, res, req.user, block.plan);
  } catch (error) { next(error); }
}));

router.post("/blocks/:blockId/copy", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const block = await getEditableBlock(req, req.params.blockId);
    if (!block) return res.status(404).json({ error: "Program block not found" });
    if (block.plan.plan_type === "weekly") return res.status(400).json({ error: "Weekly plans already contain seven calendar days." });
    if (await weeklyTemplateFacts(query, block.plan.id)) return res.status(400).json({ error: "A weekly program template changes by whole weeks.", code: "weekly_template_weeks_only" });
    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeCopy = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    await lockProgramEditTarget(client, writer, block.plan.id);
    const runQuery = client.query.bind(client);
    const { rows: [sourceDay] } = await runQuery("select * from plans.plan_days where id=$1 and plan_id=$2", [block.id, block.plan.id]);
    if (!sourceDay) throw refuseProgramEdit(404, "Program block not found");
    const nextBlockOrder = await nextOrder("plans.plan_days", "plan_id", block.plan.id, "block_order", runQuery);
    const created = await client.query(
      `insert into plans.plan_days (plan_id, block_index, block_order, block_name, block_type, day_note)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [block.plan.id, nextBlockOrder, nextBlockOrder, sourceDay.block_name ? `${sourceDay.block_name} copy` : null, sourceDay.block_type, sourceDay.day_note],
    );
    const newBlockId = created.rows[0].id;
    const sourceSessions = await client.query("select * from plans.plan_sessions where plan_day_id = $1 order by session_order", [block.id]);
    const copies = new Map();
    for (const session of sourceSessions.rows) {
      const createdSession = await client.query(
        // rpe_enabled/training_load_enabled are content properties (like
        // am_pm/bta/name), always copied unconditionally - see the
        // migration's own header comment on why this must never be
        // selectively omitted the way logical_session_id (an identity
        // mechanism) is.
        "insert into plans.plan_sessions (plan_day_id, am_pm, bta, session_time, session_order, name, rpe_enabled, training_load_enabled) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
        [newBlockId, session.am_pm, session.bta, session.session_time, session.session_order, session.name, session.rpe_enabled, session.training_load_enabled],
      );
      const targetId = createdSession.rows[0].id;
      copies.set(session.id, targetId);
      await copySessionContent(client, session.id, targetId);
    }
    if (recordRpeCopy) await recordBuilderRpeCopyIfTracked(client, { planId: block.plan.id, sourcePlanId: block.plan.id, copies });
    await assertExerciseReuseAllowed(client, req.user.id, { dayIds: [newBlockId], guard: req.exerciseReuseGuard });
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, block.plan, { status: 201 });
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    next(error);
  }
}));

// Which plan kinds a paste may join. A weekly target (fixed seven calendar
// days, each with a date) takes content from any plan the caller may copy
// from. A weekly template stores its seven-day weeks as program blocks.
// Its draft can take a block or session from another template or specific
// program too. Draft program blocks support the same imports.
// Only content moves: sessions/nodes/items are
// re-inserted under fresh ids (no logical_session_id is carried, so no RPE
// result, activity link or metric event names a copy), and the day's own
// date, note and calendar links are never touched. Rights, workspace scope
// and the published-plan session guard are unchanged and run before this.
async function pasteKindError(targetPlan, sourcePlan, noun, allowCrossPlan, runQuery = query) {
  if (targetPlan.plan_type === "weekly") return null;
  if (sourcePlan.plan_type === "weekly") return null;
  // The /days route resolves both days with edit access. Only a weekly
  // template draft can reuse this route inside a program.
  if (!allowCrossPlan && noun === "Day" && sourcePlan.id === targetPlan.id &&
      targetPlan.plan_type === "program" && targetPlan.is_template &&
      !targetPlan.athlete_uuid && isDraftPlanRow(targetPlan) &&
      await weeklyTemplateFacts(runQuery, targetPlan.id)) return null;
  if (allowCrossPlan && targetPlan.plan_type === "program" && isDraftPlanRow(targetPlan) &&
      sourcePlan.plan_type === "program" && (sourcePlan.is_template || sourcePlan.athlete_id) &&
      sourcePlan.id !== targetPlan.id && sourcePlan.id !== targetPlan.edit_source_plan_id) return null;
  return `${noun} paste requires a weekly source or a different program or template copied into a draft.`;
}

// Content-only paste into a weekly day - replaces the target day's
// sessions/nodes/items with the source's, but never touches either day's
// own date/day_order row (a weekly plan always keeps its fixed 7 calendar
// days - this moves what's ON a day, not the day itself). Shared by both
// "days/:dayId/copy-into" (Phase 1: another day of the SAME weekly plan -
// both source and target resolved with WRITE access, allowCrossPlan stays
// false here on purpose: this route is "rearrange within the plan you're
// editing", never a channel to pull from a plan you merely have read/copy
// access to) and "blocks/:blockId/copy-into" (a block/day from a DIFFERENT
// Template, Specific Program, or - as of the "Weekly plan" source option -
// another Weekly plan; source resolved with READ/copy access via
// getCopySourceBlock, so allowCrossPlan is true there) below - once
// source/target are resolved, the copy itself doesn't care which one it was.
async function respondCopyIntoDay(req, res, next, source, target, { allowCrossPlan = false } = {}) {
  let client;
  try {
    // Rights first: an unreadable source and a missing one are the same 404,
    // and the plan-kind rule below runs only once both ids resolved for this
    // caller. Recheck the same rule under the transaction's plan locks.
    if (!target) return res.status(404).json({ error: "Target day not found." });
    if (!source) return res.status(404).json({ error: "Source not found." });
    const kindError = await pasteKindError(target.plan, source.plan, "Day", allowCrossPlan);
    if (kindError) return res.status(400).json({ error: kindError });
    if (source.plan.id === target.plan.id && source.id === target.id) return res.status(400).json({ error: "Choose a different day to paste into." });
    if (!allowCrossPlan && source.plan.id !== target.plan.id) {
      return res.status(400).json({ error: "Pasting between different plans' days isn't supported on this route - use 'Copy from another plan' instead." });
    }

    client = await pool.connect();
    const hasContent = await dayHasContentWithClient(client, target.id);
    if (hasContent && req.body?.confirmOverwrite !== true) {
      client.release();
      client = null;
      return res.status(409).json({ error: "This day already has content. Paste again to confirm the overwrite." });
    }

    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeCopy = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    if (source.plan.id !== target.plan.id) {
      await client.query("select id from plans.plans where id=any($1::uuid[]) order by id for no key update", [[source.plan.id,target.plan.id]]);
    }
    await lockCopyTargetPlan(client, source.plan.id, { dayId: source.id });
    await lockCopyTargetPlan(client, target.plan.id, { dayId: target.id });
    const currentTarget = await requireLockedProgramEditTarget(client, writer, target.plan.id);
    const readSource = allowCrossPlan ? getCopySourceBlock : getEditableBlock;
    const refreshedSource = await readSource(writer.sourceActor, source.id, client.query.bind(client));
    if (!refreshedSource || refreshedSource.plan.id !== source.plan.id) throw refuseProgramEdit(404, "Source not found.");
    const blocked = await pasteKindError(currentTarget, refreshedSource.plan, "Day", allowCrossPlan, client.query.bind(client));
    if (blocked) throw refuseProgramEdit(400, blocked);
    if (req.body?.confirmOverwrite !== true && await dayHasContentWithClient(client, target.id)) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(409).json({ error: "This day already has content. Paste again to confirm the overwrite." });
    }
    // Task 5 (12.6a): pasting over a published plan's day removes its
    // sessions - never one with results or a live event link.
    const locked = await directSessionsLocked(client, target.plan.id, (s) => String(s.plan_day_id) === String(target.id), "removed");
    if (locked) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(409).json({ error: SESSIONS_LOCKED_ERROR, code: "edit_sessions_locked", sessions: locked });
    }
    await deleteDayContentWithClient(client, target.id);
    const copies = await copyDaySessions(client, source.id, target.id);
    // The source could have been emptied in a different tab since it was
    // picked. Roll back the replacement rather than clearing a program block.
    if (!copies.size && currentTarget.plan_type === "program") {
      throw refuseProgramEdit(400, "There are no sessions to copy. Choose a different source.");
    }
    if (recordRpeCopy) await recordBuilderRpeCopyIfTracked(client, { planId: target.plan.id, sourcePlanId: source.plan.id, copies });
    await assertExerciseReuseAllowed(client, req.user.id, { dayIds: [target.id], guard: req.exerciseReuseGuard });
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, target.plan);
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    next(error);
  }
}

router.post("/days/:dayId/copy-into/:targetDayId", withBatchReuseGuard(async (req, res, next) => {
  const source = await getEditableBlock(req, req.params.dayId);
  const target = await getEditableBlock(req, req.params.targetDayId);
  return respondCopyIntoDay(req, res, next, source, target);
}));

// Phase 2 (+ later, "Weekly plan" as a source): copy a block/day from a
// Template, Specific Program, or another Weekly plan (any plan the coach
// has read/copy access to, via getCopySourceBlock below - not necessarily
// one they can edit, e.g. a marketplace template) into a day of the weekly
// plan currently open in the Builder.
router.post("/blocks/:blockId/copy-into/:targetDayId", withBatchReuseGuard(async (req, res, next) => {
  const source = await getCopySourceBlock(req, req.params.blockId);
  const target = await getEditableBlock(req, req.params.targetDayId);
  return respondCopyIntoDay(req, res, next, source, target, { allowCrossPlan: true });
}));

// Lightweight per-block summary (id, label, session/item counts) for a
// plan the coach has read/copy access to - powers the "pick a block to
// copy" picker without fetching that plan's entire node/item tree the way
// buildDraft() would.
const PICKER_WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Mirrors frontend/utils.js's weekDayName()/formatDate() - kept as a small,
// self-contained duplicate here rather than a shared import, since this is
// the one place a *display label* needs computing server-side (every other
// date-formatting call in this app happens in the browser). A weekly day
// with no block_name typed in has a real calendar date to fall back to; a
// program/template block never does (no `date` column meaning at all for
// those), so it keeps the plain "Block N" fallback.
function pickerBlockLabel(row) {
  if (row.block_type === WEEKLY_BLOCK_TYPE) return templateDayLabel(row.block_index);
  if (row.block_name) return row.block_name;
  if (row.date) {
    const parsed = new Date(`${String(row.date).slice(0, 10)}T12:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      const weekday = PICKER_WEEKDAY_NAMES[parsed.getUTCDay()];
      const formatted = parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      return `${weekday}, ${formatted}`;
    }
  }
  return row.block_index != null ? `Block ${row.block_index}` : "Day";
}

router.get("/plans/:planId/blocks", async (req, res, next) => {
  try {
    const plan = await getCopySource(req, req.params.planId);
    if (!plan || !canCopyFromPlan(req, plan)) return res.status(404).json({ error: "Program not found." });
    const result = await query(
      `select pd.id, pd.block_index, pd.block_name, pd.block_type, pd.day_note, pd.date,
              (select count(*)::int from plans.plan_sessions ps where ps.plan_day_id = pd.id) as session_count,
              (select count(*)::int from plans.plan_items pi join plans.plan_sessions ps2 on ps2.id = pi.plan_session_id where ps2.plan_day_id = pd.id) as item_count
       from plans.plan_days pd
       where pd.plan_id = $1
       order by pd.block_order nulls last, pd.block_index nulls last, pd.day_order nulls last`,
      [plan.id],
    );
    res.json({
      blocks: result.rows.map((row) => ({
        id: row.id,
        name: pickerBlockLabel(row),
        note: row.day_note || "",
        sessionCount: row.session_count,
        itemCount: row.item_count,
      })),
    });
  } catch (error) { next(error); }
});

// Lightweight session list for a block/day the coach has read/copy access
// to - same shape/style as GET /plans/:planId/blocks one level down, powers
// the "drill into a day, then pick a whole session or go deeper" picker
// step. Field names (amPm/bta/time/name) match buildDraft()'s own session
// shape so the frontend can reuse sessionLabel() (builder-helpers.js)
// unchanged.
router.get("/blocks/:blockId/sessions", async (req, res, next) => {
  try {
    const block = await getCopySourceBlock(req, req.params.blockId);
    if (!block) return res.status(404).json({ error: "Day not found." });
    const result = await query(
      `select ps.id, ps.am_pm, ps.bta, ps.session_time, ps.name,
              (select count(*)::int from plans.plan_items pi join plans.plan_nodes pn on pn.id = pi.plan_node_id where pn.plan_session_id = ps.id) as item_count
       from plans.plan_sessions ps
       where ps.plan_day_id = $1
       order by ps.session_order nulls last`,
      [block.id],
    );
    res.json({
      sessions: result.rows.map((row) => ({
        id: row.id,
        amPm: row.am_pm || "",
        bta: row.bta || "",
        time: row.session_time ? String(row.session_time).slice(0, 5) : "",
        name: row.name || "",
        itemCount: row.item_count,
      })),
    });
  } catch (error) { next(error); }
});

// Flat node list (no recursive CTE needed - the frontend nests it
// client-side exactly the way renderBuilderNodeTree already does,
// session.nodes.filter(node => node.parentId === parentId)) for a session
// the coach has read/copy access to - powers the "drill into a session,
// pick any domain/category/section" picker step.
const SECTION_THUMB_LIMIT = 12;

router.get("/sessions/:sessionId/nodes", async (req, res, next) => {
  try {
    const session = await getCopySourceSession(req, req.params.sessionId);
    if (!session) return res.status(404).json({ error: "Session not found." });
    const result = await query(
      `select pn.id, pn.parent_id, pn.node_type, pn.name, pn.color, pn.icon_url,
              (select count(*)::int from plans.plan_items pi where pi.plan_node_id = pn.id) as item_count
       from plans.plan_nodes pn
       where pn.plan_session_id = $1
       order by pn.node_order nulls last`,
      [session.id],
    );
    // `?items=1`: the import dialog's section thumbnails. Each section also
    // carries its first SECTION_THUMB_LIMIT exercises (title and media only,
    // decorated like the Builder's own items so R2 pictures resolve through
    // their plan_item access context). The same copy-source access as the
    // nodes above, one extra bounded query, nothing when not asked for.
    const thumbs = new Map();
    if (req.query.items === "1") {
      const items = await query(
        `select id, plan_node_id, exercise_id, title, description, image_url, video_url
         from (
           select pi.id, pi.plan_node_id, pi.exercise_id, pi.title, pi.description, pi.image_url, pi.video_url,
                  row_number() over (partition by pi.plan_node_id order by pi.item_order nulls last, pi.id) as place
           from plans.plan_items pi
           join plans.plan_nodes pn on pn.id = pi.plan_node_id
           where pn.plan_session_id = $1 and pn.node_type = 'section'
         ) ranked
         where place <= $2
         order by plan_node_id, place`,
        [session.id, SECTION_THUMB_LIMIT],
      );
      await decorateMediaRows(items.rows, "plan_item", query);
      await decoratePlanItemEnglish(items.rows, query);
      for (const row of items.rows) {
        if (!thumbs.has(row.plan_node_id)) thumbs.set(row.plan_node_id, []);
        thumbs.get(row.plan_node_id).push({
          ...(row.media ? { media: row.media } : {}),
          id: row.id,
          title: row.title || "",
          titleEn: row.title_en || null,
          imageUrl: row.image_url || "",
          videoUrl: row.video_url || "",
        });
      }
    }
    res.json({
      nodes: result.rows.map((row) => ({
        id: row.id,
        parentId: row.parent_id || "",
        type: row.node_type,
        name: row.name,
        iconUrl: row.icon_url || "",
        itemCount: row.item_count,
        ...(req.query.items === "1" && row.node_type === "section" ? { items: thumbs.get(row.id) || [] } : {}),
      })),
    });
  } catch (error) { next(error); }
});

// New session, appended to the target day (a day can already hold several
// sessions - AM/PM, for instance - so unlike whole-day paste this never
// overwrites anything and needs no confirm step). Source resolved with
// READ/copy access (getCopySourceSession) - the coach doesn't need edit
// rights on the plan they're copying FROM, only on the plan they're
// pasting INTO (getEditableBlock, unchanged).
router.post("/sessions/:sessionId/copy-into/:targetDayId", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    let source = await getCopySourceSession(req, req.params.sessionId);
    if (!source) return res.status(404).json({ error: "Source session not found." });
    const target = await getEditableBlock(req, req.params.targetDayId);
    if (!target) return res.status(404).json({ error: "Target day not found." });
    const kindError = await pasteKindError(target.plan, source.plan, "Session", true);
    if (kindError) return res.status(400).json({ error: kindError });

    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    if (source.plan.id !== target.plan.id) {
      const plans = await client.query(
        "select id from plans.plans where id=any($1::uuid[]) order by id for no key update", [[source.plan.id, target.plan.id]],
      );
      if (plans.rowCount !== 2) throw Object.assign(new Error("Program not found."), { status: 404 });
    }
    await lockCopyTargetPlan(client,target.plan.id,{dayId:target.id});
    const currentTarget = await requireLockedProgramEditTarget(client, writer, target.plan.id);
    const refreshedSource = await getCopySourceSession(writer.sourceActor, source.id, client.query.bind(client));
    if (!refreshedSource || refreshedSource.plan.id !== source.plan.id) throw refuseProgramEdit(404, "Source session not found.");
    const blocked = await pasteKindError(currentTarget, refreshedSource.plan, "Session", true, client.query.bind(client));
    if (blocked) throw refuseProgramEdit(400, blocked);
    source = refreshedSource;
    const { rows: [currentSource] } = await client.query(
      `select ps.training_load_enabled, ps.rpe_enabled
       from plans.plan_sessions ps join plans.plan_days pd on pd.id=ps.plan_day_id
       where ps.id=$1 and pd.plan_id=$2 for update of ps`,
      [source.id, source.plan.id],
    );
    if (!currentSource) {
      await client.query("rollback");
      client.release();
      client = null;
      return res.status(404).json({ error: "Source session not found." });
    }
    const nextOrderResult = await client.query(
      "select coalesce(max(session_order), -1) + 1 as next_order from plans.plan_sessions where plan_day_id = $1",
      [target.id],
    );
    const created = await client.query(
      // session_time/rpe_enabled/training_load_enabled: content
      // properties, always copied unconditionally (session_time was
      // missing here - a genuine bug, silently dropping a session's
      // specific time on every standalone session copy).
      `insert into plans.plan_sessions (plan_day_id, am_pm, bta, session_time, session_order, name, rpe_enabled, training_load_enabled)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [target.id, source.am_pm, source.bta, source.session_time, nextOrderResult.rows[0].next_order, source.name, currentSource.rpe_enabled, currentSource.training_load_enabled],
    );
    await copySessionContent(client, source.id, created.rows[0].id);
    await assertExerciseReuseAllowed(client, req.user.id, { sessionIds: [created.rows[0].id], guard: req.exerciseReuseGuard });
    if (recordRpeOpening) await recordBuilderRpeSessionOpening(client, target.plan.id, created.rows[0].id, source);
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, target.plan);
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    next(error);
  }
}));

router.patch("/blocks/:blockId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const block = await getEditableBlock(req, req.params.blockId);
    if (!block) return res.status(404).json({ error: "Program block not found" });
    await withProgramChildEdit(req, block, getEditableBlock, (client, current) => client.query(
      "update plans.plan_days set block_name = $2, day_note = $3, updated_at = now() where id = $1",
      [current.id, nullableText(req.body?.name), nullableText(req.body?.note)],
    ));
    return await respondWithDraft(req, res, req.user, block.plan);
  } catch (error) { next(error); }
}));

router.post("/blocks/:blockId/sessions", withBatchReuseGuard(async (req, res, next, timing) => {
  let client;
  try {
    const block = await timing.measure("access", () => getEditableBlock(req, req.params.blockId));
    if (!block) return res.status(404).json({ error: "Program block not found" });
    const finishWrite = timing.startPhase("write");
    const bta = phaseValue(req.body?.bta, ["B", "T", "A"]);
    const name = sessionName(req.body?.name);

    // Correction round 4 hardening: block.plan.track_training_load_
    // default/request_rpe_default above were read by the UNLOCKED access
    // check before this transaction even opened - a concurrent PATCH
    // /plans/:planId/training-load-settings could commit a new default
    // in the window between that read and this INSERT, leaving a brand-
    // new 'T' session stamped with a stale, already-superseded default.
    // Same shared lock order as every other defaults-reading/draft-
    // mutating route (lockDraftPlanOrReject's own header comment): the
    // plan's own plans.plans row, by id, locked FOR UPDATE as this
    // transaction's first statement, so a concurrent settings PATCH
    // either already committed (this read sees its fresh value) or is
    // still in flight (this blocks behind it, then sees it once
    // unblocked) - never a stale in-between snapshot either way.
    client = await pool.connect();
    await client.query("begin");
    const recordRpeOpening = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req);
    const planResult = await client.query(
      `select id, track_training_load_default, request_rpe_default from plans.plans where id = $1 for update`,
      [block.plan.id],
    );
    const plan = planResult.rows[0];
    if (!plan) {
      await client.query("rollback");
      client.release();
      return res.status(404).json({ error: "Program block not found" });
    }
    await assertProgramEditTargets(client, writer, [plan]);
    // Re-confirm the target day still exists and still belongs to this
    // SAME locked plan, inside the transaction - a concurrent delete (or
    // an edit-draft being consumed by Submit/applyEditDraft between the
    // earlier unlocked getEditableBlock() read and this lock) must never
    // let a session be inserted under a day/plan pairing that no longer
    // holds.
    const dayResult = await client.query(`select id, plan_id from plans.plan_days where id = $1`, [block.id]);
    const day = dayResult.rows[0];
    if (!day || String(day.plan_id) !== String(plan.id)) {
      await client.query("rollback");
      client.release();
      return res.status(404).json({ error: "Program block not found" });
    }

    const retry = await claimWeeklySessionRequest(client, req, block);
    if (retry) {
      await client.query("rollback");
      client.release();
      client = null;
      const fresh = await getEditablePlan(req, block.plan.id);
      if (!fresh) throw refuseProgramEdit(404, "Draft program not found");
      return timing.json(await buildDraft(fresh, req));
    }

    const orderResult = await client.query(
      `select coalesce(max(session_order), 0) + 1 as next_value from plans.plan_sessions where plan_day_id = $1`,
      [block.id],
    );
    const order = Number(orderResult.rows[0].next_value);
    // Training Activity Integration 2A: a brand-new session's own initial
    // tracking/RPE state follows its OWN training-phase classification,
    // never a blanket value - the main 'T' (Training) slot inherits the
    // plan's own explicit defaults (plans.plans.track_training_load_
    // default/request_rpe_default, migrations_v2/202609080900), now read
    // fresh under the lock above; a 'Before'/'After'/unknown-or-unset
    // session always starts OFF/OFF regardless of the plan's own
    // defaults - never guessed. A coach remains free to change either
    // for one specific session afterward (PATCH /sessions/:sessionId),
    // and every COPY path (block copy, copy-into, program-tree copy, day
    // copy) preserves whatever a session already has verbatim instead of
    // re-deriving it here.
    const trackingEnabled = bta === "T" && Boolean(plan.track_training_load_default);
    const rpeEnabled = trackingEnabled && Boolean(plan.request_rpe_default);
    const { rows: [created] } = await client.query(
      `insert into plans.plan_sessions (plan_day_id, am_pm, bta, session_time, session_order, name, training_load_enabled, rpe_enabled) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [block.id, phaseValue(req.body?.amPm, ["AM", "PM"]), bta, sessionTimeValue(req.body?.time), order, name, trackingEnabled, rpeEnabled],
    );
    if (recordRpeOpening) await recordBuilderRpeSessionOpening(client, plan.id, created.id);
    const deferred = req.weeklySessionDeferred === true;
    if (deferred && !await queueBuilderBatchChange(client, req, block.plan, created.id, "session")) {
      throw Object.assign(new Error("This draft is no longer available for group editing."), { status: 409 });
    }
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    finishWrite();
    return await respondWithDraft(req, res, req.user, block.plan, { status: 201, timing, weeklySessionId: created.id, deferred });
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    next(error);
  }
}, { measureTiming: true }));

router.patch("/sessions/:sessionId", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const session = await getEditableSession(req, req.params.sessionId);
    if (!session) return res.status(404).json({ error: "Program session not found" });

    const nextName = req.body?.name === undefined ? undefined : sessionName(req.body.name);
    if (req.body?.trackingEnabled !== undefined && strictBoolean(req.body.trackingEnabled) === undefined) {
      return res.status(400).json({ error: "trackingEnabled must be true or false." });
    }
    if (req.body?.rpeEnabled !== undefined && strictBoolean(req.body.rpeEnabled) === undefined) {
      return res.status(400).json({ error: "rpeEnabled must be true or false." });
    }
    // trackingEnabled/rpeEnabled are a staging-only decision: Builder's
    // edit-draft session settings form is a staging area (nothing is
    // "live" until Submit). It checks the plan owner and staff permission
    // without the existing-results confirmation for published sessions.
    // Reaching that same
    // live plan through THIS route instead (Builder's general session
    // PATCH also allows editing an already-published plan directly, e.g.
    // renaming a session) would silently bypass both, so a request that
    // actually TOUCHES either field must go through the locked, draft-
    // reconfirmed path below - see lockDraftPlanOrReject's own header
    // comment for the full atomicity reasoning (this is one of its
    // shared-lock-order call sites, along with the plan-level Training
    // Load routes above, the genuine-draft Submit branch, and
    // applyEditDraft()).
    const touchesTrainingLoadFields = req.body?.trackingEnabled !== undefined || req.body?.rpeEnabled !== undefined;

    if (!touchesTrainingLoadFields) {
      if (batchEditTestHooks.afterSessionRead) await batchEditTestHooks.afterSessionRead({ sessionId: session.id });
      let locked;
      await withProgramChildEdit(req, session, getEditableSession, async (client, current) => {
        const sessionTime = req.body?.time !== undefined ? sessionTimeValue(req.body.time) : current.session_time;
        const name = nextName !== undefined ? nextName : current.name;
        const amPm = req.body?.amPm !== undefined ? phaseValue(req.body.amPm, ["AM", "PM"]) : current.am_pm;
        const bta = req.body?.bta !== undefined ? phaseValue(req.body.bta, ["B", "T", "A"]) : current.bta;
        const moves = (amPm ?? null) !== (current.am_pm ?? null) || (bta ?? null) !== (current.bta ?? null);
        if (moves && !isDraftPlanRow(current.plan)) {
          locked = await directSessionsLocked(client, current.plan.id, row => String(row.id) === String(current.id), "moved");
          if (locked) return false;
        }
        await client.query(
          "update plans.plan_sessions set session_time = $2, name = $3, am_pm = $4, bta = $5, updated_at = now() where id = $1",
          [current.id, sessionTime, name, amPm, bta],
        );
      });
      if (locked) return res.status(409).json({ error: SESSIONS_LOCKED_ERROR, code: "edit_sessions_locked", sessions: locked });
      return await respondWithDraft(req, res, req.user, session.plan);
    }

    const scope = await resolveExternalScheduleWorkspaceScope(req);
    client = await pool.connect();
    await client.query("begin");
    const trackRpeEffect = await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req, { requireEdit: false });
    const plan = await lockBuilderRpeDraft(client, req, res, scope, session.plan, "Program session not found");
    if (!plan) { await client.query("rollback"); client.release(); return; }

    // The session row's own current values are ALSO re-read fresh under
    // the same transaction (locked, not just the plan) - the plan-row
    // lock above already serializes against Submit/applyEditDraft (which
    // can delete-and-recreate this whole session tree), but locking the
    // session row too guards a genuinely concurrent second PATCH against
    // the SAME session, so name/time/amPm/bta's own partial-update
    // fallback (when this request doesn't mention them) never reads a
    // stale pre-lock snapshot either.
    const sessionResult = await client.query(
      `select ps.id, ps.session_time, ps.name, ps.am_pm, ps.bta, ps.rpe_enabled, ps.training_load_enabled
       from plans.plan_sessions ps join plans.plan_days pd on pd.id=ps.plan_day_id
       where ps.id=$1 and pd.plan_id=$2 for update of ps`,
      [session.id, plan.id],
    );
    const freshSession = sessionResult.rows[0];
    if (!freshSession) {
      await client.query("rollback");
      client.release();
      return res.status(404).json({ error: "Program session not found" });
    }

    const sessionTime = req.body?.time !== undefined ? sessionTimeValue(req.body.time) : freshSession.session_time;
    const name = nextName !== undefined ? nextName : freshSession.name;
    // An included empty string ("", what the coach's own "Time of day"/
    // "Training phase" placeholder option submits) is still a real,
    // explicit clear - same as how an empty name is a real, explicit clear
    // above.
    const amPm = req.body?.amPm !== undefined ? phaseValue(req.body.amPm, ["AM", "PM"]) : freshSession.am_pm;
    const bta = req.body?.bta !== undefined ? phaseValue(req.body.bta, ["B", "T", "A"]) : freshSession.bta;
    const changesContent = (sessionTime ?? null) !== (freshSession.session_time ?? null) ||
      (name ?? null) !== (freshSession.name ?? null) || (amPm ?? null) !== (freshSession.am_pm ?? null) ||
      (bta ?? null) !== (freshSession.bta ?? null);
    if (changesContent) await assertProgramEditTargets(client, writer, [plan]);
    const trackingEnabled = req.body?.trackingEnabled !== undefined ? strictBoolean(req.body.trackingEnabled) : freshSession.training_load_enabled;
    const requestedRpeEnabled = req.body?.rpeEnabled !== undefined ? strictBoolean(req.body.rpeEnabled) : freshSession.rpe_enabled;
    // The DB's own plan_sessions_rpe_requires_training_load CHECK forbids
    // rpe_enabled=true with training_load_enabled=false - enforced here
    // too (never relying on the constraint alone to reject a bad combo
    // with a raw P0001): turning tracking off in THIS SAME request always
    // forces RPE off with it, even if the request body also tried to
    // (re)enable RPE at the same time.
    const rpeEnabled = trackingEnabled ? requestedRpeEnabled : false;
    // Only a deliberate action on one weekly session originates a request.
    // Defaults, templates and bulk settings stay governed by automation.
    const explicit = req.body?.rpeEnabled === true && plan.plan_type === "weekly" && !plan.is_template && rpeEnabled;
    if (explicit) {
      const owner = await client.query("select 1 from training_load.plan_workspace_ownership where plan_id=$1 and owner_scope <> 'unresolved'", [plan.id]);
      if (!owner.rowCount) {
        await client.query("rollback");
        client.release();
        client = null;
        return res.status(409).json({ error: "Assign this plan to a workspace before requesting RPE." });
      }
    }
    await client.query(
      "update plans.plan_sessions set session_time = $2, name = $3, am_pm = $4, bta = $5, rpe_enabled = $6, training_load_enabled = $7, rpe_explicit = rpe_explicit or $8, updated_at = now() where id = $1",
      [freshSession.id, sessionTime, name, amPm, bta, rpeEnabled, trackingEnabled, explicit],
    );
    if (trackRpeEffect) await recordBuilderRpeSessionEffect(client, plan.id, freshSession, { trackingEnabled, rpeEnabled });
    await recordProgramEditUse(client, changesContent && writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, plan);
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} client.release(); }
    next(error);
  }
}));

router.delete("/sessions/:sessionId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const session = await getEditableSession(req, req.params.sessionId);
    if (!session) return res.status(404).json({ error: "Program session not found" });
    let locked;
    await withProgramChildEdit(req, session, getEditableSession, async (client, current) => {
      if (!isDraftPlanRow(current.plan)) {
        locked = await directSessionsLocked(client, current.plan.id, row => String(row.id) === String(current.id), "removed");
        if (locked) return false;
      }
      await deleteSessionTree(current.id, client.query.bind(client));
    });
    if (locked) return res.status(409).json({ error: SESSIONS_LOCKED_ERROR, code: "edit_sessions_locked", sessions: locked });
    return await respondWithDraft(req, res, req.user, session.plan);
  } catch (error) { next(error); }
}));

router.post("/sessions/:sessionId/nodes", withBatchReuseGuard(async (req, res, next) => {
  try {
    const session = await getEditableSession(req, req.params.sessionId);
    if (!session) return res.status(404).json({ error: "Program session not found" });
    const nodeType = text(req.body?.nodeType).toLowerCase();
    const name = text(req.body?.name);
    const parentId = nullableText(req.body?.parentId);
    if (!NODE_TYPES.has(nodeType) || !name) return res.status(400).json({ error: "Node type and name are required." });
    let rejection;
    let addedNodeId;
    let replayed;
    await withProgramChildEdit(req, session, getEditableSession, async (client, current) => {
      const runQuery = client.query.bind(client);
      replayed = await claimWeeklyWorkingAdditionRequest(client, req, current.plan, "node", current.id);
      if (replayed) return;
      if (parentId && !(await isNodeInSession(parentId, current.id, runQuery))) {
        rejection = "Parent node is outside this session.";
        return false;
      }
      if (!(await isAllowedNodePlacement(current.id, parentId, nodeType, runQuery))) {
        rejection = "Use Domain → Category → Section. A Section may also sit directly under a Domain or session.";
        return false;
      }
      const order = await nextNodeOrder(current.id, parentId, runQuery);
      const { rows: [addedNode] } = await client.query(
        `insert into plans.plan_nodes (plan_session_id, parent_id, node_type, name, color, icon_url, short_note, note, node_order)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [current.id, parentId, nodeType, name, nullableText(req.body?.color), nullableText(req.body?.iconUrl), nullableText(req.body?.shortNote), nullableText(req.body?.note), order],
      );
      addedNodeId = addedNode.id;
      await queueWeeklyWorkingAddition(client, req, current.plan, { sessionId: current.id, parentId, nodeId: addedNodeId });
    });
    if (rejection) return res.status(400).json({ error: rejection });
    return await respondWithDraft(req, res, req.user, session.plan, {
      status: replayed ? 200 : 201, addedNodeId, skipGroupSync: replayed || req.body?.deferWeeklyWorkingAddition === true,
    });
  } catch (error) { next(error); }
}));

router.delete("/nodes/:nodeId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const node = await getEditableNode(req, req.params.nodeId);
    if (!node) return res.status(404).json({ error: "Program node not found" });
    await withProgramChildEdit(req, node, getEditableNode, (client, current) => deleteNodeTree(current.id, client.query.bind(client)));
    return await respondWithDraft(req, res, req.user, node.plan);
  } catch (error) { next(error); }
}));

router.patch("/nodes/:nodeId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const node = await getEditableNode(req, req.params.nodeId);
    if (!node) return res.status(404).json({ error: "Program node not found" });
    await withProgramChildEdit(req, node, getEditableNode, async (client, current) => {
      const name = text(req.body?.name) || current.name;
      const shortNote = req.body?.shortNote === undefined ? current.short_note : nullableText(req.body.shortNote);
      const note = req.body?.note === undefined ? current.note : nullableText(req.body.note);
      await client.query(
        "update plans.plan_nodes set name = $2, color = $3, icon_url = $4, short_note = $5, note = $6, updated_at = now() where id = $1",
        [current.id, name, nullableText(req.body?.color), nullableText(req.body?.iconUrl), shortNote, note],
      );
      await syncSessionItemSnapshots(current.plan_session_id, client.query.bind(client));
    });
    return await respondWithDraft(req, res, req.user, node.plan);
  } catch (error) { next(error); }
}));

// Refreshes the denormalized domain_/category_/section_ name+color+icon snapshot
// columns on every plan_item in a session from the current plan_nodes tree, so a
// rename doesn't leave already-linked exercises displaying the old name/color/icon.
async function syncSessionItemSnapshots(sessionId, runQuery = query) {
  await runQuery(
    `with recursive node_chain as (
       select id, parent_id, node_type, name, color, icon_url, short_note, note, id as leaf_id
       from plans.plan_nodes
       where plan_session_id = $1
       union all
       select pn.id, pn.parent_id, pn.node_type, pn.name, pn.color, pn.icon_url, pn.short_note, pn.note, nc.leaf_id
       from plans.plan_nodes pn
       join node_chain nc on pn.id = nc.parent_id
     ),
     ancestry as (
       select leaf_id,
         max(case when node_type = 'domain' then name end) as domain_name,
         max(case when node_type = 'domain' then color end) as domain_color,
         max(case when node_type = 'domain' then icon_url end) as domain_icon_url,
         max(case when node_type = 'domain' then short_note end) as domain_short_note,
         max(case when node_type = 'domain' then note end) as domain_note,
         max(case when node_type = 'category' then name end) as category_name,
         max(case when node_type = 'category' then color end) as category_color,
         max(case when node_type = 'category' then icon_url end) as category_icon_url,
         max(case when node_type = 'category' then short_note end) as category_short_note,
         max(case when node_type = 'category' then note end) as category_note,
         max(case when node_type = 'section' then name end) as section_name,
         max(case when node_type = 'section' then color end) as section_color,
         max(case when node_type = 'section' then icon_url end) as section_icon_url,
         max(case when node_type = 'section' then short_note end) as section_short_note,
         max(case when node_type = 'section' then note end) as section_note
       from node_chain
       group by leaf_id
     )
     update plans.plan_items pi
     set domain_name = a.domain_name, domain_color = a.domain_color, domain_icon_url = a.domain_icon_url,
         domain_short_note = a.domain_short_note, domain_note = a.domain_note,
         category_name = a.category_name, category_color = a.category_color, category_icon_url = a.category_icon_url,
         category_short_note = a.category_short_note, category_note = a.category_note,
         section_name = a.section_name, section_color = a.section_color, section_icon_url = a.section_icon_url,
         section_short_note = a.section_short_note, section_note = a.section_note,
         updated_at = now()
     from ancestry a
     where pi.plan_node_id = a.leaf_id and pi.plan_session_id = $1`,
    [sessionId],
  );
}

router.post("/nodes/:nodeId/move", withBatchReuseGuard(async (req, res, next) => {
  try {
    const node = await getEditableNode(req, req.params.nodeId);
    if (!node) return res.status(404).json({ error: "Program node not found" });
    const direction = text(req.body?.direction);
    if (!['up', 'down'].includes(direction)) return res.status(400).json({ error: "Move direction is required." });
    const comparator = direction === 'up' ? '<' : '>';
    const sort = direction === 'up' ? 'desc' : 'asc';
    await withProgramChildEdit(req, node, getEditableNode, async (client, current) => {
      const neighborResult = await client.query(
        `select id, node_order
         from plans.plan_nodes
         where plan_session_id = $1
           and parent_id is not distinct from $2
           and node_order ${comparator} $3::numeric
         order by node_order ${sort}
         limit 1`,
        [current.plan_session_id, current.parent_id, current.node_order],
      );
      const neighbor = neighborResult.rows[0];
      if (!neighbor) return false;
      await client.query(
        `update plans.plan_nodes
     set node_order = case when id = $1 then $2::numeric when id = $3 then $4::numeric end,
             updated_at = now()
         where id in ($1, $3)`,
        [current.id, neighbor.node_order, neighbor.id, current.node_order],
      );
    });
    return await respondWithDraft(req, res, req.user, node.plan);
  } catch (error) { next(error); }
}));

router.post("/nodes/:nodeId/exercises", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    let node = await getEditableNode(req, req.params.nodeId);
    if (!node) return res.status(404).json({ error: "Program node not found" });
    if (node.node_type !== "section") return res.status(400).json({ error: "Exercises can only be added to a section." });
    const hasInstruction = Object.hasOwn(req.body ?? {}, "instruction");
    if (hasInstruction && typeof req.body.instruction !== "string") {
      return res.status(400).json({ error: "Instruction must be text." });
    }
    const dose = doseFields(req.body);
    client = await pool.connect();
    const runQuery = (sql, params) => client.query(sql, params);
    await runQuery("begin isolation level read committed");
    await runQuery("set local lock_timeout = '2s'");
    await runQuery("set local statement_timeout = '10s'");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const writer = await lockProgramEditActor(client, req);
    await lockProgramEditTarget(client, writer, node.plan.id);
    const refreshed = await getEditableNode(writer.actor, node.id, runQuery);
    if (!refreshed || refreshed.plan.id !== node.plan.id || refreshed.node_type !== "section") {
      throw refuseProgramEdit(404, "Program node not found");
    }
    node = refreshed;
    if (await claimWeeklyWorkingAdditionRequest(client, req, node.plan, "library-exercise", node.id)) {
      await runQuery("rollback");
      client.release();
      client = null;
      return res.json(await buildDraft(node.plan, req));
    }
    const club = writer.scope.type === "club" ? await clubExerciseWorkspace(writer.actor, runQuery) : null;
    const clubTarget = club && club.scopeId === writer.scope.clubId && await runQuery(
      "select 1 from training_load.plan_workspace_ownership where plan_id=$1 and owner_scope='club' and owner_club_id=$2 for share",
      [node.plan.id, club.scopeId],
    );
    const clubId = clubTarget?.rowCount ? club.scopeId : null;
    const exerciseResult = await runQuery(
      builderExerciseMediaSql + ' for share of e', [req.user.id, text(req.body?.exerciseId), clubId],
    );
    const exercise = exerciseResult.rows[0];
    if (!exercise) {
      await runQuery("rollback");
      return res.status(404).json({ error: "Exercise not found." });
    }
    const order = await nextOrder("plans.plan_items", "plan_session_id", node.plan_session_id, "item_order", runQuery);
    const ancestry = await getNodeAncestryMeta(node, runQuery);
    const insertedItem=await runQuery(
      `insert into plans.plan_items (
        plan_session_id, plan_node_id, item_type, exercise_id, title, description, image_url, video_url,
        sets, reps, load, item_order, exercise_order,
        domain_name, domain_color, domain_icon_url, domain_short_note, domain_note, domain_order,
        category_name, category_color, category_icon_url, category_short_note, category_note, category_order,
        section_name, section_color, section_icon_url, section_short_note, section_note, section_order
      ) values ($1, $2, 'exercise', $3, $4, $5, $6, $7, $8, $9, $10, $11, $11,
        $12, $13, $14, $15, $16, $17,
        $18, $19, $20, $21, $22, $23,
        $24, $25, $26, $27, $28, $29) returning id`,
      [node.plan_session_id, node.id, exercise.id, exercise.name,
        hasInstruction ? nullableText(req.body.instruction) : text(exercise.instruction) || text(exercise.execution_notes) || text(exercise.aim) || null,
        exercise.image_url, exercise.video_url, dose.sets, dose.reps, dose.load, order,
        ancestry.domain?.name || null, ancestry.domain?.color || null, ancestry.domain?.icon_url || null, ancestry.domain?.short_note || null, ancestry.domain?.note || null, ancestry.domain?.node_order ?? null,
        ancestry.category?.name || null, ancestry.category?.color || null, ancestry.category?.icon_url || null, ancestry.category?.short_note || null, ancestry.category?.note || null, ancestry.category?.node_order ?? null,
        ancestry.section?.name || null, ancestry.section?.color || null, ancestry.section?.icon_url || null, ancestry.section?.short_note || null, ancestry.section?.note || null, ancestry.section?.node_order ?? null],
    );
    await snapshotExerciseMedia(runQuery,exercise.id,insertedItem.rows[0].id);
    await queueWeeklyWorkingAddition(client, req, node.plan, { sessionId: node.plan_session_id, parentId: node.id, itemId: insertedItem.rows[0].id });
    const deferred = await queueBuilderBatchExercise(client, req, node.plan, insertedItem.rows[0].id);
    await recordProgramEditUse(client, writer.checked);
    await runQuery("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, node.plan, { status: 201, deferred, addedItemId: insertedItem.rows[0].id, skipGroupSync: req.body?.deferWeeklyWorkingAddition === true });
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} }
    next(error);
  } finally { client?.release(); }
}));

async function claimBuilderCustomExercise(client, req, node) {
  const { customExerciseRequestId: requestId, deferBatchExercise, deferWeeklyWorkingAddition, syncBatch, ...payload } = req.body || {};
  if (requestId === undefined) return true;
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw Object.assign(new Error("Invalid exercise request identifier."), { status: 400 });
  }
  const orderedPayload = Object.keys(payload).sort().map(key => [key, payload[key]]);
  const payloadHash = createHash("sha256").update(JSON.stringify([node.id, orderedPayload])).digest("hex");
  const params = [node.plan.id, req.user.id, requestId];
  const inserted = await client.query(
    `insert into plans.builder_custom_exercise_requests (plan_id, actor_user_id, request_id, payload_hash)
     values ($1, $2, $3, $4) on conflict do nothing returning request_id`, [...params, payloadHash],
  );
  if (inserted.rowCount) return true;
  const { rows: [previous] } = await client.query(
    "select payload_hash from plans.builder_custom_exercise_requests where plan_id=$1 and actor_user_id=$2 and request_id=$3",
    params,
  );
  if (previous?.payload_hash === payloadHash) return false;
  throw Object.assign(new Error("That exercise request was already used for different details."), { status: 409 });
}

router.post("/nodes/:nodeId/custom-exercise", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const node = await getEditableNode(req, req.params.nodeId);
    if (!node) return res.status(404).json({ error: "Program node not found" });
    if (node.node_type !== "section") return res.status(400).json({ error: "Exercises can only be added to an exercise section." });
    const name = text(req.body?.name);
    if (!name) return res.status(400).json({ error: "Custom exercise name is required." });
    const dose = doseFields(req.body);
    const selections = mediaSelections(req.body || {});
    const workspace = await resolveExerciseWriteWorkspace(req, query);
    const dependentWords = ["programs.view", "programs.edit"];
    if (Object.values(selections).some(selection => selection.source === "asset" || selection.url)) {
      dependentWords.push("exercises.media.upload");
    }
    client=await pool.connect();const runQuery=client.query.bind(client);
    await runQuery('begin isolation level read committed');
    await runQuery("set local statement_timeout='10s'");await lockExerciseReuse(client,req.exerciseReuseGuard);
    const actor = await lockExerciseWriter(client, req, workspace, "exercises.add", dependentWords);
    if (!actor) {
      throw Object.assign(new Error("Forbidden"), { status: 403 });
    }
    // Match DELETE/apply: plan before child node, exercise and media locks.
    const { rows: [lockedPlan] } = await runQuery(
      "select id,plan_type,visibility,is_template,athlete_id as athlete_uuid from plans.plans where id=$1 for no key update",
      [node.plan.id],
    );
    if (!lockedPlan) throw refuseProgramEdit(404, "Program not found");
    const target=await runQuery('select id from plans.plan_nodes where id=$1 for update',[node.id]);
    if(!target.rowCount)throw Object.assign(new Error('Program node not found'),{status:404});
    if(!await canAccessPlan(runQuery,exerciseProgramActor(actor),node.plan.id,{editable:true}))throw Object.assign(new Error('Forbidden'),{status:403});
    const checkedProgramEdit = await combinedProgramEditIsChecked(client, actor, lockedPlan);
    if (!await claimBuilderCustomExercise(client, req, node)) {
      await runQuery("rollback");
      client.release();
      client = null;
      const fresh = await getEditablePlan(req, node.plan.id);
      if (!fresh) throw refuseProgramEdit(404, "Draft program not found");
      return res.json(await buildDraft(fresh, req));
    }
    const created = await runQuery(
      `insert into library.exercises (owner_scope, owner_user_id, created_by_user_id, exercise_code, slug, name, instruction, image_url, video_url, is_active)
       values ('user', $1, $1, concat('CUSTOM-', substring(gen_random_uuid()::text from 1 for 8)), concat('custom-', gen_random_uuid()), $2, $3, $4, $5, true)
       returning id, name, instruction, image_url, video_url`,
      [req.user.id, name, nullableText(req.body?.instruction), nullableText(req.body?.imageUrl), nullableText(req.body?.videoUrl)],
    );
    const exercise = created.rows[0];
    await bindExerciseMedia(client, { ...req, authz: actor.authz, user: actor.user }, exercise.id, req.body || {}, { creating: true });
    const order = await nextOrder("plans.plan_items", "plan_session_id", node.plan_session_id, "item_order",runQuery);
    const ancestry = await getNodeAncestryMeta(node,runQuery);
    const insertedItem=await runQuery(
      `insert into plans.plan_items (
        plan_session_id, plan_node_id, item_type, exercise_id, title, description, image_url, video_url,
        sets, reps, load, item_order, exercise_order,
        domain_name, domain_color, domain_icon_url, domain_short_note, domain_note, domain_order,
        category_name, category_color, category_icon_url, category_short_note, category_note, category_order,
        section_name, section_color, section_icon_url, section_short_note, section_note, section_order
      ) values ($1, $2, 'exercise', $3, $4, $5, $6, $7, $8, $9, $10, $11, $11,
        $12, $13, $14, $15, $16, $17,
        $18, $19, $20, $21, $22, $23,
        $24, $25, $26, $27, $28, $29) returning id`,
      [node.plan_session_id, node.id, exercise.id, exercise.name, exercise.instruction, exercise.image_url, exercise.video_url,
        dose.sets, dose.reps, dose.load, order,
        ancestry.domain?.name || null, ancestry.domain?.color || null, ancestry.domain?.icon_url || null, ancestry.domain?.short_note || null, ancestry.domain?.note || null, ancestry.domain?.node_order ?? null,
        ancestry.category?.name || null, ancestry.category?.color || null, ancestry.category?.icon_url || null, ancestry.category?.short_note || null, ancestry.category?.note || null, ancestry.category?.node_order ?? null,
        ancestry.section?.name || null, ancestry.section?.color || null, ancestry.section?.icon_url || null, ancestry.section?.short_note || null, ancestry.section?.note || null, ancestry.section?.node_order ?? null],
    );
    await snapshotExerciseMedia(runQuery,exercise.id,insertedItem.rows[0].id);
    await queueWeeklyWorkingAddition(client, req, node.plan, { sessionId: node.plan_session_id, parentId: node.id, itemId: insertedItem.rows[0].id });
    const deferred = await queueBuilderBatchExercise(client, req, node.plan, insertedItem.rows[0].id);
    await recordExerciseWriterUse(client, actor.workspace);
    await recordProgramEditUse(client, checkedProgramEdit);
    await runQuery('commit');client.release();client=null;
    return await respondWithDraft(req, res, req.user, node.plan, { status: 201, deferred, addedItemId: insertedItem.rows[0].id, skipGroupSync: req.body?.deferWeeklyWorkingAddition === true });
  } catch (error) { if(client)await client.query('rollback').catch(()=>{});next(error); } finally {client?.release();}
}));

// Source resolved with READ/copy access (getCopySourceNode), not edit
// access - a coach doesn't need to be able to EDIT the plan they're
// copying a node FROM, only the one they're pasting INTO (targetSession,
// still getEditableSession/write-access, unchanged). Widening this from
// getEditableNode (its original, same-plan-only shape) is what makes the
// existing same-plan node clipboard/paste mechanism (builder-copy-node /
// renderNodePasteButton) work for a node picked from another plan too,
// with no new clipboard type or paste UI needed - the picker just sets the
// exact same clipboard shape same-plan copy already uses.
router.post("/nodes/:nodeId/copy", withBatchReuseGuard(async (req, res, next) => {
  let client;
  try {
    const source = await getCopySourceNode(req, req.params.nodeId);
    const targetSession = await getEditableSession(req, req.body?.targetSessionId);
    if (!source || !targetSession) return res.status(404).json({ error: "Source node or target session not found" });
    const targetParentId = nullableText(req.body?.targetParentId);
    if (targetParentId && !(await isNodeInSession(targetParentId, targetSession.id))) return res.status(400).json({ error: "Target parent is outside target session." });
    if (!(await isAllowedNodePlacement(targetSession.id, targetParentId, source.node_type))) {
      return res.status(400).json({ error: "Choose a compatible target for this copied structure." });
    }
    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    const writer = await lockProgramEditActor(client, req);
    const sourceAndDestination = [...new Set([source.plan.id, targetSession.plan.id])].sort();
    const locked = await client.query("select id from plans.plans where id=any($1::uuid[]) order by id for no key update", [sourceAndDestination]);
    if (locked.rowCount !== sourceAndDestination.length) throw refuseProgramEdit(404, "Source node or target session not found");
    await lockCopyTargetPlan(client, targetSession.plan.id, { sessionId: targetSession.id });
    await assertProgramEditTargets(client, writer, [targetSession.plan]);
    const runQuery = client.query.bind(client);
    const refreshed = await getCopySourceNode(writer.sourceActor, source.id, runQuery);
    if (!refreshed || refreshed.plan.id !== source.plan.id) throw refuseProgramEdit(404, "Source node or target session not found");
    if (targetParentId && !(await isNodeInSession(targetParentId, targetSession.id, runQuery))) {
      throw refuseProgramEdit(400, "Target parent is outside target session.");
    }
    if (!(await isAllowedNodePlacement(targetSession.id, targetParentId, refreshed.node_type, runQuery))) {
      throw refuseProgramEdit(400, "Choose a compatible target for this copied structure.");
    }
    const newNodeId = await copyNodeTree(source.id, targetSession.id, targetParentId, client.query.bind(client));
    await assertExerciseReuseAllowed(client, req.user.id, { nodeIds: [newNodeId], guard: req.exerciseReuseGuard });
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    client.release();
    client = null;
    return await respondWithDraft(req, res, req.user, targetSession.plan, { status: 201 });
  } catch (error) {
    if (client) { try { await client.query("rollback"); } catch {} }
    next(error);
  } finally { client?.release(); }
}));

router.patch("/items/:itemId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const item = await getEditableItem(req, req.params.itemId);
    if (!item) return res.status(404).json({ error: "Program item not found" });
    // An instruction the request does not name stays as it is: the Builder
    // sends it only once the coach has typed in it, so an instruction shown
    // in English is never written back over the stored text.
    const descriptionSent = Object.hasOwn(req.body || {}, "description");
    const dose = doseFields(req.body);
    const deferredGroupPatch = req.body?.deferWeeklyWorkingItemPatch === true;
    let itemPatch;
    const updated = await withProgramChildEdit(req, item, getEditableItem, async (client, current) => {
      const additive = (deferredGroupPatch || wantsBatchSync(req, current.plan)) && await isAdditiveWeeklyBatch(client, current.plan);
      if (deferredGroupPatch && (!additive || process.env.BUILDER_WEEKLY_WORKING_DRAFT !== "1" || current.plan.status !== "draft" || current.plan.is_edit_draft)) {
        throw Object.assign(new Error("The working draft is unavailable. Reopen this plan before editing the group."), { status: 409, code: "builder_batch_exercise_conflict" });
      }
      if (additive) {
        await lockWeeklyGroupPublication(client, current.plan);
        const { rows: [before] } = await client.query("select sets,reps,load,description from plans.plan_items where id=$1", [current.id]);
        const values = { ...dose, description: nullableText(req.body?.description) };
        const fields = Object.fromEntries(Object.entries(values).filter(([key, value]) => Object.hasOwn(req.body || {}, key) && before[key] !== value));
        itemPatch = current.id;
        if (Object.keys(fields).length) {
          const overlap = await client.query(
            `select 1 from plans.builder_weekly_group_items source
             join plans.builder_weekly_group_items sibling on sibling.group_item_id=source.group_item_id and sibling.item_id<>source.item_id
             join plans.builder_pending_weekly_item_patches pending on pending.item_id=sibling.item_id
             where source.item_id=$1 and pending.fields ?| $2::text[] limit 1`, [current.id, Object.keys(fields)],
          );
          if (overlap.rowCount) throw Object.assign(new Error("Another draft has a pending group edit to this exercise field. Retry it before making this change."), {
            status: 409, code: "builder_batch_exercise_conflict",
          });
          const saved = await client.query(
            `insert into plans.builder_pending_weekly_item_patches as pending (item_id,fields)
             select item_id,$2::jsonb from plans.builder_weekly_group_items where item_id=$1
             on conflict (item_id) do update set fields=pending.fields || excluded.fields returning item_id`, [current.id, fields],
          );
          if (deferredGroupPatch && !saved.rowCount) {
            const queued = await client.query("select 1 from plans.builder_weekly_working_additions where plan_id=$1 and item_id=$2", [current.plan.id, current.id]);
            if (!queued.rowCount) throw Object.assign(new Error("This exercise has no confirmed copies in the group. Edit it for this athlete only."), { status: 409, code: "builder_batch_exercise_conflict" });
          }
        }
        for (const field of Object.keys(dose)) {
          if (!Object.hasOwn(req.body || {}, field)) dose[field] = before[field];
        }
      }
      return client.query(
      `update plans.plan_items set sets = $2, reps = $3, load = $4,
         description = case when $6::boolean then $5 else description end, updated_at = now() where id = $1
       returning id, exercise_id, title, sets, reps, load, description`,
      [current.id, dose.sets, dose.reps, dose.load, nullableText(req.body?.description), descriptionSent],
      );
    });
    if (req.body?.responseMode === "item" && !deferredGroupPatch && !wantsBatchSync(req, item.plan)) {
      const row = updated.rows[0];
      if (!row) return res.status(404).json({ error: "Program item not found" });
      await decoratePlanItemEnglish([row], query);
      return res.json({ planId: item.plan.id, item: { id: row.id, sets: row.sets || "", reps: row.reps || "", load: row.load || "", description: row.description || "", titleEn: row.title_en, descriptionEn: row.description_en } });
    }
    return await respondWithDraft(req, res, req.user, item.plan, { itemPatch, skipGroupSync: deferredGroupPatch });
  } catch (error) { next(error); }
}));

router.post("/items/:itemId/move", withBatchReuseGuard(async (req, res, next) => {
  try {
    const item = await getEditableItem(req, req.params.itemId);
    if (!item) return res.status(404).json({ error: "Program item not found" });
    const anchorItemId = text(req.body?.anchorItemId).toLowerCase();
    const placement = text(req.body?.placement);
    if (anchorItemId || placement) {
      if (!UUID_RE.test(anchorItemId) || !["before", "after"].includes(placement) || anchorItemId === item.id) {
        return res.status(400).json({ error: "A different exercise and a placement are required." });
      }
      await withProgramChildEdit(req, item, getEditableItem, async (client, current) => {
        const { rows } = await client.query(
          `select id, item_order from plans.plan_items
           where plan_node_id = $1 order by item_order nulls last, id`,
          [current.plan_node_id],
        );
        const fromIndex = rows.findIndex(row => row.id === current.id);
        const anchorIndex = rows.findIndex(row => row.id === anchorItemId);
        if (fromIndex < 0 || anchorIndex < 0) {
          throw refuseProgramEdit(409, "The section changed. Refresh it and try again.");
        }
        const targetIndex = anchorIndex + Number(placement === "after") - Number(fromIndex < anchorIndex);
        if (targetIndex === fromIndex) return false;

        const orders = rows.map(row => row.item_order);
        const [moved] = rows.splice(fromIndex, 1);
        rows.splice(targetIndex, 0, moved);
        // Reuse distinct numeric slots. Sections with legacy ties or empty
        // order values need a fresh sequence so the saved order is stable.
        const reuseOrders = orders.every(order => order !== null) && new Set(orders).size === orders.length;
        const first = reuseOrders ? Math.min(fromIndex, targetIndex) : 0;
        const last = reuseOrders ? Math.max(fromIndex, targetIndex) + 1 : rows.length;
        await client.query(
          `update plans.plan_items p set item_order = moved.item_order, updated_at = now()
           from unnest($1::uuid[], $2::numeric[]) as moved(id, item_order)
           where p.id = moved.id`,
          [rows.slice(first, last).map(row => row.id), reuseOrders ? orders.slice(first, last) : rows.map((_, index) => index + 1)],
        );
      });
      return await respondWithDraft(req, res, req.user, item.plan);
    }
    const direction = text(req.body?.direction);
    if (!['up', 'down'].includes(direction)) return res.status(400).json({ error: "Move direction is required." });
    const comparator = direction === 'up' ? '<' : '>';
    const sort = direction === 'up' ? 'desc' : 'asc';
    await withProgramChildEdit(req, item, getEditableItem, async (client, current) => {
      const neighborResult = await client.query(
        `select id, item_order from plans.plan_items where plan_node_id = $1 and item_order ${comparator} $2 order by item_order ${sort} limit 1`,
        [current.plan_node_id, current.item_order],
      );
      const neighbor = neighborResult.rows[0];
      if (!neighbor) return false;
      await client.query(
        `update plans.plan_items set item_order = case when id = $1 then $2::numeric when id = $3 then $4::numeric end, updated_at = now() where id in ($1, $3)`,
        [current.id, neighbor.item_order, neighbor.id, current.item_order],
      );
    });
    return await respondWithDraft(req, res, req.user, item.plan);
  } catch (error) { next(error); }
}));

router.delete("/items/:itemId", withBatchReuseGuard(async (req, res, next) => {
  try {
    const item = await getEditableItem(req, req.params.itemId);
    if (!item) return res.status(404).json({ error: "Program item not found" });
    await withProgramChildEdit(req, item, getEditableItem, (client, current) =>
      client.query("delete from plans.plan_items where id = $1", [current.id]));
    return await respondWithDraft(req, res, req.user, item.plan);
  } catch (error) { next(error); }
}));

async function buildSubmitResponse(req, plan) {
  // Save exits Builder; Assign and older clients still need the complete tree.
  if (req.body?.responseMode !== "summary") return buildDraft(plan, req);
  return {
    saved: true,
    plan: {
      id: plan.id,
      planType: plan.plan_type,
      weekStart: plan.week_start || "",
      name: plan.name,
      isTemplate: plan.is_template,
      athleteId: plan.athlete_source_external_id || plan.athlete_id || "",
      status: plan.status,
      isEditDraft: Boolean(plan.is_edit_draft),
    },
  };
}

async function draftRpeSettingsOffered(plan, req) {
  if (plan.plan_type !== "weekly" || !isEditableDraftPlan(plan)) return false;
  const authz = req.authz;
  if (![authz?.platformRoles, authz?.clubRoles, authz?.teamRoles].every(Array.isArray)) return false;
  const scope = await resolveBuilderRpeWorkspace({ query }, req);
  if (!programRpeSettingsOffered(req.authz, scope)) return false;
  if (scope.type === "platform") return true;
  const { rows: [owner] } = await query("select * from training_load.plan_workspace_ownership where plan_id=$1", [plan.id]);
  return mayChangeDraftRpe(scope, plan.plan_type, owner);
}

async function buildDraft(plan, req) {
  const result = await query(
    `select pd.id as block_id, pd.block_index, pd.block_name, pd.block_type, pd.date, pd.day_order, pd.day_note,
            ps.id as session_id, gs.group_session_id, ps.am_pm, ps.bta, ps.session_time, ps.session_order, ps.name as session_name, ps.rpe_enabled, ps.training_load_enabled,
            training_load.planned_rpe_actionable(pd.plan_id, pd.date, ps.training_load_enabled, ps.rpe_enabled, ps.rpe_explicit) as rpe_requested,
            pn.id as node_id, pn.parent_id, pn.node_type, pn.name as node_name, pn.color, pn.icon_url, pn.short_note, pn.note, pn.node_order,
            pi.id as item_id, pi.exercise_id, pi.title, pi.description, pi.image_url, pi.video_url, pi.sets, pi.reps, pi.load, pi.item_order
     from plans.plan_days pd
     left join plans.plan_sessions ps on ps.plan_day_id = pd.id
     left join plans.builder_weekly_group_sessions gs on gs.session_id = ps.id and gs.plan_id = pd.plan_id
     left join plans.plan_nodes pn on pn.plan_session_id = ps.id
     left join plans.plan_items pi on pi.plan_node_id = pn.id
     where pd.plan_id = $1
     order by pd.block_order nulls last, pd.block_index, ps.session_order nulls last, pn.node_order nulls last, pi.item_order nulls last`, [plan.id],
  );
  await decorateMediaRows(result.rows,'plan_item',query);
  await decoratePlanItemEnglish(result.rows, query);
  const blocks = new Map();
  result.rows.forEach((row) => {
    if (!blocks.has(row.block_id)) blocks.set(row.block_id, {
      id: row.block_id, index: row.block_index,
      name: row.block_type === WEEKLY_BLOCK_TYPE ? templateDayLabel(row.block_index) : row.block_name,
      type: row.block_type, date: row.date || "", dayOrder: Number(row.day_order || 0), note: row.day_note, sessions: [],
    });
    const block = blocks.get(row.block_id);
    if (!row.session_id) return;
    let session = block.sessions.find((value) => value.id === row.session_id);
    if (!session) { session = { id: row.session_id, ...(row.group_session_id ? { builderGroupSessionId: row.group_session_id } : {}), amPm: row.am_pm || "", bta: row.bta || "", time: row.session_time ? String(row.session_time).slice(0, 5) : "", name: row.session_name || "", rpeEnabled: row.rpe_enabled !== false, ...(plan.plan_type === "weekly" && !plan.is_template ? { rpeRequested: row.rpe_requested === true } : {}), trackingEnabled: row.training_load_enabled === true, nodes: [] }; block.sessions.push(session); }
    if (!row.node_id) return;
    let node = session.nodes.find((value) => value.id === row.node_id);
    if (!node) {
      node = { id: row.node_id, parentId: row.parent_id || "", type: row.node_type, name: row.node_name, color: row.color || "", iconUrl: row.icon_url || "", shortNote: row.short_note || "", note: row.note || "", order: Number(row.node_order || 0), items: [] };
      session.nodes.push(node);
    }
    if (row.item_id) node.items.push({ ...(row.media?{media:row.media}:{}),id: row.item_id, exerciseId: row.exercise_id, title: row.title, description: row.description || "", titleEn: row.title_en, descriptionEn: row.description_en, imageUrl: row.image_url || "", videoUrl: row.video_url || "", sets: row.sets || "", reps: row.reps || "", load: row.load || "", itemOrder: Number(row.item_order || 0) });
  });
  const blockList = [...blocks.values()];
  const isWeeklyTemplate = plan.plan_type === "program" && blockList.length > 0 && blockList.every((block) => block.type === WEEKLY_BLOCK_TYPE);
  const batch = await loadBuilderBatch(plan, req);
  let calendarReceipt;
  if (plan.plan_type === "weekly" && plan.status === "active" && batch) {
    const { rows: [receipt] } = await query(`select plan_ids as "planIds", group_session_ids as "groupSessionIds"
      from plans.builder_weekly_calendar_receipts where source_plan_id=$1 and actor_user_id=$2`, [plan.id, req.user.id]);
    const visibleActivePlans = new Set(batch.plans.filter(member => member.status === "active").map(member => member.id));
    if (receipt?.planIds.every(id => visibleActivePlans.has(id))) calendarReceipt = receipt;
  }
  const hasDraftBatch = plan.status === "draft" && !plan.is_edit_draft && Boolean(batch);
  const batchExercisePreview = hasDraftBatch && plan.plan_type === "program" && process.env.BUILDER_BATCH_EXERCISE_PREVIEW === "1";
  const batchWeeklySessionPreview = hasDraftBatch && plan.plan_type === "weekly" && process.env.BUILDER_BATCH_WEEKLY_PREVIEW === "1";
  const itemPatchIntent = hasDraftBatch && plan.plan_type === "weekly" ? await loadWeeklyItemPatchIntent(query, plan.id) : null;
  const pending = hasDraftBatch ? (await query(
    `select plan_id=$1 as current_plan, case when plan_id=$1 then md5(case when cardinality(session_ids)=0 then array_to_string(item_ids, ',') else array_to_string(session_ids, ',') || '|weekly' end) end as pending_token
      from plans.builder_pending_batch_exercises where batch_id=$2 and plan_id=any($3::uuid[])`,
    [plan.id, plan.builder_batch_id, batch.plans.map(member => member.id)],
  )).rows[0] : null;
  const workingPreview = hasDraftBatch && plan.plan_type === "weekly" && process.env.BUILDER_WEEKLY_WORKING_DRAFT === "1";
  const workingItemPreview = workingPreview && await isAdditiveWeeklyBatch({ query }, plan);
  const pristineWorkingPreview = workingPreview && !workingItemPreview && await pristineWeeklyWorkingDraftTargets(
    query, plan, batch.plans.filter(member => member.status === "draft" && member.id !== plan.id).map(member => member.id),
  );
  return {
    ...(pristineWorkingPreview && process.env.BUILDER_CALENDAR_WORKING_DRAFT === "1" ? { weeklyCalendarWorkingDraft: true } : {}),
    ...(calendarReceipt ? { calendarReceipt } : {}),
    ...(itemPatchIntent?.token ? { batchItemPatchToken: itemPatchIntent.token } : {}),
    ...(workingPreview ? (workingItemPreview ? { weeklyWorkingDraftItemPatches: true }
      : pristineWorkingPreview ? { weeklyWorkingDraft: true } : { weeklyWorkingDraftUnavailable: true }) : {}),
    ...(hasDraftBatch && (batchExercisePreview || batchWeeklySessionPreview || pending) ? {
      batchExercisePreview, batchWeeklySessionPreview,
      batchSyncPending: pending?.current_plan === true,
      batchSyncPendingElsewhere: pending?.current_plan === false,
      ...(pending?.pending_token ? { batchSyncPendingToken: pending.pending_token } : {}),
    } : {}),
    plan: {
      id: plan.id,
      planType: plan.plan_type,
      // A weekly program template (docs/ai/weekly-program-template-plan.md):
      // its blocks are whole template weeks.
      templateKind: plan.plan_type !== "program" ? "" : (isWeeklyTemplate ? "weekly" : "blocks"),
      // A creator can resume a draft outside its editing workspace. Only a navigation
      // hint, never an authorization decision. Writes still check the locked owner.
      ...(isWeeklyTemplate && plan.template_edit_workspace ? { editWorkspaceType: plan.template_edit_workspace } : {}),
      weekCount: isWeeklyTemplate ? Math.ceil(Math.max(...blockList.map((block) => Number(block.index) || 0)) / 7) : 0,
      weekStart: plan.week_start || "",
      name: plan.name,
      note: plan.note || "",
      iconUrl: plan.icon_url || "",
      color: plan.color || "",
      coverImageUrl: plan.cover_image_url || "",
      programCoverUploadAvailable: Boolean(programCoverStore),
      visibility: plan.visibility || "private",
      isTemplate: plan.is_template,
      athleteId: plan.athlete_source_external_id || plan.athlete_id || "",
      athleteName: plan.athlete_name || "",
      status: plan.status,
      isEditDraft: Boolean(plan.is_edit_draft),
      editSourcePlanId: plan.edit_source_plan_id || "",
      batchId: plan.builder_batch_id || "",
      // Training Activity Integration 2A: this Weekly plan's own defaults
      // for a BRAND-NEW session's initial tracking/RPE state (see
      // POST /blocks/:blockId/sessions above) - never re-derived from
      // existing sessions, only ever read/changed through this field and
      // PATCH /plans/:planId/training-load-settings below.
      trackTrainingLoadDefault: Boolean(plan.track_training_load_default),
      requestRpeDefault: Boolean(plan.request_rpe_default),
      canEditRpeSettings: await draftRpeSettingsOffered(plan, req),
    },
    blocks: blockList,
    batch,
  };
}

function wantsBatchSync(req, plan) {
  return Boolean(
    !plan?.is_edit_draft &&
    (req.body?.syncBatch === true || req.body?.syncBatch === "true" || req.query?.syncBatch === "1"),
  );
}

function canDeferWeeklySession(req, plan) {
  return process.env.BUILDER_BATCH_WEEKLY_PREVIEW === "1" && req.body?.deferBatchSession === true
    && plan.plan_type === "weekly" && plan.status === "draft" && !plan.is_edit_draft
    && plan.created_by_user_id === req.user.id;
}

async function claimWeeklySessionRequest(client, req, block) {
  const { weeklySessionRequestId: requestId, amPm, bta, time, name } = req.body ?? {};
  if (requestId === undefined) return false;
  if (block.plan.plan_type !== "weekly" || typeof requestId !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw Object.assign(new Error("Invalid session request identifier."), { status: 400 });
  }
  const hash = createHash("sha256").update(JSON.stringify([block.id, amPm, bta, time, name])).digest("hex");
  return claimWeeklyBuilderRequest(client, block.plan.id, req.user.id, requestId, hash);
}

async function claimWeeklyWorkingAdditionRequest(client, req, plan, kind, targetId) {
  const { weeklyWorkingAdditionRequestId: requestId, deferWeeklyWorkingAddition, syncBatch, ...fields } = req.body ?? {};
  if (requestId === undefined && deferWeeklyWorkingAddition !== true) return false;
  if (plan.plan_type !== "weekly" || typeof requestId !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw Object.assign(new Error("Invalid group addition request identifier."), { status: 400 });
  }
  const payload = Object.keys(fields).sort().map(key => [key, fields[key]]);
  const hash = createHash("sha256").update(JSON.stringify([kind, targetId, payload])).digest("hex");
  return claimWeeklyBuilderRequest(client, plan.id, req.user.id, requestId, hash);
}

async function claimWeeklyBuilderRequest(client, planId, actorId, requestId, hash) {
  const params = [planId, actorId, requestId];
  const saved = await client.query(
    `insert into plans.builder_weekly_session_requests (plan_id, actor_user_id, request_id, payload_hash)
     values ($1,$2,$3,$4) on conflict do nothing returning request_id`, [...params, hash],
  );
  if (saved.rowCount) return false;
  const { rows: [receipt] } = await client.query(
    "select payload_hash from plans.builder_weekly_session_requests where plan_id=$1 and actor_user_id=$2 and request_id=$3",
    params,
  );
  if (receipt?.payload_hash === hash) return true;
  throw Object.assign(new Error("That request already has different details."), { status: 409 });
}

async function queueBuilderBatchExercise(client, req, plan, itemId) {
  if (process.env.BUILDER_BATCH_EXERCISE_PREVIEW !== "1" || req.body?.deferBatchExercise !== true
      || !wantsBatchSync(req, plan) || plan.plan_type !== "program" || !plan.builder_batch_id) return false;
  return queueBuilderBatchChange(client, req, plan, itemId, "item");
}

async function queueBuilderBatchChange(client, req, plan, id, kind) {
  const { rows: [current] } = await client.query(
    "select builder_batch_id from plans.plans where id=$1 and created_by_user_id=$2 and status='draft'",
    [plan.id, req.user.id],
  );
  if (!current?.builder_batch_id) return false;
  if (kind === "session") {
    await lockWeeklyGroupPublication(client, { ...plan, builder_batch_id: current.builder_batch_id });
    const published = await client.query(
      `select 1 from plans.plans where builder_batch_id=$1 and status='active'
         and coalesce(is_active,true) and not coalesce(is_edit_draft,false) limit 1`, [current.builder_batch_id],
    );
    if (published.rowCount) {
      throw Object.assign(new Error("A plan in this group has already been published. This session was not added to the group."), {
        status: 409, code: "builder_batch_exercise_conflict",
      });
    }
  }
  const saved = await client.query(
    `insert into plans.builder_pending_batch_exercises as pending (plan_id, batch_id, item_ids, session_ids)
     values ($1, $2, $3::uuid[], $4::uuid[])
     on conflict (batch_id) do update set item_ids = pending.item_ids || excluded.item_ids,
       session_ids = pending.session_ids || excluded.session_ids
     where pending.plan_id = excluded.plan_id
     returning plan_id`, [plan.id, current.builder_batch_id, kind === "item" ? [id] : [], kind === "session" ? [id] : []],
  );
  if (!saved.rowCount) throw refuseProgramEdit(409, "Another athlete's draft has group changes pending.");
  if (kind === "session") {
    await client.query("insert into plans.builder_weekly_additive_batches (batch_id) values ($1) on conflict do nothing", [current.builder_batch_id]);
  }
  return true;
}

async function respondWithDraft(req, res, user, plan, options = {}) {
  const measure = (phase, work) => options.timing ? options.timing.measure(phase, work) : work();
  const currentPlan = await measure("response", () => getEditablePlan(req, plan.id));
  const targetPlan = currentPlan || plan;
  // getEditablePlan() only needs to be called again if syncBatchFromPlan()
  // actually ran and could have changed the plan row it reads back (e.g.
  // builder_batch_id) - on every other mutation (the overwhelming majority)
  // targetPlan is already fresh, so re-fetching it a second time here was a
  // redundant round-trip on every single Builder edit.
  let freshPlan = targetPlan;
  let batchRpeRefused = false;
  let batchEditRefused = false;
  if (!options.deferred && !options.skipGroupSync && wantsBatchSync(req, targetPlan)) {
    try {
      await measure("batch", () => syncBatchFromPlan(targetPlan, req, req.exerciseReuseGuard, options.weeklySessionId, options.timing, options));
      freshPlan = await measure("response", () => getEditablePlan(req, targetPlan.id));
    } catch (error) {
      if (["program_edit_scope", "builder_batch_exercise_conflict"].includes(error?.code)) batchEditRefused = true;
      else if (["program_rpe_scope", "rpe_sibling_unmatched", "rpe_recovery_required"].includes(error?.code)) batchRpeRefused = true;
      else throw error;
    }
  }
  const draft = await measure("response", () => buildDraft(freshPlan || targetPlan, req));
  if (options.deferred) draft.batchSyncPending = true;
  if (batchEditRefused) draft.batchSyncMessage = "The draft was saved. The other plans could not be updated.";
  if (batchRpeRefused) draft.batchSyncMessage = "The draft was saved. The other plans did not take its RPE settings.";
  if (options.status) res.status(options.status);
  return options.timing ? options.timing.json(draft) : res.json(draft);
}

async function removeEmptyDraftOnSubmit(user, plan, req) {
  if (plan.is_edit_draft || plan.source_type !== "builder" || plan.status !== "draft") return null;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockExerciseReuse(client, req.exerciseReuseGuard);
    await beginBuilderRpeProvenance(client);
    const writer = await lockProgramEditActor(client, req, { requireEdit: false });
    const targets = wantsBatchSync(req, plan) && plan.builder_batch_id
      ? await client.query(
        `select id
         from plans.plans
         where builder_batch_id = $1
           and created_by_user_id = $2
           and source_type = 'builder'
           and status = 'draft'
           and coalesce(is_active, true)
           and not coalesce(is_edit_draft, false)`,
        [plan.builder_batch_id, user.id],
      )
      : { rows: [{ id: plan.id }] };
    const deletedIds = [];
    for (const target of targets.rows.sort((a, b) => a.id.localeCompare(b.id))) {
      await checkFirstRpeSubmit(client, req, target.id, { emptyCheck: () => plan.plan_type === "weekly"
        ? planHasWeeklyTrainingContentWithClient(client, target.id)
        : planHasBuilderContentWithClient(client, target.id) });
      const eligible = await client.query(
        "select 1 from plans.plans where id=$1 and status='draft' and source_type='builder' and not coalesce(is_edit_draft,false) for update", [target.id],
      );
      if (!eligible.rowCount) continue;
      const hasContent = plan.plan_type === "weekly"
        ? await planHasWeeklyTrainingContentWithClient(client, target.id)
        : await planHasBuilderContentWithClient(client, target.id);
      if (hasContent) continue;
      await lockWeeklyGroupPublication(client, plan);
      await assertCalendarCanLinkBuilderBatch(client, req, plan);
      if (!wantsBatchSync(req, plan)) await assertNoPendingBuilderGroupChanges(client, plan.builder_batch_id);
      await assertProgramEditTargets(client, writer, [target]);
      await deletePlanTreeWithClient(client, target.id);
      deletedIds.push(target.id);
    }
    if (!deletedIds.length) {
      await client.query("rollback");
      return null;
    }
    await recordProgramEditUse(client, writer.checked);
    await client.query("commit");
    if (!deletedIds.includes(plan.id)) return null;
    return {
      deleted: true,
      empty: true,
      planId: plan.id,
      deletedIds,
      message: "Empty draft was not saved.",
    };
  } catch (error) {
    try { await client.query("rollback"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

// Training load hardening: batch-sync deletes-and-recreates a sibling's
// ENTIRE session tree from the source plan's own current content, always
// minting a fresh logical_session_id for every recreated session (never
// the source's own - that would make a DIFFERENT athlete's session look
// like it shares identity with the source athlete's one). That's exactly
// right for the ONLY scenario this mechanism was ever meant for: keeping
// not-yet-published sibling DRAFTS in sync with each other while a coach
// is still building a batch-assigned plan, before any of them has a real
// athlete-facing history yet. It is never safe once a sibling is ACTIVE
// (published) - an athlete could already have submitted real RPE against
// one of its real sessions, and wiping the tree would silently orphan
// that result and re-open the recreated session for a second, duplicate
// submission (training_load.session_feedback has no way to know the
// recreated session is "the same" one, since batch-sync never attempts
// the live<->edit-draft style identity-preservation applyEditDraft's own
// round trip does). So this only ever targets DRAFT siblings - an ACTIVE
// or ARCHIVED one is never touched, regardless of what the source plan's
// own status is.
// Correction round 4: source + every draft sibling's own plans.plans row
// is now locked FOR UPDATE, in ascending id order, as the FIRST thing
// this does - the one shared deterministic lock order every caller that
// ever needs more than one plans.plans row in a single transaction must
// use (lockDraftPlanOrReject's own header comment documents the single-
// row half of this; this is its multi-row counterpart). Ascending id
// order is what makes two concurrent batch operations - or a batch
// operation racing a single-plan settings/session PATCH's own lock on
// exactly one of these same ids - deadlock-free by construction: neither
// side can ever be holding row B while waiting on row A if the other is
// holding row A while waiting on row B, because both always acquire in
// the same sorted order.
//
// builder_batch_id is read once, unlocked, purely to DISCOVER the
// candidate id set - it is immutable once a plan is created (nothing in
// this app ever changes it afterward), so reading it before the lock is
// safe; every value actually WRITTEN below comes from a row re-read
// fresh AFTER its own lock is acquired, never from this discovery read.
// `members: "live"` (docs/ai/builder-batch-edit-plan.md section 2): the same
// discovery and the same ascending order, for applying an edit of a published
// batch. The candidates are the batch's plans created by the SOURCE plan's
// creator (immutable, like builder_batch_id), whoever saves; the siblings
// returned are the active ones. Rights are checked per member after the locks
// by the caller, never by this filter.
async function lockBatchPlansForUpdate(client, sourcePlanId, user, { members = "draft" } = {}) {
  const candidates = await client.query(
    `select id from plans.plans
     where (id = $1 or builder_batch_id = (select builder_batch_id from plans.plans where id = $1))
       and created_by_user_id = ${members === "live" ? "(select created_by_user_id from plans.plans where id = $1)" : "$2"}
       and coalesce(is_active, true)
       and not coalesce(is_edit_draft, false)`,
    members === "live" ? [sourcePlanId] : [sourcePlanId, user.id],
  );
  const ids = candidates.rows.map((row) => String(row.id)).sort();
  if (!ids.length) return { sourceRow: null, siblingRows: [] };
  const locked = await client.query(
    `select id, builder_batch_id, created_by_user_id, athlete_id, plan_type, week_start, name, note, icon_url, color,
            start_date, duration_days, status, track_training_load_default, request_rpe_default
       from plans.plans where id = any($1::uuid[]) order by id for update`,
    [ids],
  );
  const rowsById = new Map(locked.rows.map(row => [String(row.id), row]));
  const sourceRow = rowsById.get(String(sourcePlanId)) || null;
  if (!sourceRow?.builder_batch_id) return { sourceRow, siblingRows: [] };
  // Matches syncBatchFromPlan's own original filter exactly: only a
  // DRAFT sibling is ever synced/activated/discarded here - see this
  // section's own header comment above for why an already-ACTIVE
  // sibling (a retried Submit landing after the first one already
  // published everything) must never be touched again.
  const wanted = members === "live" ? "active" : "draft";
  const siblingRows = [...rowsById.values()].filter((row) => String(row.id) !== String(sourceRow.id) && row.status === wanted);
  return { sourceRow, siblingRows };
}

// Training load hardening: batch-sync deletes-and-recreates a sibling's
// ENTIRE session tree from the source plan's own current content, always
// minting a fresh logical_session_id for every recreated session (never
// the source's own - that would make a DIFFERENT athlete's session look
// like it shares identity with the source athlete's one). That's exactly
// right for the ONLY scenario this mechanism was ever meant for: keeping
// not-yet-published sibling DRAFTS in sync with each other while a coach
// is still building a batch-assigned plan, before any of them has a real
// athlete-facing history yet. It is never safe once a sibling is ACTIVE
// (published) - an athlete could already have submitted real RPE against
// one of its real sessions, and wiping the tree would silently orphan
// that result and re-open the recreated session for a second, duplicate
// submission (training_load.session_feedback has no way to know the
// recreated session is "the same" one, since batch-sync never attempts
// the live<->edit-draft style identity-preservation applyEditDraft's own
// round trip does). So this only ever targets DRAFT siblings - an ACTIVE
// or ARCHIVED one is never touched, regardless of what the source plan's
// own status is.
//
// Pure content/metadata sync - no activation, no emptiness check, no
// notification. Shared by both syncBatchFromPlan (the standalone
// /sync-batch route, its own transaction) and syncAndActivateBatchWithClient
// (Submit, the caller's already-open transaction) - the ONE place this
// copy logic is ever written, never duplicated between them.
async function syncBatchContentWithClient(client, sourceRow, siblingRows, guard = null, provenance = null, itemIds = null, weeklySessionId = null, pendingWeeklyIds = null, { preservePlanSettings = false, recordCalendarCopies = false } = {}) {
  await lockExerciseReuse(client, guard);
  if (!siblingRows.length) return;
  if (sourceRow.builder_batch_id) {
    const conflict = await client.query(
      "select 1 from plans.builder_pending_batch_exercises where batch_id=$1 and plan_id<>$2",
      [sourceRow.builder_batch_id, sourceRow.id],
    );
    if (conflict.rowCount) throw refuseProgramEdit(409, "Another athlete's draft has group changes pending.");
  }
  const appended = itemIds && sourceRow.status === "draft" && sourceRow.plan_type === "program"
    && !provenance?.sessionLineage?.size && !provenance?.planEffects?.size
    && await appendBuilderBatchExercises(client, sourceRow.id, siblingRows.map(row => row.id), itemIds);
  if (itemIds && !appended) {
    throw Object.assign(new Error("Group update paused because another draft differs. Review it before saving the group."), {
      status: 409, code: "builder_batch_exercise_conflict",
    });
  }
  // Reuse the locked source's raw rows. Each sibling still gets its own
  // destination IDs and exercise media checks.
  const weeklyIds = pendingWeeklyIds ?? (weeklySessionId ? [weeklySessionId] : []);
  const newWeeklyCopies = weeklyIds.length > 0 && sourceRow.status === "draft" && sourceRow.plan_type === "weekly"
    && !provenance?.sessionLineage?.size && !provenance?.planEffects?.size
    && await appendWeeklyBatchSession(client, sourceRow.id, siblingRows.map(row => row.id), weeklyIds, { preserveIndividual: Boolean(pendingWeeklyIds) });
  if (pendingWeeklyIds && !newWeeklyCopies) {
    throw Object.assign(new Error("Group update paused because a draft differs. Your sessions are still saved."), {
      status: 409, code: "builder_batch_exercise_conflict",
    });
  }
  let sourceTree = null;
  if (!appended && !newWeeklyCopies && siblingRows.length > 1) {
    const loadTree = sourceRow.plan_type === "weekly" ? loadWeeklyCopyTree : loadProgramTree;
    sourceTree = await loadTree(client, sourceRow.id);
  }
  const weeklyTargets = sourceTree && sourceRow.plan_type === "weekly" && !preservePlanSettings
    ? await prepareWeeklyBatchTargets(client, sourceRow, siblingRows)
    : null;
  const calendarCopies = [];
  const calendarSources = new Set();
  for (const sibling of appended ? [] : siblingRows) {
    let copies;
    if (newWeeklyCopies) {
      copies = newWeeklyCopies.get(sibling.id);
    } else if (sourceRow.plan_type === "weekly") {
      copies = await copyWeeklyPlanTree(client, sourceRow.id, sibling.id, sibling.week_start || sourceRow.week_start, {
        sourceTree, copyExplicit: true, precreatedDays: preservePlanSettings ? await readWeeklyCopyDays(client, sibling.id) : weeklyTargets?.get(sibling.id),
      });
    } else {
      await deleteBuilderPlanContent(client, sibling.id);
      copies = await copyProgramTree(client, sourceRow.id, sibling.id, { sourceTree });
    }
    if (recordCalendarCopies) {
      for (const [sourceId, copyId] of copies) {
        calendarSources.add(sourceId);
        calendarCopies.push([sibling.id, copyId, sourceId]);
      }
    }
    if (provenance) {
      const lineage = provenance.sessionLineage?.get(sibling.id);
      const copy = { planId: sibling.id, sourcePlanId: sourceRow.id, copies, verified: true };
      if (lineage?.length) await recordBuilderRpeSyncedCopy(client, { ...copy, lineage });
      else await recordBuilderRpeCopyIfTracked(client, copy);
    }
  }
  const planIds = siblingRows.map(sibling => sibling.id);
  if (recordCalendarCopies) await insertRows(client, "builder_weekly_group_sessions", "plan_id, session_id, group_session_id", [
    ...[...calendarSources].map(id => [sourceRow.id, id, id]), ...calendarCopies,
  ]);
  // Every copied item must pass the same reuse policy. A single group check
  // still rejects the entire transaction if any copied exercise is forbidden.
  await assertExerciseReuseAllowed(client, sourceRow.created_by_user_id, { planIds, guard });
  if (pendingWeeklyIds || preservePlanSettings) return;
  await client.query(
    `update plans.plans
       set name = $2,
           note = $3,
           icon_url = $4,
           color = $5,
           start_date = $6,
           duration_days = $7,
           track_training_load_default = $8,
           request_rpe_default = $9,
           updated_at = now()
       where id = any($1::uuid[])`,
    [planIds, sourceRow.name, sourceRow.note, sourceRow.icon_url, sourceRow.color, sourceRow.start_date, sourceRow.duration_days, Boolean(sourceRow.track_training_load_default), Boolean(sourceRow.request_rpe_default)],
  );
  for (const sibling of siblingRows) {
    if (provenance?.planEffects?.has(sibling.id)) {
      await recordBuilderRpePlanEffect(client, sibling, {
        trackingEnabled: Boolean(sourceRow.track_training_load_default), rpeEnabled: Boolean(sourceRow.request_rpe_default),
      });
    }
  }
}

// Standalone entry point for POST /plans/:planId/sync-batch below - opens
// its OWN client/transaction (this is the only caller that needs to; a
// Submit-triggered sync runs inside Submit's own already-open transaction
// instead, via syncAndActivateBatchWithClient) and delegates every bit of
// actual locking/copying logic to lockBatchPlansForUpdate/
// syncBatchContentWithClient above - never its own separate copy of it.
async function prepareWeeklyRpeSync(client, sourcePlan, req, guard) {
  if (sourcePlan?.plan_type !== "weekly" || !sourcePlan.builder_batch_id) return null;
  const scope = await resolveBuilderRpeWorkspace(client, req);
  if (scope.type === "platform") return null;
  if (!nativeProgramRpeScope(scope)) return { scope, actor: await lockProgramRpeActor(client, req, scope) };
  // Match edit-draft Saves: take exercise reuse before the role and plan
  // locks. Restore the original plan-lock wait before claiming members;
  // the copy phase keeps its own existing reuse timeout.
  const timeout = (await client.query("select current_setting('lock_timeout') as timeout")).rows[0].timeout;
  await lockExerciseReuse(client, guard);
  const actor = await lockProgramRpeActor(client, req, scope);
  await client.query("select set_config('lock_timeout',$1,true)", [timeout]);
  return { actor, scope };
}

async function checkSyncRpeDefaults(client, rpe, source, siblings, markUse = false) {
  if (!rpe) return;
  const ids = siblings.filter(row => changesRpeFields(row, source, programRpePlanFields)).map(row => row.id);
  await assertProgramRpeTargets(client, rpe.actor, rpe.scope, ids);
  if (markUse && ids.length) await recordBuilderRpeUse(client);
}

// Call after locking the affected plan and before checking group state.
async function lockWeeklyGroupPublication(client, plan) {
  if (plan.plan_type !== "weekly" || !plan.builder_batch_id) return;
  await client.query("select pg_advisory_xact_lock(hashtextextended('builder-weekly-publication:' || $1::text, 0))", [plan.builder_batch_id]);
}

async function queueWeeklyWorkingAddition(client, req, plan, { sessionId, parentId, nodeId = null, itemId = null }) {
  if (req.body?.deferWeeklyWorkingAddition !== true) return;
  const conflict = () => Object.assign(new Error("This section has no confirmed copy in the group. Add to this athlete only or review the other drafts."), {
    status: 409, code: "builder_batch_exercise_conflict",
  });
  if (process.env.BUILDER_WEEKLY_WORKING_DRAFT !== "1" || plan.status !== "draft" || plan.is_edit_draft
      || !await isAdditiveWeeklyBatch(client, plan)) throw conflict();
  await lockWeeklyGroupPublication(client, plan);
  const result = await client.query(
    `insert into plans.builder_weekly_working_additions (plan_id,node_id,item_id)
     select $1,$4,$5 from plans.builder_weekly_group_sessions s join plans.plans p on p.id=s.plan_id
     where s.plan_id=$1 and s.session_id=$2 and p.status='draft' and not coalesce(p.is_edit_draft,false)
       and ($3::uuid is null
         or exists (select 1 from plans.builder_weekly_group_nodes n where n.session_id=s.session_id and n.node_id=$3)
         or exists (select 1 from plans.builder_weekly_working_additions a where a.plan_id=$1 and a.node_id=$3))
     returning id`, [plan.id, sessionId, parentId, nodeId, itemId],
  );
  if (!result.rowCount) throw conflict();
}

async function loadWeeklyItemPatchIntent(runQuery, planId) {
  const { rows: [intent] } = await runQuery(
    `with patches as (
     select array_agg(q.item_id) as item_ids, jsonb_object_agg(q.item_id, jsonb_build_array(q.xmin::text, q.fields)) as data
     from plans.builder_pending_weekly_item_patches q
     join plans.plan_items i on i.id=q.item_id
     join plans.plan_sessions s on s.id=i.plan_session_id
     join plans.plan_days d on d.id=s.plan_day_id
     where d.plan_id=$1), additions as (
       select jsonb_agg(id order by id) as data from plans.builder_weekly_working_additions where plan_id=$1
     ) select patches.item_ids, case when patches.data is not null or additions.data is not null
         then md5(jsonb_build_array(patches.data, additions.data)::text) end as token from patches cross join additions`, [planId],
  );
  return intent;
}

async function assertNoPendingWeeklyItemPatches(client, plan) {
  if (plan.plan_type !== "weekly" || !plan.builder_batch_id) return;
  const pending = await client.query(
    `select 1 from plans.builder_pending_weekly_item_patches q
     join plans.plan_items i on i.id=q.item_id
     join plans.plan_sessions s on s.id=i.plan_session_id
     join plans.plan_days d on d.id=s.plan_day_id
     join plans.plans p on p.id=d.plan_id
     where p.builder_batch_id=$1 and p.status='draft'
     union all select 1 from plans.builder_weekly_working_additions a
       join plans.plans p on p.id=a.plan_id where p.builder_batch_id=$1 and p.status='draft'
     limit 1`, [plan.builder_batch_id],
  );
  if (pending.rowCount) throw Object.assign(new Error("Retry the pending group exercise edit before publishing."), {
    status: 409, code: "builder_batch_exercise_conflict",
  });
}

async function applyWeeklyWorkingItemPatches(client, source, siblings) {
  const conflict = () => Object.assign(new Error("Some exercise changes could not be applied. Review the individual drafts or keep this edit in the open draft."), {
    status: 409, code: "builder_batch_exercise_conflict",
  });
  if (process.env.BUILDER_WEEKLY_WORKING_DRAFT !== "1" || source.status !== "draft" || !siblings.length) throw conflict();
  const targetIds = siblings.map(sibling => sibling.id);
  const outside = await client.query(
    `select 1 from plans.plans where builder_batch_id=$1 and id<>$2 and id<>all($3::uuid[])
       and coalesce(is_active,true) and not coalesce(is_edit_draft,false) limit 1`,
    [source.builder_batch_id, source.id, targetIds],
  );
  if (outside.rowCount) throw conflict();
  const { rows: additions } = await client.query(
    "select node_id,item_id from plans.builder_weekly_working_additions where plan_id=$1 order by id", [source.id],
  );
  for (const addition of additions) {
    const copied = addition.node_id
      ? await appendWeeklyGroupNode(client, source.id, targetIds, addition.node_id)
      : await appendWeeklyGroupExercise(client, source.id, targetIds, addition.item_id, getNodeAncestryMeta);
    if (!copied) throw conflict();
  }
  if (additions.length) await client.query("delete from plans.builder_weekly_working_additions where plan_id=$1", [source.id]);
  const { rows: changes } = await client.query(
    `select q.item_id as id, q.fields from plans.builder_pending_weekly_item_patches q
     join plans.plan_items i on i.id=q.item_id
     join plans.plan_sessions s on s.id=i.plan_session_id
     join plans.plan_days d on d.id=s.plan_day_id
     where d.plan_id=$1 order by q.item_id`, [source.id],
  );
  for (const change of changes) {
    if (!await patchWeeklyGroupExercise(client, source.id, targetIds, change)) throw conflict();
  }
  if (changes.length) await client.query("delete from plans.builder_pending_weekly_item_patches where item_id=any($1::uuid[])", [changes.map(change => change.id)]);
  await assertNoPendingWeeklyItemPatches(client, source);
}

async function assertNoPendingBuilderGroupChanges(client, batchId) {
  if (!batchId) return;
  const pending = await client.query(
    "select 1 from plans.builder_pending_batch_exercises where batch_id=$1", [batchId],
  );
  if (pending.rowCount) {
    throw Object.assign(new Error("Finish or resolve the pending group update before saving an individual draft."), {
      status: 409, code: "builder_batch_exercise_conflict",
    });
  }
}

async function isAdditiveWeeklyBatch(client, plan) {
  if (plan.plan_type !== "weekly" || !plan.builder_batch_id) return false;
  const result = await client.query("select 1 from plans.builder_weekly_additive_batches where batch_id=$1", [plan.builder_batch_id]);
  return result.rowCount > 0;
}

async function loadPendingBuilderChanges(client, sourcePlan) {
  if (!sourcePlan.builder_batch_id) return null;
  const { rows: [pending] } = await client.query(
    "select item_ids,session_ids from plans.builder_pending_batch_exercises where plan_id=$1", [sourcePlan.id],
  );
  return pending ?? null;
}

async function syncBatchFromPlan(sourcePlan, req, guard = null, weeklySessionId = null, timing = null, { addedNodeId, addedItemId, itemPatch } = {}) {
  if (!sourcePlan?.id || sourcePlan.is_edit_draft) return;
  const measure = (name, work) => timing ? timing.measure(name, work) : work();
  const client = await measure("group_pool", () => pool.connect());
  try {
    await client.query("begin");
    const { checkProvenance, rpe } = await measure("group_rpe_access", () => prepareRpeBatchSync(client, sourcePlan, req, guard));
    const writer = await measure("group_edit_access", () => lockProgramEditActor(client, req, { requireEdit: false }));
    const { sourceRow, siblingRows } = await measure("group_locks", () => lockBatchPlansForUpdate(client, sourcePlan.id, req.user));
    if (!sourceRow?.builder_batch_id) {
      await client.query("rollback");
      return;
    }
    if (siblingRows.length) {
      // Only the siblings change. The source has the existing read boundary.
      if (!await getEditablePlan(writer.sourceActor, sourceRow.id, client.query.bind(client))) {
        throw refuseProgramEdit(404, "Draft program not found");
      }
      await measure("group_target_access", () => assertProgramEditTargets(client, writer, siblingRows));
    }
    const pending = await loadPendingBuilderChanges(client, sourceRow);
    const additive = await isAdditiveWeeklyBatch(client, sourceRow);
    const exerciseFlush = req.route?.path === "/plans/:planId/sync-batch"
      && req.body?.exercisePreviewOnly === true;
    if (exerciseFlush && !pending) {
      await client.query("rollback");
      return;
    }
    if (additive && sourceRow.status === "draft" && (addedNodeId || addedItemId || itemPatch)) {
      const targetIds = siblingRows.map(row => row.id);
      let copied;
      if (addedNodeId) copied = await appendWeeklyGroupNode(client, sourceRow.id, targetIds, addedNodeId);
      else if (addedItemId) copied = await appendWeeklyGroupExercise(client, sourceRow.id, targetIds, addedItemId, getNodeAncestryMeta);
      else {
        const { rows: [intent] } = await client.query("select fields from plans.builder_pending_weekly_item_patches where item_id=$1", [itemPatch]);
        copied = await patchWeeklyGroupExercise(client, sourceRow.id, targetIds, { id: itemPatch, fields: intent?.fields ?? {} });
      }
      if (copied) {
        if (itemPatch) await client.query("delete from plans.builder_pending_weekly_item_patches where item_id=$1", [itemPatch]);
        if (addedItemId && targetIds.length) await assertExerciseReuseAllowed(client, sourceRow.created_by_user_id, { planIds: targetIds, guard });
        await recordProgramEditUse(client, siblingRows.length > 0 && writer.checked);
        await client.query("commit");
        return;
      }
    }
    if (additive && (!exerciseFlush || !pending?.session_ids.length)) {
      throw Object.assign(new Error("This group has individual adjustments. Choose an individual draft for this change."), { status: 409, code: "builder_batch_exercise_conflict" });
    }
    const evidence = await measure("group_rpe_checks", async () => {
      if (additive) {
        if (checkProvenance) await assertPendingWeeklySessionRpeCopy(client, sourceRow, pending.session_ids);
        return checkProvenance ? {} : null;
      }
      const effects = checkProvenance ? await checkBatchRpeEffects(client, rpe, sourceRow, siblingRows, false) : null;
      await checkSyncRpeDefaults(client, rpe, sourceRow, siblingRows, checkProvenance);
      if (checkProvenance) await assertBuilderRpeBatchProvenance(client, sourceRow, siblingRows, false);
      return effects;
    });
    await measure("group_apply", () => syncBatchContentWithClient(client, sourceRow, siblingRows, guard, evidence, pending?.item_ids.length ? pending.item_ids : null, weeklySessionId, pending?.session_ids.length ? pending.session_ids : null));
    if (pending) await client.query("delete from plans.builder_pending_batch_exercises where plan_id=$1", [sourceRow.id]);
    await recordProgramEditUse(client, siblingRows.length > 0 && writer.checked);
    await client.query("commit");
  } catch (error) {
    try { await client.query("rollback"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

// Submit's own batch path (correction round 4): lock every batch member,
// sync content, re-check emptiness (matching removeEmptyDraftOnSubmit's
// OWN batch-case semantics exactly - a source with no real content
// discards the whole still-draft batch instead of publishing it), THEN
// activate, all inside the CALLER's already-open transaction/client -
// never a separate one. Closes the exact window the two-transaction
// version left open: a settings/session PATCH committing between an
// earlier syncBatchFromPlan() and a later, independent activation UPDATE
// could leave source and its siblings permanently diverged the instant
// activation published all of them. Returns either
// `{ emptyDraftResponse }` (nothing was activated - the route must
// return this directly, exactly like the existing single-plan
// removeEmptyDraftOnSubmit path already does) or `{ activatedPlans }`
// (ready for notifyPlanAssignments, in this SAME transaction).
async function checkBatchRpeEffects(client, rpe, source, siblings, activating) {
  const planIds = [source.id, ...siblings.map(row => row.id)];
  const { sessions: liveSessions } = await lockRpeEditSessions(client, planIds, null);
  const effects = await listBuilderRpeBatchEffects(client, planIds);
  const sessions = effects.sessionEffects.get(source.id);
  const sessionsById = new Map(liveSessions.map(row => [row.id,row]));
  const affected = liveSessions.some(row => row.rpe_explicit) ? [...planIds] : [];
  const sessionLineage = new Map();
  const planEffects = new Set();
  const sourcePlanEffect = effects.planEffects.has(source.id);
  if (source.status === "draft" && (sourcePlanEffect || sessions.size)) affected.push(source.id);
  for (const sibling of siblings) {
    const siblingExplicit = effects.sessionEffects.get(sibling.id);
    const siblingPlanEffect = effects.planEffects.has(sibling.id);
    if (activating && (siblingExplicit.size || siblingPlanEffect)) affected.push(sibling.id);
    if (!activating && (sourcePlanEffect || siblingPlanEffect)) planEffects.add(sibling.id);
    if (!sessions.size && !siblingExplicit.size) continue;
    const lineage = await listBuilderRpeSiblingLineage(client, source.id, sibling.id, [...sessions], [...siblingExplicit]);
    const unmatched = (ids, side) => [...ids].some(id => lineage.filter(pair => pair[side] === id).length !== 1);
    let suitable = true;
    if (!activating && lineage.length) {
      const { rowCount } = await client.query(
        "select session_id from training_load.builder_rpe_session_baselines where plan_id=$1 and session_id=any($2::uuid[])",
        [sibling.id,lineage.map(pair => pair.target_id)],
      );
      suitable = rowCount === lineage.length;
    }
    if (!suitable || unmatched(sessions, "source_id") || unmatched(siblingExplicit, "target_id")) {
      throw Object.assign(new Error("Some sessions could not be matched for Training Load settings. Save only this athlete."), {
        status: 409, code: "rpe_sibling_unmatched",
      });
    }
    if (lineage.some(({ source_id, target_id }) => changesRpeFields(sessionsById.get(source_id), sessionsById.get(target_id), programRpeSessionFields))) affected.push(sibling.id);
    if (!activating && lineage.length) sessionLineage.set(sibling.id, lineage);
  }
  await assertProgramRpeTargets(client, rpe.actor, rpe.scope, [...new Set(affected)].sort());
  return { sessionLineage, planEffects };
}

async function assertBuilderRpeBatchProvenance(client, source, siblings, activating) {
  await assertBuilderRpeBatchReplacementProvenance(client, source.id, siblings.map(row => row.id), {
    activatingDraft: activating && source.status === "draft",
  });
}

async function prepareRpeBatchSync(client, sourcePlan, req, guard) {
  let rpe;
  let checkProvenance = false;
  if (sourcePlan.plan_type === "weekly" || sourcePlan.plan_type === "program") {
    const timeout = (await client.query("select current_setting('lock_timeout') as timeout")).rows[0].timeout;
    await lockExerciseReuse(client, guard);
    checkProvenance = await beginBuilderRpeProvenance(client);
    if (checkProvenance) {
      const scope = await resolveBuilderRpeWorkspace(client, req);
      rpe = { scope, actor: await lockProgramRpeActor(client, req, scope) };
    }
    await client.query("select set_config('lock_timeout',$1,true)", [timeout]);
  }
  if (!checkProvenance) rpe = await prepareWeeklyRpeSync(client, sourcePlan, req, guard);
  return { checkProvenance, rpe };
}

async function assertCalendarCanLinkBuilderBatch(client, req, plan) {
  if (req.body?.calendarLink === true && await isAdditiveWeeklyBatch(client, plan)) {
    throw Object.assign(new Error("Calendar linking needs a synchronized group without individual session changes."), {
      status: 409, code: "builder_batch_exercise_conflict",
    });
  }
}

async function assertPendingWeeklySessionRpeCopy(client, source, sessionIds) {
  await lockRpeEditSessions(client, [source.id], null);
  const effects = await listBuilderRpeBatchEffects(client, [source.id]);
  const explicit = effects.sessionEffects.get(source.id);
  if (effects.planEffects.has(source.id) || sessionIds.some(id => explicit?.has(id))) {
    throw Object.assign(new Error("Finish the Training Load changes in the individual draft before applying these sessions to the group."), {
      status: 409, code: "builder_batch_exercise_conflict",
    });
  }
}

async function pristineWeeklyWorkingDraftTargets(runQuery, source, targetIds) {
  if (process.env.BUILDER_WEEKLY_WORKING_DRAFT !== "1" || source.plan_type !== "weekly"
      || source.status !== "draft" || !source.builder_batch_id || !targetIds.length) return false;
  const { rowCount } = await runQuery(
    `select 1 from plans.plans p
     join plans.plans src on src.id=$2
     where p.builder_batch_id=$1 and p.id<>$2 and coalesce(p.is_active,true)
       and not coalesce(p.is_edit_draft,false) and (
         p.id<>all($3::uuid[]) or
         p.plan_type<>'weekly' or p.week_start is distinct from src.week_start or
         p.track_training_load_default is distinct from src.track_training_load_default or
         p.request_rpe_default is distinct from src.request_rpe_default or
         (select count(*) from plans.plan_days d where d.plan_id=p.id)<>7 or
         (select count(distinct d.day_order) from plans.plan_days d where d.plan_id=p.id)<>7 or
         exists (select 1 from plans.plan_days d where d.plan_id=p.id and (
           d.day_note is not null or d.block_name is not null or d.block_type is distinct from 'session'
           or d.day_order is null or d.day_order not between 1 and 7
           or d.block_index is distinct from d.day_order or d.block_order is distinct from d.day_order
           or d.date is distinct from p.week_start+d.day_order::int-1
           or exists (select 1 from plans.plan_sessions s where s.plan_day_id=d.id)
         ))) limit 1`, [source.builder_batch_id, source.id, targetIds],
  );
  return rowCount === 0;
}

async function saveWeeklyCalendarReceipt(client, req, source, activatedPlans) {
  const keys = req.body?.calendarGroupSessionIds;
  const planIds = activatedPlans.map(row => row.id).sort();
  const reject = () => Object.assign(new Error("The selected Calendar sessions could not be matched to every plan."), {
    status: 409, code: "builder_batch_exercise_conflict",
  });
  if (!Array.isArray(keys) || !keys.length || keys.length > 200 || !planIds.includes(source.id)
      || keys.some(key => typeof key !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key))
      || new Set(keys).size !== keys.length) throw reject();
  const matches = await client.query(
    `select s.logical_session_id
     from plans.builder_weekly_group_sessions gs
     join plans.plan_sessions s on s.id=gs.session_id and s.logical_session_id is not null
     join plans.plan_days d on d.id=s.plan_day_id and d.plan_id=gs.plan_id
     where gs.plan_id=any($1::uuid[]) and gs.group_session_id=any($2::uuid[])`, [planIds, keys],
  );
  if (matches.rowCount !== planIds.length * keys.length
      || new Set(matches.rows.map(row => row.logical_session_id)).size !== matches.rowCount) throw reject();
  const groupSessionIds = [...keys].sort();
  await client.query(
    `insert into plans.builder_weekly_calendar_receipts (source_plan_id, actor_user_id, plan_ids, group_session_ids) values ($1,$2,$3,$4)`,
    [source.id, req.user.id, planIds, groupSessionIds],
  );
  return { planIds, groupSessionIds };
}

async function syncAndActivateBatchWithClient(client, sourcePlan, req, guard = null) {
  const { checkProvenance, rpe } = await prepareRpeBatchSync(client, sourcePlan, req, guard);
  const writer = await lockProgramEditActor(client, req, { requireEdit: false });
  const { sourceRow, siblingRows } = await lockBatchPlansForUpdate(client, sourcePlan.id, req.user);
  if (!sourceRow) return { activatedPlans: [] };
  const additive = await isAdditiveWeeklyBatch(client, sourceRow);
  const workingDraft = req.body?.weeklyWorkingDraft === true;
  const workingCalendar = workingDraft && req.body?.calendarLink === true && !additive
    && process.env.BUILDER_CALENDAR_WORKING_DRAFT === "1" && Array.isArray(req.body?.calendarGroupSessionIds);
  if (workingDraft) {
    if ((req.body?.calendarLink && !workingCalendar) || req.body?.calendarSelection) throw Object.assign(new Error("Save this working draft in Builder."), { status: 409, code: "builder_batch_exercise_conflict" });
    if (!additive) {
      await assertNoPendingBuilderGroupChanges(client, sourceRow.builder_batch_id);
      if (!await pristineWeeklyWorkingDraftTargets(client.query.bind(client), sourceRow, siblingRows.map(sibling => sibling.id))) {
        throw Object.assign(new Error("Another athlete's plan already has its own changes. Save this draft for this athlete or review the group first."), {
          status: 409, code: "builder_batch_exercise_conflict",
        });
      }
    }
  }
  if (additive && !workingDraft) await assertNoPendingWeeklyItemPatches(client, sourceRow);
  if (additive && req.body?.calendarLink === true && !Array.isArray(req.body?.calendarGroupSessionIds)) {
    await assertCalendarCanLinkBuilderBatch(client, req, sourceRow);
  }
  const pending = await loadPendingBuilderChanges(client, sourceRow);
  if (checkProvenance && additive && pending) await assertPendingWeeklySessionRpeCopy(client, sourceRow, pending.session_ids);
  if (checkProvenance && !additive) await checkBatchRpeEffects(client, rpe, sourceRow, siblingRows, true);
  if (!additive) {
    await checkSyncRpeDefaults(client, rpe, sourceRow, siblingRows, checkProvenance);
    if (checkProvenance) await assertBuilderRpeBatchProvenance(client, sourceRow, siblingRows, true);
  }
  if (!sourceRow.builder_batch_id) {
    // Not actually part of a batch (or no longer owned/active) - the
    // caller falls back to its own plain single-plan activation using
    // this SAME locked source row, never a second independent lock.
    if (sourceRow.status === "draft") {
      await assertProgramAssignmentHeld(client, writer, { publishes: true });
      await assertProgramPublishTargets(client, writer, [sourceRow]);
    }
    return { sourceRow, writer, activatedPlans: null };
  }
  const sourceHasContent = await (sourceRow.plan_type === "weekly"
    ? planHasWeeklyTrainingContentWithClient(client, sourceRow.id)
    : planHasBuilderContentWithClient(client, sourceRow.id));
  const draftRows = [sourceRow, ...siblingRows].filter(row => row.status === "draft");
  if (sourceHasContent && draftRows.length) {
    await assertProgramAssignmentHeld(client, writer, { publishes: true });
    await assertProgramPublishTargets(client, writer, draftRows);
  }
  if (siblingRows.length) await assertProgramEditTargets(client, writer, siblingRows);
  if (additive && workingDraft) await applyWeeklyWorkingItemPatches(client, sourceRow, siblingRows);
  if (additive && !pending) await assertNoPendingBuilderGroupChanges(client, sourceRow.builder_batch_id);
  if (!additive || pending) {
    await syncBatchContentWithClient(client, sourceRow, siblingRows, guard, checkProvenance ? {} : null, pending?.item_ids.length ? pending.item_ids : null, null, pending?.session_ids.length ? pending.session_ids : null, { preservePlanSettings: workingDraft, recordCalendarCopies: workingCalendar });
    if (pending) await client.query("delete from plans.builder_pending_batch_exercises where plan_id=$1", [sourceRow.id]);
  }
  if (additive && checkProvenance) {
    const draftIds = draftRows.map(row => row.id).sort();
    if (draftIds.length) {
      const { sessions: lockedDrafts } = await lockRpeEditSessions(client, draftIds, null);
      const effects = await listBuilderRpeBatchEffects(client, draftIds);
      const affectedIds = draftIds.filter(id => effects.planEffects.has(id) || effects.sessionEffects.get(id)?.size || lockedDrafts.some(row => row.plan_id === id && row.rpe_explicit));
      await assertProgramRpeTargets(client, rpe.actor, rpe.scope, affectedIds);
      for (const id of draftIds) await assertBuilderRpeActivationProvenance(client, id);
    }
  }

  const emptinessTargets = sourceRow.status === "draft" ? [sourceRow, ...siblingRows] : siblingRows;
  const deletedIds = [];
  for (const target of emptinessTargets) {
    const hasContent = sourceRow.plan_type === "weekly"
      ? await planHasWeeklyTrainingContentWithClient(client, target.id)
      : await planHasBuilderContentWithClient(client, target.id);
    if (hasContent) continue;
    await assertProgramEditTargets(client, writer, [target]);
    await deletePlanTreeWithClient(client, target.id);
    deletedIds.push(target.id);
  }
  await recordProgramEditUse(client, (siblingRows.length > 0 || deletedIds.length > 0) && writer.checked);
  if (deletedIds.some((id) => String(id) === String(sourceRow.id))) {
    return {
      emptyDraftResponse: {
        deleted: true,
        empty: true,
        planId: sourceRow.id,
        deletedIds,
        message: "Empty draft was not saved.",
      },
    };
  }

  const remainingIds = [sourceRow.id, ...siblingRows.map((row) => row.id)].filter((id) => !deletedIds.includes(id));
  const activatingRows = draftRows.filter(row => remainingIds.includes(row.id));
  if (activatingRows.length) {
    await assertProgramAssignmentHeld(client, writer, { publishes: true });
    await assertProgramPublishTargets(client, writer, activatingRows);
  }
  const updated = await client.query(
    `update plans.plans set status = 'active', updated_at = now()
     where id = any($1::uuid[]) and status = 'draft'
     returning id, athlete_id, name, plan_type, week_start`,
    [remainingIds],
  );
  const needsCalendarReceipt = (additive && req.body?.calendarLink === true) || (workingCalendar && req.body.calendarGroupSessionIds.length > 0);
  const calendarReceipt = needsCalendarReceipt
    ? await saveWeeklyCalendarReceipt(client, req, sourceRow, updated.rows)
    : null;
  return { activatedPlans: updated.rows, writer, calendarReceipt };
}

// Under the plan locks of applyEditDraft: classify every other live member
// (docs/ai/builder-batch-edit-plan.md sections 1, 3, 4 and 10). Returns the
// members to write, or the question to ask; nothing is written here.
async function prepareBatchEdit(req, client, source, freshDraft, siblingRows, calendarSelection) {
  const before = await loadWeeklyTree(client, source.id);
  const after = await loadWeeklyTree(client, freshDraft.id);
  if (calendarSelection) {
    const { eventId, day, planIds } = calendarSelection;
    const { rows: links } = await client.query(
      `select l.plan_id, l.day, l.am_pm, l.bta, l.session_order, l.logical_session_id_at_link
       from calendar.event_session_links l join calendar.events e on e.id = l.event_id
       join plans.plan_days pd on pd.plan_id = l.plan_id and pd.date = l.day
       join plans.plan_sessions ps on ps.plan_day_id = pd.id and ps.logical_session_id = l.logical_session_id_at_link
         and ps.am_pm is not distinct from l.am_pm and ps.bta is not distinct from l.bta and ps.session_order = l.session_order
       where l.event_id = $1 and l.day = $2 and l.plan_id = any($3::uuid[])
         and l.ended_at is null and e.status <> 'cancelled'
       order by l.id for share of l, e`,
      [eventId, day, planIds],
    );
    if (!planIds.every(id => links.some(link => String(link.plan_id) === id))
        || !calendarTrainingEdits(before, after, links, planIds)) return { calendarConflict: true };
  }
  // Condition 10.2.1: a member's athlete is named only when the coach already
  // sees that name in the batch switcher - loadBuilderBatch's list, which is
  // filtered by the same predicate (editablePlanAccessSql, #664).
  const switcher = await client.query(
    `select p.id, coalesce(a.display_name, a.full_name, concat_ws(' ', a.first_name, a.last_name), a.source_external_id, a.athlete_id::text) as athlete_name,
            ${editablePlanAccessSql("p", "$2", "$3", "$4", "$5")} as visible
     from plans.plans p left join public.athletes a on a.id = p.athlete_id
     where p.builder_batch_id = $1 and coalesce(p.is_active, true) and not coalesce(p.is_edit_draft, false)`,
    [source.builder_batch_id, req.user.id, canAccessAllAthletes(req), ...athleteViewScopeParams(req)],
  );
  const names = new Map(switcher.rows.map((row) => [String(row.id), row.athlete_name || null]));
  const visible = batchEditTestHooks.visibleMemberIds
    ? new Set(batchEditTestHooks.visibleMemberIds.map(String))
    : new Set(switcher.rows.filter((row) => row.visible === true).map((row) => String(row.id)));
  const nameOf = (planId) => (visible.has(String(planId)) ? names.get(String(planId)) || null : null);
  const members = [];
  for (const row of [...siblingRows].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))) {
    // Rights first, on this transaction's own connection: a member the coach
    // may not change says nothing more about itself (not even that its
    // athlete is archived).
    if (!(await getEditablePlan(req, row.id, client.query.bind(client)))) { members.push({ planId: row.id, outcome: "skip", reasons: ["not_editable"] }); continue; }
    const tree = await loadWeeklyTree(client, row.id);
    if (!tree.plan.athlete_active) { members.push({ planId: row.id, outcome: "skip", reasons: ["archived"] }); continue; }
    const facts = await readSiblingFacts(client, before, after, tree);
    if (facts.openDraft) { members.push({ planId: row.id, outcome: "ask", reasons: ["being_edited"] }); continue; }
    const change = planSiblingChange(before, after, tree, facts);
    if (change.reasons.length) members.push({ planId: row.id, outcome: "ask", reasons: change.reasons });
    else members.push({ planId: row.id, outcome: "apply", reasons: [], ops: change.ops });
  }
  if (batchEditTestHooks.afterLocks) await batchEditTestHooks.afterLocks({ client, members });
  const ask = members.filter((m) => m.outcome === "ask");
  const apply = members.filter((m) => m.outcome === "apply");
  const skip = members.filter((m) => m.outcome === "skip");
  const describe = (list) => ({
    named: list.filter((m) => nameOf(m.planId)).map((m) => ({ name: nameOf(m.planId), reasons: m.reasons })),
    unnamedCount: list.filter((m) => !nameOf(m.planId)).length,
  });
  // The token is compared whenever the coach resends a choice, even if nobody
  // is asked any more (condition 10.2.2): a member shown as "won't get the
  // changes" is never written behind the coach's back.
  const choiceToken = choiceTokenOf(members);
  const applyIds = apply.map((m) => String(m.planId)).sort();
  const resent = req.body?.choiceToken !== undefined || req.body?.applyTo !== undefined;
  const applyTo = Array.isArray(req.body?.applyTo) ? req.body.applyTo.map(String).sort() : null;
  const accepted = Boolean(applyTo) && req.body?.choiceToken === choiceToken
    && applyTo.length === applyIds.length && applyTo.every((id, i) => id === applyIds[i]);
  if (calendarSelection && (ask.length || skip.length)) return { calendarConflict: true };
  if ((ask.length && !accepted) || (resent && !accepted)) {
    return {
      needsChoice: {
        error: "Some athletes can't take these changes.",
        code: "batch_members_need_choice",
        choiceToken,
        applyTo: applyIds,
        applyCount: apply.length,
        cannot: describe(ask),
        notChanged: describe(skip),
      },
    };
  }
  return {
    apply,
    summary: { applied: apply.length + 1, notChanged: describe([...skip, ...ask]) },
  };
}

// A new draft or an edit draft (both have status 'draft').
function isDraftPlanRow(plan) {
  return plan?.status === "draft";
}

const SESSIONS_LOCKED_ERROR = "Some sessions can't be removed or moved.";

// Task 5 (docs/ai/builder-batch-edit-plan.md 12.6a): a route that removes or
// moves sessions of a plan directly. In the caller's transaction, after its
// rights check: the plan row FOR UPDATE (status read under it), then - for a
// published plan of any kind - the chosen sessions with results or a live
// event link made for them (the Save's facts and locks). The list, or null.
async function directSessionsLocked(client, planId, pick, change) {
  // FOR NO KEY UPDATE: the copy routes' own lock strength (lockCopyTargetPlan),
  // so no upgrade inside one transaction; it still conflicts with the Save's
  // FOR UPDATE and the calendar attach's FOR SHARE.
  const row = (await client.query("select status from plans.plans where id = $1 for no key update", [planId])).rows[0];
  if (!row || row.status === "draft") return null;
  const blocked = await blockedSessionsOf(client, planId, pick, change);
  return blocked.length ? blocked : null;
}

// Task 5 (docs/ai/builder-batch-edit-plan.md section 12): under the Save's plan
// locks, before anything is written - the source sessions a weekly edit draft
// removes or moves that have results or a live event link made for them. The
// list, or null when nothing blocks.
async function sourceSessionsLocked(client, source, freshDraft) {
  // Every kind of plan (the stream manager's ruling): a plan without results
  // or links passes by itself.
  const blocked = await blockedSourceSessions(client, await loadWeeklyTree(client, source.id), await loadWeeklyTree(client, freshDraft.id));
  return blocked.length ? blocked : null;
}

const programRpePlanFields = ["track_training_load_default", "request_rpe_default"];
const programRpeSessionFields = ["training_load_enabled", "rpe_enabled", "rpe_explicit"];

function changesRpeFields(before, after, fields) {
  return fields.some(field => Boolean(before[field]) !== Boolean(after[field]));
}

function batchMemberChangesRpe({ ops }) {
  return programRpePlanFields.some(field => Object.hasOwn(ops.plan, field)) ||
    ops.update.some(({ set }) => programRpeSessionFields.some(field => Object.hasOwn(set, field)));
}

async function lockRpeEditSessions(client, liveIds, draftId) {
  const sessions = (await client.query(
    `select ps.id, ps.logical_session_id, ps.training_load_enabled, ps.rpe_enabled, ps.rpe_explicit, pd.plan_id
     from plans.plan_sessions ps join plans.plan_days pd on pd.id=ps.plan_day_id
     where pd.plan_id=any($1::uuid[]) order by pd.plan_id,ps.id for update of ps`, [liveIds],
  )).rows;
  // Published quick toggles lock their live row before the edit-draft copy.
  const draft = (await client.query(
    `select ps.id, ps.logical_session_id, ps.training_load_enabled, ps.rpe_enabled, ps.rpe_explicit
     from plans.plan_sessions ps join plans.plan_days pd on pd.id=ps.plan_day_id
     where pd.plan_id=$1 order by ps.id for update of ps`, [draftId],
  )).rows;
  return { sessions, draft };
}

async function assertProgramRpeTargets(client, actor, scope, ids) {
  if (!ids.length) return;
  const refuse = () => Object.assign(new Error("Draft program not found"), { status: 404, code: "program_rpe_scope" });
  if (!await programRpeSettingsRightsStillHold(client, actor, scope)) throw refuse();
  if (scope.type === "platform") return;
  const { rows } = await client.query(
    "select * from training_load.plan_workspace_ownership where plan_id=any($1::uuid[]) order by plan_id for share", [ids],
  );
  if (rows.length !== ids.length || rows.some(owner => !canManagePlanTrainingLoadInScope(scope, owner))) throw refuse();
  for (const id of ids) {
    if (!await getEditablePlan(actor, id, client.query.bind(client))) throw refuse();
  }
}

async function assertProgramPublishTargets(client, writer, targets) {
  const runQuery = client.query.bind(client);
  for (const { id } of targets) {
    const plan = await getEditablePlan(writer.actor, id, runQuery);
    if (!plan) throw refuseProgramEdit(404, "Draft program not found");
    await assertProgramEditOwnership(client, writer.scope, plan);
    if (nativeProgramRpeScope(writer.scope) && plan.athlete_uuid &&
        !await isAthleteInWorkspaceScope(writer.scope, plan.athlete_uuid, runQuery)) {
      throw refuseProgramEdit(404, "Draft program not found");
    }
  }
}

async function checkFirstRpeSubmit(client, req, planId, { emptyCheck = null } = {}) {
  await lockExerciseReuse(client, req.exerciseReuseGuard);
  const hasProvenance = await beginBuilderRpeProvenance(client);
  const writer = emptyCheck ? null : await lockProgramEditActor(client, req, { requireEdit: false });
  if (writer) {
    const { rows: [target] } = await client.query("select id,status from plans.plans where id=$1 for update", [planId]);
    if (target?.status === "draft") {
      await assertProgramPublishTargets(client, writer, [target]);
      await assertProgramAssignmentHeld(client, writer, { publishes: true });
    }
  }
  if (!hasProvenance) {
    if (req.body?.rpeReviewToken !== undefined) throw refuseBuilderRpeRecovery();
    return writer;
  }
  const scope = await resolveBuilderRpeWorkspace(client, req);
  const actor = await lockProgramRpeActor(client, req, scope);
  const locked = await client.query("select id from plans.plans where id=$1 and status='draft' for update", [planId]);
  if (!locked.rowCount) {
    if (req.body?.rpeReviewToken !== undefined) throw refuseBuilderRpeRecovery();
    return writer;
  }
  const lockedSessions = await lockRpeEditSessions(client, [planId], null);
  if (lockedSessions.sessions.some(row => row.rpe_explicit) || await hasBuilderRpeExplicitEffect(client, planId)) await assertProgramRpeTargets(client, actor, scope, [planId]);
  if (emptyCheck) {
    if (await emptyCheck()) return;
    if (req.body?.rpeReviewToken !== undefined) throw refuseBuilderRpeRecovery();
    return await assertBuilderRpeActivationProvenance(client, planId);
  }
  await confirmBuilderRpeRecovery(client, req, { scope, draftId: planId, targetId: planId, operation: "activate" }, {
    check: () => assertBuilderRpeActivationProvenance(client, planId),
    authorize: () => assertProgramRpeTargets(client, actor, scope, [planId]),
    markUse: () => recordBuilderRpeUse(client),
  });
  return writer;
}

async function hasBuilderRpeExplicitEffect(client, planId) {
  return await hasBuilderRpeExplicitPlanEffect(client, planId) || (await listBuilderRpeExplicitSessions(client, planId)).size > 0;
}

async function hasBuilderRpeExplicitPlanEffect(client, planId) {
  const { rowCount } = await client.query("select 1 from training_load.builder_rpe_plan_effects where plan_id=$1", [planId]);
  return rowCount > 0;
}

async function checkEditedRpeEffects(client, rpe, source, draft, sessions, batch, markUse) {
  if (!rpe) return;
  const before = (await client.query(
    "select track_training_load_default,request_rpe_default from plans.plans where id=$1", [source.id],
  )).rows[0];
  const retained = new Map(sessions.sessions.filter(row => row.plan_id === source.id).map(row => [row.logical_session_id, row]));
  const sourceChanges = changesRpeFields(before, draft, programRpePlanFields) || sessions.draft.some(row => {
    const live = retained.get(row.logical_session_id);
    return live ? changesRpeFields(live, row, programRpeSessionFields) : row.rpe_explicit;
  });
  const explicitAdded = new Set(sessions.draft.filter(row => row.rpe_explicit).map(row => row.id));
  const ids = (batch?.apply ?? []).filter(member => batchMemberChangesRpe(member)
    || member.ops.add.some(add => explicitAdded.has(add.fromSessionId))).map(member => member.planId);
  if (sourceChanges) ids.push(source.id);
  await assertProgramRpeTargets(client, rpe.actor, rpe.scope, ids.sort());
  if (markUse && ids.length) await recordBuilderRpeUse(client);
}

async function applyEditDraft(req, draftPlan, timing) {
  let client;
  let committed = false;
  try {
    client = await pool.connect();
    await client.query("begin");
    await lockExerciseReuse(client);
    const hasProvenance = await beginBuilderRpeProvenance(client);
    const nativeCheck = draftPlan.plan_type === "weekly" || hasProvenance;
    const scope = nativeCheck ? await resolveBuilderRpeWorkspace(client, req) : null;
    const rpe = nativeCheck && (scope.type !== "platform" || hasProvenance) ? { scope, actor: await lockProgramRpeActor(client, req, scope) } : null;
    // Lock and re-read the draft's OWN plans.plans row fresh, inside this
    // transaction - the caller's draftPlan parameter was read before this
    // transaction (often before the whole request started - POST /plans/
    // :planId/submit's own requirePlan() call at the top), so a concurrent
    // Training Load settings PATCH or a session trackingEnabled/rpeEnabled
    // PATCH could have committed a change to this SAME draft in between.
    // Same shared lock order as every other draft-mutating route
    // (lockDraftPlanOrReject's own header comment) - this draft's own row,
    // by id, as the first statement of this transaction - so whichever
    // request gets there first wins and the other serializes behind it;
    // nothing below trusts a field on the passed-in draftPlan for
    // anything it writes.
    const writer = await lockProgramEditActor(client, req);
    const freshDraftResult = await client.query(
      `select id, plan_type, week_start, name, note, icon_url, color, visibility, is_template,
              is_edit_draft, edit_source_plan_id, track_training_load_default, request_rpe_default, created_at, builder_edit_tracks_days
       from plans.plans where id = $1 for update`,
      [draftPlan.id],
    );
    const freshDraft = freshDraftResult.rows[0];
    if (!freshDraft || !freshDraft.is_edit_draft || !freshDraft.edit_source_plan_id) {
      // A concurrent request already applied (or discarded) this SAME
      // edit-draft first - nothing left here to apply. Genuinely rare
      // (a real double-submit), never the ordinary "a PATCH won the
      // race" case (that one still finds a perfectly normal edit-draft
      // row here and proceeds below). Answered as 409
      // edit_draft_already_applied (plan 5 / Q6), never a 500.
      await client.query("rollback");
      client.release();
      client = null;
      return { alreadyApplied: true };
    }
    const source = await getEditablePlan(writer.actor, freshDraft.edit_source_plan_id, client.query.bind(client));
    if (!source) throw new Error("Original program not found or not editable.");
    // "All athletes" for a published weekly batch (docs/ai/builder-batch-
    // edit-plan.md): every live member, the source included, FOR UPDATE in
    // ascending id - the one order every multi-plan caller uses - never the
    // source alone first. Otherwise the source alone, as before.
    const wantsAll = req.body?.batchScope === "all" && freshDraft.plan_type === "weekly" && source.builder_batch_id;
    if (req.body?.rpeReviewToken !== undefined && (req.body?.batchScope === "all" || !hasProvenance)) throw refuseBuilderRpeRecovery();
    const calendarSelection = req.body?.calendarSelection;
    if (calendarSelection) {
      const { eventId, day, planIds } = calendarSelection;
      const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
      if (!wantsAll || typeof eventId !== "string" || !uuid.test(eventId)
          || typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)
          || !Array.isArray(planIds) || planIds.length < 2 || planIds.length > 200
          || new Set(planIds).size !== planIds.length || !planIds.includes(String(source.id))
          || !planIds.every(id => typeof id === "string" && uuid.test(id))) {
        await client.query("rollback");
        client.release();
        client = null;
        return { calendarConflict: true };
      }
    }
    let batch = null;
    let rpeSessions;
    if (wantsAll) {
      const locked = await lockBatchPlansForUpdate(client, source.id, req.user, { members: "live" });
      if (!locked.sourceRow) throw new Error("Original program not found or not editable.");
      // The change is computed against the source as it is now; if the source
      // was saved since this draft was opened (another coach's draft of the
      // same plan), the "change" would carry the older content to everyone.
      const moved = await client.query(
        "select (updated_at > $2::timestamptz) as moved from plans.plans where id = $1",
        [source.id, freshDraft.created_at],
      );
      if (moved.rows[0]?.moved) {
        await client.query("rollback");
        client.release();
        client = null;
        return { sourceChanged: true };
      }
      if (rpe || hasProvenance) rpeSessions = await lockRpeEditSessions(client, [source.id, ...locked.siblingRows.map(row => row.id)], freshDraft.id);
      const locks = await sourceSessionsLocked(client, source, freshDraft);
      if (locks) {
        await client.query("rollback");
        client.release();
        client = null;
        return { sessionsLocked: locks };
      }
      const siblings = calendarSelection
        ? locked.siblingRows.filter(row => calendarSelection.planIds.includes(String(row.id)))
        : locked.siblingRows;
      if (calendarSelection && siblings.length !== calendarSelection.planIds.length - 1) {
        await client.query("rollback");
        client.release();
        client = null;
        return { calendarConflict: true };
      }
      batch = await prepareBatchEdit(req, client, source, freshDraft, siblings, calendarSelection);
      if (batch.calendarConflict) {
        await client.query("rollback");
        client.release();
        client = null;
        return { calendarConflict: true };
      }
      if (batch.needsChoice) {
        await client.query("rollback");
        client.release();
        client = null;
        return { needsChoice: batch.needsChoice };
      }
    } else {
      await client.query("select id from plans.plans where id=$1 for update", [source.id]);
      if (rpe || hasProvenance) rpeSessions = await lockRpeEditSessions(client, [source.id], freshDraft.id);
      const locks = await sourceSessionsLocked(client, source, freshDraft);
      if (locks) {
        await client.query("rollback");
        client.release();
        client = null;
        return { sessionsLocked: locks };
      }
    }
    const { rows: [lockedSource] } = await client.query("select status from plans.plans where id=$1", [source.id]);
    const reactivates = lockedSource?.status !== "active";
    if (reactivates) {
      await assertProgramAssignmentHeld(client, writer, { publishes: true });
      await assertProgramPublishTargets(client, writer, [source]);
    }
    await assertProgramEditTargets(client, writer, [freshDraft, source, ...(batch?.apply ?? []).map(member => ({ id: member.planId }))]);
    if (freshDraft.plan_type === "weekly") {
      if (hasProvenance) {
        const effects = await inspectBuilderRpeSubmitEffects(client, source.id, freshDraft.id);
        const draftSessions = await listBuilderRpeExplicitSessions(client, freshDraft.id);
        const affected = [];
        let unprovenRpeSibling = false;
        for (const member of batch?.apply ?? []) {
          for (const update of member.ops.update) {
            // An explicit request can change even if the raw RPE flag was already on.
            if (!draftSessions.has(update.draftSessionId) && !Object.hasOwn(update.set, "rpe_explicit")) continue;
            const proven = await hasBuilderRpeSiblingLineage(client,
              { planId: source.id, sessionId: update.liveSourceId },
              { planId: member.planId, sessionId: update.sessionId });
            if (!proven) unprovenRpeSibling = true;
          }
          if (member.ops.add.some(add => draftSessions.has(add.fromSessionId))) affected.push(member.planId);
        }
        if (effects.sourceChanged || unprovenRpeSibling) {
          await client.query("rollback");
          client.release();
          client = null;
          return { sourceChanged: effects.sourceChanged, unprovenRpeSibling };
        }
        if (effects.changed) affected.push(source.id);
        if (rpe) await assertProgramRpeTargets(client, rpe.actor, scope, affected.sort());
      }
      await checkEditedRpeEffects(client, rpe, source, freshDraft, rpeSessions, batch, hasProvenance);
    } else if (hasProvenance) {
      const effects = await inspectBuilderRpeSubmitEffects(client, source.id, freshDraft.id);
      if (effects.sourceChanged) {
        await client.query("rollback");
        client.release();
        client = null;
        return { sourceChanged: true };
      }
      if (effects.changed && rpe) await assertProgramRpeTargets(client, rpe.actor, scope, [source.id]);
    }
    if (hasProvenance) {
      const check = () => assertBuilderRpeReplacementProvenance(client, source.id, freshDraft.id, { edit: true });
      if (wantsAll || req.body?.batchScope === "all") await check();
      else await confirmBuilderRpeRecovery(client, req, { scope, draftId: freshDraft.id, targetId: source.id, operation: "edit" }, {
        check,
        authorize: () => assertProgramRpeTargets(client, rpe?.actor, scope, [freshDraft.id, source.id].sort()),
        markUse: () => recordBuilderRpeUse(client),
      });
    }
    const additionType = await detectPublishedPlanAddition(client, source, freshDraft);
    const notifiedUserIds = [];
    const retained = await client.query(`select item.exercise_id, count(*)::integer as uses
      from plans.plan_items item join plans.plan_sessions session on session.id = item.plan_session_id
      join plans.plan_days day on day.id = session.plan_day_id
      where day.plan_id = $1 and item.exercise_id is not null group by item.exercise_id`, [source.id]);
    if (freshDraft.plan_type !== "weekly") {
      await timing.measure("apply_delete", () => deleteBuilderPlanContent(client, source.id));
    }
    await client.query(
      `update plans.plans
       set name = $2,
           note = $3,
           icon_url = $4,
           color = $5,
           visibility = $6,
           is_template = $7,
           track_training_load_default = $8,
           request_rpe_default = $9,
           status = 'active',
           -- clock_timestamp(), not now(): the moment of this write, after the
           -- locks, so a draft opened while this Save waited is never newer
           -- than it (the source_changed check compares the two).
           updated_at = clock_timestamp()
       where id = $1`,
      [source.id, freshDraft.name, freshDraft.note, freshDraft.icon_url, freshDraft.color, freshDraft.visibility || "private", freshDraft.is_template, Boolean(freshDraft.track_training_load_default), Boolean(freshDraft.request_rpe_default)],
    );
    // preserveLogicalId: true - the SECOND leg of the round trip (see the
    // matching comment on the live -> edit-draft copy in POST /plans/
    // :planId/edit above). Everything else that recreates a weekly plan's
    // session tree (assign/duplicate to a new plan, batch-sync to a
    // sibling plan) is a genuinely different logical session and must
    // never pass this flag.
    await timing.measure("apply_copy", async () => {
      const copies = freshDraft.plan_type === "weekly"
        ? await copyWeeklyPlanTree(client, freshDraft.id, source.id, freshDraft.week_start, { preserveLogicalId: true })
        : await copyProgramTree(client, freshDraft.id, source.id);
      if (hasProvenance) await recordBuilderRpeNewLogicalCopies(client, { planId: source.id, sourcePlanId: freshDraft.id, copies });
    });
    await assertExerciseReuseAllowed(client, req.user.id, { planIds: [source.id], retainedItems: retained.rows });
    // The siblings take the change, ascending, before the edit draft (their
    // "after") is deleted.
    if (batch) {
      await timing.measure("apply_batch", async () => {
        for (const member of batch.apply) {
          const copies = await writeSiblingChange(client, member.planId, member.ops, {
            copyLegacySession,
            assertReuse: (c, planId, retainedItems) => assertExerciseReuseAllowed(c, req.user.id, { planIds: [planId], retainedItems }),
          });
          if (hasProvenance) await recordBuilderRpeCopyIfTracked(client, { planId: member.planId, sourcePlanId: freshDraft.id, copies, verified: true });
          if (member.ops.add.length) {
            const recipient = await notifyPublishedPlanAddition(client, member.planId, "weekly_plan_training_added", req.user.id, freshDraft.id);
            if (recipient) notifiedUserIds.push(recipient);
          }
        }
      });
    }
    if (additionType) {
      const recipient = await notifyPublishedPlanAddition(client, source.id, additionType, req.user.id, freshDraft.id);
      if (recipient) notifiedUserIds.push(recipient);
    }
    const rpeRecipients = freshDraft.plan_type === "weekly"
      ? await queuePlannedRpeNotices(client, [source.id, ...(batch?.apply ?? []).map(member => member.planId)], req.user.id)
      : [];
    await timing.measure("apply_delete", () => deleteBuilderPlanContent(client, freshDraft.id));
    await client.query("delete from plans.plans where id = $1", [freshDraft.id]);
    await recordProgramEditUse(client, writer.checked);
    if (reactivates) await recordProgramAssignmentUse(client, writer);
    await client.query("commit");
    committed = true;
    client.release();
    client = null;
    emitPlanAssignedRealtime(new Set(notifiedUserIds));
    emitPlannedRpeNotices(rpeRecipients);
    // After the COMMIT nothing may turn the answer into a failure: a read that
    // fails or finds nothing answers with what is already known.
    let updated = null;
    try { updated = await getEditablePlan(req, source.id); } catch { updated = null; }
    if (!updated) {
      updated = { id: source.id, plan_type: freshDraft.plan_type, week_start: freshDraft.week_start, name: freshDraft.name,
        is_template: freshDraft.is_template, athlete_id: source.athlete_id, athlete_source_external_id: source.athlete_source_external_id,
        status: "active", is_edit_draft: false, readError: true };
    }
    if (batch) updated.batchEdit = batch.summary;
    return updated;
  } catch (error) {
    if (client) {
      try { await client.query("rollback"); } catch {}
      client.release();
    }
    // A lock wait that ran out (lock_timeout of the exercise-reuse lock) or a
    // deadlock victim wrote nothing: answered as try_again, never a 500.
    if (!committed && (error?.code === "55P03" || error?.code === "40P01")) return { tryAgain: true };
    throw error;
  }
}

function readProgramDays(client, sourcePlanId) {
  return client.query("select * from plans.plan_days where plan_id = $1 order by block_order nulls last, block_index", [sourcePlanId]);
}

function readProgramSessions(client, days) {
  return client.query(
    "select * from plans.plan_sessions where plan_day_id = any($1::uuid[]) order by plan_day_id, session_order",
    [days.rows.map((day) => day.id)],
  );
}

async function loadProgramTree(client, planId) {
  const days = await readProgramDays(client, planId);
  const sessions = days.rowCount ? await readProgramSessions(client, days) : null;
  const content = sessions?.rowCount
    ? await loadBuilderSessionContents(client, sessions.rows.map((session) => session.id))
    : null;
  return { days, sessions, content };
}

// Copies every day AND every session across those days in two batched
// INSERT round trips, instead of one INSERT per day PLUS one query-then-
// INSERT-per-session for every one of those days (a multi-week program's
// "open for editing"/"save" path used to mean dozens of sequential awaited
// queries just for the day/session skeleton, before a single node or item
// was ever touched). Content is also batched across all sessions.
export async function copyProgramTree(client, sourcePlanId, targetPlanId, { trackEditDays = false, sourceTree = null } = {}) {
  await client.query(
    `update plans.plans target
     set builder_cover_key = case when source.cover_image_url = $4 then source.builder_cover_key end,
         cover_image_url = case when source.cover_image_url = $4 then $3 else source.cover_image_url end
     from plans.plans source where source.id = $1 and target.id = $2`,
    [sourcePlanId, targetPlanId, programCoverPath(targetPlanId), programCoverPath(sourcePlanId)],
  );
  const days = sourceTree?.days ?? await readProgramDays(client, sourcePlanId);
  if (trackEditDays) await client.query("update plans.plans set builder_edit_tracks_days = true where id = $1", [targetPlanId]);
  if (!days.rowCount) return new Map();

  const dayValues = [];
  const dayParams = [];
  let dayColumn = 0;
  const sourceDayIdToTargetDayId = new Map();
  for (const day of days.rows) {
    const targetId = randomUUID();
    sourceDayIdToTargetDayId.set(day.id, targetId);
    const row = [targetId, targetPlanId, day.date, day.day_note, day.day_order, day.block_index, day.block_name, day.block_type, day.block_order, trackEditDays ? day.id : null];
    dayValues.push(`(${row.map(() => `$${++dayColumn}`).join(", ")})`);
    dayParams.push(...row);
  }
  await client.query(
    `insert into plans.plan_days (id, plan_id, date, day_note, day_order, block_index, block_name, block_type, block_order, builder_edit_source_day_id)
     values ${dayValues.join(", ")}`,
    dayParams,
  );

  const sessions = sourceTree?.sessions ?? await readProgramSessions(client, days);
  if (!sessions.rowCount) return new Map();
  const copies = new Map();
  const sessionValues = [];
  const sessionParams = [];
  let sessionColumn = 0;
  sessions.rows.forEach((session) => {
    // session_time/rpe_enabled/training_load_enabled: content properties,
    // always copied unconditionally (session_time was missing here - a
    // genuine bug, silently dropping every session's specific time on a
    // program-to-program copy).
    const targetId = randomUUID();
    copies.set(session.id, targetId);
    const row = [targetId, sourceDayIdToTargetDayId.get(session.plan_day_id), session.am_pm, session.bta, session.session_time, session.session_order, session.name, session.rpe_enabled, session.training_load_enabled];
    sessionValues.push(`(${row.map(() => `$${++sessionColumn}`).join(", ")})`);
    sessionParams.push(...row);
  });
  await client.query(
    `insert into plans.plan_sessions (id, plan_day_id, am_pm, bta, session_time, session_order, name, rpe_enabled, training_load_enabled)
     values ${sessionValues.join(", ")}`,
    sessionParams,
  );
  await copyBuilderSessionContents(client, copies, copyLegacySession, sourceTree?.content);
  return copies;
}

async function readWeeklyCopyDays(client, planId) {
  const { rows } = await client.query(
    "select * from plans.plan_days where plan_id = $1 order by day_order, block_index",
    [planId],
  );
  return rows;
}

async function loadWeeklyCopyTree(client, planId) {
  const days = await readWeeklyCopyDays(client, planId);
  // The last source day for a normalized weekday wins in copyWeeklyPlanTree.
  const dayIds = new Map(days.map(day => [normalizedWeekday(day.day_order), day.id]));
  const sessions = await loadBuilderDaySessions(client, [...dayIds.values()]);
  const content = sessions.length ? await loadBuilderSessionContents(client, sessions.map(session => session.id)) : null;
  return { days, sessions, content };
}

async function prepareWeeklyBatchTargets(client, source, siblings) {
  const planIds = siblings.map(plan => plan.id);
  await deleteBuilderPlanContent(client, planIds);
  const { rows } = await client.query(
    `insert into plans.plan_days (plan_id, date, day_order, block_index, block_order, block_type)
     select target.plan_id, target.week_start + day_index, day_index + 1, day_index + 1, day_index + 1, 'session'
     from unnest($1::uuid[], $2::date[]) as target(plan_id, week_start)
     cross join generate_series(0, 6) as day_index
     returning id, plan_id, day_order`,
    [planIds, siblings.map(plan => plan.week_start || source.week_start)],
  );
  const days = new Map(planIds.map(id => [id, []]));
  for (const row of rows) days.get(row.plan_id).push(row);
  return days;
}

export async function copyWeeklyPlanTree(client, sourcePlanId, targetPlanId, targetWeekStart, {
  preserveLogicalId = false, copyExplicit = false, targetIsNew = false, sourceTree = null, precreatedDays = null,
} = {}) {
  if (!precreatedDays) {
    if (!targetIsNew) await deleteBuilderPlanContent(client, targetPlanId);
    await createWeeklyDays(client, targetPlanId, targetWeekStart);
  }
  const sourceDays = sourceTree?.days ?? await readWeeklyCopyDays(client, sourcePlanId);
  const targetDays = precreatedDays ?? await readWeeklyCopyDays(client, targetPlanId);
  // Match by weekday alone (day_order normalized to 1=Monday..7=Sunday, the
  // exact convention createWeeklyDays() above just used to create all 7 of
  // targetPlanId's day rows: for loop index 0-6 it inserts day_order =
  // block_index = block_order = index+1 and date = weekStart + index, i.e.
  // date = weekStart + (day_order - 1)) - NOT by the old day_order+block_index
  // compound key. block_index was never a reliable second axis here: it's
  // set equal to day_order by createWeeklyDays(), but some existing weekly
  // plans (older/imported ones) carry a block_index that doesn't follow
  // that (e.g. null), so the old key routinely failed to match a source day
  // to the target weekday slot that (by day_order alone) was already
  // sitting right there - falling into the "insert a new day" branch below
  // for a date that createWeeklyDays() had, by construction, already
  // inserted, and crashing the whole copy on plan_days_plan_date_unique.
  const targetByWeekday = new Map(targetDays.map((day) => [normalizedWeekday(day.day_order), day]));
  const sourcesByTargetDay = new Map();
  const dayUpdates = new Map();
  for (const sourceDay of sourceDays) {
    const weekday = normalizedWeekday(sourceDay.day_order);
    let targetDay = targetByWeekday.get(weekday);
    if (!targetDay) {
      // Defensive only - createWeeklyDays() above always creates a row for
      // every weekday 1-7 in this same transaction, so every normalized
      // weekday should already have a match.
      const created = await client.query(
        `insert into plans.plan_days (plan_id, date, day_note, day_order, block_index, block_name, block_type, block_order)
         values ($1, $2::date + ($3::integer - 1), $4, $3, $5, $6, $7, $8)
         returning *`,
        [
          targetPlanId,
          targetWeekStart,
          weekday,
          sourceDay.day_note,
          sourceDay.block_index,
          sourceDay.block_name,
          sourceDay.block_type,
          sourceDay.block_order,
        ],
      );
      targetDay = created.rows[0];
      targetByWeekday.set(weekday, targetDay);
    }
    dayUpdates.set(targetDay.id, { id: targetDay.id, weekday, block_name: sourceDay.block_name,
      block_type: sourceDay.block_type, day_note: sourceDay.day_note, block_order: sourceDay.block_order });
    // Fresh target days have no sessions. For duplicate normalized weekdays,
    // the last source day wins, just as the former delete-then-copy loop did.
    sourcesByTargetDay.set(targetDay.id, sourceDay.id);
  }
  await updateBuilderWeeklyDays(client, [...dayUpdates.values()], targetWeekStart);
  const contentCopies = await copyBuilderDaySessions(client,
    new Map([...sourcesByTargetDay].map(([targetId, sourceId]) => [sourceId, targetId])), { preserveLogicalId, copyExplicit, sourceSessions: sourceTree?.sessions });
  await copyBuilderSessionContents(client, contentCopies, copyLegacySession, sourceTree?.content);
  return contentCopies;
}

// A weekly plan's day_order is meant to be the 1-indexed weekday within its
// week (1=Monday..7=Sunday) - see createWeeklyDays() above, the only place
// that creates a weekly plan's day_order values from scratch. Always clamps
// into 1-7 rather than trusting the raw value, since some existing plans
// (older/imported ones) carry day_order outside that range (0, negative, >7).
function normalizedWeekday(dayOrder) {
  const raw = Number(dayOrder) || 0;
  return (((raw - 1) % 7 + 7) % 7) + 1;
}

// Batch-inserts every session of one day in a single round trip instead of
// one INSERT per session (used both by copyWeeklyPlanTree's per-day loop
// below and directly by the day-to-day/cross-plan-block "paste" endpoints,
// where a day with several AM/PM/etc. sessions used to mean one sequential
// awaited query per session before any content was copied).
//
// preserveLogicalId (training_load/RPE hardening): plans.plan_sessions.
// logical_session_id is training_load.session_feedback's own stable
// dedup/lookup key (see migrations_v2/202608320900_..._v2_logical_
// session_identity.sql) - a copy that represents "the SAME real training
// session, just round-tripped through an edit" (the live<->edit-draft
// cycle, see copyWeeklyPlanTree below) must carry the source's own
// logical_session_id forward so an already-submitted RPE result is still
// recognized against the recreated row. Every OTHER copy (a genuinely
// different logical session - assign/duplicate to a new athlete, batch-
// sync to a sibling plan, day-to-day/cross-plan-block paste) must NOT
// inherit it - the default false here simply omits the column from the
// INSERT, so plans.plan_sessions' own `default gen_random_uuid()` mints a
// fresh identity, exactly as a brand-new session would get.
export async function copyDaySessions(client, sourceDayId, targetDayId, { preserveLogicalId = false, contentCopies } = {}) {
  const sessions = await client.query("select * from plans.plan_sessions where plan_day_id = $1 order by session_order", [sourceDayId]);
  if (!sessions.rowCount) return new Map();
  // session_time/rpe_enabled/training_load_enabled are CONTENT properties
  // (like am_pm/bta/name) - always copied, in BOTH branches below. Unlike
  // logical_session_id (an identity mechanism, selectively preserved only
  // for the live<->edit-draft round trip), there is no copy path in this
  // app where silently re-enabling tracking/RPE on a session the coach
  // explicitly turned off would be the right default, or where dropping
  // a session's own specific time (session_time was missing here - a
  // genuine bug affecting every real call site: the live<->edit-draft
  // round trip, batch-sync, assign/duplicate, and day-to-day paste all
  // go through this one function) would be correct either.
  const columns = preserveLogicalId
    ? "id, plan_day_id, am_pm, bta, session_time, session_order, name, rpe_enabled, training_load_enabled, rpe_explicit, logical_session_id"
    : "id, plan_day_id, am_pm, bta, session_time, session_order, name, rpe_enabled, training_load_enabled";
  const values = [];
  const params = [];
  let column = 0;
  const copies = new Map();
  sessions.rows.forEach((session) => {
    const targetId = randomUUID();
    copies.set(session.id, targetId);
    const row = preserveLogicalId
      ? [targetId, targetDayId, session.am_pm, session.bta, session.session_time, session.session_order, session.name, session.rpe_enabled, session.training_load_enabled, session.rpe_explicit, session.logical_session_id]
      : [targetId, targetDayId, session.am_pm, session.bta, session.session_time, session.session_order, session.name, session.rpe_enabled, session.training_load_enabled];
    values.push(`(${row.map(() => `$${++column}`).join(", ")})`);
    params.push(...row);
  });
  await client.query(
    `insert into plans.plan_sessions (${columns})
     values ${values.join(", ")}`,
    params,
  );
  for (const [sourceId, targetId] of copies) {
    if (contentCopies) contentCopies.set(sourceId, targetId);
    else await copySessionContent(client, sourceId, targetId);
  }
  return copies;
}

async function copyLegacySession(client, sourceSessionId, targetSessionId, loadedItems) {
  const items = loadedItems
    ? { rows: loadedItems }
    : await client.query("select * from plans.plan_items where plan_session_id = $1 order by item_order", [sourceSessionId]);
  if (!items.rows.length) return;
  items.rows = await completeCopiedExerciseImages(client.query.bind(client), items.rows, () => targetSessionId);
  const { nodesToInsert, itemSectionTempId } = planLegacyNodeTree(items.rows);
  const tempIdToRealId = await insertLegacyNodesBatch(client, targetSessionId, nodesToInsert);
  const values = [];
  const params = [];
  let column = 0;
  items.rows.forEach((item) => {
    const sectionId = tempIdToRealId.get(itemSectionTempId.get(item.id));
    const row = [
      targetSessionId, sectionId, item.item_type, item.exercise_id, item.title, item.description, item.short_note, item.note, item.image_url, item.video_url,
      item.sets, item.reps, item.load, item.item_order, item.exercise_order, item.source_row_ref,
      item.domain_name, item.category_name, item.section_name, item.domain_color, item.category_color, item.section_color,
      item.domain_icon_url, item.category_icon_url, item.section_icon_url, item.domain_short_note, item.category_short_note, item.section_short_note,
      item.domain_note, item.category_note, item.section_note, item.domain_order, item.category_order, item.section_order,
      item.video_source || 'legacy',item.video_asset_id || null,item.image_source || 'legacy',item.image_asset_id || null,
    ];
    values.push(`(${row.map(() => `$${++column}`).join(", ")})`);
    params.push(...row);
  });
  await client.query(
    `insert into plans.plan_items (
      plan_session_id, plan_node_id, item_type, exercise_id, title, description, short_note, note, image_url, video_url,
      sets, reps, load, item_order, exercise_order, source_row_ref,
      domain_name, category_name, section_name, domain_color, category_color, section_color,
      domain_icon_url, category_icon_url, section_icon_url, domain_short_note, category_short_note, section_short_note,
      domain_note, category_note, section_note, domain_order, category_order, section_order,
      video_source,video_asset_id,image_source,image_asset_id
    ) values ${values.join(", ")}`,
    params,
  );
}

// Builds the domain/category/section node tree implied by a flat list of legacy
// (import-sourced) plan_items in one in-memory pass, so the caller can create every
// node with a single batched insert instead of one round-trip per item.
function planLegacyNodeTree(items) {
  const nodesToInsert = [];
  const orderCounters = new Map();
  const keyToTempId = new Map();
  const itemSectionTempId = new Map();

  function ensureNode(parentTempId, type, name, color, iconUrl, shortNote, note) {
    const key = `${parentTempId || "root"}:${type}:${name}`;
    if (keyToTempId.has(key)) return keyToTempId.get(key);
    const counterKey = parentTempId || "root";
    const order = (orderCounters.get(counterKey) || 0) + 1;
    orderCounters.set(counterKey, order);
    const tempId = `t${nodesToInsert.length}`;
    nodesToInsert.push({ tempId, parentTempId: parentTempId || null, type, name, color, iconUrl, shortNote, note, order });
    keyToTempId.set(key, tempId);
    return tempId;
  }

  for (const item of items) {
    let parentTempId = null;
    if (item.domain_name) {
      parentTempId = ensureNode(null, "domain", item.domain_name, item.domain_color, item.domain_icon_url, item.domain_short_note, item.domain_note);
    }
    if (item.category_name) {
      parentTempId = ensureNode(parentTempId, "category", item.category_name, item.category_color, item.category_icon_url, item.category_short_note, item.category_note);
    }
    const sectionName = item.section_name || item.category_name || item.domain_name || "General";
    const sectionColor = item.section_name ? item.section_color : item.category_name ? item.category_color : item.domain_color;
    const sectionIcon = item.section_name ? item.section_icon_url : item.category_name ? item.category_icon_url : item.domain_icon_url;
    const sectionShortNote = item.section_name ? item.section_short_note : item.category_name ? item.category_short_note : item.domain_short_note;
    const sectionNote = item.section_name ? item.section_note : item.category_name ? item.category_note : item.domain_note;
    const sectionTempId = ensureNode(parentTempId, "section", sectionName, sectionColor, sectionIcon, sectionShortNote, sectionNote);
    itemSectionTempId.set(item.id, sectionTempId);
  }

  return { nodesToInsert, itemSectionTempId };
}

// Inserts a planned legacy node tree (see planLegacyNodeTree) in at most 3 batched
// round-trips (domain, then category, then section), resolving each level's
// parent_id from the previous level's real ids before inserting the next.
async function insertLegacyNodesBatch(client, sessionId, nodesToInsert) {
  const tempIdToRealId = new Map();
  for (const type of ["domain", "category", "section"]) {
    const batch = nodesToInsert.filter((node) => node.type === type);
    if (!batch.length) continue;
    const values = [];
    const params = [];
    let column = 0;
    batch.forEach((node) => {
      const parentRealId = node.parentTempId ? tempIdToRealId.get(node.parentTempId) : null;
      const row = [sessionId, parentRealId, node.type, node.name, node.color, node.iconUrl, node.shortNote, node.note, node.order];
      values.push(`(${row.map(() => `$${++column}`).join(", ")})`);
      params.push(...row);
    });
    const created = await client.query(
      `insert into plans.plan_nodes (plan_session_id, parent_id, node_type, name, color, icon_url, short_note, note, node_order)
       values ${values.join(", ")} returning id`,
      params,
    );
    batch.forEach((node, index) => tempIdToRealId.set(node.tempId, created.rows[index].id));
  }
  return tempIdToRealId;
}

// Imported plans store their original grouping on each item. The first direct
// edit turns that grouping into the Builder node tree without copying the plan.
async function materializeLegacyPlan(client, planId) {
  const sessions = await client.query(
    `select ps.id
     from plans.plan_sessions ps
     join plans.plan_days pd on pd.id = ps.plan_day_id
     where pd.plan_id = $1
       and not exists (select 1 from plans.plan_nodes pn where pn.plan_session_id = ps.id)`,
    [planId],
  );
  for (const session of sessions.rows) {
    const items = await client.query("select * from plans.plan_items where plan_session_id = $1 order by item_order", [session.id]);
    if (!items.rows.length) continue;
    const { nodesToInsert, itemSectionTempId } = planLegacyNodeTree(items.rows);
    const tempIdToRealId = await insertLegacyNodesBatch(client, session.id, nodesToInsert);
    const values = [];
    const params = [];
    let column = 0;
    items.rows.forEach((item) => {
      const sectionId = tempIdToRealId.get(itemSectionTempId.get(item.id));
      values.push(`($${++column}, $${++column})`);
      params.push(item.id, sectionId);
    });
    await client.query(
      `update plans.plan_items as pi
       set plan_node_id = v.node_id::uuid, updated_at = now()
       from (values ${values.join(", ")}) as v(item_id, node_id)
       where pi.id = v.item_id::uuid`,
      params,
    );
  }
}

// Copies an entire session's node/item tree from source to target in a
// small, constant number of batched round-trips, instead of the one
// round-trip per node PLUS one round-trip per item that the recursive
// copyNodeTreeWithClient()/copyPlanItem() functions this replaced used to
// need (a program with dozens of domains/categories/sections/exercises
// meant hundreds of sequential awaited queries for a single block/program/
// weekly-plan copy - the dominant cost in both "open an existing program
// for editing" and "save"/"re-save", both of which copy the whole tree via
// this same path). Falls back to copyLegacySession() for a session that has
// items but no node tree yet (an import that was never opened in the
// Builder), exactly as the three callers' own pre-inlined checks used to.
//
// Node order is preserved exactly as-is from the source (node_order is a
// numeric column used only for sorting, tolerant of arbitrary/fractional
// values elsewhere in the app for exactly this reason - e.g. "move between"
// - so copying it verbatim instead of recomputing a fresh sequential value
// changes nothing observable) instead of recomputing a fresh value per node
// with an extra query, which is what this replaced.
export async function copySessionContent(client, sourceSessionId, targetSessionId) {
  const nodesResult = await client.query("select * from plans.plan_nodes where plan_session_id = $1 order by node_order", [sourceSessionId]);
  if (!nodesResult.rowCount) {
    await copyLegacySession(client, sourceSessionId, targetSessionId);
    return;
  }

  const nodesByParent = new Map();
  for (const sourceNode of nodesResult.rows) {
    const parentKey = sourceNode.parent_id || "root";
    if (!nodesByParent.has(parentKey)) nodesByParent.set(parentKey, []);
    nodesByParent.get(parentKey).push(sourceNode);
  }

  // Insert level by level (root nodes, then their children, then
  // grandchildren, ...) so each level's parent_id can be resolved from the
  // PREVIOUS level's real ids in one batched INSERT per level.
  const sourceIdToTargetId = new Map();
  let parentKeysAtThisLevel = ["root"];
  while (parentKeysAtThisLevel.length) {
    const levelNodes = parentKeysAtThisLevel.flatMap((parentKey) => nodesByParent.get(parentKey) || []);
    if (!levelNodes.length) break;
    const values = [];
    const params = [];
    let column = 0;
    levelNodes.forEach((sourceNode) => {
      const targetParentId = sourceNode.parent_id ? sourceIdToTargetId.get(sourceNode.parent_id) : null;
      const row = [targetSessionId, targetParentId, sourceNode.node_type, sourceNode.name, sourceNode.color, sourceNode.icon_url, sourceNode.short_note, sourceNode.note, sourceNode.node_order];
      values.push(`(${row.map(() => `$${++column}`).join(", ")})`);
      params.push(...row);
    });
    const created = await client.query(
      `insert into plans.plan_nodes (plan_session_id, parent_id, node_type, name, color, icon_url, short_note, note, node_order)
       values ${values.join(", ")} returning id`,
      params,
    );
    levelNodes.forEach((sourceNode, index) => sourceIdToTargetId.set(sourceNode.id, created.rows[index].id));
    parentKeysAtThisLevel = levelNodes.map((sourceNode) => sourceNode.id);
  }

  const itemsResult = await client.query(
    "select * from plans.plan_items where plan_session_id = $1 and plan_node_id is not null order by item_order",
    [sourceSessionId],
  );
  if (!itemsResult.rowCount) return;
  itemsResult.rows = await completeCopiedExerciseImages(client.query.bind(client), itemsResult.rows, () => targetSessionId);
  const values = [];
  const params = [];
  let column = 0;
  itemsResult.rows.forEach((item) => {
    const targetNodeId = sourceIdToTargetId.get(item.plan_node_id);
    if (!targetNodeId) return; // orphaned reference - copyNodeTreeWithClient never reached these either
    const row = [
      targetSessionId, targetNodeId, item.item_type, item.exercise_id, item.title, item.description, item.short_note, item.note, item.image_url, item.video_url,
      item.sets, item.reps, item.load, item.item_order, item.exercise_order, item.source_row_ref,
      item.domain_name, item.category_name, item.section_name, item.domain_color, item.category_color, item.section_color,
      item.domain_icon_url, item.category_icon_url, item.section_icon_url, item.domain_short_note, item.category_short_note, item.section_short_note,
      item.domain_note, item.category_note, item.section_note, item.domain_order, item.category_order, item.section_order,
      item.video_source || 'legacy',item.video_asset_id || null,item.image_source || 'legacy',item.image_asset_id || null,
    ];
    values.push(`(${row.map(() => `$${++column}`).join(", ")})`);
    params.push(...row);
  });
  if (!values.length) return;
  await client.query(
    `insert into plans.plan_items (
      plan_session_id, plan_node_id, item_type, exercise_id, title, description, short_note, note, image_url, video_url,
      sets, reps, load, item_order, exercise_order, source_row_ref,
      domain_name, category_name, section_name, domain_color, category_color, section_color,
      domain_icon_url, category_icon_url, section_icon_url, domain_short_note, category_short_note, section_short_note,
      domain_note, category_note, section_note, domain_order, category_order, section_order,
      video_source,video_asset_id,image_source,image_asset_id
    ) values ${values.join(", ")}`,
    params,
  );
}

async function copyNodeTree(sourceId, targetSessionId, targetParentId, runQuery = query) {
  const nodeResult = await runQuery("select * from plans.plan_nodes where id = $1", [sourceId]);
  const source = nodeResult.rows[0];
  if (!source) return;
  const order = await nextNodeOrder(targetSessionId, targetParentId, runQuery);
  const created = await runQuery(
    `insert into plans.plan_nodes (plan_session_id, parent_id, node_type, name, color, icon_url, short_note, note, node_order)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [targetSessionId, targetParentId, source.node_type, source.name, source.color, source.icon_url, source.short_note, source.note, order],
  );
  const newNodeId = created.rows[0].id;
  const ancestry = await getNodeAncestryMeta({
    node_type: source.node_type, parent_id: targetParentId, name: source.name,
    color: source.color, icon_url: source.icon_url, short_note: source.short_note, note: source.note, node_order: order,
  }, runQuery);
  const sourceItems = await runQuery("select * from plans.plan_items where plan_node_id = $1 order by item_order", [sourceId]);
  sourceItems.rows = await completeCopiedExerciseImages(runQuery, sourceItems.rows, () => targetSessionId);
  for (const item of sourceItems.rows) {
    const itemOrder = await nextOrder("plans.plan_items", "plan_session_id", targetSessionId, "item_order", runQuery);
    await runQuery(
      `insert into plans.plan_items (
        plan_session_id, plan_node_id, item_type, exercise_id, title, description, short_note, note, image_url, video_url,
        sets, reps, load, item_order, exercise_order,
        domain_name, domain_color, domain_icon_url, domain_short_note, domain_note, domain_order,
        category_name, category_color, category_icon_url, category_short_note, category_note, category_order,
        section_name, section_color, section_icon_url, section_short_note, section_note, section_order,video_source,video_asset_id,image_source,image_asset_id
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,
        $15,$16,$17,$18,$19,$20,
        $21,$22,$23,$24,$25,$26,
        $27,$28,$29,$30,$31,$32,$33,$34,$35,$36)`,
      [targetSessionId, newNodeId, item.item_type, item.exercise_id, item.title, item.description, item.short_note, item.note, item.image_url, item.video_url, item.sets, item.reps, item.load, itemOrder,
        ancestry.domain?.name || null, ancestry.domain?.color || null, ancestry.domain?.icon_url || null, ancestry.domain?.short_note || null, ancestry.domain?.note || null, ancestry.domain?.node_order ?? null,
        ancestry.category?.name || null, ancestry.category?.color || null, ancestry.category?.icon_url || null, ancestry.category?.short_note || null, ancestry.category?.note || null, ancestry.category?.node_order ?? null,
        ancestry.section?.name || null, ancestry.section?.color || null, ancestry.section?.icon_url || null, ancestry.section?.short_note || null, ancestry.section?.note || null, ancestry.section?.node_order ?? null, item.video_source || 'legacy',item.video_asset_id || null,item.image_source || 'legacy',item.image_asset_id || null],
    );
  }
  const children = await runQuery("select id from plans.plan_nodes where parent_id = $1 order by node_order", [sourceId]);
  for (const child of children.rows) await copyNodeTree(child.id, targetSessionId, newNodeId, runQuery);
  return newNodeId;
}

async function deleteBlockTreeWithClient(client, blockId) {
  await deleteDayContentWithClient(client, blockId);
  await client.query("delete from plans.plan_days where id = $1", [blockId]);
}

// Any session at all counts as "has content" - even an empty session is a
// real planning decision a paste would silently destroy. Deliberately
// simpler than planHasBuilderContentWithClient/planHasWeeklyTrainingContentWithClient
// below (which also weigh day_note/block_name for a whole PLAN's "is this
// basically empty" question) - a day-to-day paste only ever replaces
// sessions/nodes/items, never the day's own date/day_note/day_order, so
// only sessions are relevant here.
async function dayHasContentWithClient(client, dayId) {
  const result = await client.query("select exists (select 1 from plans.plan_sessions where plan_day_id = $1) as has_content", [dayId]);
  return result.rows[0]?.has_content === true;
}

async function deleteDayContentWithClient(client, dayId) {
  const sessions = await client.query("select id from plans.plan_sessions where plan_day_id = $1", [dayId]);
  for (const session of sessions.rows) {
    await client.query("delete from plans.plan_items where plan_session_id = $1", [session.id]);
    await client.query("delete from plans.plan_nodes where plan_session_id = $1", [session.id]);
    await client.query("delete from plans.plan_sessions where id = $1", [session.id]);
  }
}

async function deletePlanTreeWithClient(client, planId) {
  const blocks = await client.query("select id from plans.plan_days where plan_id = $1", [planId]);
  for (const block of blocks.rows) await deleteBlockTreeWithClient(client, block.id);
  await client.query("delete from plans.plans where id = $1", [planId]);
}

async function planHasBuilderContentWithClient(client, planId) {
  const result = await client.query(
    `select exists (
       select 1
       from plans.plan_items pi
       join plans.plan_sessions ps on ps.id = pi.plan_session_id
       join plans.plan_days pd on pd.id = ps.plan_day_id
       where pd.plan_id = $1
     ) or exists (
       select 1
       from plans.plan_days pd
       join plans.plans p on p.id = pd.plan_id
       where pd.plan_id = $1
         and (
           nullif(trim(coalesce(pd.day_note, '')), '') is not null
           or nullif(trim(coalesce(pd.block_name, '')), '') is not null
           or (p.plan_type <> 'weekly' and coalesce(pd.block_type, 'session') <> 'session')
         )
     ) as has_content`,
    [planId],
  );
  return result.rows[0]?.has_content === true;
}

// A weekly plan counts as having content if it has at least one real
// plan_item OR at least one meaningfully-named plan_node - a coach who
// plans an entirely organizational day (e.g. an empty "Massage" domain,
// with no exercises under it) has still made a real planning decision, and
// submitting must not silently delete it. The plan_nodes.name IS NOT NULL
// column can never actually be blank today (POST /sessions/:sessionId/nodes
// rejects an empty name with 400 at creation time), but the
// nullif(trim(...)) guard is kept anyway so a node would still have to earn
// a real user-given name to count, rather than relying solely on that
// write-path validation remaining unchanged forever.
export async function planHasWeeklyTrainingContentWithClient(client, planId) {
  const result = await client.query(
    `select exists (
       select 1
       from plans.plan_items pi
       join plans.plan_sessions ps on ps.id = pi.plan_session_id
       join plans.plan_days pd on pd.id = ps.plan_day_id
       where pd.plan_id = $1
     ) or exists (
       select 1
       from plans.plan_nodes pn
       join plans.plan_sessions ps on ps.id = pn.plan_session_id
       join plans.plan_days pd on pd.id = ps.plan_day_id
       where pd.plan_id = $1
         and nullif(trim(coalesce(pn.name, '')), '') is not null
     ) as has_content`,
    [planId],
  );
  return result.rows[0]?.has_content === true;
}

async function deleteSessionTree(sessionId, runQuery) {
  await runQuery("delete from plans.plan_items where plan_session_id = $1", [sessionId]);
  await runQuery("delete from plans.plan_nodes where plan_session_id = $1", [sessionId]);
  await runQuery("delete from plans.plan_sessions where id = $1", [sessionId]);
}

async function deleteNodeTree(nodeId, runQuery = query) {
  await runQuery(
    `with recursive node_tree as (
       select id from plans.plan_nodes where id = $1
       union all
       select child.id from plans.plan_nodes child join node_tree parent on child.parent_id = parent.id
     ) delete from plans.plan_items where plan_node_id in (select id from node_tree)`, [nodeId],
  );
  return runQuery("delete from plans.plan_nodes where id = $1", [nodeId]);
}

async function getEditablePlan(req, planId, runQuery = query) {
  const params = [planId, req.user.id, canAccessAllAthletes(req), ...athleteViewScopeParams(req)];
  const workspaceFilter = await privateOrganizationTemplateScopeSql(req, params, runQuery);
  const result = await runQuery(
    `select p.id, p.plan_type, p.week_start, p.name, p.note, p.icon_url, p.color, p.cover_image_url, p.visibility, p.is_template, p.status,
            p.source_type, p.created_by_user_id, p.start_date, p.duration_days, p.athlete_id as athlete_uuid, p.is_edit_draft, p.edit_source_plan_id,
            p.builder_batch_id, p.track_training_load_default, p.request_rpe_default,
            case when p.plan_type = 'program' and p.is_template and p.status = 'draft'
                       and p.athlete_id is null and p.created_by_user_id = $2 then (
              select case when o.owner_scope = 'system' then 'platform'
                          when o.owner_scope = 'user' and o.owner_user_id = $2 then 'private_coach'
                          when o.owner_scope in ('club', 'team') then o.owner_scope::text end
              from training_load.plan_workspace_ownership o where o.plan_id = p.id
            ) end as template_edit_workspace,
            a.athlete_id, a.source_external_id as athlete_source_external_id,
            coalesce(a.display_name, a.full_name, concat_ws(' ', a.first_name, a.last_name)) as athlete_name
     from plans.plans p left join public.athletes a on a.id = p.athlete_id
     where p.id = $1
       and ${workspaceFilter}
       and ${editablePlanAccessSql("p", "$2", "$3", "$4", "$5")}`, params,
  );
  return result.rows[0] || null;
}

// Who may open a Builder plan: the one source of truth for getEditablePlan
// and for the batch switcher's members (loadBuilderBatch). `userParam` is the
// viewer's user id, `allParam` canAccessAllAthletes(req).
// `clubsParam` / `teamsParam`: programViewScopes(req).clubIds / .teamIds (roles V-2, V-7: athletes.view and programs.view).
function editablePlanAccessSql(alias, userParam, allParam, clubsParam, teamsParam) {
  return `(
         ${alias}.plan_type in ('program', 'weekly')
         and (
           ${alias}.created_by_user_id = ${userParam}
           or ${allParam}::boolean
           or exists (
             select 1
             from public.athletes managed_athlete
             where managed_athlete.id = ${alias}.athlete_id
               and ${athleteAccessPredicate("managed_athlete", userParam, clubsParam, teamsParam)}
           )
         )
       )`;
}

function athleteViewScopeParams(req) {
  const { clubIds, teamIds } = programViewScopes(req);
  return [clubIds, teamIds];
}

// Copy paths must lock the target plan before child FK/row locks (same order as DELETE).
async function lockCopyTargetPlan(client,planId,{dayId=null,sessionId=null}={}) {
  const plan=await client.query('select id from plans.plans where id=$1 for no key update',[planId]);
  if(!plan.rowCount)throw Object.assign(new Error('Program not found'),{status:404});
  const child=dayId?await client.query('select id from plans.plan_days where id=$1 and plan_id=$2',[dayId,planId]):
    sessionId?await client.query('select s.id from plans.plan_sessions s join plans.plan_days d on d.id=s.plan_day_id where s.id=$1 and d.plan_id=$2',[sessionId,planId]):null;
  if(child&&!child.rowCount)throw Object.assign(new Error('Copy target not found'),{status:404});
}

async function getCopySource(req, planId, runQuery = query) {
  if (!(await canAccessPlan(runQuery, req, planId))) return null;
  const result = await runQuery(
    // `is_active = true` alone excludes a plan's own currently-open edit
    // draft (POST /plans/:planId/edit inserts that hidden row with
    // is_active = FALSE on purpose, so it never shows up in normal plan
    // listings - see that route's insert a few hundred lines down). That
    // row is exactly what a coach is looking at while copying/pasting
    // within (or out of) the plan they're actively editing, so it must
    // still be a valid copy source. Every other plan-access query in this
    // file already treats is_active permissively (coalesce(is_active,
    // true)) - this one extra `or is_edit_draft = true` is what was
    // missing when getCopySource/getCopySourceNode/getCopySourceSession/
    // getCopySourceBlock were introduced, and is the root cause of
    // "Source node or target session not found" on same-plan AND
    // cross-plan copy alike, whenever the source plan had been edited
    // and re-opened at least once (i.e. almost always, for anything but a
    // brand-new never-yet-saved draft).
    `select id, created_by_user_id, athlete_id, plan_type, name, note, icon_url, color, is_template, start_date, duration_days, can_copy, can_edit_copy, can_assign_to_athlete, is_edit_draft,
            status, visibility, library_scope,
            track_training_load_default, request_rpe_default
     from plans.plans
     where id = $1 and plan_type in ('program', 'weekly') and (coalesce(is_active, true) or is_edit_draft = true)`,
    [planId],
  );
  return result.rows[0] || null;
}

// Same "this template opted out of being copied" rule POST /plans/:id/duplicate
// already enforces (line ~166 above) - reused here so Phase 2's block-copy
// picker/paste can never bypass it just because it reads at the block level
// instead of the whole-plan level.
function canCopyFromPlan(req, plan) {
  if (!plan) return false;
  if (plan.is_template && plan.can_copy === false && !canAccessAllAthletes(req) && String(plan.created_by_user_id) !== String(req.user.id)) return false;
  return true;
}

async function getCopySourceBlock(req, blockId, runQuery = query) {
  const result = await runQuery("select pd.id, pd.plan_id from plans.plan_days pd where pd.id = $1", [blockId]);
  const row = result.rows[0]; if (!row) return null;
  const plan = await getCopySource(req, row.plan_id, runQuery);
  if (!plan || !canCopyFromPlan(req, plan)) return null;
  return { id: row.id, plan };
}

// Read/copy-access counterparts of getEditableSession/getEditableNode below
// - byte-for-byte the same join path, but resolving the plan via
// getCopySource + canCopyFromPlan instead of getEditablePlan, exactly how
// getCopySourceBlock above already mirrors getEditableBlock. Power the
// session/node drill-down steps of the "Copy from another plan" picker
// (session and node-level copy only ever need to READ the source plan, not
// edit it) and, for getCopySourceNode, widen POST /nodes/:nodeId/copy so
// the existing same-plan node clipboard/paste mechanism works cross-plan
// too, with zero new clipboard type.
async function getCopySourceSession(req, sessionId, runQuery = query) {
  const result = await runQuery(
    "select ps.id, ps.am_pm, ps.bta, ps.session_time, ps.name, ps.rpe_enabled, ps.training_load_enabled, pd.plan_id from plans.plan_sessions ps join plans.plan_days pd on pd.id = ps.plan_day_id where ps.id = $1",
    [sessionId],
  );
  const row = result.rows[0]; if (!row) return null;
  const plan = await getCopySource(req, row.plan_id, runQuery);
  if (!plan || !canCopyFromPlan(req, plan)) return null;
  return { ...row, plan };
}

async function getCopySourceNode(req, nodeId, runQuery = query) {
  const result = await runQuery(
    "select pn.id, pn.plan_session_id, pn.parent_id, pn.node_type, pn.name, pn.color, pn.icon_url, pn.short_note, pn.note, pn.node_order, pd.plan_id from plans.plan_nodes pn join plans.plan_sessions ps on ps.id = pn.plan_session_id join plans.plan_days pd on pd.id = ps.plan_day_id where pn.id = $1",
    [nodeId],
  );
  const row = result.rows[0]; if (!row) return null;
  const plan = await getCopySource(req, row.plan_id, runQuery);
  if (!plan || !canCopyFromPlan(req, plan)) return null;
  return { ...row, plan };
}

async function requirePlan(req, planId, res) {
  const plan = await getEditablePlan(req, planId);
  if (!plan) { res.status(404).json({ error: "Draft program not found" }); return null; }
  return plan;
}

// Training Activity Integration 2A hardening: a "genuine draft" is either
// (a) a brand-new Weekly plan that has never been submitted (status=
// 'draft', source_type='builder', no edit_source_plan_id), or (b) the
// open edit-draft of an already-live plan (is_edit_draft=true). Anything
// else - most importantly an already-published/active plan being edited
// directly through Builder's general session-editing surface - is NOT
// one, even though getEditablePlan/requirePlan return it for every OTHER
// Builder field. (Since task 5 the session PATCH and DELETE refuse a
// published plan's session outright - isDraftPlanRow - so a live session
// changes only through its edit draft's Save.) Scoped narrowly to just the two
// call sites below that touch trackingEnabled/rpeEnabled/the plan-level
// Training Load settings - not a general plan-status gate.
function isEditableDraftPlan(plan) {
  return plan.is_edit_draft === true || (plan.status === "draft" && plan.source_type === "builder" && !plan.edit_source_plan_id);
}

// Correction (atomicity hardening): isEditableDraftPlan's own status read
// used to come from an UNLOCKED getEditablePlan() call, taken before this
// route's transaction (often before the request handler had even begun
// its own DB work). That left a genuine TOCTOU window: a coach clicks
// "Save and finish" (POST /plans/:planId/submit, either the genuine-draft
// branch's own `update ... where status='draft'` or applyEditDraft() for
// an edit-draft) at almost the same moment a Training Load
// settings/bulk-action/session PATCH request lands - the isEditableDraftPlan
// check could pass against the stale pre-Submit snapshot, and the write
// could land AFTER Submit had already published the plan, silently
// mutating an already-active plan's data outside the draft-only contract
// this whole gate exists to enforce.
//
// Fixed by giving every one of these routes ONE shared, deterministic
// lock order: `select ... from plans.plans where id = $1 for update`
// against the SAME plans.plans row (by id, exactly one row locked per
// transaction here - never more), as the very FIRST statement inside the
// route's own transaction, with isEditableDraftPlan re-checked against
// THAT locked read, not the earlier unlocked one. The genuine-draft
// Submit branch's own `update plans.plans set status='active' ... where
// id=$1 and status='draft'` takes the identical row's write lock as part
// of running the UPDATE itself (no separate SELECT FOR UPDATE needed
// there - a single-statement UPDATE already acquires it), and
// applyEditDraft() below takes the SAME lock on the draft's own row as
// the first statement of ITS transaction too. Whichever transaction
// reaches the row first therefore always wins the race and the other
// blocks until it commits or rolls back, then re-evaluates against the
// now-current, real state - never a stale pre-lock snapshot:
//   - a settings/bulk/session PATCH that gets there first commits its
//     change while the plan is still genuinely a draft; Submit (whichever
//     branch) then proceeds normally once unblocked and publishes that
//     already-committed value - never overwrites or discards it.
//   - a Submit that gets there first commits the status flip (or, for an
//     edit-draft, deletes the draft row entirely) first; the PATCH then
//     unblocks, re-reads under its own lock, finds the plan no longer a
//     genuine draft (or the row simply gone), and is rejected with a
//     controlled 409 (`notDraft`) having changed zero rows - never a
//     write that lands after publication.
//
// This never conflicts with the Training Load quick-toggle routes
// (PATCH .../rpe-enabled, .../training-load-enabled in trainingLoad.js):
// those only ever match a session whose plan has status='active' (see
// WEEKLY_PLAN_SESSION_FILTER_SQL), so their own `for update of ps` lock
// is always taken on a plan that has ALREADY finished the draft->active
// transition this gate guards - the two lock domains (a plan still
// mid-draft vs. an already-published plan) are disjoint by construction,
// never contending for the same row at the same time.
//
// Returns the freshly-locked plan row (every column isEditableDraftPlan
// and the callers below need) on success. On rejection, sends the 409
// itself and returns null - the caller's own responsibility is only to
// `rollback` and return, since nothing has been written yet at this point.
function mayChangeDraftRpe(scope, planType, owner) {
  // Only weekly plans have authoritative workspace ownership today. Keep the existing
  // private nonweekly route before exposure when there is no ownership snapshot at all.
  if (!owner && scope.type === "private_coach" && planType !== "weekly") return true;
  return canManagePlanTrainingLoadInScope(scope, owner);
}

async function lockBuilderRpeDraft(client, req, res, scope, accessPlan, missing) {
  const planId = accessPlan.id;
  const actor = await lockProgramRpeSettingsActor(client, req, scope);
  if (!actor) { res.status(404).json({ error: missing }); return null; }
  const checkOwner = scope.type !== "platform";
  if (checkOwner) {
    const { rows: [owner] } = await client.query(
      "select * from training_load.plan_workspace_ownership where plan_id=$1", [planId],
    );
    if (!mayChangeDraftRpe(scope, accessPlan.plan_type, owner)) { res.status(404).json({ error: missing }); return null; }
  }
  const plan = await lockDraftPlanOrReject(client, res, planId);
  if (!plan || !checkOwner) return plan;
  const { rows: [owner] } = await client.query(
    "select * from training_load.plan_workspace_ownership where plan_id=$1 for share", [planId],
  );
  if (!mayChangeDraftRpe(scope, plan.plan_type, owner) || !await getEditablePlan(actor, planId, client.query.bind(client))) {
    res.status(404).json({ error: missing });
    return null;
  }
  return plan;
}

async function lockDraftPlanOrReject(client, res, planId) {
  const result = await client.query(
    `select id, plan_type, week_start, name, note, icon_url, color, visibility, is_template,
            status, source_type, is_edit_draft, edit_source_plan_id,
            track_training_load_default, request_rpe_default
     from plans.plans where id = $1 for update`,
    [planId],
  );
  const plan = result.rows[0];
  if (!plan || !isEditableDraftPlan(plan)) {
    res.status(409).json({
      error: "notDraft",
      message: "Training Load settings can only be changed on a draft or an open edit-draft. Use the Training Load quick toggle for a published plan.",
    });
    return null;
  }
  return plan;
}

// true/false ONLY - a caller that sends a string, number, null, array, or
// object for a boolean field gets a controlled 400 and zero row changes,
// never a silent Boolean(...) coercion (Boolean("false") === true is
// exactly the kind of surprise this guards against). `undefined` (the key
// genuinely absent from the JSON body) is a distinct, valid third outcome
// meaning "leave the existing value alone" - every call site below checks
// presence with `!== undefined` before calling this, so `null` (present,
// but not a boolean) is correctly rejected rather than treated as absent.
function strictBoolean(value) {
  return value === true || value === false ? value : undefined;
}

async function getEditableBlock(req, blockId, runQuery = query) {
  const result = await runQuery("select pd.id, pd.plan_id from plans.plan_days pd where pd.id = $1", [blockId]);
  const row = result.rows[0]; if (!row) return null;
  const plan = await getEditablePlan(req, row.plan_id, runQuery); return plan ? { id: row.id, plan } : null;
}

async function getEditableSession(req, sessionId, runQuery = query) {
  const result = await runQuery("select ps.id, ps.am_pm, ps.bta, ps.session_time, ps.name, ps.rpe_enabled, ps.training_load_enabled, pd.plan_id from plans.plan_sessions ps join plans.plan_days pd on pd.id = ps.plan_day_id where ps.id = $1", [sessionId]);
  const row = result.rows[0]; if (!row) return null;
  const plan = await getEditablePlan(req, row.plan_id, runQuery);
  return plan ? { id: row.id, am_pm: row.am_pm, bta: row.bta, session_time: row.session_time, name: row.name, rpe_enabled: row.rpe_enabled, training_load_enabled: row.training_load_enabled, plan } : null;
}

async function getEditableNode(req, nodeId, runQuery = query) {
  const result = await runQuery("select pn.id, pn.plan_session_id, pn.parent_id, pn.node_type, pn.name, pn.color, pn.icon_url, pn.short_note, pn.note, pn.node_order, pd.plan_id from plans.plan_nodes pn join plans.plan_sessions ps on ps.id = pn.plan_session_id join plans.plan_days pd on pd.id = ps.plan_day_id where pn.id = $1", [nodeId]);
  const row = result.rows[0]; if (!row) return null;
  const plan = await getEditablePlan(req, row.plan_id, runQuery); return plan ? { ...row, plan } : null;
}

async function getNodeAncestryMeta(node, runQuery = query) {
  const chain = { section: null, category: null, domain: null };
  let current = node;
  while (current) {
    if (current.node_type === "section" || current.node_type === "category" || current.node_type === "domain") {
      chain[current.node_type] = current;
    }
    if (!current.parent_id) break;
    const parentResult = await runQuery(
      "select id, parent_id, node_type, name, color, icon_url, short_note, note, node_order from plans.plan_nodes where id = $1",
      [current.parent_id],
    );
    current = parentResult.rows[0] || null;
  }
  return chain;
}

async function getEditableItem(req, itemId, runQuery = query) {
  const result = await runQuery("select pi.id, pi.plan_node_id, pi.item_order, pd.plan_id from plans.plan_items pi join plans.plan_sessions ps on ps.id = pi.plan_session_id join plans.plan_days pd on pd.id = ps.plan_day_id where pi.id = $1", [itemId]);
  const row = result.rows[0]; if (!row) return null;
  const plan = await getEditablePlan(req, row.plan_id, runQuery); return plan ? { id: row.id, plan_node_id: row.plan_node_id, item_order: row.item_order, plan } : null;
}

async function findAthlete(externalId) {
  const result = await query(
    "select id, coalesce(is_active, true) as is_active from public.athletes where athlete_id = $1 or source_external_id = $1 limit 1",
    [externalId],
  );
  return result.rows[0] || null;
}

function requestedAthleteIds(body) {
  const ids = Array.isArray(body?.athleteIds) ? body.athleteIds : [];
  const withFallback = [...ids, body?.athleteId].map(text).filter(Boolean);
  return [...new Set(withFallback)];
}

async function findRequestedAthletes(externalIds) {
  const athletes = [];
  const missing = [];
  const archived = [];
  for (const externalId of externalIds) {
    const athlete = await findAthlete(externalId);
    if (!athlete) missing.push(externalId);
    else if (!athlete.is_active) archived.push(externalId);
    else athletes.push({ ...athlete, externalId });
  }
  return { athletes, missing, archived };
}

async function ensureWeeklySlot(client, userId, athlete, weekStart, beforeCleanup, { preserveDraft = false } = {}) {
  if (!athlete?.id) return "Choose an athlete for a weekly plan.";
  const existing = await client.query(
    `select p.id, p.created_by_user_id, p.source_type, p.status
     from plans.plans p
     where p.plan_type = 'weekly' and p.athlete_id = $1 and p.week_start = $2
       and coalesce(p.is_active, true)
       and not coalesce(p.is_edit_draft, false)
     order by p.created_at`,
    [athlete.id, weekStart],
  );

  for (const existingPlan of existing.rows) {
    if (
      !preserveDraft && existingPlan.source_type === "builder"
      && String(existingPlan.created_by_user_id) === String(userId)
    ) {
      if (await weeklySlotPlanIsFree(client, existingPlan, userId)) {
        await beforeCleanup(existingPlan);
        await deletePlanTreeWithClient(client, existingPlan.id);
        continue;
      }
    }
    return `Athlete ${athlete.externalId || athlete.id} already has a weekly plan for that week.`;
  }
  return "";
}

// Whether ensureWeeklySlot may remove the caller's own Builder plan that holds
// a week: only a DRAFT with NO session at all and no day note. A published plan
// is never free, and a session - even one with no item and no named node - is
// content (it can carry RPE or an event link; removing it leaves those records
// naming a logical id no session has).
//
// Three conditions:
//   1. the status is 'draft';
//   2. the plan has no content: no session and no day note;
//   3. no session of the plan has results or a live event link made for it
//      (Task 5, docs/ai/builder-batch-edit-plan.md section 12: the plan
//      delete's own check, blockedPlanSessions, whatever the status). Today 2
//      implies 3, so 3 decides only if 1 or 2 is ever loosened; it stays for
//      that.
//
// A refusal needs no lock: a plan the unlocked reads see as published or as
// having a session is refused at once (a stale read can only refuse), so a
// create that is refused never waits on, or holds, another plan's rows. Only a
// plan about to be removed is locked, and all three conditions are then read
// again under the locks: the plan row FOR UPDATE (still the caller's own
// active Builder plan), then - new here, the plan delete takes no day lock -
// its days FOR UPDATE in ascending id, then, inside blockedPlanSessions, the
// session rows as the plan delete does. A new day needs the plan row FOR KEY
// SHARE and a new session its day FOR KEY SHARE, so neither can land between
// this check and the removal.
//
// GET /weekly-plans skips exactly this plan (its lateral's `and not (...)`):
// change the two together.
//
// Content is a session OR a day note (the assign-weekly rule: a week the coach
// wrote a note into is not empty). The day locks cover a note written
// meanwhile too (it updates the day row).
//
// The locks wait at most 2 s (this file's lock_timeout, SET LOCAL: it stays
// for the rest of the caller's transaction, so the removal is bounded too). A
// wait that ran out (55P03) or a deadlock (40P01; the submit's empty-draft
// removal deletes children first) is the caller's `try_again`
// (weeklySlotBusy), never a 500 and never an unbounded wait.
async function weeklySlotPlanIsFree(client, existingPlan, userId) {
  const hasContentSql = `select exists (
      select 1 from plans.plan_days pd
       where pd.plan_id = $1
         and (nullif(trim(coalesce(pd.day_note, '')), '') is not null
              or exists (select 1 from plans.plan_sessions ps where ps.plan_day_id = pd.id))
    ) as has_content`;
  if (existingPlan.status !== "draft") return false;
  if ((await client.query(hasContentSql, [existingPlan.id])).rows[0]?.has_content !== false) return false;
  await client.query("set local lock_timeout = '2s'");
  const locked = (await client.query(
    `select status from plans.plans
      where id = $1 and plan_type = 'weekly' and source_type = 'builder' and created_by_user_id = $2
        and coalesce(is_active, true) and not coalesce(is_edit_draft, false)
      for update`,
    [existingPlan.id, userId],
  )).rows[0];
  if (!locked) return false;
  await client.query("select id from plans.plan_days where plan_id = $1 order by id for update", [existingPlan.id]);
  const isDraft = locked.status === "draft";
  const hasContent = (await client.query(hasContentSql, [existingPlan.id])).rows[0]?.has_content !== false;
  const guarded = await blockedPlanSessions(client, await loadWeeklyTree(client, existingPlan.id));
  return isDraft && !hasContent && guarded.length === 0;
}

// A lock wait that ran out or a deadlock inside the weekly slot check or its
// removal: nothing was written (the caller rolls back) and the coach may try
// again - this file's own answer for it.
function weeklySlotBusy(error) {
  return error?.code === "55P03" || error?.code === "40P01";
}
const WEEKLY_SLOT_BUSY_ANSWER = { error: "The plan is busy. Nothing was saved. Try again.", code: "try_again" };

// The batch switcher's members: only the plans this viewer may open, by the
// very predicate getEditablePlan uses (editablePlanAccessSql); the rest only
// as a count, with no id, name, week or status (security review of the
// Builder batch edit, HIGH: a coach who could open one member saw every
// member's athlete and plan).
async function loadBuilderBatch(plan, req) {
  if (!plan.builder_batch_id) return null;
  if (!req?.user?.id) throw new Error("loadBuilderBatch needs the viewer's request.");
  const result = await query(
    `select p.id, p.name, p.plan_type, p.week_start, p.status,
            a.athlete_id, a.source_external_id as athlete_source_external_id,
            coalesce(a.display_name, a.full_name, concat_ws(' ', a.first_name, a.last_name), a.source_external_id, a.athlete_id::text) as athlete_name,
            ${editablePlanAccessSql("p", "$2", "$3", "$4", "$5")} as visible
     from plans.plans p
     left join public.athletes a on a.id = p.athlete_id
     where p.builder_batch_id = $1
       and coalesce(p.is_active, true)
       and not coalesce(p.is_edit_draft, false)
     order by coalesce(a.athlete_id::text, a.source_external_id, p.name), p.created_at`,
    [plan.builder_batch_id, req.user.id, canAccessAllAthletes(req), ...athleteViewScopeParams(req)],
  );
  const visible = result.rows.filter((row) => row.visible === true);
  return {
    id: plan.builder_batch_id,
    hiddenCount: result.rows.length - visible.length,
    plans: visible.map((row) => ({
      id: row.id,
      name: row.name || "",
      planType: row.plan_type,
      weekStart: row.week_start || "",
      status: row.status || "",
      athleteId: row.athlete_source_external_id || row.athlete_id || "",
      athleteName: row.athlete_name || "Reusable template",
    })),
  };
}

async function isNodeInSession(nodeId, sessionId, runQuery = query) {
  const result = await runQuery("select 1 from plans.plan_nodes where id = $1 and plan_session_id = $2", [nodeId, sessionId]);
  return result.rowCount > 0;
}

async function isAllowedNodePlacement(sessionId, parentId, nodeType, runQuery = query) {
  if (!parentId) return true;
  const result = await runQuery("select node_type from plans.plan_nodes where id = $1 and plan_session_id = $2", [parentId, sessionId]);
  const parentType = result.rows[0]?.node_type;
  if (parentType === "domain") return nodeType === "category" || nodeType === "section";
  if (parentType === "category") return nodeType === "section";
  return false;
}

async function nextOrder(table, field, value, orderColumn, runQuery = query) {
  const result = await runQuery(`select coalesce(max(${orderColumn}), 0) + 1 as next_value from ${table} where ${field} = $1`, [value]);
  return Number(result.rows[0].next_value);
}

async function nextNodeOrder(sessionId, parentId, runQuery = query) {
  const result = await runQuery("select coalesce(max(node_order), 0) + 1 as next_value from plans.plan_nodes where plan_session_id = $1 and parent_id is not distinct from $2", [sessionId, parentId]);
  return Number(result.rows[0].next_value);
}

async function createWeeklyDays(client, planId, weekStart) {
  await client.query(
    `insert into plans.plan_days (plan_id, date, day_order, block_index, block_order, block_name, block_type)
     select $1, $2::date + day_index, day_index + 1, day_index + 1, day_index + 1, null, 'session'
     from generate_series(0, 6) as day_index`,
    [planId, weekStart],
  );
}

function normalizedWeekStart(value) {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function text(value) { return String(value || "").trim(); }
function nullableText(value) { return text(value) || null; }

// Match plans.plan_sessions.name varchar(120) after the usual trim and empty-to-null conversion.
function sessionName(raw) {
  const name = nullableText(raw);
  if (name && [...name].length > 120) {
    throw Object.assign(new Error("Session name can be at most 120 characters."), { status: 400 });
  }
  return name;
}

// plans.plan_items.sets / reps / load are varchar(80). A longer value used to reach the INSERT / UPDATE and end in
// Postgres 22001 (a sanitized 500); it is now a 400 that names the field, before anything is written.
const DOSE_MAX_LENGTH = 80;
const DOSE_FIELD_WORDS = { sets: "Sets", reps: "Reps", load: "Load" };
function doseFields(body) {
  const dose = {};
  for (const field of Object.keys(DOSE_FIELD_WORDS)) {
    const value = nullableText(body?.[field]);
    // Characters as varchar counts them (code points), not UTF-16 units.
    if (value && [...value].length > DOSE_MAX_LENGTH) {
      throw Object.assign(new Error(`${DOSE_FIELD_WORDS[field]} can be at most ${DOSE_MAX_LENGTH} characters.`), { status: 400 });
    }
    dose[field] = value;
  }
  return dose;
}
function phaseValue(value, allowed) { const clean = text(value).toUpperCase(); return allowed.includes(clean) ? clean : null; }
function sessionTimeValue(value) { return /^\d{2}:\d{2}$/.test(text(value)) ? text(value) : null; }

// A resource rejected by the scoped Edit guard has the same response as
// a missing resource at each existing Builder entry point.
const PROGRAM_EDIT_MISSING = Object.freeze({
  "/plans/:planId/edit": "Program not found or not editable.",
  "/plans/:planId/duplicate": "Program or template not found.",
  "/plans/:planId/assign-weekly": "Template not found.",
  "/weekly-templates": "Weekly plan not found.",
  "/blocks/:blockId": "Program block not found",
  "/blocks/:blockId/copy": "Program block not found",
  "/blocks/:blockId/sessions": "Program block not found",
  "/sessions/:sessionId": "Program session not found",
  "/sessions/:sessionId/nodes": "Program session not found",
  "/sessions/:sessionId/copy-into/:targetDayId": "Target day not found.",
  "/blocks/:blockId/copy-into/:targetDayId": "Target day not found.",
  "/days/:dayId/copy-into/:targetDayId": "Target day not found.",
  "/nodes/:nodeId": "Program node not found",
  "/nodes/:nodeId/move": "Program node not found",
  "/nodes/:nodeId/exercises": "Program node not found",
  "/nodes/:nodeId/custom-exercise": "Program node not found",
  "/nodes/:nodeId/copy": "Source node or target session not found",
  "/items/:itemId": "Program item not found",
  "/items/:itemId/move": "Program item not found",
});

router.use((error, req, res, next) => {
  if (error?.code !== "program_edit_scope") return next(error);
  const message = error.status === 404 && ["Draft program not found", "Program content not found"].includes(error.message)
    ? PROGRAM_EDIT_MISSING[req.route?.path] ?? error.message
    : error.message;
  return res.status(error.status).json({ error: message });
});

export default router;
