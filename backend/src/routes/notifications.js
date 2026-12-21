import { plannedRpeVisibleSql } from "../plannedRpeNotices.js";
import { Router } from "express";
import { weatherNoticeEligibleSql, weatherTypeListSql } from "../calendarWeatherReminders.js";
import { query } from "../db.js";
import { resolveActiveWorkspaceReadOnly } from "../workspace.js";
import { athleteTrainingLoadAllowed } from "../athleteTrainingLoadLicence.js";
import { hashSessionToken } from "../auth.js";
import { programPushConfig, validProgramPushEndpoint } from "../programPush.js";

const athleteRpePromptTypes = [
  "training_load_external_invitation",
  "training_load_external_reminder",
  "training_load_manual_reminder",
  "training_load_planned_reminder",
];

const router = Router();

// Athlete is a workspace choice, not a property of every request by a dual-role account.
// Older databases and restricted readers must still be able to use the ordinary inbox.
// PostgreSQL resolves relations even in an inactive OR branch, so check first.
async function weatherAthlete(req, snapshot) {
  const athleteId = req.authz?.athleteId;
  if (!athleteId) return false;
  const workspace = snapshot === undefined ? (await resolveActiveWorkspaceReadOnly(req.user.id, req.authz)).workspace : snapshot;
  if (workspace?.type !== "athlete") return false;
  const { rows } = await query(`
    select 1 from public.athletes a
    where a.id = $1 and a.user_id = $2 and a.is_active is true
      and exists (
        select 1 from pg_catalog.pg_class c
        join pg_catalog.pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'calendar_weather_private' and c.relname = 'preferences'
          and has_schema_privilege(s.oid, 'USAGE') and has_table_privilege(c.oid, 'SELECT')
      )`, [athleteId, req.user.id]);
  return rows.length > 0;
}

async function weatherAccessSql(req, delivery = false, snapshot) {
  if (delivery && process.env.OPTIMOVE_WEATHER_REMINDERS !== "deliver") return "false";
  if (!(await weatherAthlete(req, snapshot))) return "false";
  return delivery ? weatherNoticeEligibleSql("n", { delivery: true }) : weatherNoticeEligibleSql("n");
}

// Keep other types under their existing per-route rules. Eligibility belongs in
// each SELECT/UPDATE predicate, before pagination and without a separate ID read.
async function bellVisibilitySql(req, allowed) {
  let planned = "false";
  let calendarRpe = "false";
  const athleteId = req.authz?.athleteId;
  const workspace = athleteId ? (await resolveActiveWorkspaceReadOnly(req.user.id, req.authz)).workspace ?? null : null;
  if (workspace?.type === "athlete" && (allowed ?? await athleteTrainingLoadAllowed(athleteId))) {
    planned = plannedRpeVisibleSql;
    // Match the exact question and this recipient's feedback. Someone else's
    // answer to a team event must not close the question for this athlete.
    calendarRpe = `exists (
      select 1 from calendar.event_questions q
        join calendar.events e on e.id = q.event_id and e.status = 'planned'
        join public.athletes recipient on recipient.user_id = n.recipient_user_id and recipient.is_active
       where q.event_id = n.entity_id and q.id::text = n.metadata->>'questionId'
         and q.kind = 'rpe' and q.ended_at is null
         and calendar.questions_enabled(calendar.event_club_id(q.event_id))
         and calendar.athlete_reached_on_day(q.event_id, recipient.id, q.window_date)
         -- A period still covers the day a member leaves. Recheck current access too.
         and exists (
           select 1 from calendar.event_targets t
             join public.athlete_memberships m on m.athlete_id = recipient.id and m.status = 'active'
            where t.event_id = q.event_id and m.club_id = calendar.event_club_id(q.event_id)
              and (e.owner_scope <> 'team' or m.team_id = e.owner_team_id)
              and ((t.target_kind = 'athlete' and t.target_athlete_id = recipient.id)
                or (t.target_kind = 'team' and m.team_id = t.target_team_id)
                or (t.target_kind = 'club' and m.membership_type = 'club' and m.club_id = t.target_club_id))
         )
         and not exists (
           select 1 from training_load.external_schedule_occurrences o
             join training_load.external_assignments ea on ea.occurrence_id = o.id
             join training_load.session_feedback f on f.external_assignment_id = ea.id
            where o.schedule_id = q.external_schedule_id and ea.athlete_id = recipient.id
         )
    )`;
  }
  return `(case when n.type in (${weatherTypeListSql}) then ${await weatherAccessSql(req, false, workspace)}
    when n.type in ('calendar_question_asked','calendar_question_moved') and n.metadata->>'kind' = 'rpe'
      then ${calendarRpe}
    when n.type = 'training_load_planned_reminder' and n.metadata->>'explicitRequest' = 'true'
      then ${planned}
    else true end)`;
}

