import "dotenv/config";
import express from "express";
import "./expressAsyncErrors.js";
import { readFile } from "node:fs/promises";
import { authMiddleware, requireAuth } from "./auth.js";
import { pool, query } from "./db.js";
import { privateBase, requireInboxGateway } from "./scopedMessagesGateway.js";
import { loadScopedMessagesAudience, scopedMessagesAdmissionOpen } from "./scopedMessagesAudience.js";
import { scopedMessageSendHandler } from "./scopedMessageSend.js";
import { verifyRuntimeSchema } from "./verifyRuntimeSchema.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const app = express();
app.disable("x-powered-by");
const router = express.Router();

try {
  const validateGateway = requireInboxGateway(process.env.OPTIMOVE_INBOX_INTERNAL_KEY);
  await verifyRuntimeSchema(query);
  const sql = await readFile(new URL("../../docs/runbooks/messages-v138/runtime-role-check.sql", import.meta.url), "utf8");
  const { rows } = await query(sql);
  if (rows.length !== 1 || !rows[0].isolated_login_ready || !rows[0].inbox_acl_ready
      || !rows[0].operator_isolation_ready) throw new Error("The scoped Inbox role is not ready.");

  app.get("/health", async (_req, res) => {
    await query("select 1");
    res.sendStatus(204);
  });
  app.use(privateBase, validateGateway, express.json(), authMiddleware, requireAuth, router);
  router.get("/availability", async (req, res) => {
    const { conversationId, polling } = req.query;
    if (conversationId !== undefined && (typeof conversationId !== "string" || !uuid.test(conversationId))) {
      return res.status(400).json({ error: "Invalid conversation." });
    }
    const inboxPolling = await scopedMessagesAdmissionOpen(query);
    const staffSend = polling === "true" || !inboxPolling ? null
      : await loadScopedMessagesAudience(query, req, conversationId ?? null);
    res.json({ inboxPolling, staffSend });
  });

  const send = scopedMessageSendHandler(query, { requireWorkspaceContext: true });
  router.post("/send", async (req, res, next) => {
    if (!(await scopedMessagesAdmissionOpen(query))) return res.status(404).json({ error: "Conversation not found." });
    return send(req, res, next);
  });
  app.use((error, _req, res, _next) => {
    const status = error.status === 400 || error.status === 413 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "Inbox is temporarily unavailable." : "Invalid request." });
  });

  const server = app.listen(Number(process.env.PORT || 3002), "0.0.0.0", () => {
    console.log("Scoped Inbox listening on port " + server.address().port);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => server.close(() => void pool.end()));
  }
} catch {
  await pool.end();
  throw new Error("Scoped Inbox startup refused. Check the private key, migration evidence, and runtime privileges.");
}
