import { Router } from "express";
import { query } from "../db.js";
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
    const { rows: [notification] } = await query(`select id, type, title, body, entity_type, entity_id, metadata, read_at
      from public.app_notifications where id = $1 and recipient_user_id = $2
      and entity_type = 'plan' and type in ('weekly_plan_assigned', 'specific_program_assigned',
        'weekly_plan_training_added', 'assigned_program_day_added', 'assigned_program_block_added')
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
    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 80);
    const athleteId = req.authz?.athleteId;
    const hiddenTypes = athleteId && !(await athleteTrainingLoadAllowed(athleteId)) ? athleteRpePromptTypes : [];
    const [rows, unread] = await Promise.all([
      query(
        `select id, type, title, body, entity_type, entity_id, href, metadata, read_at, created_at
         from public.app_notifications
         where recipient_user_id = $1
           and type <> 'message_received'
           and type <> all($3::text[])
         order by created_at desc
         limit $2`,
        [req.user.id, limit, hiddenTypes],
      ),
      query(
        `select count(*)::int as count
         from public.app_notifications
         where recipient_user_id = $1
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
    const result = await query(
      `update public.app_notifications
       set read_at = coalesce(read_at, now())
       where id = $1
         and recipient_user_id = $2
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
    const result = await query(
      `update public.app_notifications
       set read_at = coalesce(read_at, now())
       where recipient_user_id = $1
         and type <> 'message_received'
         and read_at is null
       returning id`,
      [req.user.id],
    );
    res.json({ updated: result.rows.length });
  } catch (error) {
    next(error);
  }
});

export default router;
