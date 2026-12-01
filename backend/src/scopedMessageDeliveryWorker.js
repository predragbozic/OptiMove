import { emitRealtimeEvent } from "./realtime.js";

const CYCLE_LIMIT = 25;

async function queryDeliveryInTransaction(pool, shouldContinue) {
  const client = await pool.connect();
  let discard;
  try {
    if (!shouldContinue()) return null;
    await client.query("begin");
    await client.query("set local statement_timeout = '5s'");
    const result = await client.query("select * from messages_staff.deliver_next()");
    await client.query("commit");
    return result;
  } catch (error) {
    try {
      await client.query("rollback");
    } catch (rollbackError) {
      discard = rollbackError;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function runScopedMessageDeliveryOnce({ pool, env = process.env, shouldContinue = () => true } = {}) {
  if (env.MESSAGES_DELIVERY_WORKER_ENABLED !== "true") return { state: "disabled" };

  const result = { state: "drained", published: 0, suppressed: 0 };
  for (let count = 0; count < CYCLE_LIMIT; count += 1) {
    if (!shouldContinue()) return { ...result, state: "stopped" };
    // Emit only after the durable notification commits. Reads still authenticate the recipient.
    const delivery = await queryDeliveryInTransaction(pool, shouldContinue);
    if (!delivery) return { ...result, state: "stopped" };
    const { rows: [row] } = delivery;
    if (!row) return result;
    if (row.outcome !== "published" && row.outcome !== "suppressed") {
      throw new Error("Unexpected Messages delivery outcome.");
    }
    if (row.outcome === "published") {
      emitRealtimeEvent(row.recipient_user_id, "notifications_changed", { type: "scoped_message_received" });
    }
    result[row.outcome] += 1;
  }
  return { ...result, state: "limit_reached" };
}

export function startScopedMessageDeliverySchedule({ pool, env = process.env, startupDelayMs = 5_000, intervalMs = 5_000 } = {}) {
  if (env.MESSAGES_DELIVERY_WORKER_ENABLED !== "true") return { started: false, stop: async () => {} };
  let stopped = false;
  let timer;
  let running;
  const schedule = (delay) => {
    timer = setTimeout(() => {
      running = runScopedMessageDeliveryOnce({ pool, env, shouldContinue: () => !stopped })
        .catch(() => console.error("[messages] delivery cycle failed"))
        .finally(() => { if (!stopped) schedule(intervalMs); });
    }, delay);
    timer.unref();
  };
  schedule(startupDelayMs);
  return {
    started: true,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
