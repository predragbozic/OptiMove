# Imports Check and Link bridge draft

This unnumbered packet is based on the Imports sequence in PR #818. It stages Check and Link together and separately from Approve and Undo. The role settings still hide both words. The application uses the legacy behavior until the bridge table exists. The combined private rehearsal pins merged #843 `3233ef9abe165d369116b847e124723daeafc470` and v127 SQL SHA-256 `68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367`. It keeps the existing hidden Messages evaluator word. The next release must include the actual Messages predecessor. Recheck the evaluator body and its existing Messages word on that tree, then rerun the current and archived runtime rehearsal. Do not apply this draft in production.

The operator must fill the official migration path, exact evaluator DDL, and resulting SHA-256. Reconfirm the v124-or-later registry pair, evaluator MD5s and the current ceiling, actor and permission function hashes. Compute the new migration SHA-256 from the resulting LF file, then fill the postcheck and down. The test substitutes a disposable-only name and uses the pinned v124 catalogue. The previous and new HTTP processes share that disposable database. This proves the procedure, while release pins and the production registry remain unconfirmed.

Run the preflight read-only and require every named boolean true. The migration locks the club ceiling before the audited role tables and seeds only active built-in Club admin and Team coach roles, their active club versions, and currently held native custom layers. The postcheck compares every staged item and audit row, the evaluator hash and independent marker trigger hash. On a quiet first deployment the marker should be null. The application stamps it inside the same transaction as the new Check, the stored full Recompute, a Link, or an Unlink that changed a row. An immutable trigger keeps the original stamp. Failed operations, denied requests, no-op Unlink, legacy or platform writes, subset previews, Approve, and Undo leave it alone.

During overlap the previous binary has its old authority, so drain it before granting or revoking either hidden permission through Settings. Rollback is only for a drained bridge before its first checked write, before role layers or audit evidence changed, and before any later migration. Otherwise keep the schema in place and repair forward. A pre-use down restores the exact prior evaluator and role revisions. It removes only the staged words, tracked audit entries, and the two bridge tables.

The disposable gate covers real previous and new binary Link/Unlink, mounted Check and Recompute, permission parity, and the audited draft apply/down/reapply. Repeat it on the exact release predecessor with Node 22 and PostgreSQL 17 before independent review. No providers or production data are required.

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
