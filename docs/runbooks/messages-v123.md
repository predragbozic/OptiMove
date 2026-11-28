# v123 closed Messages scope

The migration adds a private, immutable record for a club or team conversation between a sorted pair of users. Admission stays closed at epoch zero. Existing conversations, participants and provenance stay in place. The migration mounts no sender and exposes no permission word.

Run `messages-v123-preflight.sql` before applying the migration through the normal runner, then run `messages-v123-postcheck.sql`. The preflight pins the v122 registry entry by filename and checksum and requires an empty reserved marker and the previous trigger set. The migration repeats those checks within bounded locks.

Run `backend/scripts/messages-v123-rehearsal.ps1` or `backend/scripts/messages-v123-rehearsal.sh` with Node 20 or newer, PostgreSQL 17 binaries and an isolated loopback database. Set `OPTIMOVE_MESSAGES_V123_PREVIOUS_SERVER` to the archived predecessor checkout with backend dependencies installed. The PowerShell launcher accepts PGPASSWORD or prompts securely when the connection URL is absent. The test covers two older-server reads and writes, restricted legacy SQL, catalogue equality after rollback and refusals when a later migration or private evidence exists.

Use `messages-v123-rollback.sql` only when v123 is the exact latest registered migration, the hard-closed catalogue still matches and no scope, marker or admission use exists. Rollback removes the private schema and v123 triggers in one transaction.

Opening admission requires a separate scoped writer rollout after older writers drain, with fresh authorization and participant lifecycle checks.\n