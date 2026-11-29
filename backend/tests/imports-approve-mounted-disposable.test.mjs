// Real PostgreSQL and HTTP proof. Each worker owns and drops a disposable database.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { parseServerUrl } from "./support/disposable-db.mjs";

const execute = promisify(execFile);
const worker = fileURLToPath(new URL("./support/imports-approve-mounted-worker.mjs", import.meta.url));
const cases = [
  [22, "Team approval and closed native fallback"],
  [23, "Batch expiry and revocation"],
  [24, "Archived and checked track-choice parity"],
  [25, "Protected native Settings failure"],
  [26, "Owning Club operation policy and inherited licence"],
  [27, "Protected already-imported batch outcome"],
  [28, "Stale and missing-binding preview rollback"],
  [29, "Eligible and ineligible missing-switch responses"],
  [30, "Actual archived/current/revoke lock graph"],
];

test("mounted Approve uses private disposable HTTP worlds", async t => {
  parseServerUrl(process.env.DATABASE_URL);
  for (const [number, label] of cases) {
    await t.test(label, { timeout: 180000 }, async () => {
      try {
        const { stdout } = await execute(process.execPath, [
          "--test", "--test-reporter=tap", "--test-name-pattern=^" + number + "\\.", worker,
        ], { env: Object.fromEntries(Object.entries(process.env).filter(([key])=>key!=="NODE_TEST_CONTEXT")), timeout: 170000, maxBuffer: 8 * 1024 * 1024 });
        assert.match(stdout, /pass 1/);
        assert.match(stdout, /fail 0/);
      } catch (error) {
        assert.fail((error.stdout || "") + (error.stderr || "") + "\n" + error.message);
      }
    });
  }
});
