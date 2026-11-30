import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import pg from "pg";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";
import { ROLE_IDS } from "./support/permission-roles-world.mjs";

const sqlPath = new URL("../../docs/runbooks/messages-closed-readiness.sql", import.meta.url);
const previous = "202701041000";

test("Messages readiness accepts v125 on current schema and refuses private ACL or grant drift", async () => {
  const lab = await createPagesDatabase({ through: previous, label: "messages_readiness" });
  const { client } = lab;
  const sql = await readFile(sqlPath, "utf8");
  const check = () => client.query(sql);
  try {
    const result = (await check()).find((statement) => statement.command === "SELECT").rows[0];
    assert.equal(result.database_closed, true);
    assert.equal(result.private_catalogue_matches, true);
    assert.equal(result.staged_word_has_no_grants, true);
    const send = "messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)";
    await client.query(`grant execute on function ${send} to public`);
    await assert.rejects(check(), /closed catalogue or ACL changed/);
    await client.query("rollback");
    await client.query(`revoke execute on function ${send} from public`);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.club_admin);
    await assert.rejects(check(), /staged word or role layers differ/);
    await client.query("rollback");
  } finally {
    await lab.drop();
  }
});

test("running server drains a blocked Messages transaction on SIGTERM with admission closed", {
  skip: process.platform === "win32" ? "Requires real POSIX SIGTERM" : false,
}, async () => {
  const lab = await createPagesDatabase({ through: previous, label: "messages_sigterm" });
  const { client } = lab;
  const serverMain = fileURLToPath(new URL("../src/server.js", import.meta.url));
  const backend = fileURLToPath(new URL("../", import.meta.url));
  const build = "b744034b203f7ab269bb1315ff7dab2c81166081";
  const tag = `optimove-sources-build:${build}`;
  let child;
  let exit;
  try {
    await client.query("begin");
    await client.query("lock table messages_staff.admission in access exclusive mode");
    // Do not inherit hosted endpoints, secrets or enable the send route.
    child = spawn(process.execPath, [serverMain], {
      cwd: backend,
      env: {
        PATH: process.env.PATH, NODE_ENV: "test", PORT: "0",
        DATABASE_URL: lab.url, OPTIMOVE_DB_BUILD_TAGS: "true", RENDER_GIT_COMMIT: build,
        MESSAGES_DELIVERY_WORKER_ENABLED: "true", MESSAGES_SCOPED_SEND_ENABLED: "false",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    const errors = [];
    child.stderr.on("data", (chunk) => errors.push(String(chunk)));
    exit = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });
    // Use a second connection for live pg_stat_activity observations. The
    // row-locking connection's transaction would cache the stats snapshot.
    const scanner = new pg.Client({ connectionString: lab.url });
    try {
      await scanner.connect();
      const deadline = Date.now() + 15_000;
      let waiting;
      while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
        const result = await scanner.query(`select exists (
          select from pg_stat_activity where datname=current_database() and application_name=$1
            and wait_event_type='Lock' and query='select * from messages_staff.deliver_next()'
        ) as waiting`, [tag]);
        waiting = result.rows[0].waiting;
        if (waiting) break;
        await delay(25);
      }
      assert.equal(waiting, true, errors.join("").slice(0, 400));
      assert.equal(child.kill("SIGTERM"), true);
      assert.equal(await Promise.race([exit.then(() => true), delay(200, false)]), false);
      await client.query("commit");
      const boundedExit = await Promise.race([exit, delay(5_000, null, { ref: false })]);
      assert.deepEqual(boundedExit, { code: null, signal: "SIGTERM" });
      const read = (await scanner.query("select enabled,epoch::text as epoch from messages_staff.admission")).rows[0];
      assert.deepEqual(read, { enabled: false, epoch: "0" });
    } finally {
      await scanner.end();
    }
  } finally {
    await client.query("rollback");
    if (child?.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exit?.catch(() => {});
    await lab.drop();
  }
});
