import pg from "pg";
import { poolApplicationNameFromEnv, poolMaxFromEnv } from "./dbPoolConfig.js";

const { Pool } = pg;

pg.types.setTypeParser(1082, (value) => value);

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required. Create backend/.env from .env.example.");
}

// A checkout from the pool never waits without a bound (owner order
// 2026-10-07). 5 s: far beyond a normal checkout (milliseconds), and small
// enough that every request flow still fits inside its existing HTTP budget
// with the checkout added at its start - the roster write (45 s client bound:
// 5 + 15 s lock + 15 s COMMIT + 5 s check), the identity load (90 s: 5 + 45 s
// network + 5 + 15 + 5) and the source-connection attempt (150 s: 20 s user
// lock + 5 + 90 s network + 15 + 5). pg-pool removes a waiter that timed out
// from its queue and releases a client that arrives for it later, and it ends
// a new connection that could not be opened in time, so nothing stays held.
// PG_POOL_CHECKOUT_TIMEOUT_MS (an integer, 100 to 60000) exists for tests.
export const POOL_CHECKOUT_TIMEOUT_MS = (() => {
  const raw = process.env.PG_POOL_CHECKOUT_TIMEOUT_MS;
  const value = raw === undefined || raw === "" ? 5_000 : Number(raw);
  if (!Number.isInteger(value) || value < 100 || value > 60_000) {
    throw new Error("PG_POOL_CHECKOUT_TIMEOUT_MS must be an integer between 100 and 60000.");
  }
  return value;
})();

// The stable code of a checkout that ran out of time. pg-pool's own errors
// carry no code; they are marked here so the routes can answer try_again or a
// 503 instead of a stack. The message is pg-pool's own fixed sentence (no
// SQL, no value, no credential).
export const POOL_CHECKOUT_TIMEOUT = "pool_checkout_timeout";
const CHECKOUT_TIMEOUT_MESSAGES = new Set([
  "timeout exceeded when trying to connect",
  "Connection terminated due to connection timeout",
]);
function markCheckoutError(error) {
  if (error && !error.code && CHECKOUT_TIMEOUT_MESSAGES.has(error.message)) {
    error.code = POOL_CHECKOUT_TIMEOUT;
  }
  return error;
}
export function isPoolCheckoutTimeout(error) {
  return Boolean(error) && error.code === POOL_CHECKOUT_TIMEOUT;
}

// The most connections this process holds (dbPoolConfig.js, PG_POOL_MAX).
export const POOL_MAX = poolMaxFromEnv();

const applicationName = poolApplicationNameFromEnv();
export const pool = new Pool({
  ...(applicationName ? { application_name: applicationName } : {}),
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("supabase.com")
    ? { rejectUnauthorized: false }
    : undefined,
  connectionTimeoutMillis: POOL_CHECKOUT_TIMEOUT_MS,
  max: POOL_MAX,
});

// Every checkout (pool.connect() in both forms, and pool.query(), which uses
// the callback form) gets the stable code on a timeout. Nothing else changes.
const baseConnect = pool.connect.bind(pool);
let checkoutFault = null;
pool.connect = function connect(callback) {
  if (typeof callback === "function") {
    if (checkoutFault) {
      // Tests only (see setPoolCheckoutFaultForTests).
      const fault = checkoutFault("callback");
      if (fault) {
        const error = markCheckoutError(fault);
        process.nextTick(() => callback(error, undefined, () => {}));
        return undefined;
      }
    }
    return baseConnect((error, client, done) => callback(markCheckoutError(error), client, done));
  }
  if (checkoutFault) {
    // Tests only: the checkout fails the way pg-pool fails a timed-out one
    // (its own sentence, no code), through the same marking.
    const fault = checkoutFault("promise");
    if (fault) return Promise.reject(markCheckoutError(fault));
  }
  return baseConnect().catch((error) => {
    throw markCheckoutError(error);
  });
};

// Tests only: fn(form) is asked before every checkout - form "promise" for
// pool.connect(), "callback" for pool.query() and a callback connect - and
// returns an Error to fail it with, or null to check out normally.
export function setPoolCheckoutFaultForTests(fn) {
  checkoutFault = typeof fn === "function" ? fn : null;
}

// An idle pooled client, or one destroyed while a late socket error is still
// on its way, reports that error on the pool. Without a listener the emit
// would be an uncaught exception and take the whole server down (found in the
// F3c2d security review). Only the code is logged, never the message.
pool.on("error", (error) => {
  console.error(`[db] idle client error: ${error?.code ?? ""}`);
});

export async function query(text, params = []) {
  const result = await pool.query(text, params);
  return result;
}

// A read whose plan holds dozens of correlated sub-plans (the exercise
// library search: access scope, personal classification and media fallback
// for every exercise) gets a cost estimate in the hundreds of thousands, so
// Postgres JIT-compiles it first - measured on 3000 exercises: 5.3 s of JIT
// for 40 ms of work. Such a read runs in its own short transaction with JIT
// switched off for that transaction only; nothing else on the connection
// changes, and it works through a transaction-mode pooler.
export async function queryWithoutJit(text, params = []) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("begin read only; set local jit = off");
    const result = await client.query(text, params);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => { broken = true; });
    throw error;
  } finally {
    client.release(broken);
  }
}
