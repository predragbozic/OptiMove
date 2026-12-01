import { createHash, timingSafeEqual } from "node:crypto";
import { sessionCookie } from "./auth.js";
import { loadScopedMessagesAudience, scopedMessagesAdmissionOpen } from "./scopedMessagesAudience.js";
import { scopedMessageSendHandler } from "./scopedMessageSend.js";

const secretHeader = "x-optimove-inbox-key";
const privateBase = "/internal/scoped-inbox";
const unavailable = () => ({ error: "Inbox is temporarily unavailable." });

export function createInboxGateway(query, env = process.env) {
  const origin = env.OPTIMOVE_INBOX_INTERNAL_ORIGIN;
  if (!origin) {
    const send = scopedMessageSendHandler(query, { requireWorkspaceContext: true });
    return {
      async read(req, { polling = false, conversationId = null } = {}) {
        const inboxPolling = await scopedMessagesAdmissionOpen(query);
        return { inboxPolling, staffSend: polling || !inboxPolling ? null
          : await loadScopedMessagesAudience(query, req, conversationId) };
      },
      async send(req, res, next) {
        if (!(await scopedMessagesAdmissionOpen(query))) return res.status(404).json({ error: "Conversation not found." });
        return send(req, res, next);
      },
    };
  }

  const base = new URL(origin);
  const key = env.OPTIMOVE_INBOX_INTERNAL_KEY;
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password
      || base.pathname !== "/" || base.search || base.hash || !validKey(key)) {
    throw new Error("Invalid private Inbox configuration.");
  }

  async function request(req, path, body) {
    const headers = { [secretHeader]: key, cookie: sessionCookie(req.sessionToken).split(";")[0] };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(new URL(privateBase + path, base), {
      headers, method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(3000),
    });
    return { status: response.status, data: await response.json() };
  }

  return {
    async read(req, { polling = false, conversationId = null } = {}) {
      const params = new URLSearchParams({ polling: String(polling) });
      if (conversationId) params.set("conversationId", conversationId);
      try {
        const { status, data } = await request(req, "/availability?" + params);
        if (status === 200) return data;
      } catch {
        // A failed private service must not take the existing Inbox offline.
      }
      return { inboxPolling: false, staffSend: null };
    },
    async send(req, res) {
      try {
        const { status, data } = await request(req, "/send", req.body ?? null);
        if ([200, 201, 400, 401, 403, 404, 409].includes(status)) return res.status(status).json(data);
      } catch {
        // Never retry a send against the owner-backed database connection.
      }
      return res.status(503).json(unavailable());
    },
  };
}

function validKey(key) {
  return typeof key === "string" && /^[A-Za-z0-9_-]{43,128}$/.test(key);
}

export function requireInboxGateway(key) {
  if (!validKey(key)) throw new Error("Invalid private Inbox key.");
  const expected = createHash("sha256").update(key).digest();
  return (req, res, next) => {
    const actual = createHash("sha256").update(req.get(secretHeader) ?? "").digest();
    if (!timingSafeEqual(expected, actual)) return res.status(404).json({ error: "Not found." });
    res.set("Cache-Control", "no-store");
    next();
  };
}

export { privateBase };
