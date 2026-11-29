import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Client } from "pg";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { createFakeSource } from "./support/gpexe-fake-source.mjs";
import { seedCandidates, seedTeam } from "./support/import-approve-archived-scenarios.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";

const previousBuild = "1978c3cf41adb29b0f67c11a4a65a9d8d908d77f";
const migration = "migrations_v2/202701041000_training_load_v133_import_undo_closed.sql";
const readSql = file => readFile(new URL("../../" + file, import.meta.url), "utf8");
const readGuard = name => readSql("docs/runbooks/import-undo-v133/" + name + ".sql");

async function readChecks(client, sql) {
  await client.query("begin read only");
  try {
    return (await client.query(sql)).find(result => result.command === "SELECT").rows[0];
  } finally {
    await client.query("rollback");
  }
}

async function executeMigration(client, sql) {
  await client.query("begin");
  try {
    await client.query(sql);
    const checksum = createHash("sha256").update(sql).digest("hex");
    await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,'fixture')",
      [migration, checksum]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

test("v133 closed Undo install preserves archived HTTP writes and refuses unsafe rollback", async () => {
  const [sql, preflight, postcheck, rollback] = await Promise.all([
    readSql(migration), readGuard("preflight"), readGuard("postcheck"), readGuard("rollback"),
  ]);
  const preservedEnv = Object.fromEntries(["DATABASE_URL", "SOURCE_CREDENTIAL_KEYS", "SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION",
    "GPEXE_IMPORT_APPLY_ENABLED"].map(key => [key, process.env[key]]));
  const lab = await createPagesDatabase({ through: "202701031000", label: "undo_v133" });
  const { client } = lab;
  let app, archived, attach, resolve, blocker;
  try {
    const schema = await readChecks(client, preflight);
    assert.equal(Object.keys(schema).length, 5);
    assert.ok(Object.values(schema).every(value => value === true), JSON.stringify(schema));

    // The closed migration must ignore competing writers without changing their waiting behavior.
    blocker = new Client({ connectionString: lab.url });
    await blocker.connect();
    await blocker.query("begin");
    await blocker.query("lock table training_load.import_deletion_log in row exclusive mode");
    await assert.rejects(executeMigration(client, sql), { code: "55P03" });
    await blocker.query("rollback");
    await blocker.end();
    blocker = null;

    // Guard validation is over the enabled trigger set, not just the declaration.
    await client.query("alter table training_load.import_deletion_log disable trigger import_deletion_log_no_truncate");
    assert.equal((await readChecks(client, preflight)).exact_legacy_guards, false);
    await assert.rejects(executeMigration(client, sql), { code: "23514" });
    await client.query("alter table training_load.import_deletion_log enable trigger import_deletion_log_no_truncate");

    const reserved = "training_load.import_undo_scope_unexpected_lab()";
    await client.query(`create function ${reserved} returns boolean language sql as $$select true$$`);
    assert.equal((await readChecks(client, preflight)).undo_closed_uninstalled, false);
    await assert.rejects(executeMigration(client, sql), { code: "23514" });
    const { rows: [reservedRoutine] } = await client.query(`select
      exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where p.oid=$1::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE') as public_grant`, [reserved]);
    assert.equal(reservedRoutine.public_grant, true);
    await client.query(`drop function ${reserved}`);

    process.env.SOURCE_CREDENTIAL_KEYS = generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION = "1";
    process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
    app = await startServer(lab.url);
    attach = await import("../src/sourceConnectionService.js");
    resolve = await import("../src/sourceImportCredentialResolver.js");
    const provider = createFakeSource();
    attach.setSourceFetchForTests(provider.fetchImpl);
    resolve.setImportSourceFetchForTests(provider.fetchImpl);
    const org = await seedTeam(client, app, provider);
    const [before, during, after] = await seedCandidates(app, provider, org, 1);
    archived = await previousDashboardServer(lab.url, { GPEXE_IMPORT_APPLY_ENABLED: "true" }, previousBuild);

    async function archiveUndo(candidate, requestKey) {
      const response = await fetch(archived.baseUrl + org.root + "/candidates/" + candidate.id + "/undo-import", {
        method: "POST",
        headers: { cookie: org.cookie, "content-type": "application/json" },
        body: JSON.stringify({ requestKey, reason: "Closed Undo overlap" }),
      });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      return body.undo;
    }

    for (const candidate of [before, during, after]) {
      const reply = await app.api(org.platformCookie, org.root + "/candidates/" + candidate.id + "/approve", {
        method: "POST", body: { previewHash: candidate.previewHash },
      });
      assert.equal(reply.status, 200, reply.text);
    }
    await archiveUndo(before, randomUUID());

    // Exercise actual named-role default grants, then prove the new objects remain private.
    for (const name of ["anon", "authenticated", "service_role", "undo_default_grant_lab"]) {
      await client.query(`do $$ begin if not exists(select from pg_roles where rolname='${name}') then create role ${name}; end if; end $$`);
      await client.query(`alter default privileges in schema training_load grant execute on functions to ${name}`);
      await client.query(`alter default privileges in schema training_load grant select,update on tables to ${name}`);
    }
    await executeMigration(client, sql);
    const arbitraryGrantee = (await client.query(`select
      has_function_privilege('undo_default_grant_lab','training_load.import_undo_scope_phase()','EXECUTE') as helper,
      has_table_privilege('undo_default_grant_lab','training_load.import_undo_scope_witness','SELECT,UPDATE') as witness,
      has_table_privilege('undo_default_grant_lab','training_load.import_undo_scope_use','SELECT,UPDATE') as marker`)).rows[0];
    assert.deepEqual(arbitraryGrantee, { helper: false, witness: false, marker: false });
    const post = await readChecks(client, postcheck);
    assert.equal(Object.keys(post).length, 6);
    assert.ok(Object.values(post).every(value => value === true), JSON.stringify(post));
    await assert.rejects(client.query("select training_load.import_undo_scope_begin($1,$2,$3,$4,'team',$2,$5)",
      [org.coach, org.team, during.id, org.club, "x".repeat(43)]), { code: "42501" });
    await assert.rejects(client.query("select * from training_load.import_undo_scope_command($1,$2,$3,$4,$5)",
      [org.coach, org.team, during.id, randomUUID(), "Closed command refusal"]), { code: "42501" });

    const key = randomUUID();
    const result = await archiveUndo(during, key);
    const replay = await archiveUndo(during, key);
    assert.equal(result.replayed, false);
    assert.equal(replay.replayed, true);
    assert.equal(replay.eventId, result.eventId);
    assert.equal((await readChecks(client, postcheck)).unused_private_state, true);

    await client.query(rollback);
    assert.ok(Object.values(await readChecks(client, preflight)).every(value => value === true));
    await archiveUndo(after, randomUUID());
    const [checked] = await seedCandidates(app, provider, org, 2);
    const checkedApproval = await app.api(org.platformCookie, org.root + "/candidates/" + checked.id + "/approve", {
      method: "POST", body: { previewHash: checked.previewHash },
    });
    assert.equal(checkedApproval.status, 200, checkedApproval.text);

    await executeMigration(client, sql);
    assert.ok(Object.values(await readChecks(client, postcheck)).every(value => value === true));
    // A rolled-back disposable-only phase proves the v88 command and audit adapter
    // actually use the candidate binding. Neither temporary catalog mutation commits.
    assert.equal((await client.query("select current_database() as name")).rows[0].name, lab.name);
    await fixtures(client).grantClub(org.coach, org.club);
    await client.query("update public.user_workspace_preferences set workspace_type='club',scope_id=$2 where user_id=$1",
      [org.coach, org.club]);
    const sessionHash = createHash("sha256").update(org.cookie.slice("optimove_session=".length)).digest("base64url");
    const checkedKey = randomUUID();
    const beginScope = () => client.query("select training_load.import_undo_scope_begin($1,$2,$3,$4,'club',$4,$5)",
      [org.coach, org.team, checked.id, org.club, sessionHash]);
    const checkedUndo = candidate => client.query("select * from training_load.import_undo_scope_command($1,$2,$3,$4,$5)",
      [org.coach, org.team, candidate, checkedKey, "Checked operator proof"]);
    await client.query("begin");
    try {
      const { rows: [word] } = await client.query(`select pg_get_functiondef(
        'public.permission_word_honoured(text)'::regprocedure) as ddl`);
      const undoWord = word.ddl.replace("'import.approve')", "'import.approve', 'import.undo')");
      assert.notEqual(undoWord, word.ddl);
      await client.query(undoWord);
      await client.query(`create or replace function training_load.import_undo_scope_phase()
        returns table(contract_version integer,active boolean)
        language sql stable set search_path=pg_catalog as $$ select 1,true $$`);
      await beginScope();
      await client.query("savepoint different_candidate");
      await assert.rejects(checkedUndo(during.id), { code: "42501" });
      await client.query("rollback to savepoint different_candidate");
      const written = (await checkedUndo(checked.id)).rows[0];
      assert.equal(written.replayed, false);
      assert.ok(written.event_id, "default expected event omitted, real v88 event resolved");
      await client.query("select training_load.import_undo_scope_finish_command()");
      await beginScope();
      const replayed = (await checkedUndo(checked.id)).rows[0];
      assert.equal(replayed.replayed, true);
      assert.equal(replayed.event_id, written.event_id);
      await client.query("select training_load.import_undo_scope_finish_command()");
      assert.equal((await client.query(`select count(*)::integer as count from training_load.import_deletion_log
        where event_id=$1 and authorized_via='club_admin'`, [written.event_id])).rows[0].count, 1);
      assert.equal((await client.query("select first_scoped_write_at is not null as used from training_load.import_undo_scope_use")).rows[0].used, true);
    } finally {
      await client.query("rollback");
    }
    assert.ok(Object.values(await readChecks(client, postcheck)).every(value => value === true));
    await client.query("update training_load.import_undo_scope_use set first_scoped_write_at=clock_timestamp() where singleton");
    await assert.rejects(client.query(rollback), { code: "23514" });
    await client.query("rollback");
    assert.equal((await readChecks(client, postcheck)).unused_private_state, false);
  } finally {
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try {
      await blocker?.end();
      await archived?.stop();
      await app?.stop();
    } finally {
      await lab.drop();
      for (const [key, value] of Object.entries(preservedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }
});
