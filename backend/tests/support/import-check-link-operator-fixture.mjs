import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runRawParticipantsSql } from "./source-provider-raw-participants-fixture.mjs";

export const PREVIOUS_CHECK_LINK_BUILD = "9ccdde29da619efc0e03fed3b378f237ca74ceab";

export async function readCheckLinkOperator(client) {
  await runRawParticipantsSql(client, "apply");
  const upstream = await runRawParticipantsSql(client, "postcheck");
  assert.ok(Object.values(upstream).every(value => value === true), JSON.stringify(upstream));
  const root = new URL("../../../docs/runbooks/import-check-link-bridge-draft/", import.meta.url);
  const read = name => readFile(new URL(name + ".sql", root), "utf8");
  const [preflight, apply, postcheck, rollback] = await Promise.all(["preflight", "apply", "postcheck", "rollback"].map(read));
  const { rows: [{ ddl, body }] } = await client.query("select pg_get_functiondef(oid) as ddl,prosrc as body from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)')");
  const anchor = "'sources.connect'";
  assert.equal(ddl.split(anchor).length, 2, "the pinned predecessor has one Sources Connect evaluator entry");
  assert.equal(createHash("md5").update(body).digest("hex"), "31bede557dcc8efa2f27c04764083cc3");
  const stagedBody = body.replace(anchor, anchor + ", 'import.check', 'import.link'");
  const tokens = {
    STAGED_EVALUATOR_MD5: createHash("md5").update(stagedBody).digest("hex"),
    PREDECESSOR_MIGRATION_NAME: "migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql",
    PREDECESSOR_MIGRATION_SHA256: "f9bc274cf20acf63d07cbf62963e967a9f145183d484a9704bf36cf95b3d8368",
    MIGRATION_NAME: "migrations_v2/209912310000_import_check_link_disposable.sql",
    PREVIOUS_EVALUATOR_DDL: ddl + ";",
    STAGED_EVALUATOR_DDL: ddl.replace(anchor, anchor + ", 'import.check', 'import.link'") + ";",
  };
  const fill = sql => sql.replace(/@@([A-Z0-9_]+)@@/g, (_, key) => {
    assert.ok(tokens[key], key);
    return tokens[key];
  });
  tokens.MIGRATION_SHA256 = createHash("sha256").update(fill(apply)).digest("hex");
  return {
    apply: fill(apply), preflight: fill(preflight), postcheck: fill(postcheck), rollback: fill(rollback),
    name: tokens.MIGRATION_NAME, checksum: tokens.MIGRATION_SHA256,
  };
}

export async function assertCheckLinkOperator(client, sql) {
  const checks = [].concat(await client.query(sql)).find(result => result.command === "SELECT")?.rows[0];
  assert.ok(checks && Object.values(checks).every(value => value === true), JSON.stringify(checks));
}

export async function applyCheckLinkOperator(client, packet) {
  await assertCheckLinkOperator(client, packet.preflight);
  await client.query("begin");
  try {
    await client.query(packet.apply);
    await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,'fixture')",
      [packet.name, packet.checksum]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  await assertCheckLinkOperator(client, packet.postcheck);
}
