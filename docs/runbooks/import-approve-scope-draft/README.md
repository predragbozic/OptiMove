# Scoped Imports Approve draft

These unnumbered SQL templates are for a local PostgreSQL 17 rehearsal. Promote only after the preceding Imports release is deployed, main is frozen for review, migration slots and checksums are assigned, the actual previous process has been rehearsed, and the independent reviewer approves. Use LF for the rendered SQL. The SQL runner wraps apply in a transaction. Postcheck and rollback run in their own transactions.

The archived process rehearsal uses the migration-owner application role. Before release, verify the actual server role and the selective grants it needs under that role. The draft revokes direct privileges from broad API roles. It does not grant scopes to a new application database role.

The old two-argument right function and existing audit facts keep their original semantics. The audit trigger uses the scoped branch only when the server creates a typed witness in the same transaction. The witness binds the actor, team, exact candidate or event, active workspace, and current session hash to the PostgreSQL transaction. A SQL setting cannot select that branch. The scoped right rechecks the session, workspace, native role, Imports licence, canonical staged permission for Team, and locked switch state before setting the audit basis. Club admin uses the separate preserved owning-club basis because the word is Team-only. New staff authority does not apply to the platform or old clients. No role catalog or Settings change is included.

For adoption, acquire the shared club ceiling using the begin function before any row lock, use the scoped operation and the audit trigger in the same transaction, then finish before forcing deferred constraints or COMMIT. A deferred guard refuses any transaction that forgets to clear its witness. Neither session hash nor witness survives COMMIT. The sticky marker is written only from the exact audit insertion and rolls back alongside a failed command. The audit insert keeps all existing checks and independently rederives the basis from the transaction witness. The hard-closed packet accepts no scoped command until the permission is staged by a separately reviewed change and never mounts a writer.

Fill the registry tokens and hash values from approved evidence. Pin the actual trigger function DDL and definition MD5s with the previous DB and archived binary. Compute the rendered file SHA-256 after substituting the migration identity. Require true preflight and postcheck values. The pre-use down restores the exact previous trigger body, takes the migrator lock, refuses a later migration or any checked use, and removes only the new private objects. After first use repair forward.

Apply only after Check/Link and its draining gate. This packet changes only Approve and pins the deployed v59 approval trigger. The single candidate and batch flows must use the same native transaction; each batch item creates its own witness and independently rechecks exact standing and preview. Mode pilot needs the existing positive Team approver grant. Team mode permits the existing Club or Team basis under the active workspace. Both still require the team switch on. Before activation, rehearse batch partial results, stale preview and guard failure before any durable data or notice.

The v67 choice journal keeps its existing schema, request hash and receipt for
legacy and checked PUTs. The existing BEFORE trigger resolves the checked
candidate witness against the same team and source session, then validates the
exact approval basis. The original resolver remains in use without a witness.
Only a real AFTER INSERT can mark checked track-choice use. A replay, a
discarded duplicate, or a refused insert leaves the marker clear. Install and
down lock both journal tables with NOWAIT, pin both original trigger catalogs,
and restore both original validator bodies exactly before dropping the witness
dependencies.

The mounted local candidate selects a typed command kind from the server route.
Fresh approval and track-choice writes require the team switch on. A saved
track-choice receipt can replay while the switch is off after fresh checked
authorization. A track-choice witness cannot satisfy the approval audit trigger.
Neither command kind is accepted from an HTTP body.

Protected early candidate projections use a separate scoped read transaction.
The write transaction keeps the existing candidate, team, registry, then actor
lock order and checks the final scoped basis before the effect. This is required
for overlap with the exact prior binary. A stale candidate or missing binding
does not save a refreshed preview outside a failed scoped transaction.

The owning Club exception requires the independently reviewed operation policy
helper under the same shared ceiling. The private fixture demonstrates the
default, separate Approve and Undo withdrawal, and effective parent licence
closure. Its platform administration, revision audit and release identity still
require their own approved production form before activation.
