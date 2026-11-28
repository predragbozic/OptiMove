// The pool size per server process (PG_POOL_MAX, owner 2026-10-17): two
// Render services and a deploy's overlap share Supabase's 15 pooler
// connections, so each process's pool must be configurable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DEFAULT_POOL_MAX, MIN_POOL_MAX, poolApplicationNameFromEnv, poolMaxFromEnv } from "../src/dbPoolConfig.js";

test("1. without PG_POOL_MAX the pool keeps pg's default of 10; a set value is used as it is", () => {
  assert.equal(DEFAULT_POOL_MAX, 10);
  assert.equal(poolMaxFromEnv({}), 10);
  assert.equal(poolMaxFromEnv({ PG_POOL_MAX: "" }), 10);
  assert.equal(poolMaxFromEnv({ PG_POOL_MAX: "4" }), 4);
  assert.equal(poolMaxFromEnv({ PG_POOL_MAX: "3" }), 3);
  assert.equal(poolMaxFromEnv({ PG_POOL_MAX: "50" }), 50);
});

test("2. a value that is not a whole number from 3 to 50, written in digits, stops the server at start", () => {
  for (const value of ["0", "1", "2", "51", "100", "-3", "+4", " 4 ", "4.5", "1e1", "0x4", "four", " ", "1e1x"]) {
    assert.throws(() => poolMaxFromEnv({ PG_POOL_MAX: value }), /PG_POOL_MAX must be an integer between 3 and 50\./, value);
  }
});

test("2b. the smallest size still lets the Builder take a group-plan write", async () => {
  // routes/builder.js admits floor((max - 1) / 2) batch writes at once.
  const builder = await readFile(new URL("../src/routes/builder.js", import.meta.url), "utf8");
  assert.match(builder, /const capacity = Math\.floor\(\(pool\.options\.max - 1\) \/ 2\);/);
  assert.equal(MIN_POOL_MAX, 3);
  assert.ok(Math.floor((poolMaxFromEnv({ PG_POOL_MAX: String(MIN_POOL_MAX) }) - 1) / 2) >= 1);
});

test("3. the app's one pool takes its size from it", async () => {
  const db = await readFile(new URL("../src/db.js", import.meta.url), "utf8");
  assert.match(db, /import \{ [^}]*\bpoolMaxFromEnv\b[^}]* \} from "\.\/dbPoolConfig\.js";/);
  assert.match(db, /export const POOL_MAX = poolMaxFromEnv\(\);/);
  assert.match(db, /export const pool = new Pool\(\{[\s\S]*?connectionTimeoutMillis: POOL_CHECKOUT_TIMEOUT_MS,\s*max: POOL_MAX,\s*\}\);/);
  assert.equal(db.match(/new Pool\(/g).length, 1, "one pool for the server");
});

test("database build tags are opt-in and exactly fit PostgreSQL's application name", () => {
  assert.equal(poolApplicationNameFromEnv({ RENDER_GIT_COMMIT: "malformed" }), undefined);
  assert.equal(poolApplicationNameFromEnv({ OPTIMOVE_DB_BUILD_TAGS: "false", DATABASE_URL: "malformed" }), undefined);
  assert.throws(() => poolApplicationNameFromEnv({ OPTIMOVE_DB_BUILD_TAGS: "yes" }), /true or false/);
  const sha = "20a76dc8dc3e9270144351f87e8e114ad9e0ee01";
  const url = "postgresql://localhost/disposable";
  const env = { OPTIMOVE_DB_BUILD_TAGS: "true", RENDER_GIT_COMMIT: sha, DATABASE_URL: url };
  const tag = poolApplicationNameFromEnv(env);
  assert.equal(tag, "optimove-sources-build:" + sha);
  assert.equal(Buffer.byteLength(tag), 63);
  assert.equal(poolApplicationNameFromEnv({ ...env, DATABASE_URL: url + "?application_name=" + tag }), tag);
  assert.equal(poolApplicationNameFromEnv({ ...env, PGAPPNAME: tag }), tag);
  assert.equal(poolApplicationNameFromEnv({ ...env, PGOPTIONS: "-c statement_timeout=1500" }), tag);
  for (const change of [
    { PGAPPNAME: "operator-choice" },
    { PGOPTIONS: "-capplication_name=operator-choice" },
    { DATABASE_URL: url + "?application_name=operator-choice" },
    { DATABASE_URL: url + "?fallback_application_name=operator-choice" },
    { DATABASE_URL: url + "?options=-c%20application_name%3Doperator-choice" },
    { DATABASE_URL: url + "?options=-cstatement_timeout%3D1500&options=-capplication_name%3Doperator-choice" },
    { DATABASE_URL: url + "?options=", PGOPTIONS: "-capplication_name=operator-choice" },
    { DATABASE_URL: url + "?options=-cstatement_timeout%3D1500&options=", PGOPTIONS: "-capplication_name=operator-choice" },
  ]) {
    assert.throws(() => poolApplicationNameFromEnv({ ...env, ...change }), /conflicts with an existing application_name/);
  }
  assert.throws(() => poolApplicationNameFromEnv({ ...env, RENDER_GIT_COMMIT: "1234567" }), /full lowercase Render build SHA/);
  assert.throws(
    () => poolApplicationNameFromEnv({ ...env, DATABASE_URL: "invalid credential marker" }),
    error => error.message === "Database build tagging requires a PostgreSQL connection URL." && error.cause === undefined,
  );
});
