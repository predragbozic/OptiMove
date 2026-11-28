# Sources provider and Import Check / Undo rehearsal

This unnumbered draft targets the exact v122 schema. The SQL scripts verify the
registry checksum, empty closed store, owner and original function bodies before
changing either body. Rollback verifies the two installed bodies and refuses
after admission opens or the store contains evidence. It restores both original
body digests. The admission triggers and constraint are left in place.

## Lock order

- The v122 basis command checks for a running Import Check after acquiring its
  existing connection, host and watched-team locks, before it changes quotas or
  reserves an attempt. A running check already committed its row when the
  mounted route starts its provider work. It finishes through the existing
  worker. The reservation returns the existing busy result.
- The v88 Undo function uses the existing team advisory lock and receipt check.
  A native seven-argument or eight-argument SQL caller reaches the same body.
  A new Undo is refused while the same team is reserved, dispatching, or
  recently unresolved within the attempt lease. An exact previous receipt can
  still be returned after the existing authority and scope check.
- The mounted Undo service waits up to the existing five-second lock budget
  for this specific fence. Each retry starts after the prior transaction
  releases its client and locks. The ordinary lock error, other failures and
  commit uncertainty use their existing paths.

## Activation dependencies

Admission remains closed. The Check reserve-side check does not guard a new
legacy Check which starts after the reservation. That Check entrypoint and the
other mounted writers must adopt the forward fence before activation. Approval,
source host and connection administration, team settings and direct maintenance
callers also need their own verified coverage. Undo remains an invoker function.
Verify that all sanctioned callers run under a database role that may read the
two private store tables before applying these scripts. The disposable rehearsal
runs with the same role as the migrator.

The optional disposable rehearsal uses PostgreSQL 17 with no provider traffic.
Set the temporary loopback DATABASE_URL and run this targeted test in PowerShell.

```powershell
$env:OPTIMOVE_SOURCES_UNDO_CHECK_DRAFT = '1'
node --test --test-name-pattern='Sources draft' backend/tests/manual-values-st4.test.mjs
```
