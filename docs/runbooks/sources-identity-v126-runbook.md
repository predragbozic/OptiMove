# Sources Identity coordination v126

This closed stage depends on the v124 Sources participant guard and the exact
v125 Messages release. It keeps the provider admission constraint and triggers
closed and leaves the existing mounted handlers on their legacy paths. The
immediate predecessor is the code-only Messages PR #840, build
`be36492fc5070c58c28b5d107a32a4538f60e97c`. The previously deployed v125
registry remains exact because #840 introduced no migration.

The v126 migration verifies the migration registry, the closed and unused
store, and the owner-only invoker command. It adds a running Identity Load
check to the existing team-locked reservation flow. It grants no permissions
and changes no roles, settings, receipt tables or existing records. The down
file restores the exact v124 command body and refuses after admission changes,
attempt evidence exists, or the migration registry advances.

The isolated fixture runs apply, down and reapply against PostgreSQL 17, while
the archived #840 server returns the same authenticated Identity list and
rejects an invalid Load the same way, without creating a request. It runs the
read-only report before and after each transition to verify command phase,
owner-only execution and closure. The temporary schema-reader role cannot
execute the command, and rollback refuses after disposable admission opens. After those checks the fixture uses
an in-process fake provider and exercises both directions of contention,
including a failed Check whose repair races with a new provider reservation
and a credential generation change. It also verifies the ordinary authorized
credential invalidation and audit when the source state remains current.

Run the exact rehearsal against a private loopback PostgreSQL cluster with
Node 22, the archived #840 build available to Git, and the
disposable DATABASE_URL set in that terminal.

    $env:OPTIMOVE_SOURCES_IDENTITY_FENCE_DRAFT = "1"
    node --test --test-name-pattern="Sources Identity Load" backend/tests/gpexe-identity-load-team-mode.test.mjs
    Remove-Item Env:OPTIMOVE_SOURCES_IDENTITY_FENCE_DRAFT
    node scripts/test-runner.mjs --project backend --kind disposable --file gpexe-identity-load-team-mode.test.mjs --file gpexe-import-credential-resolver.test.mjs

For a release candidate, run every field of `sources-identity-v126-preflight.sql`
and `sources-identity-v126-postcheck.sql` at their named phase. All fields
must be true. The owner may run `sources-identity-v126-rollback.sql` only
while v126 remains the latest entry and the provider store remains closed
and unused. The runner owns the migration transaction. Admission stays
closed until the separate activation contract and complete participant proof.

Migration SHA-256 `f9bc274cf20acf63d07cbf62963e967a9f145183d484a9704bf36cf95b3d8368`. The command body changes from
`7317867b2c029535d06a5d4167b98568` to `11a33e7da5f7a9d60c2eb94235c32c32`.
