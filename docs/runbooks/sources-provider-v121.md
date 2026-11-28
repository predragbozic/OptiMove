# Closed Sources provider claim commands v121

The v121 migration installs three invoker-only routines in the private
training_load schema. It leaves the v116 closure constraint and its three
store guards in place. There is no route, provider dispatch, application
setting, credential change, data backfill, or grant to another database role.

Predecessor is v119 from build 2cd4d6da5269b3e3adcc69ffa44b5892c1073380.
This packet needs no Dashboard migration. The v120 slot is reserved and this
strict packet refuses an unpinned v120 row. An exact later Dashboard filename
and checksum must be explicitly reviewed before permitting that deployment
order.

Run the read-only preflight as the deployment migrator on the intended database.
That login must own the original admission table. A read-only connector using
a different database role cannot establish owner fit. During deploy
the regular migration runner installs the routines in one transaction. Its
NOWAIT share locks cover the three closed store tables and cause an immediate
refusal if anything is writing there. Run the read-only postcheck after deploy.
It verifies the exact registry, closed store, function bodies, invoker
attributes, ownership and effective privileges.

Rollback can remove only the three installed routines and their registry row.
It refuses after a later migration, changed function metadata, or any admission
or attempt evidence. It takes the migrator advisory and the same store locks.

For rehearsal, use a private PostgreSQL 17 cluster and Node 20 or newer. Point
OPTIMOVE_SOURCES_V121_PREVIOUS_SERVER at a clean exact v119 checkout with backend
packages installed, then run backend/scripts/sources-provider-v121-rehearsal.ps1
or backend/scripts/sources-provider-v121-rehearsal.sh. PowerShell can prompt
securely or use PGPASSWORD. The wrapper requires a loopback database and prints
RESULT: PASS. The old server's team creation and approved pointer HTTP writes
run before and after install. Only after proving the guard remains closed does
the test-only fixture open the disposable database to rehearse claims.

A later adoption release must pin the provider consumer and all relevant
legacy writers to the durable fence before admission. A SQL consume result is
permission to send only after its transaction commits successfully. Any
provider-result domain update and finalization belong to one transaction, with
unknown receipts treated as reconciliation evidence.
