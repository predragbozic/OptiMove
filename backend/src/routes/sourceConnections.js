// Source credential connections (F3c2d): create, connect, reconnect, test
// and read; (F3c2e) bind a team; (F3c2f) unbind. Mounted at /api/training-load/sources behind
// requireAuth. A platform admin, or the owning club's admin in that club's
// workspace; anything else — and any connection, club, team or id the caller
// may not see — answers the same 404 as a missing one (ADR-006).
// Same-origin JSON only: the session cookie is SameSite=Lax and every write
// here requires a JSON object body, so a cross-site form post never reaches
// the service. No body is logged anywhere in this router.
import { Router } from "express";
import * as service from "../sourceConnectionService.js";
import { createSourceProviderTestEntry } from "../sourceProviderTestEntry.js";
import { isPoolCheckoutTimeout, pool, POOL_CHECKOUT_TIMEOUT } from "../db.js";

const router = Router();
const testRouteArmed = process.env.OPTIMOVE_SOURCES_TEST_ROUTE === "true";
const cutover = { checkCutover: testRouteArmed, requirePhysicalClosure: !testRouteArmed };
const checkedTest = testRouteArmed ? {
  admissionSelected: () => service.sourceProviderCutoverStarted(),
  run: createSourceProviderTestEntry({ enabled: true, pool, ...service.createSourceTestParityAdapter() }),
} : undefined;

function notFound(res) {
  return res.status(404).json({ error: "notFound" });
}

// The database pool had no free connection within its checkout bound (db.js).
// In this module every checkout that is not caught by its own code is the
// first step of the requested operation, before any of it is written or
// sent, so the answer is the module's own try_again; only the code and the
// route template are logged.
function poolBusy(req, res) {
  console.error(`[db] ${POOL_CHECKOUT_TIMEOUT}: ${req.method} ${String(req.baseUrl || "")}${String(req.route?.path || "")}`);
  res.setHeader("Retry-After", "5");
  return res.status(409).json({ error: "try_again", message: "The server is busy right now. Your request was not carried out; try again in a moment." });
}

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (isPoolCheckoutTimeout(error) && !res.headersSent) return poolBusy(req, res);
      if (error instanceof service.SourceConnectionError) {
        // Only known detail fields: a detail can never replace error/message
        // and never carries a body field back.
        const { expected, connectionId, teamId, retryAfterMinutes, auditId, current } = error.details || {};
        if (error.status === 429 && retryAfterMinutes) res.setHeader("Retry-After", String(retryAfterMinutes * 60));
        return res.status(error.status).json({
          error: error.code, message: error.message,
          ...(expected ? { expected } : {}), ...(connectionId ? { connectionId } : {}), ...(teamId ? { teamId } : {}), ...(auditId ? { auditId } : {}), ...(current ? { current } : {}),
          ...(error.details?.commitConfirmation ? { commitConfirmation: error.details.commitConfirmation } : {}),
        });
      }
      next(error);
    }
  };
}

// A write takes a JSON object body and nothing else (form bodies, arrays,
// text are refused before the service sees them).
function jsonObjectBody(req, res) {
  if (!req.is("application/json")) {
    res.status(415).json({ error: "jsonRequired", message: "This request takes a JSON body." });
    return false;
  }
  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    res.status(400).json({ error: "invalid_body", message: "A JSON object body is required." });
    return false;
  }
  return true;
}

async function adminContext(req, res) {
  const ctx = await service.resolveConnectionAdmin(req);
  if (!ctx) notFound(res);
  return ctx;
}

router.get("/:source/connections", handle(async (req, res) => {
  const ctx = await adminContext(req, res);
  if (!ctx) return;
  const list = await service.listConnections({ ctx, sourceSystem: req.params.source, clubId: typeof req.query.clubId === "string" ? req.query.clubId : null });
  if (!list) return notFound(res);
  const otherGpsTeams = req.params.source === "gpexe" ? await service.otherClubGpsTeams({ ctx, clubId: req.query.clubId }) : [];
  res.json({ connections: list, ...(otherGpsTeams.length ? { otherGpsTeams } : {}) });
}));

router.get("/:source/connections/:id", handle(async (req, res) => {
  const ctx = await adminContext(req, res);
  if (!ctx) return;
  const connection = await service.getConnection({ ctx, sourceSystem: req.params.source, id: req.params.id });
  if (!connection) return notFound(res);
  res.json({ connection });
}));

router.post("/:source/connections", handle(async (req, res) => {
  const ctx = await adminContext(req, res);
  if (!ctx) return;
  if (!jsonObjectBody(req, res)) return;
  let connection;
  try {
    connection = await service.createConnection({ ctx: { ...ctx, sessionToken: req.sessionToken }, sourceSystem: req.params.source, body: req.body });
  } catch (error) {
    if (error instanceof service.SourceConnectionError && error.code === "outcome_unknown" && error.details?.connectionId) {
      await service.recordUnknownOutcome({ connectionId: error.details.connectionId, action: "create", ctx });
    }
    throw error;
  }
  if (!connection) return notFound(res);
  // S2: a replay of a requestKey answers 200 with the saved connection (replayed: true); a new Create 201.
  if (connection.replayed) return res.status(200).json({ connection, replayed: true });
  res.status(201).json({ connection });
}));

