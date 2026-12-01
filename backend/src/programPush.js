import webPush from "web-push";

const providers = new Set(["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com"]);
export function validProgramPushEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && !url.username && !url.password
      && !url.hash && !url.search && url.pathname.length > 1 && providers.has(url.hostname);
  } catch {
    return false;
  }
}

export function programPushConfig() {
  if (process.env.OPTIMOVE_PROGRAM_PUSH !== "true") return null;
  const { OPTIMOVE_VAPID_PUBLIC_KEY: publicKey, OPTIMOVE_VAPID_PRIVATE_KEY: privateKey, OPTIMOVE_VAPID_SUBJECT: subject } = process.env;
  try {
    webPush.generateRequestDetails({ endpoint: "https://fcm.googleapis.com/fcm/send/check" }, undefined, {
      vapidDetails: { publicKey, privateKey, subject },
    });
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

export function startProgramPush(pool) {
  const vapidDetails = programPushConfig();
  if (!vapidDetails) return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      for (let i = 0; i < 10; i++) {
        if (!(await deliverOne(pool, vapidDetails))) break;
      }
    } catch {
      console.warn("Program push paused after an internal error.");
    } finally {
      running = false;
    }
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function deliverOne(pool, vapidDetails, send = webPush.sendNotification) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rows: [job] } = await client.query(`
      select j.notification_id, j.endpoint, j.attempts, n.type, d.p256dh, d.auth,
        (s.expires_at > now() and u.is_active and n.recipient_user_id = s.user_id
         and n.created_at > now() - interval '1 day'
         and n.entity_type = 'plan' and n.type in (
           'weekly_plan_assigned', 'specific_program_assigned', 'weekly_plan_training_added',
           'assigned_program_day_added', 'assigned_program_block_added'
         )) as eligible
      from program_push_private.program_push_jobs j
      join public.app_notifications n on n.id = j.notification_id
      join program_push_private.program_push_devices d on d.endpoint = j.endpoint
      join public.auth_sessions s on s.token_hash = d.session_hash
      join public.users u on u.id = s.user_id
      where j.available_at <= now()
      order by j.available_at, j.notification_id, j.endpoint
      limit 1 for update of j, d skip locked for share of s, u skip locked`);
    if (job) await sendJob(client, job, vapidDetails, send);
    await client.query("commit");
    return Boolean(job);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function sendJob(client, job, vapidDetails, send) {
  const key = [job.notification_id, job.endpoint];
  if (job.eligible && validProgramPushEndpoint(job.endpoint)) {
    try {
      await send({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
        JSON.stringify({ id: job.notification_id, type: job.type }), { vapidDetails, TTL: 300, timeout: 3000 });
    } catch (error) {
      const status = error.statusCode;
      if (status === 404 || status === 410) {
        await client.query("delete from program_push_private.program_push_devices where endpoint = $1", [job.endpoint]);
        return;
      }
      if ((!status || status === 429 || status >= 500) && job.attempts < 4) {
        await client.query(`update program_push_private.program_push_jobs
          set attempts = attempts + 1, available_at = now() + make_interval(secs => $3)
          where notification_id = $1 and endpoint = $2`, [...key, 30 * 2 ** job.attempts]);
        return;
      }
    }
  }
  await client.query("delete from program_push_private.program_push_jobs where notification_id = $1 and endpoint = $2", key);
}
