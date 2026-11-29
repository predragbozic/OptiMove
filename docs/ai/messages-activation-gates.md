# Messages activation gates

This wiring remains dark with either gate closed. `MESSAGES_SCOPED_SEND_ENABLED` defaults off. The database must also report an open admission at epoch 1. A history read never needs Send rights. An existing scoped thread keeps the guarded composer or a read-only message. The old My Coach route still opens and replies in the original personal conversation.

The recipient capability takes no workspace or actor from the request body. It uses the real session, native legacy holding, current selected workspace, club licence, and the staged `messages.send` evaluator. The dedicated write passes only the authenticated session and validated message to the existing private command. The command repeats authorization and current recipient standing, serializes request retries and pair blocks, and commits the message with its receipt and delivery intent. The queue consumer uses the pool autocommit query. It remains unscheduled in this step.

Keep Settings unchecked until a separate reviewed exposure. Decide explicit Club and Team grants with audited role replacements. Preserve any previous visible selections in the old client and keep the standard Settings protections between role layers. The hidden word itself gives no grant. Athlete and view-only workspaces continue to read their own threads and receive no composer.

Before opening, verify the exact writer deployment and archive of earlier instances, drain send/accept processes that do not recognize scoped conversations, verify the consumer and queue rollback boundary, and run the read-only database preflight. Replace the hard-closed check only in a separately authorized database migration. Use a monotonic admission epoch and refuse automatic opening. Make the runtime server switch available only after the database and worker checks. After first use, close admission to stop new writes and retain history. Do not use the v125 destructive rollback.

Rollout evidence must include eligibility, Club and Team scope, raw Settings responses while closed, exact request replay after lost response, revoked grants and active pair block, legacy private history, no duplicate delivery, and browser flow on phone and desktop.

### Delivery lifecycle in the existing app

The app starts the scheduler only when its delivery flag is explicitly true. Each instance finishes its current cycle before scheduling another. The PostgreSQL delivery routine locks one pending row at a time and commits the receipt and deduplicated notification together, so overlapping app builds can safely run cycles once the gate has been opened. Each delivery uses the app pool with a transaction-local timeout and returns the client after commit or rollback. Closing the app HTTP server stops new cycles and lets the current transaction finish.

Scoped delivery publishes the durable notification without sending a realtime hint to previously established browser streams. The message stays readable from every process through the authenticated inbox. While admission is open, the existing visible-tab timer refreshes the inbox list and unread count through the authenticated API. This fallback works without a realtime hint and leaves a selected thread and draft in place. No additional service is required for the scheduler.

### Supervisor evidence and shutdown

A successful app health response and zero old sessions in one database query are insufficient to establish drain. Record the authenticated control-plane service and deployment identifiers, the exact build for every running or draining instance, the inventory generation, and the timestamp. Obtain a second inventory around the independent PostgreSQL snapshot and refuse if the generation, deployment, or process set changes. Confirm the runtime role and build tag independently for every observed application session. Reject missing inventory, incomplete pagination, unexpected roles, and unknown or stale builds.

The existing web service also runs the optional scheduler. No additional service or role grant is implied by approving an activation check. The supervisor needs an authoritative workload inventory that covers the service running both the web and delivery code. A checked-in list, deploy list without per-instance retirement evidence, endpoint health SHA, or DB connection tag alone cannot supply that proof. The actual hosted inventory adapter remains to be verified.

With delivery enabled, POSIX SIGTERM stops new delivery work immediately and lets a bounded transaction complete or roll back before normal process termination. A process stopped by force relies on PostgreSQL atomicity and the next worker cycle for a still-pending item. Confirm process retirement in the control plane regardless of how shutdown was initiated. The current Windows development host cannot verify POSIX signal handling.
