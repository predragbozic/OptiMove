import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DISPOSABLE_DATABASE_NAME_PATTERN } from "./disposable-db.mjs";


async function lockJournals(client) {
  await client.query(`
    lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices
      in share row exclusive mode nowait
  `);
  await client.query("select 1 from training_load.imports_approve_phase_v131 where singleton for update nowait");
}

async function recordPhase(client, expected, active) {
  const { rowCount } = await client.query(`
    update training_load.imports_approve_phase_v131
      set revision=revision+1,active=$2,legacy_retired=true
      where singleton and revision=$1 and active<>$2
  `,[expected,active]);
  assert.equal(rowCount,1,"GitOps phase revision changed");
  await client.query(`
    insert into training_load.imports_approve_phase_requests_v131
      (request_id,operator_login,predecessor_build,deployment_evidence,expected_revision,active,revision)
    values($1,session_user,'9f2b8d40a6f00e2a68a15ba4da45c5dddc9a85b6',repeat('a',64),$2,$3,$2::bigint+1)
  `,[randomUUID(),expected,active]);
}

export async function changeApprovalFixturePhase(client, expected, active) {
  await client.query("begin");
  try {
    await lockJournals(client);
    if (expected===1 && !active) {
      const { rows: [entry] } = await client.query(
        "select checksum from public.schema_migrations where migration_name=$1",
        ["migrations_v2/202701031000_training_load_v132_import_approve_activation.sql"]
      );
      const { rows: [undoState] } = await client.query(
        "select public.permission_word_honoured('import.undo') as active"
      );
      const pausePath = undoState.active
        ? "../../../docs/runbooks/import-undo-v135/pause-approve-roll-forward.sql.in"
        : "../../../docs/runbooks/import-approve-v132/pause-roll-forward.sql.in";
      const template=await readFile(new URL(pausePath,import.meta.url),"utf8");
      await client.query(template.replace("__ACTIVATION_SHA256__",entry.checksum)
        .replace("__ACTUAL_ACTIVE_BUILD__","9f2b8d40a6f00e2a68a15ba4da45c5dddc9a85b6")
        .replace("__PAUSE_EVIDENCE_SHA256__","c".repeat(64)));
    } else {
      await recordPhase(client,expected,active);
    }
    await client.query("commit");
  } catch(error) {
    await client.query("rollback");
    throw error;
  }
}
export async function installApprovalActivationFixture(client,{pinned=true}={}) {
  const {name}=(await client.query("select current_database() as name")).rows[0];
  assert.match(name,DISPOSABLE_DATABASE_NAME_PATTERN);
  const activation = await readFile(new URL(
    "../../../migrations_v2/202701031000_training_load_v132_import_approve_activation.sql",import.meta.url
  ),"utf8");
  const unpinned="__UNPINNED_ACCEPTANCE_DIGEST__";
  const digest=/acceptance_digest constant text := '[^']+';/;
  assert.match(activation,digest);
  const sql=pinned?activation.replace(unpinned,"a".repeat(64)).replace("__LIVE_DORMANT_BUILD__","098a0ea82cad44760f281f929aca90a17286b7c3"):
    activation.replace(digest,"acceptance_digest constant text := '"+unpinned+"';");
  await client.query("begin");
  try {
    await client.query(sql);
    await client.query(
      "insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,'test')",
      ["migrations_v2/202701031000_training_load_v132_import_approve_activation.sql",createHash("sha256").update(sql).digest("hex")]
    );
    await client.query("commit");
  } catch(error) {
    await client.query("rollback");
    throw error;
  }
}
