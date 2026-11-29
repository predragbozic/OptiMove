import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runRawParticipantsSql } from "./source-provider-raw-participants-fixture.mjs";

export const PREVIOUS_CHECK_LINK_BUILD = "f8a2c16fe4d0751741ee2ea5a23414c504133388";
const MIGRATION_NAME = "migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql";
const MIGRATION_SHA256 = "b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6";

export async function readCheckLinkOperator(client) {
  const upstream = await runRawParticipantsSql(client, "postcheck");
  assert.ok(Object.values(upstream).every(value => value === true), JSON.stringify(upstream));
  const root = new URL("../../../docs/runbooks/import-check-link-v128/", import.meta.url);
  const read = name => readFile(new URL(name + ".sql", root), "utf8");
  const [preflight, migration, postcheck, rollback] = await Promise.all([
    read("preflight"), readFile(new URL("../../../"+MIGRATION_NAME,import.meta.url)), read("postcheck"), read("rollback"),
  ]);
  assert.equal(createHash("sha256").update(migration).digest("hex"), MIGRATION_SHA256);
  return { preflight, postcheck, rollback, name:MIGRATION_NAME, checksum:MIGRATION_SHA256 };
}

export async function assertCheckLinkOperator(client, sql) {
  const checks = [].concat(await client.query(sql)).find(result => result.command === "SELECT")?.rows[0];
  assert.ok(checks && Object.values(checks).every(value => value === true), JSON.stringify(checks));
}

export async function applyCheckLinkOperator(lab, packet) {
  await assertCheckLinkOperator(lab.client, packet.preflight);
  await lab.applyThrough("202612301000");
  await assertCheckLinkOperator(lab.client, packet.postcheck);
}
