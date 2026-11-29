import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { startServer } from "./support/permission-roles-world.mjs";
import { createFakeSource } from "./support/gpexe-fake-source.mjs";
import { archivedOperations, seedCandidates, seedTeam } from "./support/import-approve-archived-scenarios.mjs";

const predecessor = "1b3908a0b0d9b3e3828cb8841e1fad03a73fc38a";

test("numbered v131 installs closed with no callable opener and preserves exact predecessor HTTP writes", async () => {
  const original = Object.fromEntries(
    ["DATABASE_URL", "SOURCE_CREDENTIAL_KEYS", "SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION", "GPEXE_IMPORT_APPLY_ENABLED"]
      .map(key => [key, process.env[key]])
  );
  const lab = await createPagesDatabase({ through: "202701021000", label: "approve_closed_fence" });
  let app, archive, attach, resolve;
  try {
    process.env.SOURCE_CREDENTIAL_KEYS = generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION = "1";
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    app = await startServer(lab.url);
    archive = await previousDashboardServer(lab.url, { GPEXE_IMPORT_APPLY_ENABLED: "true" }, predecessor);
    const { client } = lab;
    const { rows: [phase] } = await client.query(`
      select management_ready,approve_active,contract_version,
        public.permission_word_honoured('import.approve') as approve_word,
        public.permission_word_honoured('import.undo') as undo_word,
        to_regprocedure('training_load.apply_imports_approve_transition_v131(uuid,text,text,bigint,boolean)') is not null as opener
      from training_load.imports_club_policy_stage()
    `);
    assert.deepEqual(phase, {
      management_ready: false, approve_active: false, contract_version: 1, approve_word: false, undo_word: false, opener: false,
    });
    attach = await import("../src/sourceConnectionService.js");
    resolve = await import("../src/sourceImportCredentialResolver.js");
    const provider = createFakeSource();
    attach.setSourceFetchForTests(provider.fetchImpl);
    resolve.setImportSourceFetchForTests(provider.fetchImpl);

    const org = await seedTeam(client, app, provider);
    const snapshot = await archivedOperations(client, archive, org, await seedCandidates(app, provider, org, 0));
    assert.equal(snapshot.approvals.length, 2);
    assert.equal(snapshot.choices.length, 1);
    const { rows: [state] } = await client.query(`
      select revision,active,legacy_retired,
        (select count(*)::int from training_load.imports_approve_phase_requests_v131) as transitions,
        (select first_scoped_write_at from training_load.import_approve_scope_use) as first_scoped_write_at
      from training_load.imports_approve_phase_v131
    `);
    assert.deepEqual(state, { revision: "0", active: false, legacy_retired: false, transitions: 0, first_scoped_write_at: null });
    const readSql = path => readFile(new URL(path, import.meta.url), "utf8");
    const runbook = "../../docs/runbooks/import-approve-v131/";
    const preflight = await readSql(runbook + "preflight.sql");
    const postcheck = await readSql(runbook + "postcheck.sql");
    const rollback = await readSql(runbook + "rollback.sql");
    assert.ok(Object.values((await client.query(postcheck)).rows[0]).every(value => value === true));

    for (const later of ["migrations_v2/202701031000_fixture_later.sql", "migrations_v2/202701010959_fixture_backfill.sql"]) {
      await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,repeat('0',64),'test')",[later]);
      await assert.rejects(client.query(rollback), { code: "55000" });
      await client.query("rollback");
      await client.query("delete from public.schema_migrations where migration_name=$1",[later]);
    }
    await client.query(rollback);
    assert.ok(Object.values((await client.query(preflight)).rows[0]).every(value => value === true));
    const install = await readSql("../../migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql");
    await client.query("begin");
    try {
      await client.query("create role test_v131_default_execute");
      await client.query("alter default privileges in schema training_load grant execute on functions to test_v131_default_execute");
      await client.query(install);
      const { rows: [privacy] } = await client.query(`
        select has_function_privilege('test_v131_default_execute',
          'training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)','EXECUTE') as executable
      `);
      assert.equal(privacy.executable,false);
    } finally {
      await client.query("rollback");
    }
  } finally {
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try { await archive?.stop(); } finally { try { await app?.stop(); } finally { await lab.drop(); } }
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
