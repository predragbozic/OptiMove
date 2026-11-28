# Closed scoped Messages schema draft

This is an unnumbered operator and disposable rehearsal packet. It is based on
the marker bridge d3dc4b7b. It adds no app mount, authorization word, scoped sender or
activation path. Existing history, participants and provenance are not backfilled.

Scope is private and immutable. A normalized UUID identifies the exact club or
team. A team scope also records its parent club. One row identifies the exact
unordered pair via sorted users and a unique scope and pair key. The existing
conversation provenance stores the staff_scoped marker and the matching scope ID.
New scope and marker creation are independently hard-closed. A deferred identity
check ensures the future writer cannot leave a dangling marker or mismatch,
including the two actual participants at creation. Existing rows cannot acquire
the marker by UPDATE. A later reviewed writer must protect participant lifecycle,
recheck current membership, and acquire the scoped authority locks before effects.

The draft apply uses a NOWAIT lock before checking that the marker is unused.
Explicit PUBLIC, API and unexpected default-grantee ACLs are cleared. Both tables
are RLS-enabled. Read-only postcheck and draft rollback pin the closed trigger
set, function bodies and ACLs. Rollback only removes our private objects if the
closed store is untouched. The older server in the rehearsal starts before
apply and reads/writes the original personal conversation while the store is
closed. A restricted legacy SQL writer still has no dependency on private ACLs.
The catalogue dump is identical after rollback, followed by reapply.

An eventual release requires the actual previous worker pin, owner-approved
migration registry, independent review, and a separate rollout for accepted
contact block protection and the new scoped writer. Existing old writer
processes must drain before admission can open.
