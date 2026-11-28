import { emitRealtimeEventForUsers } from "./realtime.js";

// Supply the pool-level autocommit query. A transaction-bound client can return before commit.
export async function deliverNextScopedMessageNotification(queryAutocommit, emit = emitRealtimeEventForUsers) {
  const { rows: [delivery] } = await queryAutocommit("select * from messages_staff.deliver_next()");
  if (delivery?.outcome === "published") {
    emit([delivery.actor_user_id, delivery.recipient_user_id], "messages_changed", {
      conversationId: delivery.conversation_id,
      messageId: delivery.message_id,
    });
  }
  return delivery ?? null;
}
