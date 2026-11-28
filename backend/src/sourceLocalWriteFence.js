import { setTimeout as delay } from "node:timers/promises";

export class DurableSourceWriteBusy extends Error {}

export async function assertSourceTeamUnfenced(client, teamId) {
  // Call only after the scoped legacy team advisory lock. Reserve holds the
  // same lock when it snapshots the watched teams and writes its evidence.
  const { rows: [result] } = await client.query(
    "select training_load.source_provider_team_is_fenced($1) as fenced",
    [teamId],
  );
  if (result.fenced) throw new DurableSourceWriteBusy();
}

export async function waitForSourceTeam(attempt, waitMs) {
  const deadline = performance.now() + waitMs;
  let fenced;
  const remainingTime = () => {
    const remaining = Math.ceil(deadline - performance.now());
    if (fenced && remaining <= 0) throw fenced;
    return Math.max(1, remaining);
  };
  while (true) {
    try {
      remainingTime();
      return await attempt(remainingTime);
    } catch (error) {
      if (!(error instanceof DurableSourceWriteBusy)) throw error;
      fenced = error;
      const pause = Math.min(deadline - performance.now(), 40);
      if (pause <= 0) throw error;
      await delay(pause);
    }
  }
}
