import { emitRealtimeEventForUsers } from "./realtime.js";

export async function deliverNextScopedMessageNotification(query, emit = emitRealtimeEventForUsers) {
  const { rows: [delivery] } = await query("select * from messages_staff.deliver_next()");
  if (delivery?.outcome === "published") {
    emit([delivery.actor_user_id, delivery.recipient_user_id], "messages_changed", {
      conversationId: delivery.conversation_id,
      messageId: delivery.message_id,
    });
  }
  return delivery ?? null;
}
