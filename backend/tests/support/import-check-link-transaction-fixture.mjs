import assert from "node:assert/strict";
import { DISPOSABLE_DATABASE_NAME_PATTERN } from "./disposable-db.mjs";

// Disposable-only driver for the candidate native authorization helper.
export async function runImportTeamEffectFixture(pool, context, word, effect) {
  const k = await pool.connect();
  try {
    const { rows: [{ database }] } = await k.query("select current_database() as database");
    assert.match(database, DISPOSABLE_DATABASE_NAME_PATTERN);
    await k.query("begin isolation level read committed");
    await k.query("set local lock_timeout='3s'");
    const { lockImportCheckLinkStanding } = await import("../../src/gpexeImportCheckLinkAccess.js");
    if (!await lockImportCheckLinkStanding(k, context, word)) {
      await k.query("rollback");
      return { status: "missing" };
    }
    const result = await effect(k);
    await k.query("commit");
    return { status: "ok", result };
  } catch (error) {
    await k.query("rollback").catch(() => {});
    throw error;
  } finally {
    k.release();
  }
}

export async function reclaimStaleImportCheckFixture(k, teamId, staleMinutes) {
  return (await k.query(`
    update training_load.gpexe_import_checks
       set status='failed',finished_at=now(),error_code='abandoned',
           error_message='The check stopped reporting progress (for example the server restarted).'
     where owner_team_id=$1 and status='running' and heartbeat_at<now()-make_interval(mins=>$2)
     returning id`, [teamId, staleMinutes])).rows.map(row => row.id);
}
