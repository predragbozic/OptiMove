import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";

const runbooks = new URL("../../docs/runbooks/dashboard-club-metric-confirmation/", import.meta.url);
const migration = new URL("../../migrations_v2/202701151234_training_load_club_metric_confirmation.sql", import.meta.url);
const predecessors = [
  "training_load.copy_dashboard_page_contents(uuid,uuid,uuid,uuid,uuid)",
  "training_load.copy_dashboard_page_widget(uuid,uuid,jsonb,uuid,text,uuid,uuid,integer,uuid,integer,timestamptz)",
];

test("metric confirmation migrations refuse either changed predecessor and keep the proof and commands private", async () => {
  const db = await createPagesDatabase({ through: "202701151233", label: "metric_confirmation_gate" });
  const { client } = db;
  try {
    const preflight = await readFile(new URL("preflight.sql", runbooks), "utf8");
    const firstMigration = await readFile(migration, "utf8");
    await client.query(preflight);
    for (const predecessor of predecessors) {
      for (const sql of [preflight, firstMigration]) {
        await client.query("begin");
        try {
          const { rows: [{ definition }] } = await client.query(
            "select pg_get_functiondef($1::regprocedure) as definition", [predecessor]);
          const delimiter = "AS $function$";
          assert.ok(definition.includes(delimiter));
          await client.query(definition.replace(delimiter, delimiter + "\n-- drift added by rehearsal"));
          await assert.rejects(client.query(sql), {
            code: "55000", message: "Dashboard copy predecessor differs from the reviewed catalog",
          });
        } finally {
          await client.query("rollback");
        }
      }
    }
    await db.applyThrough("202701151235");
    const postcheck = await readFile(new URL("postcheck.sql", runbooks), "utf8");
    assert.deepEqual((await client.query(postcheck)).rows, [{
      migrations_recorded: true, routines_private: true, proof_private: true,
    }]);
  } finally {
    await db.drop();
  }
});
