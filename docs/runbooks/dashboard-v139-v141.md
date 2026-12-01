# Dashboard migrations v139–v141

The runbook is pinned to main bc730b3467a675731e366c6f5a11ec848560d999 and the exact v138 migration. Rehearse on disposable PostgreSQL before an authorized release.

1. Verify the target database and run dashboard-v139-v141-preflight.sql with psql -X -v ON_ERROR_STOP=1.
2. Apply migrations with the standard project runner in order: v139 widget Minimum, v140 reference thresholds, v141 reference Minimum.
3. Run dashboard-v139-v141-postcheck.sql with the same psql flags. Verify widget settings, threshold preview and reference publishing.

## Rollback

Quiesce application writers and stop migration jobs. For the fully applied package run dashboard-v139-v141-rollback.sql with the same psql flags. It locks migrations, verifies exact checksums and restores the prior constraints and reference functions in one transaction. Saved targets or Minimum block rollback without deleting data. Retain the schema and prepare a forward fix in that case. For partial installation, reconcile the ledger before choosing recovery. After rollback rerun preflight before resuming traffic with the v138 runtime.
