import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const readTrackFirstUse = async client => (await client.query(
  "select first_scoped_write_at from training_load.import_approve_scope_use where singleton",
)).rows[0].first_scoped_write_at;

export async function assertCheckedTrackNoEffect(client, team, candidate, nativeChoice) {
  const actor = team.coach.id;
  const sessionHash = createHash("sha256").update(team.coach.cookie.slice("optimove_session=".length)).digest("base64url");
  const insert = `
    insert into training_load.gpexe_track_choices
      (owner_team_id,gpexe_team_session_id,gpexe_athlete_id,track_set_fingerprint,choice,chosen_by_user_id,chosen_basis,request_key,request_hash)
    select owner_team_id,$2,'999999',track_set_fingerprint,'none',chosen_by_user_id,chosen_basis,$3,request_hash
      from training_load.gpexe_track_choices where id=$1
    on conflict on constraint gpexe_track_choices_request do nothing`;
  async function checked(work) {
    await client.query("begin");
    try {
      await client.query("select training_load.import_approve_scope_begin($1,$2,$3,$4,'team',$2,$5,'track_choice')", [
        actor, team.teamId, candidate.id, team.clubId, sessionHash,
      ]);
      await client.query("select set_config('optimove.track_choice_actor',$1 || ':' || pg_current_xact_id()::text,true)", [actor]);
      await work();
    } finally {
      await client.query("rollback");
    }
    assert.equal(await readTrackFirstUse(client), null);
  }

  await checked(async () => {
    await assert.rejects(client.query("select * from training_load.import_approve_scope_right($1,$2,$3,true)", [actor,team.teamId,candidate.id]), {code:"42501"});
  });

  await checked(async () => {
    await assert.rejects(client.query(insert, [nativeChoice.id, "999999", nativeChoice.requestKey]), {
      code: "42501", message: "Scoped track choice unavailable",
    });
  });
  await checked(async () => {
    const conflict = await client.query(insert, [nativeChoice.id, candidate.gpexeTeamSessionId, nativeChoice.requestKey]);
    assert.equal(conflict.rowCount, 0, "duplicate request receipt discards the proposed row");
    assert.equal(await readTrackFirstUse(client), null, "BEFORE validation does not mark a discarded row");
    await client.query("select training_load.import_approve_scope_finish_command()");
  });
}