// Connect, reconnect and test share one shape. The username and password
// are handed to the service and every reference this router holds is
// dropped as soon as the service has read them (JavaScript strings cannot
// be overwritten in place; what is guaranteed is that nothing here keeps or
// logs them).
function attemptRoute(action, { checkedTest, durableFence = false, checkCutover = false, requirePhysicalClosure = false } = {}) {
  return handle(async (req, res) => {
    const ctx = await adminContext(req, res);
    if (!ctx) return;
    if (!jsonObjectBody(req, res)) return;
    const body = req.body;
    req.body = undefined;
    let result;
    try {
      if (checkedTest && await checkedTest.admissionSelected()) {
        service.validateSourceTestBody(body);
        return await sendCheckedTest(req, res, checkedTest);
      }
      result = await service[action]({ ctx, sourceSystem: req.params.source, id: req.params.id, body, durableFence, checkCutover, requirePhysicalClosure, sessionToken: req.sessionToken });
    } catch (error) {
      if (error instanceof service.SourceConnectionError && error.code === "outcome_unknown" && error.details?.connectionId) {
        await service.recordUnknownOutcome({ connectionId: error.details.connectionId, action: ACTION_NAME[action], ctx, attemptId: error.details.attemptId ?? null, teamId: error.details.teamId ?? null });
      }
      throw error;
    } finally {
      scrub(body);
    }
    if (!result) return notFound(res);
    // The read after a confirmed COMMIT never changes the answer's status:
    // the result already carries the state; a failed re-read is a flag.
    let connection = null;
    let connectionReadError = false;
    try {
      connection = await service.getConnection({ ctx, sourceSystem: req.params.source, id: req.params.id });
    } catch {
      connectionReadError = true;
    }
    // A binding that was created now is 201; everything else (a Connect, a
    // Test, the same binding again) is 200.
    res.status(action === "bindTeam" && result.idempotent === false ? 201 : 200).json({ result, connection, ...(connectionReadError ? { connectionReadError: true } : {}) });
  });
}
const ACTION_NAME = { connect: "connect", reconnect: "reconnect", testConnection: "test", bindTeam: "bind" };

function scrub(body) {
  if (body && typeof body === "object") {
    for (const key of Object.keys(body)) {
      try { body[key] = undefined; delete body[key]; } catch { /* nothing kept */ }
    }
  }
}

// No production request/config selects the durable legacy fence yet.
export function sourceConnectionLegacyTransportRoute(action, { durableFence = false } = {}) {
  if (!["connect","reconnect","bindTeam"].includes(action)) throw new TypeError("Unsupported legacy source transport");
  return attemptRoute(action,{ durableFence });
}
router.post("/:source/connections/:id/connect", attemptRoute("connect", cutover));
router.post("/:source/connections/:id/reconnect", attemptRoute("reconnect", cutover));
async function sendCheckedTest(req, res, checkedTest) {
  const outcome = await checkedTest.run(req);
  if (outcome.status === "missing") return notFound(res);
  if (outcome.refusal) throw outcome.refusal;
  if (outcome.status === "throttled") {
    res.setHeader("Retry-After", "900");
    return res.status(429).json({ error: "source_auth_throttled", message: "At most 5 connection attempts reach the source in 15 minutes. Wait before trying again." });
  }
  if (outcome.status === "succeeded" || outcome.status === "failed") return res.json(outcome.value);
  if (outcome.status === "unknown") {
    return res.status(503).json({ error: "outcome_unknown", message: "The database did not confirm this attempt, and it could not be verified yet. Read the connection's state before doing anything else; do not resend the credentials blindly." });
  }
  // Once a checked attempt has been selected, never resend through the old
  // handler, including when admission closes between selection and reserve.
  return res.status(409).json({ error: "try_again", message: "The connection could not be tested right now. Try again in a moment." });
}

// Only a server-owned dependency can select the checked branch. The default
// application mount always uses the previous handler while admission is closed.
export function sourceConnectionTestRoute(checkedTest) {
  return attemptRoute("testConnection", { checkedTest });
}
router.post("/:source/connections/:id/test", attemptRoute("testConnection", { checkedTest, ...cutover }));
// F3c2e: bind one OptiMove team of the owning club to one chosen source team
// ({ teamId, sourceTeamId }); the chosen team is read again, alone, before
// the row is written.
router.post("/:source/connections/:id/bindings", attemptRoute("bindTeam", cutover));

// F3c2f: end an active binding ({ requestKey, reason, expected: { teamId,
// sourceTeamId } }). Local only: nothing is sent to the source. The same
// requestKey answers the same saved result.
router.post("/:source/connections/:id/bindings/:bindingId/unbind", handle(async (req, res) => {
  const ctx = await adminContext(req, res);
  if (!ctx) return;
  if (!jsonObjectBody(req, res)) return;
  const body = req.body;
  req.body = undefined;
  const requestContext = { ...ctx, sessionToken: req.sessionToken };
  let result;
  try {
    result = await service.unbindTeam({ ctx: requestContext, sourceSystem: req.params.source, id: req.params.id, bindingId: req.params.bindingId, body });
  } catch (error) {
    if (error instanceof service.SourceConnectionError && error.code === "outcome_unknown" && error.details?.connectionId) {
      await service.recordUnknownOutcome({ connectionId: error.details.connectionId, action: "unbind", ctx, attemptId: error.details.attemptId ?? null, teamId: error.details.teamId ?? null });
    }
    throw error;
  } finally {
    scrub(body);
  }
  if (!result) return notFound(res);
  if (ctx.basis === "club_admin") {
    const response = await service.readNativeUnbindResponse({ ctx: requestContext, sourceSystem: req.params.source, result });
    return response ? res.json(response) : notFound(res);
  }
  let connection = null;
  let connectionReadError = false;
  try {
    connection = await service.getConnection({ ctx, sourceSystem: req.params.source, id: req.params.id });
  } catch {
    connectionReadError = true;
  }
  res.json({ result, connection, ...(connectionReadError ? { connectionReadError: true } : {}) });
}));

export default router;
