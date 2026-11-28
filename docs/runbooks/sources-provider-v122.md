# Closed Sources actor basis v122

The exact previous deployed server is
1562082682ed2c46d3b150789a3082dcbd0b6a47. Its latest database migration is v121.
The Dashboard v120 slot stays reserved. This packet does not depend on it and
refuses an unpinned v120 or any other later migration row.

Run the read-only preflight as the deployment migrator. This must be the
original store owner. The migration verifies v121 exactly, including registry,
closure constraint, all three original enabled store guards, routine bodies and
effective store grants. It adds the required private actor_basis field and
two invoker overloads. It leaves the v121 routines, their ACLs, the admission
row and all closure controls intact. It takes immediate table locks and has
no backfill or provider interaction.

Run postcheck after the audited deployment. Rollback requires the exact v122
registry entry, unchanged v121 and v122 catalogues, physical closure and no
attempt evidence or later migration. It removes only the v122 objects and
registry entry, leaving the original v121 signatures intact. The original
legacy Test route works before and after this package.

Set OPTIMOVE_SOURCES_PLATFORM_PREVIOUS_SERVER to a clean exact preceding
checkout with backend packages installed. Run
backend/scripts/sources-provider-v122-rehearsal.ps1 or the corresponding shell
script on a private loopback PostgreSQL 17 database with Node 20 or newer.
PowerShell can securely prompt or use PGPASSWORD. Both wrappers print
RESULT: PASS after the real migrator, old HTTP, rollback, and test-only
internal HTTP proof.

The actual mounted route continues using its legacy handler, with unchanged
legacy service files. The internal entry has no mount, activation setting or
production transport. It resolves the current workspace through the real
Sources resolver. Its disposable HTTP proof uses a fake transport and real
sessions. Before a separate admission change, retire both old claim signatures,
drain every prior producer and internal caller, install the reverse running
Check guard and adopt the remaining writers. Ship and review the actual provider
transport and effects separately.
