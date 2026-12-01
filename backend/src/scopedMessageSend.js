import { createHash } from "node:crypto";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fields = new Set(["recipientUserId", "conversationId", "body", "requestId", "workspaceContext"]);
const workspace = /^(club|team):(.+)$/;

export function scopedMessageSendHandler(query, { requireWorkspaceContext = false } = {}) {
  return async (req, res, next) => {
    const unavailable = () => res.status(404).json({ error: "Conversation not found." });
    const input = req.body;
    if (!input || Object.keys(input).some((key) => !fields.has(key))
      || typeof input.recipientUserId !== "string" || !uuid.test(input.recipientUserId)
      || (input.conversationId != null && (typeof input.conversationId !== "string" || !uuid.test(input.conversationId)))
      || typeof input.requestId !== "string" || !uuid.test(input.requestId)
      || typeof input.body !== "string" || !input.body.trim()) {
      return res.status(400).json({ error: "Choose a recipient and enter a message." });
    }
    if (!req.user?.id || !req.sessionToken) return unavailable();
    const expectedScope = typeof input.workspaceContext === "string" ? workspace.exec(input.workspaceContext) : null;
    if ((requireWorkspaceContext || input.workspaceContext !== undefined) && (!expectedScope || !uuid.test(expectedScope[2]))) {
      return unavailable();
    }

    const sessionHash = createHash("sha256").update(req.sessionToken).digest("base64url");
    try {
      const { rows: [receipt] } = await query(
        `with workspace as materialized (
           select workspace_type, scope_id from public.user_workspace_preferences
           where user_id=$1 and workspace_type in ('club','team')
             and ($7::text is null or workspace_type || ':' || scope_id::text=$7)
         ), eligible_scope as (
           select * from workspace
           union all
           select s.scope_type, s.scope_id from messages_staff.scope s
           where s.conversation_id=$4 and s.scope_type='team'
             and 'team:' || s.scope_id::text=$7
             and least($1::uuid,$3::uuid)=s.user_low and greatest($1::uuid,$3::uuid)=s.user_high
             and not exists (select from workspace)
         )
         select sent.* from eligible_scope w cross join lateral
           messages_staff.send_v2($1,$2,w.workspace_type,w.scope_id,$3,$4,$5,$6) sent`,
        [req.user.id, sessionHash, input.recipientUserId, input.conversationId ?? null, input.body, input.requestId, expectedScope ? expectedScope[1] + ":" + expectedScope[2].toLowerCase() : null],
      );
      if (!receipt) return unavailable();
      return res.status(receipt.replayed ? 200 : 201).json({
        conversationId: receipt.conversation_id, messageId: receipt.message_id,
      });
    } catch (error) {
      if (error.code === "55000" || error.code === "P0002" || error.code === "42883") return unavailable();
      if (error.code === "22000" && error.message === "Scoped Messages request already used") {
        return res.status(409).json({ error: "Send the message again with a new request." });
      }
      if (error.code === "42501" && error.message === "This conversation is blocked") {
        return res.status(403).json({ error: "This conversation is blocked." });
      }
      if (error.code === "42501") return unavailable();
      return next(error);
    }
  };
}
