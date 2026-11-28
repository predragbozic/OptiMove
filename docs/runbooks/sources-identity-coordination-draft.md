# Sources Identity coordination rehearsal

This local draft depends on the v124 Sources participant guard and the exact
v125 Messages release. It keeps the provider admission constraint and triggers
closed and leaves the existing mounted handlers on their legacy paths. The
separate dark transport package is a prerequisite to any later activation.

The SQL apply file verifies the migration registry, the closed and unused
store, and the owner-only invoker command. It adds a running Identity Load
check to the existing team-locked reservation flow. It grants no permissions
and changes no roles, settings, receipt tables or existing records. The down
file restores the exact v124 command body and refuses after admission changes,
attempt evidence exists, or the migration registry advances.

The isolated fixture runs apply, down and reapply against PostgreSQL 17, while
the archived v125 server returns the same authenticated Identity list. It
runs the read-only report before and after each transition and checks command phase, owner-only execution and closure. It invokes the private command as a temporary schema-reader role to verify its execute denial and tests refusal of down
after the disposable admission is opened. After those checks the fixture uses
an in-process fake provider and exercises both directions of contention,
including a failed Check whose repair races with a new provider reservation
and a credential generation change. It also verifies the ordinary authorized
credential invalidation and audit when the source state remains current.

Run the exact rehearsal against a private loopback PostgreSQL cluster with
Node 22, an archived checkout of 20a76dc8 available to Git, and the
disposable DATABASE_URL set in that terminal.

    $env:OPTIMOVE_SOURCES_IDENTITY_FENCE_DRAFT = "1"
    node --test --test-name-pattern="Sources Identity Load" backend/tests/gpexe-identity-load-team-mode.test.mjs
    Remove-Item Env:OPTIMOVE_SOURCES_IDENTITY_FENCE_DRAFT
    node scripts/test-runner.mjs --project backend --kind disposable --file gpexe-identity-load-team-mode.test.mjs --file gpexe-import-credential-resolver.test.mjs

The package is unnumbered. Before any release, pin the actual preceding
migration and archived build and rerun on that pair. Admission stays closed
until the separate activation contract and its complete participant proof pass.
