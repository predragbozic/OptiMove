# Sources host catalog operator contract draft

The tracked production service reads the approved host catalog. No mounted
OptiMove route updates its approval state. The tracked writes are the v27/v28
catalog seed and restore procedures, the v34 contract migration, and disposable
tests. Direct production SQL jobs, runbooks outside the checkout and which
database principals actually use them still need an operator inventory.

## Proposed operator path

1. Issue one intentional command with the existing catalog source and host key,
   the expected current state and generation, the requested state, a reason and
   a unique retry key. Authenticate with the exact operator database role.
   Permit no connection URL, secret, provider call, or HTTP route.
2. Poll the private attempt ledger without holding a domain lock. Match the
   exact catalog source and host via the immutable connection identity and
   captured host key. Wait only for active or unresolved attempts before their
   recorded expiry, with a finite deadline chosen by the operator contract.
3. Start a short transaction. Check the request receipt, take the exact host
   row with NOWAIT, and recheck the expected state and generation and the
   private attempt fence. The existing reservation takes a share lock on this
   same host row before committing evidence. A conflicting host writer returns
   busy, rolls back, and can wait again outside the transaction. A label-only
   change remains outside the transport fence. An identical state writes no
   generation or audit row.
4. Apply the state transition through the existing generation trigger. Write
   the durable command receipt and audit in the same transaction as the change.
   Record the database operator identity, key, old/new state and generation,
   reason, and time. A replay returns the original receipt and never writes a
   second transition. If COMMIT is uncertain, read from a new connection by the
   same authorized replay key. Never repeat an operation automatically.
5. Give the explicitly inventoried operator role EXECUTE on the sanctioned
   command and no direct catalog UPDATE or private ledger SELECT. Verify
   inherited privileges as well as direct grants. Database-owner maintenance is
   trusted and must follow the same operator runbook during admission. A general
   trigger cannot preserve a blocking wait after a raw UPDATE locks the row.

Gate admission on a proved shift of operator writers to the new command and
drain of old callers. If a production owner or operator integration must keep
issuing raw catalog UPDATE, agree its behavior before opening admission. An
immediate direct-SQL busy refusal is observably different from the old waiter.

## Rehearsal

Use a private PostgreSQL 17 cluster and simulated provider settlement. Verify
same host blocks, unrelated host does not, label-only and state no-op preserve
the digest, a request already present on the host at final validation wins,
retire/reapprove advances twice, a stale generation writes nothing, and replay
after lost COMMIT creates one audit only. Pin equivalent unauthorized/absent
behavior and removal of operator grants before reversible rollback.

## Disposable implementation

The isolated helper is backend/src/sourceHostOperator.js. Its SQL lives in
backend/tests/support/source-host-operator-fixture.sql and refuses to install
outside an optimove_tests database. The fixture operator is a PostgreSQL role
group, with a separately authenticated login recorded as the receipt actor.
The owner must identify production principals before a named production role
or command is assigned.

The optional runner uses a private PG17 database and no provider network.

```powershell
node scripts/test-runner.mjs --project backend --file source-host-operator-disposable.test.mjs
```

The test compares direct catalog access with the command while reserve holds its
legacy share lock and after the durable row commits. It checks operator scope,
host isolation, no-op and stale outcomes, one receipt after lost acknowledgement,
and atomic rollback of the state/generation when the audit insert fails.
