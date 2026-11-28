# Sources raw team participants v127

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
Provisional v127 uses migration file
`202612291000_training_load_v127_sources_raw_team_participants.sql` with SHA-256
`c0040f6761bb28ea86a8d19a818771001e7b63bb2d2393d201fefc5ed6ff3248`.
The postcheck and inverse verify that exact registry record. The migration
runner owns the apply transaction. The inverse owns its own transaction. The archived #840 process exercises the
old closed HTTP behavior on the staged v126 database. For release, repeat that
proof with the exact deployed v126 predecessor.

Run the packaged .sh or .ps1 rehearsal with Node 20+ and private PostgreSQL 17.
It prints `RESULT: PASS` only after both files pass. The underlying command is:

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
