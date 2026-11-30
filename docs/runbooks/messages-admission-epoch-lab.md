# Disposable Messages admission epoch rehearsal

Use the test runner with a private loopback PostgreSQL 17 cluster and Node 22.

```sh
node scripts/test-runner.mjs --project backend --file messages-scoped-send-http-disposable.test.mjs
```

The unnumbered SQL in the backend test fixture refuses non-disposable database names and non-loopback database servers. It pins the v125 migration checksum, the closed marker and agreement bodies, the exact scoped writer and consumer bodies, and a closed, unused database with zero Messages Send grants. Installing it leaves epoch zero closed. The fixture then invokes its owner-scoped laboratory operator to open epoch one. The HTTP fixture subsequently inserts explicit test grants for Club admin and Team coach. The operator issues zero grants.

A scoped insert must carry its exact conversation, sender and message receipt and delivery intent within the transaction. The existing v125 sender supplies this. The pre-marker server snapshot at `18d0dbbcdbb589da22c347f7786ce44d42321f40` intentionally lacks the later marker fence. The test starts that actual archived build against the current disposable DB and verifies it cannot commit a scoped message. The raw archived SQL shape is tested independently, so a failed HTTP request alone cannot be mistaken for a database fence.

The only closing transition is terminal pause at epoch one. It preserves conversations, receipts, delivery intents and personal history. New scoped sends and restart-era raw inserts fail. A repeatable-read snapshot acquired before pause cannot write after pause. Paused pending delivery intents remain durable and need an explicit reviewed operational disposition. This rehearsal adds no resume path.

This package is local release-design evidence. Hosted retirement of old processes, exact operational roles, approved Club and Team grants, and a production operator contract remain separate release prerequisites. No hosted opening, role assignment, Settings exposure, or backend migration file is included.