router.get("/calendar-weather-preferences", async (req, res, next) => {
  try {
    if (!(await weatherAthlete(req))) return res.sendStatus(404);
    const { rows: [prefs] } = await query("select hydration, recovery from calendar_weather_private.preferences where user_id = $1", [req.user.id]);
    res.set("Cache-Control", "no-store").json(prefs ?? { hydration: false, recovery: false });
  } catch (error) { next(error); }
});
router.put("/calendar-weather-preferences", async (req, res, next) => {
  try {
    if (req.get("sec-fetch-site") === "cross-site") return res.sendStatus(403);
    if (!(await weatherAthlete(req))) return res.sendStatus(404);
    if (!req.is("application/json")) return res.sendStatus(415);
    const { hydration, recovery } = req.body ?? {};
    if (typeof hydration !== "boolean" || typeof recovery !== "boolean") return res.sendStatus(400);
    await query("insert into calendar_weather_private.preferences(user_id, hydration, recovery) values ($1,$2,$3) on conflict (user_id) do update set hydration = excluded.hydration, recovery = excluded.recovery", [req.user.id, hydration, recovery]);
    res.set("Cache-Control", "no-store").json({ hydration, recovery });
  } catch (error) { next(error); }
});
router.get("/program-push", async (req, res, next) => {
  try {
    const publicKey = programPushConfig()?.publicKey || null;
    const { rows: [device] } = await query("select 1 from program_push_private.program_push_devices where session_hash = $1 limit 1",
      [hashSessionToken(req.sessionToken)]);
    res.set("Cache-Control", "no-store").json({ publicKey, enabled: Boolean(device) });
  } catch (error) {
    next(error);
  }
});

router.put("/program-push", async (req, res, next) => {
  try {
    if (req.get("sec-fetch-site") === "cross-site") return res.sendStatus(403);
    if (!req.is("application/json")) return res.sendStatus(415);
    const { endpoint, keys, enabled } = req.body || {};
    if (!validProgramPushEndpoint(endpoint)) return res.sendStatus(400);
    const sessionHash = hashSessionToken(req.sessionToken);
    if (enabled === false) {
      await query("delete from program_push_private.program_push_devices where endpoint = $1 and session_hash = $2", [endpoint, sessionHash]);
      return res.json({ enabled: false });
    }
    if (!programPushConfig()) return res.sendStatus(503);
    if (enabled !== true || typeof keys?.p256dh !== "string" || !/^B[A-Za-z0-9_-]{86}$/.test(keys.p256dh)
      || typeof keys?.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(keys.auth)) return res.sendStatus(400);
    await query(`delete from program_push_private.program_push_devices d using public.auth_sessions s
      where d.endpoint = $1 and d.session_hash = s.token_hash and s.expires_at <= now()`, [endpoint]);
    const saved = await query(`insert into program_push_private.program_push_devices(endpoint, session_hash, p256dh, auth)
      values ($1, $2, $3, $4) on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth
      where program_push_devices.session_hash = excluded.session_hash`, [endpoint, sessionHash, keys.p256dh, keys.auth]);
    if (!saved.rowCount) return res.status(409).json({ error: "This device is linked to another session." });
    return res.json({ enabled: true });
  } catch (error) {
    next(error);
  }
});

router.get("/program-push/:id", async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.params.id)) return res.sendStatus(404);
    const deliverySession = req.method === "HEAD" ? hashSessionToken(req.sessionToken) : null;
    if (deliverySession && !programPushConfig()) return res.sendStatus(404);
    const weather = await weatherAccessSql(req, req.method === "HEAD");
    const { rows: [notification] } = await query(`select id, type, title, body, entity_type, entity_id, metadata, read_at
      from public.app_notifications n where id = $1 and recipient_user_id = $2
      and ((entity_type = 'plan' and type in ('weekly_plan_assigned', 'specific_program_assigned',
        'weekly_plan_training_added', 'assigned_program_day_added', 'assigned_program_block_added'))
        or (n.type in (${weatherTypeListSql}) and ${weather}))
      and ($3::text is null or exists (
        select 1 from program_push_private.program_push_devices d where d.session_hash = $3
      ))`, [req.params.id, req.user.id, deliverySession]);
    if (!notification) return res.sendStatus(404);
    res.json({ notification });
  } catch (error) {
    next(error);
  }
});

router.get("/", async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 80);
    const athleteId = req.authz?.athleteId;
    const allowed = !athleteId || await athleteTrainingLoadAllowed(athleteId);
    const visible = await bellVisibilitySql(req, allowed);
    const hiddenTypes = allowed ? [] : athleteRpePromptTypes;
    const [rows, unread] = await Promise.all([
      query(
        `select id, type, title, body, entity_type, entity_id, href, metadata, read_at, created_at
         from public.app_notifications n
         where recipient_user_id = $1
           and ${visible}
           and type <> 'message_received'
           and type <> all($3::text[])
         order by case when n.type = 'training_load_planned_reminder'
                               and n.metadata->>'explicitRequest' = 'true' and n.read_at is null
                       then n.metadata->>'sessionDate' end desc nulls last,
                  n.created_at desc, n.id
         limit $2`,
        [req.user.id, limit, hiddenTypes],
      ),
      query(
        `select count(*)::int as count
         from public.app_notifications n
         where recipient_user_id = $1
           and ${visible}
           and type <> 'message_received'
           and type <> all($2::text[])
           and read_at is null`,
        [req.user.id, hiddenTypes],
      ),
    ]);
    res.json({ notifications: rows.rows, unreadCount: unread.rows[0]?.count || 0 });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/read", async (req, res, next) => {
  try {
    const visible = await bellVisibilitySql(req);
    const result = await query(
      `update public.app_notifications n
       set read_at = coalesce(read_at, now())
       where id = $1
         and recipient_user_id = $2
         and ${visible}
       returning id, read_at`,
      [req.params.id, req.user.id],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Notification not found." });
    res.json({ notification: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post("/read-all", async (req, res, next) => {
  try {
    const visible = await bellVisibilitySql(req);
    const result = await query(
      `update public.app_notifications n
       set read_at = coalesce(read_at, now())
       where recipient_user_id = $1
         and type <> 'message_received'
         and read_at is null
         and ${visible}
       returning id`,
      [req.user.id],
    );
    res.json({ updated: result.rows.length });
  } catch (error) {
    next(error);
  }
});

export default router;
