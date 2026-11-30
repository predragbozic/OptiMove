import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";

const readSql = name => readFile(new URL(`../../docs/runbooks/import-undo-v134/${name}.sql`, import.meta.url), "utf8");
const latest = "202701051000";
const later = "migrations_v2/209912311259_undo_rollback_fixture.sql";

async function checked(client, sql) {
  const result = (await client.query(sql)).find(result => result.command === "SELECT");
  assert.ok(result.rows.length);
  for (const [name, value] of Object.entries(result.rows[0])) assert.equal(value, true, name);
}

async function catalog(client) {
  return (await client.query(`select
    (select jsonb_object_agg(p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)))
      from pg_proc p where (p.pronamespace='training_load'::regnamespace and
        (p.proname like 'import_undo_%' or p.proname like 'imports_club_%' or p.proname='undo_imported_session'))
        or (p.pronamespace='public'::regnamespace and
        (p.proname like 'permission_import_undo_%' or p.proname in
          ('permission_club_role_version_items_guard','permission_club_role_versions_complete',
           'permission_custom_role_items_guard','permission_custom_roles_complete')))) as functions,
    (select jsonb_object_agg(c.relname, (select jsonb_agg(a.attname order by a.attnum)
      from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped))
      from pg_class c where c.relnamespace='training_load'::regnamespace and c.relkind='r' and
        (c.relname like 'imports_club_%' or c.relname like 'import_undo_%')) as columns`)).rows[0];
}

test("Undo v134 preflight, closed install, rollback, catalog equality and reapply", async () => {
  const [preflight, postcheck, rollback] = await Promise.all(["preflight", "postcheck", "rollback"].map(readSql));
  const lab = await createPagesDatabase({ through: "202701041000", label: "undo_v134" });
  const { client } = lab;
  try {
    await checked(client, preflight);
    const before = await catalog(client);
    await lab.applyThrough(latest);
    await checked(client, postcheck);
    await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,repeat('a',64),'fixture')", [later]);
    await assert.rejects(client.query(rollback), { code: "55000" });
    await client.query("rollback");
    await client.query("delete from public.schema_migrations where migration_name=$1", [later]);
    await client.query(rollback);
    assert.deepEqual(await catalog(client), before);
    await checked(client, preflight);
    await lab.applyThrough(latest);
    await checked(client, postcheck);
  } finally { await lab.drop(); }
});
