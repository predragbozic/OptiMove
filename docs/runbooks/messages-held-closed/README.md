# Messages closed-stage successor

The candidate in install.sql.in is intentionally unnumbered. It is applied byte-for-byte by the disposable test against the deployed v135 baseline. It installs no operator, keeps the validated epoch-zero closure intact, and retires the v125 send and delivery signatures in place. It creates the private send_v2 command without grants and holds pending delivery decisions at the database level.

The release that adopts this candidate needs a reserved timestamp. Recheck the live v125 checksum, empty closed conversation state, the role that runs migrations, and existing application privileges. A busy admission or delivery lock aborts without changes. Before any merge, put the reviewed bytes in the numbered migration, set LF attributes, add the exact registration checksum to the operator postcheck and repeat the disposable rehearsal through the normal runner.

Current rollout stops at closed admission. Do not enable either application flag. The next reviewed stage adds the private HTTP command path, a monotonic opening and terminal pause, and the scoped receipt and marker fences from #856. Review the old process inventory and participant mutations before any opening. A later delivery policy needs its own review; pending intents are retained.
