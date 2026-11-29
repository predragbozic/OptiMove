# Imports Approve v131 closed fence

v131 starts closed at revision zero. Existing application builds keep their established Approve and Track Choice behavior until a separate reviewed activation migration. The configuration, public Roles projection and permission words stay unchanged. No operator or application routine can open the phase.

Run preflight as the exact migrator identity and require all columns true. The installer takes both journal relation locks with NOWAIT. A busy journal means the installer exits without creating a phase or changing a writer, so rerun the normal migration after the transaction finishes. Require all postcheck columns true after rollout.

Rollback is only permitted at revision zero, with the exact registry record, no later migrations and no checked write or activation receipts. The SQL restores the exact v129 adapter bodies and v130 policy and stage functions. The activation successor requires independent approval, exact predecessor/instance verification, the reviewed Team-only audited seed and the same journal order. Any pause after activation is a roll-forward migration preserving the native legacy-writer retirement.
