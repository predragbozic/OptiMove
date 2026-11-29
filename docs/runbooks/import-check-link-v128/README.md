# Imports Check and Link bridge draft

v128 stages Check and Link together and separately from Approve and Undo under the Imports sequence in PR #818. The public Roles editor still hides both words. The merged predecessor is #844 `f8a2c16fe4d0751741ee2ea5a23414c504133388`. Migration `202612301000_training_load_v128_import_check_link_bridge.sql` has SHA-256 `b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6`. The required v127 SHA-256 is `68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367`. The evaluator changes from MD5 `31bede557dcc8efa2f27c04764083cc3` to `439322da5e9d1c759f59cfbe90074fc6` and preserves `messages.send`. Sources and Messages admission remain closed.

The old server keeps its existing routes while v128 applies. The new server uses the same legacy team scope and reads the bridge table to select the scoped Check and Link paths. The checked path starts when the migration and new server are present. Existing eligible native access is preserved by the audited seed; a removed word narrows the associated operation. Approve and Undo keep their existing authority. Settings exposure remains a separate release.
Run the preflight read-only and require every named boolean true. The migration locks the club ceiling before the audited role tables and seeds only active built-in Club admin and Team coach roles, their active club versions, and currently held native custom layers. The postcheck compares every staged item and audit row, the evaluator hash and independent marker trigger hash. On a quiet first deployment the marker should be null. The application stamps it inside the same transaction as the new Check, the stored full Recompute, a Link, or an Unlink that changed a row. An immutable trigger keeps the original stamp. Failed operations, denied requests, no-op Unlink, legacy or platform writes, subset previews, Approve, and Undo leave it alone.

During overlap the previous binary has its old authority, so drain it before granting or revoking either hidden permission through Settings. Rollback is only for a drained bridge before its first checked write, before role layers or audit evidence changed, and before any later migration. Otherwise keep the schema in place and repair forward. A pre-use down restores the exact prior evaluator and role revisions. It removes only the staged words, tracked audit entries, and the two bridge tables.

The disposable gate covers real previous and new binary Link/Unlink, mounted Check and Recompute, permission parity, and the audited migration apply/down/reapply. Run `backend/scripts/import-check-link-v128-rehearsal.ps1` or `.sh` on the exact release predecessor with Node 20+ and private PostgreSQL 17. No providers or production data are required.

Private rehearsal command on Node 22 and PostgreSQL 17:

```powershell
node scripts/test-runner.mjs --project backend --kind disposable --file import-check-link-hidden-seed.test.mjs --file import-check-link-prototype.test.mjs --file import-check-link-overlap-disposable.test.mjs --file gpexe-recompute-j20-a1.test.mjs
```

Use a temporary loopback cluster in its own terminal. The archived server fixture resolves the exact preceding Git object and verifies its backend dependency lock. Only the test creates its staging migration record.

## Gate after Sources readiness

Use the final deployed Sources commit as the archived predecessor. The current
v124 overlap test proves old/new Check validation and Link/Unlink behavior. The
isolated Sources draft proves forward and reverse contention on one team. Those
are separate proofs. Both drafts wrap the same Check route and transaction, so
rerun the following on the actual combined binary before releasing Imports.

1. Keep the adopted Sources protection on the pre-Imports branch, including
   actors on the existing platform path. On the staged native Check branch,
   recheck the exact permission and workspace on the same client under the
   established team lock. Check the active Sources attempt under that lock
   before abandoning stale rows or inserting a new row. After a busy retry,
   recheck authority before re-evaluating the attempt. Start provider I/O only
   after the Check row commits.
2. Start both exact server builds on one disposable database with fake provider
   I/O. On the new server hold a same-team attempt and verify the existing busy
   response with no stale-row update, new Check, first-use stamp or provider
   call. Commit a permission revocation while a separate request waits. It
   should return the same 404 as a missing team with the same unchanged state.
   A different team must still run independently. With permission restored and
   the hold resolved, expect one Check and one first-use stamp.
3. Exercise the actual archived Sources server while Imports words are staged.
   It should preserve its own fence and legacy role behavior. Verify a running
   Check on either server makes Sources reserve return busy, then completes
   normally. Repeat for the adopted Link fence if the predecessor has one.
   Verify staged Link/Unlink and stored Recompute preserve their own exact
   authority, scope, transaction ordering and prior Sources protections.
4. Keep the words hidden until the preceding binary is drained. Pin current SQL
   bodies and registry, run draft apply/down/reapply on the combined database,
   and prove down refuses after the first checked write. Use fake provider
   credentials and isolated test databases throughout.
