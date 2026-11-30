# Messages closed-stage successor

The v136 migration is rehearsed through the normal migration runner on a disposable v135 baseline. It installs no operator, keeps the validated epoch-zero closure intact, and retires the v125 send and delivery signatures in place. It creates the private send_v2 command without grants and holds pending delivery decisions at the database level.

Before merge, run preflight.sql read-only and confirm the actual migration role and application connection privileges. A busy admission or delivery lock aborts without changes. After the normal app deployment, run postcheck.sql and require all five results to be true. If migration startup fails, inspect its bounded transaction and keep admission closed. After a committed migration, make corrections through another reviewed forward migration.

Current rollout stops at closed admission. Do not enable either application flag. The next reviewed stage adds the private HTTP command path, a monotonic opening and terminal pause, and the scoped receipt and marker fences from #856. Review the old process inventory and participant mutations before any opening. A later delivery policy needs its own review; pending intents are retained.
