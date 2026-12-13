import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { APP_SCHEMAS, MIGRATED_APP_SCHEMAS, pgDumpArgs, preflightRemote, resolveBackupSchemas } from "../scripts/gpexe-backup-verify.mjs";
import { assertConnectedTo, createDisposableDatabase } from "./support/disposable-db.mjs";

test("backup schema selection on historical and upgraded databases never excludes a present private schema", async () => {
  const base = ["calendar", "library", "media", "plans", "public", "tests", "training", "training_load"];
  const later = ["messages_staff", "program_push_private", "calendar_weather_private"];
  assert.deepEqual(MIGRATED_APP_SCHEMAS, [...later].sort());
  assert.deepEqual(APP_SCHEMAS, [...base, ...later].sort());
  const source = new URL("postgresql://postgres@localhost:5432/postgres");
  for (let i = 0; i <= later.length; i++) {
    const expected = [...base, ...later.slice(0, i)].sort();
    const present = [...expected, "vault"];
    const chosen = resolveBackupSchemas(present);
    assert.deepEqual(chosen, expected);
    assert.deepEqual(resolveBackupSchemas(present, base), expected);
    const args = pgDumpArgs(source, "postgres", "snapshot", "copy.dump", chosen);
    assert.ok(args.includes("--strict-names"));
    assert.deepEqual(args.flatMap((arg, n) => arg === "--schema" ? [args[n + 1]] : []), expected);
  }
  assert.throws(() => resolveBackupSchemas(base.slice(1)), /no schema calendar/);
  assert.throws(() => resolveBackupSchemas(base, [...base, "calendar_weather_private"]), /no schema calendar_weather_private/);
  for (const name of later) {
    await assert.rejects(preflightRemote({
      sourceUrl: source.href, restoreUrl: source.href, schemas: base, skipSchemas: [name],
    }), /both dumped and skipped/);
  }
});

test("1249 strips default grants to groups and their inheritors on the weather schema and every table", async () => {
  const db = await createDisposableDatabase({ prefix: "calendar", label: "weather_acl" });
  const client = new pg.Client({ connectionString: db.url });
  try {
    await client.connect();
    await assertConnectedTo(client, db.name);
    // Built-in membership: pg_monitor inherits pg_read_all_settings.
    // Only this disposable database's defaults change. No role is created.
    await client.query(`create table public.users(id uuid primary key);
      create schema calendar;
      create table calendar.events(id uuid primary key);
      alter default privileges grant usage, create on schemas to pg_read_all_settings;
      alter default privileges grant all on tables to pg_read_all_settings;
      create schema control_acl;
      create table control_acl.example(id integer);`);
    const roles = ["pg_read_all_settings", "pg_monitor"];
    for (const role of roles) {
      const probe = await client.query(`select has_schema_privilege($1, 'control_acl', 'usage')
        and has_table_privilege($1, 'control_acl.example', 'select') as inherited`, [role]);
      assert.equal(probe.rows[0].inherited, true, role);
    }
    await client.query(await readFile(new URL("../../migrations_v2/202701151249_calendar_weather_reminders.sql", import.meta.url), "utf8"));
    for (const role of roles) {
      const { rows } = await client.query(`select c.relname, c.relrowsecurity as rls,
        has_schema_privilege($1, n.oid, 'usage,create') or
        has_table_privilege($1, c.oid, 'select,insert,update,delete,truncate,references,trigger') as allowed,
        has_table_privilege(current_user, c.oid, 'select') as owner_read
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'calendar_weather_private' and c.relkind = 'r' order by c.relname`, [role]);
      assert.deepEqual(rows.map(r => r.relname), ["event_dispatches", "event_places", "preferences"]);
      assert.deepEqual(rows.filter(r => !r.rls || r.allowed || !r.owner_read), [], role);
    }
  } finally {
    await client.end().catch(() => {});
    await db.drop();
  }
});
