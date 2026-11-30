# Imports Undo v134 closed Roles support

This release installs the Undo journal fence, Team retention guards and separate Club Undo policy storage. The v133 checksum must match and Approve must already be active. The checked Undo command and its Roles management remain closed. There is no change to grants. The legacy Undo and Approve responses and receipts remain supported while the phase is closed.

Before release, run `preflight.sql`. All columns must be true. Apply the migration through the normal runner. It takes the journal lock with NOWAIT and rechecks the exact previous catalogue before replacing functions. Run `postcheck.sql` and record all returned columns. The v130 constraint still forbids storing a Club Undo denial and the cutover table physically prevents the legacy path from being retired.

Rehearse on a disposable PostgreSQL 17 server with the exact repository and Node 22. From the repository root run `node scripts/test-runner.mjs --project backend --file imports-undo-v134-rehearsal.test.mjs --file imports-undo-roles-http.test.mjs --file imports-undo-activation-fence-lab.test.mjs --file imports-undo-retained-role-guard-lab.test.mjs`. These cover apply, guarded rollback, catalogue equality and reapply, old and current HTTP, the pre-cutover repeatable-read snapshot, the two Team rights, and exact request replay.

Rollback requires v134 to be the latest recorded migration, the phase and policy to be closed and unused, and all affected function definitions to match the post-install catalogue. It restores the previous function definitions and removes only the new closure state and operation columns. It keeps the existing Approve receipts, audit and policy rows.

Activation is a separate reviewed migration. Acquire required club ceiling locks before the exclusive journal lock. Retire the old native path, seed only eligible Team layers and enable scoped execution and Roles together. Record the deployed predecessor and verify the writer cutover before opening. After activation, rollback of v134 is refused.
