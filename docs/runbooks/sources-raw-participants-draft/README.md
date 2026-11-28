# Sources raw team participants, closed successor draft

This single-function draft uses exact staged Identity v126 as the predecessor.
It preserves the original team advisory lock and the v124 closed-store bypass.
It adds only athlete Link, Check and Check source, Bind, binding end, a team
club move, and source-instance end to the labels that observe the existing
durable same-team checker. The existing Check finalization label remains
available to already-admitted work.

The predecessor is provisional, pending the actual v126 merge build and any
intervening migration. Registry v124 through v126, the v126 claim body,
physical closed constraint, all three closure triggers, and empty attempt
tables are checked. The team guard moves from MD5
`fa686ac3a0f9771e0a53a435d1cc2d44` to `fdfbbb63cd63ff3730500c299f666bfe`.
The inverse restores that exact old body and refuses a changed catalogue,
registry, open store or durable attempt evidence.

Run preflight and postcheck with every field true at its named phase.
The numbered release will record its own migration entry and checksum in the
postcheck and inverse; the draft assigns neither. In the private rehearsal,
the runner supplies the transaction. The archived #840 process exercises the
old closed HTTP behavior on the staged v126 database. For release, repeat that
proof with the exact deployed v126 predecessor.

Run both private PostgreSQL 17 files with Node 22:

```text
node scripts/test-runner.mjs --project backend --kind disposable --file source-provider-direct-check-link-lab-disposable.test.mjs --file source-provider-direct-bind-end-lab-disposable.test.mjs
```

Set `OPTIMOVE_SOURCES_RAW_ADOPTION_PREVIOUS_SERVER` only in the disposable
operator process, to the clean archived predecessor for the HTTP arm.
The fake-admission tests exercise raw same-team refusals, unrelated writes,
real Check and Link history, and atomic Bind settlement and effect rollback.
No service configuration, live provider, runtime route opt-in, permissions,
or admission change is part of this slice. Application and raw operator
inventory remain separate readiness evidence.
