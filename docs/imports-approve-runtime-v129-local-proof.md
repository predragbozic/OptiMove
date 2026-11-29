# Approve runtime on exact closed v129

Local composition only. Base: merged `ac631f37a76cf132c89d5672742e8920ab00545a` (#846). Runtime and pre-existing scoped lab fixtures: reviewed standalone `0518478e63937412c29b8ddb596c07d4699b6e2b`. Later Club policy API work is excluded. The attributes conflict is resolved as the union of numbered v129 and historical draft SQL LF rules.

The runtime source files are unchanged from the reviewed runtime commit. The merged numbered migration and its runbook/rehearsal remain unchanged. The old unnumbered scope templates remain historical private test fixtures; they are not a second migration or an instruction to reinstall on v129.

The added closed-only disposable worker31 applies the actual numbered v129 through the canonical migration runner and checks its exact registry checksum. It exercises current single and batch Approve, current v67 PUT, saved replay in both current/archived #845 binaries, fresh switch-off refusal, and real archived v67 creation. It asserts import.approve remains unhonoured, the use marker remains null and the witness table remains empty, followed by actual numbered v129 postcheck. No policy fixture or permission staging is needed by that worker. Nested worker tests clear only inherited NODE_TEST_CONTEXT and use explicit TAP reporting; each child still uses the exact parent process.execPath.

The separate pre-existing scoped workers22–30 remain isolated disposable activation simulations on v128 private rendered drafts. Their old proof is not presented as proof of activated production v129 or owning Club policy readiness. No permission is activated by this composition, no production migration is changed, and no remote write is performed.

Release prerequisites remain independent review/full gates, actual runtime-role proof, and the later independently revocable owning Club policy before any Approve activation. This runtime can be reviewed/deployed closed; deployment and permission staging need their own authorization.
