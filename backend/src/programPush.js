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
    // Avoid parsing references to the private calendar schema on pre-1249 deployments.
    const weatherEnabled = process.env.OPTIMOVE_WEATHER_REMINDERS === "deliver"
      && (await client.query("select to_regnamespace('calendar_weather_private') is not null as ready")).rows[0].ready;
    const { weatherNoticeEligibleSql, weatherTypeListSql } = weatherEnabled
      ? await import("./calendarWeatherReminders.js") : { weatherTypeListSql: "null" };
    const eligibleWeather = weatherEnabled ? weatherNoticeEligibleSql("n", { delivery: true }) : "false";
    const { rows: [job] } = await client.query(`
      select j.notification_id, j.endpoint, j.attempts, n.type, d.p256dh, d.auth,
        case when n.type in (${weatherTypeListSql}) and n.metadata->>'scheduledFor' ~ '^[0-9]{1,12}$'
          then (n.metadata->>'scheduledFor')::bigint + 900 - extract(epoch from now()) end as seconds_left,
        (s.expires_at > now() and u.is_active and n.recipient_user_id = s.user_id
         and n.created_at > now() - interval '1 day'
         and ((n.entity_type = 'plan' and n.type in (
           'weekly_plan_assigned', 'specific_program_assigned', 'weekly_plan_training_added',
           'assigned_program_day_added', 'assigned_program_block_added'
         )) or ($1 and n.entity_type = 'calendar_event' and n.type in (${weatherTypeListSql}) and ${eligibleWeather}))) as eligible
      from program_push_private.program_push_jobs j
      join public.app_notifications n on n.id = j.notification_id
      join program_push_private.program_push_devices d on d.endpoint = j.endpoint
      join public.auth_sessions s on s.token_hash = d.session_hash
      join public.users u on u.id = s.user_id
      where j.available_at <= now()
      order by j.available_at, j.notification_id, j.endpoint
      limit 1 for update of j, d skip locked for share of s, u skip locked`, [weatherEnabled]);
    if (job) await sendJob(client, job, vapidDetails, send, eligibleWeather);
    await client.query("commit");
    return Boolean(job);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function sendJob(client, job, vapidDetails, send, eligibleWeather) {
  const key = [job.notification_id, job.endpoint];
  if (job.eligible && validProgramPushEndpoint(job.endpoint)) {
    const ttl = Math.min(300, Math.floor(Number(job.seconds_left ?? 300)));
    if (ttl < 1) {
      await client.query("delete from program_push_private.program_push_jobs where notification_id = $1 and endpoint = $2", key);
      return;
    }
    let sent = false;
    try {
      await send({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
        JSON.stringify({ id: job.notification_id, type: job.type }), { vapidDetails, TTL: ttl, timeout: 3000 });
      sent = true;
    } catch (error) {
      const status = error.statusCode;
      if (status === 404 || status === 410) {
        await client.query("delete from program_push_private.program_push_devices where endpoint = $1", [job.endpoint]);
        return;
      }
      if ((!status || status === 429 || status >= 500) && job.attempts < 4 && (job.seconds_left == null || Number(job.seconds_left) > 30 * 2 ** job.attempts)) {
        await client.query(`update program_push_private.program_push_jobs
          set attempts = attempts + 1, available_at = now() + make_interval(secs => $3)
          where notification_id = $1 and endpoint = $2`, [...key, 30 * 2 ** job.attempts]);
        return;
      }
    }
    if (sent && job.seconds_left != null) {
      // The event may have moved while the transport was waiting. Do not hold a
      // calendar lock across I/O. Once locked, re-read in a fresh statement
      // before accepting this occurrence, including its actual remaining TTL.
      await client.query(`select e.id from calendar.events e
        join public.app_notifications n on n.entity_id = e.id
        where n.id = $1 for share of e`, [job.notification_id]);
      await client.query(`update calendar_weather_private.event_dispatches d set delivered_at = coalesce(d.delivered_at, statement_timestamp())
        from public.app_notifications n where n.id = $1 and d.event_id = n.entity_id and d.user_id = n.recipient_user_id
        and n.type = 'calendar_weather_' || d.kind
        and extract(epoch from d.scheduled_for)::bigint::text = n.metadata->>'scheduledFor'
        and ${eligibleWeather}`, [job.notification_id]);
    }
  }
  await client.query("delete from program_push_private.program_push_jobs where notification_id = $1 and endpoint = $2", key);
}
