# Imports Check and Link bridge draft

This unnumbered packet is based on the Imports sequence in PR #818. It stages Check and Link together and separately from Approve and Undo. The role settings still hide both words. The application uses the legacy behavior until the bridge table exists. The private rehearsal pins deployed Sources v122 `dfac51f0a4565ec224b8b82c65409408fd5062d5` and v122 SQL SHA-256 `5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d`. Release waits for Sources readiness and a fresh pin of its actual predecessor. Do not apply this draft in production.

The operator must fill the official migration path, exact evaluator DDL, and resulting SHA-256. Reconfirm the v122-or-later registry pair, evaluator MD5s and the current ceiling, actor and permission function hashes. Compute the new migration SHA-256 from the resulting LF file, then fill the postcheck and down. The test substitutes a disposable-only name and uses the pinned v122 catalogue. The previous and new HTTP processes share that disposable database. This proves the procedure, while release pins and the production registry remain unconfirmed.

Run the preflight read-only and require every named boolean true. The migration locks the club ceiling before the audited role tables and seeds only active built-in Club admin and Team coach roles, their active club versions, and currently held native custom layers. The postcheck compares every staged item and audit row, the evaluator hash and independent marker trigger hash. On a quiet first deployment the marker should be null. The application stamps it inside the same transaction as the new Check, the stored full Recompute, a Link, or an Unlink that changed a row. An immutable trigger keeps the original stamp. Failed operations, denied requests, no-op Unlink, legacy or platform writes, subset previews, Approve, and Undo leave it alone.

During overlap the previous binary has its old authority, so drain it before granting or revoking either hidden permission through Settings. Rollback is only for a drained bridge before its first checked write, before role layers or audit evidence changed, and before any later migration. Otherwise keep the schema in place and repair forward. A pre-use down restores the exact prior evaluator and role revisions. It removes only the staged words, tracked audit entries, and the two bridge tables.

The disposable gate covers real previous and new binary Link/Unlink, mounted Check and Recompute, permission parity, and the audited draft apply/down/reapply. Repeat it on the exact release predecessor with Node 22 and PostgreSQL 17 before independent review. No providers or production data are required.

Private rehearsal command on Node 22 and PostgreSQL 17:

```powershell
node scripts/test-runner.mjs --project backend --kind disposable --file import-check-link-hidden-seed.test.mjs --file import-check-link-prototype.test.mjs --file import-check-link-v122-overlap-disposable.test.mjs --file gpexe-recompute-j20-a1.test.mjs
```

Use a temporary loopback cluster in its own terminal. The archived server fixture resolves the exact preceding Git object and verifies its backend dependency lock. Only the test creates its staging migration record.
