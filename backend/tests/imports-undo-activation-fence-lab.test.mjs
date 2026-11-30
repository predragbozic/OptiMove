import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { undoV134Section } from "./support/imports-undo-v134-sql.mjs";
import { test } from "node:test";
import { Client } from "pg";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { createFakeSource } from "./support/gpexe-fake-source.mjs";
import { seedCandidates, seedTeam } from "./support/import-approve-archived-scenarios.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";

const previousBuild = "1978c3cf41adb29b0f67c11a4a65a9d8d908d77f";
const settings = { GPEXE_IMPORT_APPLY_ENABLED: "true" };

async function installClosedFence(client, sql) {
  await client.query("begin");
  try {
    await client.query(sql);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

test("disposable Undo phase interlocks direct and archived legacy journals without changing Platform or Approve", async () => {
  const sql = await undoV134Section("Legacy journal fence", "Retained Team rights");
  const originalEnv = Object.fromEntries(["DATABASE_URL", "SOURCE_CREDENTIAL_KEYS", "SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION",
    "GPEXE_IMPORT_APPLY_ENABLED"].map(key => [key, process.env[key]]));
  const lab = await createPagesDatabase({ through: "202701041000", label: "undo_activation_fence" });
  const { client } = lab;
  let app, archived, holder, attach, resolve;
  try {
    assert.equal((await client.query("select current_database() as name")).rows[0].name, lab.name);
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
    const [closed, formerlyLegacy, platform] = await seedCandidates(app, provider, org, 1);
    archived = await previousDashboardServer(lab.url, settings, previousBuild);
    const approve = async candidate => {
      const response = await app.api(org.platformCookie, org.root + "/candidates/" + candidate.id + "/approve", {
        method: "POST", body: { previewHash: candidate.previewHash },
      });
      assert.equal(response.status, 200, response.text);
    };
    await approve(closed);
    await approve(formerlyLegacy);
    await approve(platform);
    const oldBody = (await client.query(`select pg_get_functiondef(
      'training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure) as ddl`)).rows[0].ddl;
    const pinnedClone = oldBody.replace("FUNCTION training_load.undo_imported_session(", "FUNCTION training_load.undo_fence_lab_precompiled_v88(");
    assert.notEqual(pinnedClone, oldBody);
    await client.query(pinnedClone);

    holder = new Client({ connectionString: lab.url });
    await holder.connect();
    await holder.query("begin");
    await holder.query("lock table training_load.import_deletion_log in row exclusive mode");
    await assert.rejects(installClosedFence(client, sql), { code: "55P03" });
    await holder.query("rollback");
    await lab.applyThrough("202701051000");
    assert.deepEqual((await client.query("select phase,retired_legacy from training_load.import_undo_cutover_state")).rows,
      [{ phase: "closed", retired_legacy: false }]);
    const openState = "update training_load.import_undo_cutover_state set phase='active',retired_legacy=true where singleton";
    await assert.rejects(client.query(openState), { code: "55000" });
    await client.query("begin");
    await client.query("lock table training_load.import_deletion_log in access exclusive mode nowait");
    await assert.rejects(client.query(openState), { code: "23514" });
    await client.query("rollback");

    function request(candidate, cookie, requestKey) {
      return fetch(archived.baseUrl + org.root + "/candidates/" + candidate.id + "/undo-import", {
        method: "POST", headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ requestKey, reason: "Disposable Undo cutover rehearsal" }),
      });
    }
    const oldKey = randomUUID();
    assert.equal((await request(closed, org.cookie, oldKey)).status, 200, "closed retains archived native writes");
    // Exercise actual scoped HTTP after the explicit private phase simulation.
    const [scoped] = await seedCandidates(app, provider, org, 2);
    await approve(scoped);
    await fixtures(client).grantClub(org.coach, org.club);
    await holder.query("begin isolation level repeatable read");
    await holder.query("select txid_current_snapshot()");

    await lab.applyThrough("202701061000");
    const checks = await readFile(new URL("../../docs/runbooks/import-undo-v135/postcheck.sql", import.meta.url), "utf8");
    const postcheck = (await client.query(checks)).find((result) => result.command === "SELECT").rows[0];
    assert.equal(Object.keys(postcheck).length, 6);
    for (const [name, value] of Object.entries(postcheck)) assert.equal(value, true, name);
    const { rows: [receipt] } = await client.query(`select previous_live_build,evidence_sha256
      from training_load.import_undo_activation_receipt where singleton`);
    assert.equal(receipt.previous_live_build, "330575fdba3036c913c6041c2f87c46d60be2125");
    assert.match(receipt.evidence_sha256, /^[0-9a-f]{64}$/);
    await assert.rejects(client.query("delete from training_load.import_undo_activation_receipt"),
      { code: "55000", message: "Undo activation receipt is immutable" });
    assert.equal((await client.query("select count(*)::int as count from training_load.import_undo_activation_seed where layer='role'")).rows[0].count, 1);

    await assert.rejects(holder.query("select training_load.import_undo_legacy_journal_fence($1)", ["club_admin"]),
      { code: "40001" }, "a pre-cutover snapshot cannot reopen legacy Undo");
    await holder.query("rollback");

    const denied = await request(formerlyLegacy, org.cookie, randomUUID());
    assert.equal(denied.status, 404, await denied.text());
    // This clone models an already-compiled v88 routine that never saw the new entry guard.
    await assert.rejects(client.query("select * from training_load.undo_fence_lab_precompiled_v88($1,$2,$3,$4,$5)",
      [org.coach, org.team, formerlyLegacy.id, randomUUID(), "Old compiled journal path"]),
    { code: "42501", message: "Legacy Undo is retired" });
    const counts = (await client.query(`select
      exists(select from training_load.metric_events e join training_load.gpexe_import_approvals a on a.metric_event_id=e.id
        where a.candidate_id=$1) as event_intact,
      exists(select from training_load.gpexe_session_undo_requests where owner_team_id=$2 and requested_by_user_id=$3
        and request_key<>$4) as additional_legacy_receipt`,
    [formerlyLegacy.id, org.team, org.coach, oldKey])).rows[0];
    assert.deepEqual(counts, { event_intact: true, additional_legacy_receipt: false });

    assert.equal((await request(platform, org.platformCookie, randomUUID())).status, 200, "fresh Platform legacy survives");
    await client.query("update public.user_workspace_preferences set workspace_type='club',scope_id=$2 where user_id=$1",
      [org.coach, org.club]);
    const newKey = randomUUID();
    const fresh = async () => app.api(org.cookie, org.root + "/candidates/" + scoped.id + "/undo-import", {
      method: "POST", body: { requestKey: newKey, reason: "Disposable checked Undo" },
    });
    const response = await fresh();
    assert.equal(response.status, 200, response.text);
    assert.equal(response.body.undo.replayed, false);
    const replay = await fresh();
    assert.equal(replay.status, 200, replay.text);
    assert.equal(replay.body.undo.replayed, true);
    assert.equal(replay.body.undo.eventId, response.body.undo.eventId);
    assert.equal((await client.query("select public.permission_word_honoured('import.approve') as still_on")).rows[0].still_on, true);

    await holder.query("begin isolation level repeatable read");
    await holder.query("select txid_current_snapshot()");
    const policyHolder = await client.query(
      "select id, updated_at::text as version from public.user_club_roles where user_id=$1 and club_id=$2 and role='club_admin' and is_active",
      [org.coach, org.club],
    );
    const { id, version } = policyHolder.rows[0];
    const platformHash = createHash("sha256").update(org.platformCookie.slice("optimove_session=".length)).digest("base64url");
    const policySql = "select training_load.imports_club_policy_undo_change($1,$2,$3,$4,$5,$6,$7,$8,0,false,$9)";
    const args = [org.platform, platformHash, org.club, org.coach, id, randomUUID(), "a".repeat(64), version, "Pause regression"];
    const policyReceipts = "select count(*)::int as count from training_load.imports_club_policy_requests";
    const receiptsBefore = (await client.query(policyReceipts)).rows[0].count;
    const pause = "update training_load.import_undo_cutover_state set phase='paused' where singleton";
    await assert.rejects(client.query(pause), { code: "55000" });
    await client.query("begin");
    await client.query("lock table training_load.import_deletion_log in access exclusive mode nowait");
    await client.query(pause);
    await client.query("commit");
    await holder.query("savepoint before_undo");
    const sessionToken = org.cookie.slice("optimove_session=".length);
    const sessionHash = createHash("sha256").update(sessionToken).digest("base64url");
    await assert.rejects(holder.query(
      "select training_load.import_undo_scope_begin($1,$2,$3,$4,'club',$4,$5)",
      [org.coach, org.team, scoped.id, org.club, sessionHash],
    ), { code: "40001" }, "a pre-pause snapshot cannot create a scoped Undo witness");
    await holder.query("rollback to savepoint before_undo");
    await assert.rejects(holder.query(policySql, args), { code: "40001" },
      "a pre-pause snapshot cannot change Undo access or write a policy receipt");
    await holder.query("rollback");
    assert.equal((await client.query(policyReceipts)).rows[0].count, receiptsBefore);
    await client.query("begin");
    await client.query("lock table training_load.import_deletion_log in access exclusive mode nowait");
    await assert.rejects(client.query("update training_load.import_undo_cutover_state set phase='active' where singleton"),
      { code: "55000", message: "Undo phase transition is not monotonic" });
    await client.query("rollback");
    assert.equal((await request(formerlyLegacy, org.cookie, randomUUID())).status, 404, "paused does not restore archived native writes");
    assert.equal((await fresh()).status, 404, "current closed phase holds native requests");
  } finally {
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try {
      await holder?.end();
      await archived?.stop();
      await app?.stop();
    } finally {
      await lab.drop();
      for (const [key, value] of Object.entries(originalEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }
});
