# Messages v138 closed preparation

Apply only after Sources v137. Run preflight.sql through the migration owner and require ready to be true. Run the standard migration runner, then require all seven postcheck.sql results to be true before any other stage. A held lock aborts the migration. Preserve both application flags off through the closed stage.

The migration installs the epoch-zero transition fence and records the login, effective operator, and time of each admission transition. The role that owns the schema retains the private operator. A separate release must establish which accountable operator may use it and which dedicated application role may execute the checked send. The runtime probe uses a distinct disposable login and proves that send, audience reads, and inbox access can coexist with an inaccessible operator, private receipts, and inert delivery. The local grants are fixtures. Verify equivalent runtime privileges and row policies against the actual application principal before opening, including the recipient picker and existing thread view.

Establish the live build and full running/draining process inventory using provider evidence and build-tagged database sessions when available. An empty set of tagged sessions and a deployment marked deactivated do not establish process retirement. Rehearse previous-process refusal on the actual role and deployment arrangement before requesting an epoch-one opening. After terminal pause, retain receipts, messages, pending delivery intents, and admission audit. Corrections after migration use a reviewed forward migration.

Delivery requires its own reviewed policy, verification, and authorization. Keep the legacy consumer and database delivery fence in their held state.
