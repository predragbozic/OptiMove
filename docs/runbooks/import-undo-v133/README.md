# Imports Undo v133 closed database bridge

The previous build is #851, commit 1978c3cf41adb29b0f67c11a4a65a9d8d908d77f. The installer requires its exact v132 registry checksum, the existing Approval word active, and the Undo word closed. Run preflight as the migration owner in a read-only transaction. All five values must be true.

Apply only through the existing numbered migration runner. The closed phase returns contract version 1 and active false. Approve stays under its own existing controls. The ordinary v88 signature and its optional expected event, roster and manual-value confirmation parameters retain their meaning. The existing v124 Sources wait/fence check remains in the command. The v60 audit adapter uses the original v76 authority for ordinary requests during overlap.

The separate checked command ties the transaction witness to the actor, current session, exact native holding scope, owning club, team and candidate. It binds the actual event after the original v88 route locks and expected-event checks. The original replay keeps its request hash and outcome and checks current scope before reading the saved outcome. An actual scoped deletion stamps the first-use row in the same transaction. Reset the stage only through an independently reviewed follow-up. An active stage requires an explicitly approved stale-writer fence, independent owning-club Undo policy, mounted authority and exact old/current tests.

## Postcheck and rollback

Run postcheck in a read-only transaction as the same owner. All six fields must be true. This includes no witnesses, no use and no effective named API-role or PUBLIC grants.

Rollback takes the existing migration journal advisory lock and fails immediately if the deletion or private journal is busy. It requires the exact registry checksum, existing catalog and unused closed phase. It refuses a later numbered entry by name or application order and refuses any first-use stamp. An eligible rollback restores the original v60 audit body, removes the private objects and deletes only its matching registry entry. After rollout progression, use a reviewed roll-forward change.
