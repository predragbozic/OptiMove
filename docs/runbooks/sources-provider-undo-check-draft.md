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
callers also need their own verified coverage. Undo remains an invoker function. A fixed-search-path checker reads the private
store under its owner and returns one boolean. Default function grants are
removed. Verify exact application and operator DB roles before release and
explicitly grant only EXECUTE if an existing restricted role needs it. The
disposable rehearsal proves a restricted role can call Undo both while closed
and with a fixture reservation without SELECT on either private table.

The optional disposable rehearsal uses PostgreSQL 17 with no provider traffic.
Set the temporary loopback DATABASE_URL and run this targeted test in PowerShell.

```powershell
$env:OPTIMOVE_SOURCES_UNDO_CHECK_DRAFT = '1'
node --test --test-name-pattern='Sources draft' backend/tests/manual-values-st4.test.mjs
```

## Forward Check and Approval rehearsal

The service callers opt in internally. Existing mounted routes still use their
original service defaults. The internal Check caller supplies the resolved
request access and session token. The adapter locks the current user, exact
legacy role, native workspace preference and session before the team lock. It
rechecks the active team/club and session expiry before any change or send.
An opt-in HTTP dispatch and all audience overlap tests belong to a later stage.

Check applies its existing three-second wait to this new conflict and checks
before stale-row maintenance, inserting a check or sending to the provider.
Approve uses the same outer wait pattern with the existing five-second bound
and tests the fence after its usual freshly locked approver check. Its
binding-missing outcome can still refresh the existing stored preview and
cannot import a result. The real approval commits only after settlement.

The monotonic wait stops scheduling retries after three or five seconds and
rechecks elapsed time after a pool checkout and before the next effect. Existing
pool checkout defaults to five seconds. A checkout already queued near the
deadline may return later, but cannot start a new write. Server bounds on
individual legacy statements and the existing commit/verification bounds remain
separate from the durable wait. The loopback Check test measures the busy
response with a free pool and requires it to return within six seconds.

## Direct writers still to account for

| Path | Existing ownership and synchronization | Required adoption |
| --- | --- | --- |
| Team pointer Settings and session time zone | Native club, team or platform lanes are set by their separate handlers. Both use the selected team's three-second legacy lock. | Keep separate rights and try/timeout envelopes. When affected, wait outside the transaction and recheck under the original team lock. Retest the no-op and old binding cases. |
| Direct pointer, athlete links and Check writes | v24's `hold_gpexe_team_lock` is a nonblocking advisory helper invoked by triggers. v31 additionally pins Check source facts. | Pin the actual current trigger callers and distinguish new effects from finalizing work already admitted. SQL try-lock callers must still refuse immediately, without adopting an application sleep. |
| Direct binding start/end, team move and source-instance end | v27's triggers and v50 end path use scoped team try-locks. | Adopt exact watched teams and isolate unrelated rows; preserve the existing lock order and volatile generations. |
| Direct host approval/retirement | No mounted application writer found for host state. Catalog UPDATE in SQL could already hold the host row when a trigger runs. | Audit production operator invokers. Use a sanctioned outer pre-wait and terminal in-transaction guard for blocking callers before enabling admission. A row trigger cannot release an acquired host lock while waiting. |
| Approval batch, review/recompute, Settings and roster/activity waiters | The checked-in inventory identifies the existing service/mutation entrypoints and their current response differences. | Route and direct SQL parity remains separate; the opted-in single approval does not alter the legacy batch or preview. |

## Direct v24 Settings and timezone helper

The separate direct-settings up/down scripts build on the installed Undo/Check
checker. They pin the prior shared v24 function body and change only the three
existing pointer and timezone call labels. With a durable attempt on the exact
team, old direct SQL keeps the same immediate SQLSTATE P0001 and sentence as the
legacy advisory try-lock. The scoped HTTP handlers continue to wait outside
their transactions. The other labels, including binding and Check finalization,
keep their existing path while their exact adoption is reviewed.

Revert the direct-settings script before reverting Undo/Check. Each down
requires the dormant empty claim store and the exact function body it replaces.
The optional rehearsal applies, reverses and reapplies both. It then checks real
direct Settings UPDATE and timezone INSERT against a pending team lease, and
verifies an unrelated team's direct timezone write still succeeds.
