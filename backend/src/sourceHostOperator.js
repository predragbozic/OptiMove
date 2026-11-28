import { setTimeout as delay } from "node:timers/promises";

async function hostRequest(query, intent, input) {
  const { rows: [{ result }] } = await query(
    "select training_load.source_host_operator_command($1,$2,$3,$4,$5,$6,$7,$8) as result",
    [intent, input.requestId, input.source, input.host, input.expectedState,
      input.expectedGeneration, input.targetState, input.reason],
  );
  return result;
}

export function inspectSourceHostOperatorRequest(query, input) {
  return hostRequest(query, "inspect", input);
}

// Each query is a bounded standalone statement. Wait without a transaction and
// retry only an explicit no-effect busy response. Ambiguous errors propagate.
export async function runSourceHostOperatorRequest(query, input, waitMs) {
  if (!Number.isSafeInteger(waitMs) || waitMs < 1 || waitMs > 120000) throw new Error("Invalid Sources host wait");
  const deadline = performance.now() + waitMs;
  while (performance.now() < deadline) {
    const state = await inspectSourceHostOperatorRequest(query, input);
    if (state.status !== "busy" && state.status !== "ready") return state;
    if (state.status === "ready" && performance.now() < deadline) {
      const applied = await hostRequest(query, "apply", input);
      if (applied.status !== "busy") return applied;
    }
    const spare = deadline - performance.now();
    if (spare > 0) await delay(Math.min(40, spare));
  }
  return { status: "busy" };
}
