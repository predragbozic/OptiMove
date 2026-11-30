# Scoped Messages with delivery held

Ship the database command and server support with admission at epoch zero and delivery disabled. Keep both existing environment switches off on the deployed service. Use a separate audited operator action for an epoch-one opening and a separate review for grants or Settings exposure.

The deferred receipt check rejects a raw scoped insert from the archived pre-marker binary. The existing v125 send command already creates a matching receipt and delivery intent. Introduce a versioned command for the new server and refuse the old send command throughout the new admission lifecycle. Keep personal conversations available through the old server. Bind command access to the verified runtime database role and preserve the existing session, workspace, recipient and pair-block checks.

Keep the database delivery gate closed even if a worker flag is set or an old process calls the previous consumer. On send, commit the message, its receipt and its pending delivery intent in the same transaction. The recipient can read the message in Inbox while delivery is held. Pause stops new scoped writes and leaves pending intents available for a later audited delivery or suppression decision. Keep delivery held until that decision is tested and approved.

Prove both archived writer paths on disposable PostgreSQL. The pre-marker writer and the v125 command must each fail to write scoped messages after opening. Also prove personal send and read still work, current writer replay returns the same receipt, both consumer entry points leave the intent pending, and transactions begun before terminal pause cannot write after it. Verify that no scope marker, message, receipt, delivery intent or notification changes on refused writes.

Before opening on OptiMove-eu, reconcile every running or draining process and the actual database role with the approved build. If the hosted inventory cannot prove retirement, review a replacement contract that fences every previous caller and consumer by capability. A public health response or an empty database snapshot is insufficient on its own.
