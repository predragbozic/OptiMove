import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { createFakeSource } from "./support/gpexe-fake-source.mjs";
import { assertCheckLinkOperator } from "./support/import-check-link-operator-fixture.mjs";
import { startServer } from "./support/permission-roles-world.mjs";
import { archivedOperations, seedCandidates, seedTeam } from "./support/import-approve-archived-scenarios.mjs";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";

const build = "b38bb73531eb98cf17f6f85a4e3e63534995dd85";
const filename = "202612311000_training_load_v129_import_approve_closed.sql";
const checksum = "b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e";
const sql = name => readFile(new URL("../../docs/runbooks/import-approve-v129/" + name + ".sql",import.meta.url),"utf8");
const readFirstUse = async client => (await client.query(
  "select first_scoped_write_at from training_load.import_approve_scope_use where singleton",
)).rows[0].first_scoped_write_at;

async function verifyPrivateDefaultAcl(client, migration) {
  await client.query("begin");
  try {
    for (const role of ["anon","authenticated","service_role"]) {
      const exists=(await client.query("select exists(select from pg_roles where rolname=$1) as present",[role])).rows[0].present;
      if (!exists) await client.query("create role "+role+" nologin");
      await client.query("alter default privileges in schema training_load grant all on tables to "+role);
      await client.query("alter default privileges in schema training_load grant execute on functions to "+role);
    }
    await client.query(migration.toString("utf8"));
    const { rows: [acl] }=await client.query(`
      select bool_and(not has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) as exempt
      from pg_roles r cross join pg_class c
      where r.rolname in ('anon','authenticated','service_role') and c.oid in (
        'training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass)`);
    assert.equal(acl.exempt,true);
    const { rows: [exec] }=await client.query(`
      select count(*)=21 and bool_and(not has_function_privilege(r.oid,p.oid,'EXECUTE')) as exempt
      from pg_roles r cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where r.rolname in ('anon','authenticated','service_role') and n.nspname='training_load'
        and starts_with(p.proname,'import_approve_scope_')`);
    assert.equal(exec.exempt,true);
  } finally {
    await client.query("rollback");
  }
}

test("v129 closed SQL preserves actual archived #845 Approve and Track with rollback and reapply", async () => {
  const migration=await readFile(new URL("../../migrations_v2/"+filename,import.meta.url));
  assert.equal(createHash("sha256").update(migration).digest("hex"),checksum);
  const [preflight,postcheck,rollback]=await Promise.all(["preflight","postcheck","rollback"].map(sql));
  const original=Object.fromEntries(["DATABASE_URL","SOURCE_CREDENTIAL_KEYS","SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION","GPEXE_IMPORT_APPLY_ENABLED"].map(key=>[key,process.env[key]]));
  const lab=await createPagesDatabase({through:"202612301000",label:"approve_v129_closed"});
  const {client}=lab;
  let archived, app, attach, resolve;
  try {
    await assertCheckLinkOperator(client,preflight);
    await verifyPrivateDefaultAcl(client,migration);
    process.env.SOURCE_CREDENTIAL_KEYS=generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION="1";
    process.env.GPEXE_IMPORT_APPLY_ENABLED="true";
    app=await startServer(lab.url);
    attach=await import("../src/sourceConnectionService.js");
    resolve=await import("../src/sourceImportCredentialResolver.js");
    const source=createFakeSource();
    attach.setSourceFetchForTests(source.fetchImpl);
    resolve.setImportSourceFetchForTests(source.fetchImpl);
    const org=await seedTeam(client,app,source);
    archived=await previousDashboardServer(lab.url,{GPEXE_IMPORT_APPLY_ENABLED:"true"},build);
    const before=await archivedOperations(client,archived,org,await seedCandidates(app,source,org,0));

    async function apply(){
      await assertCheckLinkOperator(client,preflight);
      await lab.applyThrough("202612311000");
      await assertCheckLinkOperator(client,postcheck);
      await assert.rejects(client.query("select training_load.import_approve_scope_begin($1,$2,$3,$4,'team',$2,$5,'approve')",
        [org.coach,org.team,randomUUID(),org.club,"x".repeat(43)]),{code:"42501"});
      assert.equal(await readFirstUse(client),null);
    }
    await apply();
    const after=await archivedOperations(client,archived,org,await seedCandidates(app,source,org,1));
    for (const [key,amount] of [["approvals",2],["choices",1]]) {
      assert.equal(after[key].length,before[key].length+amount);
      assert.deepEqual(after[key].filter(row=>before[key].some(old=>old.id===row.id)),before[key]);
    }
    await assertCheckLinkOperator(client,postcheck);
    const later="migrations_v2/202701010000_approve_disposable_fixture.sql";
    await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,'fixture')",[later,"a".repeat(64)]);
    await assert.rejects(client.query(rollback),/rollback registry changed/);
    await client.query("rollback");
    await client.query("delete from public.schema_migrations where migration_name=$1",[later]);
    await client.query("alter table training_load.gpexe_track_choices disable trigger gpexe_track_choices_scoped_use");
    await assert.rejects(client.query(rollback),/track scope catalog changed/);
    await client.query("rollback");
    await client.query("alter table training_load.gpexe_track_choices enable trigger gpexe_track_choices_scoped_use");
    await client.query(rollback);
    await apply();
    await archivedOperations(client,archived,org,await seedCandidates(app,source,org,2));
    await assertCheckLinkOperator(client,postcheck);
  } finally {
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try { await archived?.stop(); } finally {
      try { await app?.stop(); } finally { await lab.drop(); }
    }
    for (const [key,value] of Object.entries(original)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});
