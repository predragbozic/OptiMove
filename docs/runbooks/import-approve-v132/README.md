# Imports Approve GitOps activation draft

This provisional package depends on the exact live dormant role-maintenance build and its matching closed v131 registry identity. The draft intentionally refuses to open. Pin the actual verified previous live commit and the independently reviewed deployment acceptance digest before freezing. The digest binds the service, instance evidence, full gate, independent review and exact activation change. Keep these details in the release audit. Use the existing service and deployment identity.

Activation takes the canonical club ceilings and role catalog locks, followed by both journal locks with NOWAIT. If either journal is busy, reread the closed state before retrying the approved migration. The evaluator, audited Team Coach seed and retirement commit together. Club Approve continues through its separate native holding and policy. Neither Sources nor Messages nor Undo changes. Run the activation postcheck before exercising the approved Team and native Club controls.

After activation, a pause is a new reviewed forward migration. It takes both journals NOWAIT, then locks the phase and writes a monotonic audit receipt. It leaves the evaluator and legacy retirement in place. Fresh nonplatform legacy or scoped journal writes cannot bypass the pause. Saved Track Choice receipts require current exact authority and cannot be used for a new write. Existing Platform authority remains available. No reverse migration can restore the native legacy writer.

## Acceptance digest

Save the following JSON object in the release audit with keys in the order shown. Use lowercase hex for hashes and UTC timestamps with milliseconds. Serialize as UTF-8 using compact JSON, no BOM and no trailing newline. Compute SHA-256 over those exact bytes, and pin that digest and the actual merged dormant release SHA in v132 after review.

```json
{
  "schema": "optimove.imports.approve.activation.v1",
  "service": "optimove-eu",
  "previousLiveCommit": "<GitHub dormant release merge SHA>",
  "previousDeployId": "<Render deploy ID>",
  "previousDeployStatus": "live",
  "previousHealthCommit": "<live public health SHA equal to previousLiveCommit>",
  "observedAt": "<UTC timestamp>",
  "renderStartCommand": "npm start",
  "migrationAndRuntimeConnectionConfig": "one inherited DATABASE_URL",
  "v131MigrationFile": "migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql",
  "v131MigrationSha256": "<registry checksum>",
  "migratorOwnerMatchesSupabaseInspector": true,
  "effectiveOwnerAclVerified": true,
  "closedV131CatalogExact": true,
  "staleWriterFenceProofSha256": "<exact archived/current rehearsal evidence SHA256>",
  "fullGateEvidenceSha256": "<exact reconciled report SHA256>",
  "timezoneProofSha256": {"baseLog":"<SHA-256>","candidateLog":"<SHA-256>","rawLog":"<SHA-256>"},
  "activationCandidateTree": "<activation review tree, before embedding this digest>",
  "independentReviewReference": "<recorded exact verdict ID>"
}
```

Use GitHub for the merge and exact reviewed tree. Use the existing Render service for its deploy ID, status and start command, plus the public health commit. Resolve the package scripts at that SHA to confirm that migrations and the server inherit the same connection configuration. Use read-only Supabase checks as the actual inspector to compare the v131 table/routine owner with current_user and verify effective ACLs, body/trigger fingerprints, closed phase and exact checksum. Retain the report bytes used for both evidence digests. Do not store the connection URL, a credential or any raw application row.

This proof covers stale native app binaries at the database journals, including failed rollout and late reconnect. It does not establish the identity of every live pool connection, external database cron or script, or superuser/owner statement. If Apps cannot provide per-instance build attestation or external privileged-writer inventory, record those limits explicitly. Standard Imports writes remain inside the database trigger boundary even on a stale build. A deliberate owner can change triggers or protected state, so the GitOps-only path uses the established trusted owner model and requires separate release-owner confirmation of that model. If privileged out-of-band writers are known to bypass triggers, hold activation until their own control-plane review.

## Operator commands

Use PowerShell 7.5 or newer. Connect psql through the existing verified inspection identity for the command. The wrapper starts a read-only transaction and fails on any false or missing SQL result.

```powershell
& "$RUNBOOK/Test-ActivationCatalog.ps1" -Mode preflight
& "$RUNBOOK/New-AcceptanceDigest.ps1" -ObservationsJson $observations -FullGateJson $fullGate -StaleWriterProof $fenceProof -GitCheckout $checkout -OutputJson $acceptancePacket
& "$RUNBOOK/Test-ActivationCatalog.ps1" -Mode postcheck
```

Set $RUNBOOK to the actual local runbook directory. Use the collected read-only observations JSON. The evidence command matches the live and reconciled Git trees, verifies the v131 Git blob SHA-256 against the supplied production registry hash, prints the digest and refuses to overwrite an existing packet. Run preflight before pinning and submitting the reviewed activation. Run postcheck after approved activation.
