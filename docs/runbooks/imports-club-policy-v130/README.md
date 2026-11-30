# Closed Club Imports Approve policy

v130 installs an empty private policy, append-only audit and immutable typed request receipts. The installed stage returns false for management readiness and Approval activity. Both permission words remain unstaged. The Undo bit is constrained to false and the policy API has no Undo operation. The application and Roles catalog continue from #847 without a route change.

## Apply and verify

Use the established runtime/migrator identity for the existing service. Run preflight read-only and require its check to succeed. It pins the exact preceding v129 record and relevant installed authority bodies. The ordinary migration runner applies v130. Postcheck pins the recorded file checksum, policy objects, original absence of evidence, exact closed stage, owners, columns, constraints, enabled triggers and effective privileges. No new external database role or grant is created.

The PostgreSQL 17 rehearsal uses Node 20 or newer and a disposable loopback database. Its archived predecessor is #847, `67170d8556f8370bca3f30a8d39df729c5d20f4b`. The PowerShell and Bash wrappers exercise the exact archived Approve and track-choice paths before and after installation, then down and reapply. Separately the disposable test grants only scoped helper execution to a synthetic nonowner under a rollback-only positive stage.

## Pre-use rollback

Run the guarded inverse as the migration owner, using the singleton migrator lock. It refuses if a later migration exists, the catalog/owner/ACL changed, a stage or word is active, or any state, audit or request receipt exists. In particular a confirmed no-op policy receipt blocks the inverse. After use, repair forward.

## Later reviewed Approve cutover

v130 installs no cutover. Confirm the actual mounted build, retire earlier processes, establish the selected effective application principal's EXECUTE and transaction access for policy read/change/receipt and the existing v129 begin/right/finish and journal witness paths. Confirm no direct privileged writer can bypass the intended live paths. The closed-stage Functions do not confer a runtime grant, and their object owners do not attest to the role used by Render.

A later activation package should fence the no-witness branch of `import_approve_scope_right` when `p_audit=true` (v59 verified INSERT only) and the no-witness branch of `import_approve_scope_track_right` when `p_written=false` (v67 BEFORE INSERT). Keep the existing v56 resolver unchanged because Undo, reads and saved receipts still use its separate behavior. Once Approve is active, a witness-free nonplatform INSERT must fail before either journal persists, even if an old binary still answers. The fallbacks continue the exact existing platform authority check, team switch rules and audited basis for a proven current platform administrator. Scoped native writes retain the v129 typed witness, candidate/source/actor validation and independent first-use protection. Previously committed receipts remain readable only through their separately authorized current path. A stale process may return a neutral refusal after the database gate closes its write path, so process drain remains necessary for availability and accurate UI even if database enforcement proves integrity.

Rehearse real archived and current processes before activation. Show an old nonplatform writer receives a stable refusal and leaves no journal or notification, current native writer with same scope succeeds, current revoked actor cannot read or write protected state and existing platform and receipt paths remain consistent. Gate on exact runtime role/ACL, active licence and fresh same-client rights, healthy app instances and matching stage/contract. Undo retains its independent migration and rollout.
