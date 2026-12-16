# GPEXE metric / variable mapping — discovery and accepted contract

**Purpose.** The authoritative starting point for every later piece of work on Metrics Core
(the canonical variable registry), the source metric catalog, source-to-canonical mapping,
the GPEXE mapper / writer and dashboard metric definitions. It records three things kept
strictly apart: what the repository provably holds today (section A, B), what the owner has
decided (section C), and the accepted design that is **not yet implemented** (sections D to K).

| | |
|---|---|
| Discovery date | 2026-10-11 |
| Existing state verified against commit | `af11338` (merge of PR #155, `feature/test-infrastructure-t1` → `main`; the full 40-character id is in that PR's merge record — this repository's documents keep the short form, because the secret scans in `backend/tests/source-hosts-server3.test.mjs` treat a 40-hex value as the shape of a REST token) |
| Last verified against commit | `cb321d02` (main after PR #987) for the team GPS assignment, status and credential selection below. Prior checks remain as recorded. `be5f62b9` (main after PR #709) for the `category_name` control field only (ST-2: no category refusal, the session type is decided by `gpexeSessionType.js`); everything else as of `f406ee2d` (main after PR #641, merged into the v80 branch; the branch also carries step A, PR #636, `3c8378f6`) — re-derived for v80 step B only: migration v80 (two column sets, the confirmations table, three guards), `sourceConditionRules.js` and `sourceConditionMatch.js` (new), the rule and the match in `sourceMetricMappingService.js` (`createVersion`, A1, the copy), `sourceMetricActivationService.js` / `sourceMetricActivationSteps.js` (S1, `insertStarts`, the switch to a copy), the board and its save, `sourceEventSettingService.js` (new) and its route, and the importer's block (`gpexeImportMapping.js`, `gpexeImportMapper.js`, `gpexeImportPreview.js`); no binding, snapshot or extractor contract changed — before it `4ea63af2` (main after PR #623, calculated variables PR 3; the base of v79 PR 1) — re-derived for J21's step 4 only: migration v79 (the shape, the version, value and series guards, two CHECKs), `calculatedValues.js` (two passes, the ratio and the difference), `canonicalVariableAdminService.js` (the kinds), the dashboards' refusal of a ratio (`trainingLoadDashboardWidgets.js`, `trainingLoadDashboardQuery.js`, `dashboardSimple/capabilities.js`); no binding, activation, snapshot or extractor contract changed — before it `3f8b2c30` (the head of PR #617, calculated variables PR 2b; the base of PR 3) — re-derived for J21's PR 3 only: `trainingLoadMetricsCatalog.js` and `routes/trainingLoadMetrics.js` (an athlete workspace never lists or reads a calculated variable), `trainingLoadDashboardAccess.js` (an athlete's board cannot take one), `sourceMetricMappingService.js` (`listFields` carries `inUse`), and the frontend of Variables, Source fields, a session's results and the dashboard widgets; no migration, binding, activation, snapshot or importer contract changed — before it `4a2b07ec` (main after PR #612, the base of calculated variables PR 2b) — re-derived for J21's PR 2b only: `calculatedValues.js` (new), the import writer and the preview, the estimates, a correction of an imported occasion, the dashboard query and `gpexe-import-check.sql`; no migration, binding, activation, snapshot or extractor contract changed — before it `0a5ccbcb` (main after PR #609, the base of calculated variables PR 2a) — re-derived for J21's PR 2a only: `canonicalVariableAdminService.js` (the additive rules, the archive and restore checks), `trainingLoadMetricsMeasurements.js` (a calculated variable is never entered by hand), `sourceMetricActivationService.js` (S1 refuses a field without a condition onto a variable with one) and migration v78; no binding, snapshot, importer or extractor contract changed — before it `2d4e6d7e` (main after PR #608, the base of the condition-refusal pull request after its merge of main) — re-derived for the condition rule only (section C, after C150): `createVersion`, `activateVersion` and the board save's preplaced row; no migration, binding, extractor or snapshot contract changed, and `87364d7a..2d4e6d7e` is PR #608 (J21) and the dashboard and calendar pull requests, not re-derived here beyond it — before it `87364d7a` (main, the base of calculated variables PR 1) — re-derived for J21 only: v77 adds `metric_definition_versions.calculation` and four guards (versions, levels, mapping versions, values), `canonicalVariableAdminService.js` takes and returns a calculation, `notReadyCodeOf` answers `canonical_calculated`, the board and the estimates leave a calculated variable out; no binding, activation, snapshot or importer contract changed — before it `14a70e4d` (main, the base of G2) — re-derived for G2 only: the stored snapshot now also keeps the pinned set of created fields (`sourcePinnedFields.js`, the adapter's projections, the retention run and the supersede step of `gpexeImportService.js`), the extractor registry answers the generic created keys (J12 section 12), and the board never shows a created unproven field's values; no migration, binding, activation or mapping-write contract changed — before it `553052fc` (the head of PR #546, I1, the base of I2) — `26b6c8bc..553052fc` is not re-derived here beyond I1 and I2: I1 adds migration v72 (`source_field_observations`, its writer in `gpexeImportService.js`'s finalization, the names collected by `gpexeRestV1Adapter.js` through `sourceImportCredentialResolver.js`; no mapping, binding, activation or snapshot contract changed), and I2 adds J1 row 12 and moves the finalization's `lock_timeout` into one constant (no SQL changed) — before it `26b6c8bc` (merge of PR #352, 7i-B1; the base of the docs pull request that records its deploy) — `355ae868..26b6c8bc` is PR #348 (the 7h-F facts), PR #349 (the central calendar), PR #350, #351 and #354 (exercises in English: migration `202611031200_exercise_english_content.sql` on the exercise tables; no Metrics Core table, route or module) and PR #352, which J15 section 17 records as built, merged, deployed and post-checked (migration v53, `202611041000_training_load_v53_system_variables_club.sql`; `canonicalVariableAdminService.js`, `sourceMetricMappingService.js`, `sourceMetricActivationService.js`, `sourceMetricActivationSteps.js`, `routes/sourceMetrics.js`, `routes/trainingLoadMetrics.js`, `trainingLoadMetricsCatalog.js`, `trainingLoadDashboardWidgets.js`) — before it `355ae868` (merge of PR #346; the base of 7i-B1) — `ad0e0d63..355ae868` is PR #347 (the LO-1 facts), PR #345 (7h-F: the Mappings screen and its tests, frontend only) and PR #346 (the lock-order rules); no Metrics Core table, route or module changed — before it `ad0e0d63` (merge of PR #344, LO-1; the base of the docs pull request that records its merge and deploy) — `192e7ebe..ad0e0d63` is PR #343 (the central calendar's settings screen: frontend and its tests only; no Metrics Core table, route or module) and PR #344, which J14 section 18 records as built, merged and deployed (no migration) — before it `192e7ebe` (merge of PR #341; the base of LO-1, the lock-order pull request) — `0334ddbd..192e7ebe` changed only documents (PR #341, the 7h-B facts); J14 section 18 records LO-1 as built (the users-first rights locks of `sourceMetricAccess.js`, `sourceConnectionService.js`, `gpexeAthleteIdentityService.js` and `routes/exerciseCollections.js`, A1's D order in `sourceMetricMappingService.js`, R17 in `routes/gpexeImport.js`; no migration; in review) — before it `0334ddbd` (merge of PR #339, 7h-B; the base of the docs pull request that records its merge and deploy) — `34b65a75..0334ddbd` is PR #339, which J14 section 17 records as built, merged and deployed (migration v52, directly confirmed on production by the post-check; `sourceMetricAccess.js`, `sourceMetricActivationSteps.js`, `sourceMetricMappingService.js`, `sourceRevisionLifecycleService.js`, `routes/sourceMetrics.js` and the Mappings screen), and PR #336 and #340, which changed `routes/organization.js`'s team archive and membership routes and their screen, with no migration and no source, mapping, binding, activation or rights-lock contract this document describes; every "Amended by J14 (C126 …)" and "Superseded by J14" note of this document, written "in force once 7h-B is merged and v52 deployed", is in force from the deploy of `0334ddbd` (2026-11-03 08:14:38 UTC) — before it `34b65a75` (merge of PR #338; the base of the 7h-B pull request) — `d3dcb641..34b65a75` changed only documents (PR #338, the 7h-V facts) — before it `d3dcb641` (merge of PR #337, 7h-V; the base of the docs pull request that records its merge and deploy) — `95c05199..d3dcb641` is PR #337, which C127 and J14 section 16 record as built, merged and deployed — before it `95c05199` (merge of PR #335; the base of the 7h-V pull request) — `93f36615..95c05199` changed only documents (PR #335, the acceptance of J14 and J15); C127 records 7h-V as built (J14 section 16): `trainingActivityResults.js`, `routes/trainingActivity.js`, `activityRoster.js`, `resolveVariableEditor`'s optional `known` argument and the calendar view, no Metrics Core table, migration or mapping contract — before it `93f36615` (merge of PR #334, J15; the base of the pull request that records the acceptance of J14 and J15) — `8fa0ea7..93f36615` is PR #323, #324, #328 and #331 (documents), PR #326 and #327 (9-B and its tests, recorded as built in J17 section 16 and in C57, D, F and J's M4 row), PR #330 (the 9-R window SQL: two runbook SQL files and their test; no Metrics Core table, route or module), PR #325 and #329 (the central calendar's settings, migration v51 and its routes; no Metrics Core table, route or module), PR #332 (`routes/organization.js`: a team's club fixed after creation, a club restoring an archived team; no Metrics Core table, route or module, and the club-admin revocation's locks unchanged) and PR #333 and PR #334 (J14 and J15, documents); C126–C140 record the owner's acceptance of both — before it `8fa0ea7` (merge of PR #322, 9-0; the base of the 9-B pull request) — `17dc46d..8fa0ea7` is PR #316 and PR #318 (the C97 unit and meaning evidence, documents), PR #317, #319, #320 and #321 (documents), PR #315 (9-R: `backend/scripts/gpexe-backup-verify.mjs`, its test and runbook) and PR #322 (9-0: the bounds of the approval and the check-time preview in `gpexeImportPreview.js` and `gpexeImportService.js`, small changes to `gpexeCheckTiming.js`, `sourceImportCredentialResolver.js` and the Imports screen, the undo script's team lock; no Metrics Core table, route or mapping contract); J17's section 16 "As built (9-B)" and this document's C57, D, F, J M4 and J17 notes record the 9-B pull request as built (merged as PR #326, `b6c2254`, and deployed) — before it `17dc46d` (merge of PR #313; the base of the facts pull request that rewords section F for C110 and R7) — `dd5f0b2..17dc46d` is PR #313 (the central calendar's events and planned-session flags: `calendarEventService.js`, `calendarQuery.js`, `plannedSessionFlags.js`, `routes/calendarEvents.js`, `routes/trainingLoad.js` for a published session's flags; no Metrics Core table, route or module) and `2dd0dbd..dd5f0b2` changed only documents (PR #314, C110 and C111 in J17) — before it `2dd0dbd` (merge of PR #306; the base of the pull request that records C110 and C111 in J17) — `f55ff82..2dd0dbd` is PR #306 (the central calendar's events screen: frontend and its tests; no Metrics Core table, route or module) and `798d355..f55ff82` changed only documents (PR #312, facts) — before it `798d355` (merge of PR #311; the base of the docs pull request that records it) — `1932ad1..798d355` is PR #311, documents only (J17 and its pointers) — before it `1932ad1` (merge of PR #310; the base of the pull request that proposes J17) — `a0b4436..1932ad1` changed only documents (PR #310, the 8-B facts); J17 (`docs/ai/phase9-importer-mappings-contract.md`) is the proposed contract of phase 9 (M4) and of M6's owner-run steps, verified against `1932ad1` — before it `a0b4436` (merge of PR #309, 8-B; the base of the docs pull request that records it) — `f8ebb28..a0b4436` is PR #309 (the Mappings screen: the frontend and J16's section 15 only, no backend file, API or migration) — before it `f8ebb28` (merge of PR #308; the base of the 8-B pull request) — `08c6cbf..f8ebb28` changed only documents (PR #308, J16 and its pointer); J16's own "As built" (`docs/ai/phase8-mappings-screen-contract.md`, section 15) records the 8-B pull request: the frontend only, over routes this document already describes, no API or migration — before it `08c6cbf` (merge of PR #307; the base of the pull request that proposes J16) — `5a2b39d..08c6cbf` changed only documents (PR #307, the 7g-B facts); J16 (`docs/ai/phase8-mappings-screen-contract.md`) is the proposed contract of the minimal phase 8, over routes this document already describes — before it `5a2b39d` (merge of PR #305; the base of the docs pull request that records 7g-B) — `04fc170..5a2b39d` is PR #305 (7g-B, which J13's "As built" records as merged and deployed, with v50 directly confirmed on production) — before it `04fc170` (merge of PR #304; the base of the 7g-B pull request) — `e6ca433..04fc170` changed only documents (PR #304, the 7e-B facts); J13's own "As built" (`docs/ai/phase7g-source-instance-end-contract.md`, section 12) records the 7g-B pull request, and J1 rows 10 and 11 its routes — before it `e6ca433` (merge of PR #303; the base of the docs pull request that records 7e-B) — `0117912..e6ca433` is PR #303 (7e-B, which J11's "As built" records as merged and deployed) — before it `0117912` (merge of PR #298; the base of the 7e-B pull request) — `0c30e84..0117912` is PR #298 (the central calendar's events and their migration v49, `migrations_v2/202610311000_calendar_v49_events.sql`: the calendar modules and routes, `routes/organization.js`, `server.js` and the GPEXE test migration list; no Metrics Core table, route or module) and `be0fe1b..0c30e84` changed only documents (PR #302, the 7f-B facts); J11's own "As built" (`docs/ai/phase7e-aggregate-preview-contract.md`, section 12) records the 7e-B pull request, and J1 row 9 its route — before it `be0fe1b` (merge of PR #300; the base of the docs pull request that records 7f-B) — `6568cf7..be0fe1b` is PR #301 (7f-B, which J12's "As built" records as merged and deployed) and PR #300 (the plan's standing order for migration PRs; no Metrics Core table, route or module) — before it `6568cf7` (merge of PR #299; the base of the 7f-B pull request) — `39b4b52..6568cf7` changed only documents (PR #299, the 7d-B facts); J12's own "As built" (`docs/ai/phase7f-extractor-registry-contract.md`, section 11) records the 7f-B pull request, and J1 rows 1 and 7 and J4's F1 its read and its two refusals — before it `39b4b52` (merge of PR #297; the base of the docs pull request that records 7d-B) — `69af453..39b4b52` is PR #294 (the calendar frontend: no Metrics Core table, route or module), PR #296 (documents), PR #295 (7d-B, which J10 "As built" records as merged and deployed, with v48 directly confirmed by the owner's read-only post-check) and PR #297 (documents: J11–J13, C107–C109) — before it `69af453` (merge of PR #293, the 7c-B pull request; merged into the 7d-B branch, whose base it is) — `6219f056..69af453` is PR #292 (the central calendar's screen: the frontend and its plan document; no Metrics Core table, route or module) and the merge; J9 "As built" records PR #293 as merged and deployed, with v47 directly confirmed, and J10 "As built" the 7d-B pull request — before it `6219f056` (the head of the 7c-B pull request, PR #293; the first base of the 7d-B branch) — `82ab680..6219f056` is the 7c-B pull request, which J9 "As built" records; J10 "As built" records the 7d-B pull request, verified against `6219f056` — before it `82ab680` (the head of PR #291, the 7c and 7d contracts; the base of the 7c-B pull request) — `3d4cd12..82ab680` changed only documents (the two contracts, C106 and the plan line); J9 "As built" records the 7c-B pull request, verified against `82ab680` — before it `3d4cd12` (merge of PR #290; the base of the phase 7c contract pull request) — `70e9e2b..3d4cd12` changed only documents (PR #290, facts); J9 points to the proposed 7c contract, verified against `70e9e2b` for the code and migrations — before it `70e9e2b` (merge of PR #287, PR-1c; the base of the docs pull request that records PR-1b and PR-1c as merged and deployed) — `8f8fac6..70e9e2b` is PR #283 and PR #284 (the overlays and the pictures on screen, frontend only), PR #282 (PR-1b, as J3b.11 records it), PR #286 (the media access batch, `exerciseMedia.js`), PR #288 (a frame of a copied video), PR #289 (a rule), PR #281 (the central calendar's read API: `calendarAccess.js`, `calendarQuery.js`, `routes/calendar.js` and small changes to `routes/trainingLoad.js`, `trainingActivityAccess.js`, `trainingActivityResults.js`, `trainingLoadAccess.js` and `server.js`; no Metrics Core table, route or module) and PR #287 (PR-1c, as J6.1 records it); J3b.11 and J6.1 record both merged and deployed, with v45 and v46 directly confirmed by the owner's read-only post-checks — before it `8f8fac6` (PR-1b's reviewed head, PR #282; the base of the PR-1c pull request) — `0592550..8f8fac6` is PR-1b (J3b.11: the icon route of a variable and migration v45, not merged); J6.1 records PR-1c as built (the icons of domains and categories and migration v46, not merged) — before it `0592550` (merge of PR #280; the base of the PR-1b pull request) — `5a4c480..0592550` is PR #277 (documents), PR #278 (the start screen's cards, frontend only), PR #276 and PR #280 (the media viewer, frontend only) and PR #275 (the roster's self-report activities and its migration v44, `training.activity_roster`; no Metrics Core table, route or module); J3b.11 records PR-1b as built (the icon route and migration v45, not merged) — before it `5a4c480` (merge of PR #273, phase 7b; the base of the docs pull request that records it) — `aaf150a..5a4c480` is PR #267 (the Drive → R2 media import: three `media.*` migrations and the media modules; no Metrics Core table, route or module), PR #272 (documents), PR #274 (the R2 player, frontend), PR #271 (the plan) and PR #273, which J8 below records as built, merged and deployed, with v43 directly confirmed by the owner's read-only post-check — before it `aaf150a` (merge of PR #269, phase 7a; the base of the phase 7b pull request) — `69d824f..aaf150a` is PR #268 (documents: the acceptance of J8, C104) and PR #269 (the access helpers in their own module, no behaviour change, K); J8 "As built" records the phase 7b pull request, verified against `aaf150a` — before it `69d824f` (merge of PR #266, the J8 proposal) — `00b3958..69d824f` changed only documents (PR #264, facts; PR #266, J8 and its pointer); C104 records the owner's acceptance of J8, verified against `311d9e4` for the code and migrations, which `69d824f` did not change — before it `00b3958` (merge of PR #263, Data configuration PR-2) — `0eb7e10..00b3958` is PR #259 (phase 5b, migration v42, as J7 "As built" records it), PR #258 (the plan), PR #262 (the Exercise Library on phones: no Metrics Core table, route or module), PR #261 (the Source fields language pass) and PR #263; section H records the last two, frontend only, and J7 the merge and deploy of v42 — before it `0eb7e10` (merge of PR #257; the base of the phase 5b pull request) — `0e38ae9..0eb7e10` changed only documents (`CURRENT_STATE.md`, the visual proposal's status line and this document's status line) — before it `0e38ae9` (merge of PR #256, PR-1) — its tree is PR-1's head `d0afe79`; J4, J7 ("As built") and section H record phase 5b as built (migration v42, F3's zone operator, the meaning form) — before it `82fbb3c` (merge of PR #255, the acceptance of J7; the base of PR-1) — `f4abd7c..82fbb3c` changed only documents (`CURRENT_STATE.md`, the plan, this document's status line, C103 and J7, and `docs/ai/phase5-zone-model-contract.md`); no code, migration or API contract — before it `f4abd7c` (merge of PR #254, the Data configuration visual proposal) — `0b947ab..f4abd7c` is PR #245 (backend dependency versions), PR #220 (the dashboards' display model and charts) and PR #254 (documents): no Metrics Core table, route or module changed; J3 below records PR-1's optional icon of a new variable (V4) and the `icon` of a read, the J3b.8 reduced view that `icon` too, and section H the start screen of layout C — before it `0b947ab` (merge of PR #252; the base of the pull request that records the acceptance of J7) — `cf387f2..0b947ab` changed only documents; J7 and C103 record the accepted contract, verified against `cf387f2` for the code and migrations, which `0b947ab` did not change — before it `cf387f2` (merge of PR #251, phase 6; the base of the docs pull request that records 12c, phase 6 and C102) — `9361fff..cf387f2` is PR #248 (documents), PR #249 (12c), PR #250 (the phase 5 options document) and PR #251 (phase 6); it changed the frontend and the documents only, no backend, migration or API contract; section H, J4 and J6 record the two frontends as built, and C102 the zone decision — before it `9361fff` (merge of PR #247, 12b; the base of the docs pull request that records it) — `a07fdd1..9361fff` is PR #247, which J6 below records as built — before it `a07fdd1` (merge of PR #244, the phase 12 contract; the base of the 12b pull request) — `d96936c..a07fdd1` changed only documents; J6 below records the 12b pull request as built (migration v41, `canonicalClassificationService.js`, the C6 changes of `canonicalVariableAdminService.js`, the routes and the older catalog's O7 refusal) — before it `d96936c` (merge of PR #242, the phase 4 docs; the base of the phase 12 contract pull request) — `290b6cf..d96936c` changed only documents (the plan, `CURRENT_STATE.md`, this document and the v39 contract); C101 and J6 (`docs/ai/phase12-domains-categories-contract.md`) record the accepted phase 12 contract, verified against `290b6cf` for the code and migrations, which `d96936c` did not change — before it `290b6cf` (merge of PR #241, phase 4: v39, v40 and the routes L1-L5; the base of the docs pull request that records it) — `0c7104c..290b6cf` is PR #241, which J5 below records as built — before it `0c7104c` (merge of PR #240, the v39 / v40 contract J5; the base of the phase 4 pull request, which implements it) — `b358dae..0c7104c` changed only the plan, `CURRENT_STATE.md`, this document (C100, the J5 pointer) and the new contract document; J5 below records the phase 4 pull request as built — before it `b358dae` (merge of PR #238, the plan's working mode and phases 11 and 12; the base of the v39 / v40 contract pull request, PR #240) — `fdc2c2e..b358dae` changed only the plan, `CURRENT_STATE.md` and this document's status line and J3b.10 heading; C100 and J5 (`docs/ai/v39-revision-lifecycle-contract.md`) record the accepted contract, verified against `fdc2c2e` for the code and migrations, which `b358dae` did not change — before it `fdc2c2e` (merge of PR #237, phase 2c) — `a1bb932..fdc2c2e` is that pull request, as section H and J3b.10 record it; only the status line and the J3b.10 heading were updated — before it `a1bb932` (merge of PR #229, Q10 part A; the base of the phase 2c pull request) — `1900ed6..a1bb932` is that pull request, as J3b.9 records it; section H and J3b.10 describe the phase 2c pull request as built (frontend only; no backend, migration or API contract changed) — before it `1900ed6` (merge of PR #228; the base of the Q10 part A pull request, PR #229) — `e556d08..1900ed6` changed only this document, the plan and `CURRENT_STATE.md`; J3b.9 describes PR #229 as built — before it `e556d08` (merge of PR #227, the R2 implementation) — `e8e2b0a..e556d08` is that pull request, as J3b.8 records it; only the status line, the J3b headings, J3b.8's mutation note and its Data API limit were updated — before it `e8e2b0a` (merge of PR #224, the R2 contract; the base of the R2 implementation pull request) — `e489eeb..e8e2b0a` changed only the plan and this document; sections J3b and J3b.8 describe the R2 pull request as built — before it `e489eeb` (merge of PR #223, the phase 3 docs sync) — re-verified for the facts R2 builds on (J3b.1, C99); `6c7dfa4..e489eeb` changed only this document and `CURRENT_STATE.md` — before it `6c7dfa4` (merge of PR #218, M3a) — `deb2aa1..6c7dfa4` changed the older catalog's write guard (C98, PR #219, already verified against `deb2aa1` below), the plan documents (PR #221) and the M3a frontend (PR #218, section H); no migration, mapping, binding, importer or snapshot contract changed; re-verified for the status line, section H and the K note on the two `23514` guard refusals — before it `deb2aa1` (merge of PR #217; the base of the canonical-guard pull request, C98) — re-verified for the Metrics Core catalog only (`trainingLoadMetricsCatalog.js`, `trainingLoadMetricsAccess.js`, `routes/trainingLoadMetrics.js`, A6, C82, C98); the other sections were not re-derived — before it `60aadb9` (merge of PR #163, M3-0; the base of the M2b pull request) — its tree is the integrated M3-0 branch's own (`a9a6d5e`), so nothing documented changed — before it `9e4dfb5` (merge of PR #162, the GPEXE check timing line, integrated into the M3-0 pull request) — `ed13f8a..9e4dfb5` changed `gpexeImportService.js`, `gpexeRestV1Adapter.js` and `sourceImportCredentialResolver.js` for the timing line only: no mapping, metric, binding or snapshot contract changed, and the three line references into `gpexeImportService.js` moved and were updated — before it `ed13f8a` (merge of PR #161, v35; the base of the M3-0 pull request) — `1164041..ed13f8a` changed only the v35 files (its migration, rollback and runbooks, the M2 service's actor setting and COMMIT rule, the tests, these documents), so sections A and B stand — before it `1164041` (merge of PR #160, the first M2 PR; the base of the v35 pull request) — before it `15efd7a` (merge of PR #159, M1; the base of the first M2 pull request, whose head commit is named in its description) — `e6bc885..15efd7a` changed only the M1 files (v34, its rollback, the undo script, the GPEXE test migrations, the M1 suite, these documents and rules), so sections A and B stand; sections C, D and J describe the merged M1 schema, and C59–C73 and J1 the first M2 pull request |
| Status | **Accepted architecture; M1 (the schema, migration v34) merged and deployed (PR #159, `15efd7a`; v34 directly confirmed on the production database by the owner's read-only post-check); the first M2 PR (read API, T3 create, T4 draft, submit) merged and deployed (PR #160, `1164041`, no migration); v35, the database actor guards (C74–C79, J2), merged and deployed (PR #161, `ed13f8a`; confirmed on production by the owner's read-only post-check); M3-0, the canonical-variable admin API and its request record v36 (C80–C88, J3), merged and deployed (PR #163, `60aadb9`; v36 directly confirmed on production by the owner's read-only post-check); M2b, the source-field evidence confirmation and its database guards v37 (C89–C97, J4), merged (PR #164, `66c50d6`; v37 on production: the owner's post-check passed by his statement (C100), no block values recorded), no production field confirmed; the older catalog's guard on the canonical variables (C98, no migration) merged and deployed (PR #219, `7a9e59d`); M3a, the Variables view of the M3 frontend (section H, C80) over the M3-0 API, merged and deployed (PR #218, `6c7dfa4`, no migration); R2, renaming, archiving and restoring a canonical variable with a team coach for club variables (C99, J3b), accepted by the owner on 2026-10-27 (PR #224, `e8e2b0a`), merged and deployed (PR #227, `e556d08`; v38 confirmed on the production database by the owner's read-only post-check) (J3b.8); Q10 part A (the invisible characters in the services and the frontend, J3b.9) merged and deployed (PR #229, `a1bb932`, no migration); phase 2c, R2 in the Variables view (section H, J3b.10), merged and deployed (PR #237, `fdc2c2e`, frontend only, no migration); the revision lifecycle (C91) and Q10 part B, migrations v39 and v40: the contract (J5) accepted on 2026-10-27 as the *Rukovodilac* reads the owner's words (C100), confirmed by the owner's own merge of PR #240 (`0c7104c`); merged and deployed with PR #241 (`290b6cf`, 2026-10-28; J5 below), v39 and v40 confirmed on production by the owner's read-only post-checks (the owner's statement); domains and categories of canonical variables (phase 12): the contract J6 accepted on 2026-10-28 as the *Rukovodilac* reads the owner's words (C101); 12b, the backend and migration v41, merged and deployed (PR #247, `9361fff`; v41 confirmed on production by the owner's read-only post-check, by the owner's statement) (J6); 12c, the frontend, merged and deployed (PR #249, `3532bc5`, deployed with `ae29b08`; no migration) (J6); the zone model decided on 2026-10-28 as the *Rukovodilac* reads the owner's words (C102: option A); its ★★ contract J7 accepted on 2026-10-28 (C103); phase 5b, migration v42, merged and deployed (PR #259, `ed86ca8`, deployed with `d9a02ad8`; v42 directly confirmed on the production database by the owner's read-only post-check; J7, "As built"), so on production C89's refusal is lifted; phase 6, the Source fields view (section H, J4), merged (PR #251, `cf387f2`; no migration) and deployed; PR-1 of the Data configuration visual polish (`docs/ai/data-configuration-visual-proposal.md`: the icon library, Settings → Icons, the shared picker, an icon at create (J3), the start screen of layout C and the visual pass; no migration) merged (PR #256, `0e38ae9`) and deployed (with `d9a02ad8`); phase 7b's contract J8 (activating, disabling and
replacing a mapping version; migration v43) accepted on 2026-10-29 (C104); phase 7a, the access helpers in their own module, merged (PR #269, `aaf150a`; no migration); phase 7b, the routes A1 / A2, the pinned step and migration v43, merged and deployed (PR #273, `5a4c480`; v43 directly confirmed on the production database by the owner's read-only post-check) (J8, "As built"); PR-1b, changing a variable's icon (the route and migration v45), merged and deployed (PR #282, `46e0303`; v45 directly confirmed on the production database by the owner's read-only post-check) (J3b.11, "As built"); PR-1c, the icons of domains and categories (the route, the create's icon and migration v46), merged and deployed (PR #287, `70e9e2b`; v46 directly confirmed on the production database by the owner's read-only post-check) (J6.1, "As built"); phase 7c, maintaining the unit conversions (the routes and migration v47), merged and deployed (PR #293, `69af453`; v47 directly confirmed on the production database by the owner's read-only post-check) (J9, "As built"); phase 7d, the T5 activations and migration v48, merged and deployed (PR #295, `e915a5b`; v48 directly confirmed on the production database by the owner's read-only post-check) (J10, "As built"); the contracts of phases 7e, 7f and 7g (J11–J13) and the owner's decisions OD1–OD7 (C107–C109) merged (PR #297, `39b4b52`); phase 7f-B, the extractor registry (no migration), merged and deployed (PR #301, `59c2192`, deployed with `be0fe1b`; J12, "As built"); phase 7e-B, the aggregate preview of a mapping version (no migration), merged and deployed (PR #303, `e6ca433`; J11, "As built"); phase 7g-B, ending a held source instance (two routes and migration v50), merged and deployed (PR #305, `5a2b39d`; v50 directly confirmed on the production database by the *Rukovodilac*'s read-only post-check) (J13, "As built"); the rest of the M3 frontend
and M5–M6 not started; M4 merged as PR #326 (`b6c2254`) and deployed on 2026-11-02 (J17 section 16); the contracts of phases 7h and 7i (J14, J15) accepted by the owner on 2026-11-02 (C126–C140; PR #333 `f0578a7` and PR #334 `93f3661`); 7h-V merged and deployed (PR #337, `d3dcb64`; J14 section 16); 7h-B, migration v52, merged and deployed (PR #339, `0334ddb`; v52 directly confirmed on the production database by the *Rukovodilac*'s read-only post-check; J14 section 17); 7i not yet built** |
| Owner acceptance | 2026-10-11, in three rounds (direction B; the corrected contract; the final consolidation), all recorded in section C; 2026-10-12, the owner's external review of PR #156 decided the eight review-raised points (C32–C39; review history in K2) |

**Team GPS assignment (base #987).** Migration `202701151302` keeps the existing
per-source keys and adds a unique active GPS binding per OptiMove team across
accounts and providers. Existing assignments must be ended explicitly. An
approved GPEXE team pair or successful sign-in alone does not assign a system.
The status route can return `gpsBlock` (`other_gps` or `ended`). After another GPS
assignment or a disconnection the credential resolver cannot fall back to the
legacy GPEXE credential. An active matching binding can be used again. This
preserves prior import provenance and leaves the mapping and writer unchanged.

`backend/src/teamGps.js` classifies `gpexe`, `catapult` and `statsports` as GPS.
Only GPEXE has an importer here. Before enabling another GPS, extend the index
predicate in a new migration and update `TEAM_GPS_SYSTEMS` together. A separate
measurement source outside that category keeps its own per-source rules and
does not reserve a GPS slot. Metrics Core remains the canonical registry.

**Which changes require a targeted re-verification of this document** (not a repeat of the whole
discovery): any change to `migrations_v2/` files v10–v13 (`2026090414*`–`2026090417*`), the
training_activity v3 / v4 files (`202609071200`, `202609071300`), the dashboard files v15–v18
(`2026091009*`–`2026091012*`), v20 (`202609171800`), v22–v24 (GPEXE import), v27–v34 (source
connections, identities, check finalization, the M1 mapping schema `202610121000`); any change to
`docs/runbooks/source-metric-mapping-v34-rollback.sql` or `backend/scripts/gpexe-undo-imported-session.mjs`;
any change to `backend/src/gpexeImportMapper.js`,
`gpexeImportWriter.js`, `gpexeImportPreview.js`, `gpexeImportService.js`, `gpexeImportMapping.js`,
`gpexeImportAudience.js`, `sourceMetricExtractors.js`, `gpexeRestV1Adapter.js`,
`trainingLoadMetricsCatalog.js`, `trainingLoadMetricsMeasurements.js`, `trainingLoadMetricsAccess.js`,
`trainingLoadDashboardQuery.js`, `trainingLoadDashboardWidgets.js`, `sourceHosts.js`,
`sourceImportCredentialResolver.js`, `routes/trainingLoadMetrics.js`, `routes/gpexeImport.js`; any
change to `frontend/gpexe-import-view.js`, `training-load-calendar-view.js`,
`training-load-calendar-data.js`, `training-load-analysis-data.js`, `training-load-analysis-view.js`,
`activity-roster-view.js`, `navigation.js`; and the tests named in this document.

**Warning.** If this document and the checked-out code or migrations disagree, the code and the
migrations are the source of truth (`CLAUDE.md`, "Hijerarhija izvora istine"). A pull request that
changes any contract described here updates this document and its `Last verified against commit`
line in the same change (`.claude/rules/metrics-core-mapping.md`).

**Privacy and scope of this document.** It carries no athlete name, GPEXE athlete id, date of
birth or value, no raw source answer and no credential. The only source identifiers named are Team ID
980, a team binding fact already recorded in `docs/ai/CURRENT_STATE.md`, and the threshold-set id
in the tracked fixture path cited in section B (a team configuration id, not a person).

**How it was produced.** Three read-only inventories (schema; the GPEXE flow; frontend, docs and
tests) cross-checked against first-hand reads of the migrations and modules cited below, in a
separate worktree at `af11338`, with no database, GPEXE or production access. No file was
changed by the discovery itself.

---

## A. Proven existing state

### A1. Metrics Core is the only canonical registry

The one metric-definition system in use is Metrics Core in schema `training_load`, migrations
v10–v13 plus `training_activity_v3`. It already supports creating "my OptiMove variable" through
the API, classification, immutable semantic versions, values with the unit at capture, and
provenance per source. Dashboards already reference it. No parallel registry exists, and none is
needed.

| Table | Created in | Contract (as checked out) |
|---|---|---|
| `training_load.metric_definitions` | `migrations_v2/202609041400_training_load_v10_metrics_catalog.sql:102` | Stable identity plus cosmetic fields: `key`, `label`, `short_label`, `description`, `icon_url`; `owner_scope` in `system|club|team|user` with exactly one owner; `state` in `active|archived`; `current_version_id` with a composite FK to its own version (:168-171). The key is unique **per owner**, not globally (`unique nulls not distinct`, :127). No seed row anywhere in `migrations_v2/`. |
| `training_load.metric_definition_versions` | v10:139 | Append-only (`metric_definition_versions_immutable` → `forbid_update_delete`, :173-181). Semantics: `unit text` (free text, no catalog), `value_type` in `numeric|boolean|text`, `min_value`, `max_value`, `condition_description jsonb` (:147-155, a structured threshold / condition description, "descriptive, not mechanically enforced"), `daily_aggregation_method` in `sum|avg|max|last|none`, `superseded_reason`. `unique (metric_definition_id, version_number)` and `unique (id, metric_definition_id)` (:160, :163). |
| `training_load.metric_definition_scope_capabilities` | `migrations_v2/202609071200_training_activity_v3_metrics_core_extensions.sql:22` | Which level a definition may receive: `session|component|day`. The trigger `check_metric_value_scope_capability` refuses a value at an undeclared level and requires a confirmed segment link for `component` (:252-316); a level with history cannot be removed (:62-83). |
| `training_load.metric_domains`, `metric_categories` | v10:57, v10:78 | `name`, owner columns, `is_active`. No key, description, hierarchy or source tag. |
| `training_load.metric_structure_links` | v10:196 | A classification link with its own ownership: any non-empty combination of domain, category and definition; `temporal_smoothing_enabled`; one definition may sit under several links. Classification only, no mapping semantics. |
| `training_load.metric_definition_hidden` | v10:183 | Per-user hiding. Not relevant to mapping. |

**Value validation.** `training_load.validate_metric_value()`
(`migrations_v2/202609041700_training_load_v13_metrics_measurements.sql:297-327`) enforces the
version's `value_type` and bounds on every `metric_values` insert. A new semantic version never
reinterprets an already captured value (`backend/tests/training-load-metrics.test.mjs:701-731`);
`unit` and `value_type` are version fields a cosmetic PATCH cannot change (:1465-1482).

### A2. Provenance that already exists

| Table | Created in | Contract |
|---|---|---|
| `training_load.metric_source_connections` | `migrations_v2/202609041500_training_load_v11_metrics_provenance.sql:30` | `source_system text` is deliberately free text, "never a fixed enum of known providers" (v11:10-11); owner columns; `state` in `active|inactive`. Ownership is immutable once any event or identity uses the row (`protect_connection_ownership_once_used`, v11:52-74). v20 adds one active `gpexe` row per team (`metric_source_connections_one_active_gpexe_per_team_idx`, `migrations_v2/202609171800_training_load_v20_gpexe_source_bindings.sql:142-144`). The only runtime writer is `backend/src/gpexeImportWriter.js` `ensureSourceConnection` (:137-157), which inserts `('gpexe','team',<team>)`. |
| `training_load.metric_source_identities` | v11:122 | The stable dedup slot `(source_connection_id, source_external_id)` with `current_occasion_id` (composite FK completed in v13:58-60). GPEXE formats: `team_session:<id>` (`gpexeImportMapper.js:402`) and `athlete_session:<id>:full` / `:drill:<n>` (`:363`). |
| `training_load.metric_import_batches` | v11:76 | `filename`, uploader, owner. Written by the writer; read by no route. |
| `training_load.metric_event_source_bindings` | v20:109-138 | One binding per event: the GPEXE threshold set in force for the session — `reference_set_external_id`, `reference_valid_from`, `reference_valid_to`, `reference_payload jsonb`, `reference_hash`, `reference_hash_version`; `unique (source_connection_id, source_external_id)`; immutable and undeletable (:182-204). v20:92-103 states the distinction this document keeps: the static bound of a metric belongs to `condition_description`, the team's threshold set in force for a session belongs to this snapshot. |
| `training_load.import_deletion_log` | `migrations_v2/202609181000_training_load_v21_import_deletion_log.sql:32` | Written only by `backend/scripts/gpexe-undo-imported-session.mjs` (disposable databases only). |

**The v11 connection and the v27 credential connection are not linked today.** A search for
`metric_source_connections` across `migrations_v2/` v27–v33, `backend/src/sourceConnectionService.js`
and `backend/src/sourceImportCredentialResolver.js` returns no match. The approval path passes no
binding fact into the writer: `source_binding_id` appears in `backend/src/gpexeImportService.js`
only in the check-row INSERT (:894). The check row carries `source_connection_id`,
`source_binding_id`, `source_team_id` and `source_host_key`
(`migrations_v2/202610041200_training_load_v31_gpexe_import_checks_source_path.sql:65-89`), and a
candidate carries `first_seen_check_id` / `last_seen_check_id`
(`migrations_v2/202609191000_training_load_v22_gpexe_in_app_import.sql:267-268`), so the binding facts
of an approval are reachable without a new input.

### A3. Events, participants, segments, occasions, values

| Table | Created in | Contract |
|---|---|---|
| `training_load.metric_events` | `migrations_v2/202609041600_training_load_v12_metrics_events.sql:31` | `scope_level` in `session|day`; `source_connection_id` / `source_external_id` as descriptive provenance; `event_timezone_snapshot` (v3, write-once). The writer sets `source_external_id = team_session:<id>` (`gpexeImportWriter.js:226-257`); the v20 trigger `enforce_gpexe_event_uniqueness` refuses a second event for the same gpexe connection and external id and freezes a bound event's identity (v20:39-90). |
| `training_load.metric_event_participants` | v12:135 | `unique (event_id, athlete_id)`; `logical_session_id` without FK. |
| `training_load.metric_event_segments` | v12:182 | `label`, `segment_order`. GPEXE drills are `Drill n` (`gpexeImportMapper.js:389-394`). No external drill id, no segment type. |
| `training_load.metric_measurement_occasions` | v13:24 | `entry_method` in `manual|api_import|csv_import` (`csv_import` written by nothing), `content_hash`, `source_identity_id`, `source_reported_at`, `import_batch_id`, `import_conflict_status` in `needs_review|stale_resend_ignored|no_reliable_identifier`, the `supersedes` / `superseded_by` chain. |
| `training_load.metric_values` | v13:274 | Append-only (`metric_values_immutable`, v13:332-334). `metric_definition_id` + `metric_definition_version_id` with a composite FK (:290-292); `value_numeric|boolean|text`; `unit_at_capture text`; `is_derived`, `computed_by_ref`; v3 adds `aggregation_role` in `standalone|source_rollup|derived_rollup` and `coverage` in `complete|partial|unknown|not_applicable`. `unique (occasion_id, metric_definition_id)` (:286). Nobody writes `is_derived = true`, `computed_by_ref` or `derived_rollup`. No column for the source field, the raw source value or the source unit. |
| `training_load.metric_write_requests` | v13:342 | Idempotency of the manual routes only. |

**Canonical activity results.** `training.canonical_activity_results()`
(`migrations_v2/202609071300_training_activity_v4_canonical_functions.sql:730-818`, ADR-001)
assembles the `metric_value` fact with explicit fields (`metricDefinitionId`,
`metricDefinitionVersionId`, `unitAtCapture`, `aggregationRole`, `coverage`, …) for effective
occasions only (:786-790). Readers: `backend/src/trainingActivityResults.js:49`,
`backend/src/activityRoster.js:252`, `backend/src/trainingLoadDashboardQuery.js:108`.

### A4. Dashboards

- `training_load.dashboard_widget_series`
  (`migrations_v2/202609101000_training_load_v16_dashboard_widgets_series_selection.sql:311`):
  `metric_definition_id` XOR `built_in_series_key` XOR `template_metric_key_hints`; `source_policy`
  in `all_with_conflicts|source_connection|manual|api_import|csv_import|derived|not_applicable` with
  `source_connection_id`; `aggregation_role_policy`; `coverage_policy`. The unit per axis is compared
  as a string (:566-620), never converted.
- `backend/src/trainingLoadDashboardQuery.js` `resolveFactsToRows` (:337-394) filters by role,
  coverage and source policy, groups by unit and reports `unitConflict` and a per-target `conflict`
  when more than one fact survives on the same athlete, grain and unit. It never sums or converts.
- `backend/src/trainingLoadDashboardWidgets.js` `resolveTemplateSeriesBatchForWorkspace` (:89-167)
  resolves a key plus optional unit, value type and scope level against the visible definitions of a
  workspace and answers `resolved|unresolved|ambiguous`, never picking a winner. It is the closest
  existing analog of "a canonical key resolved to one definition".
- `training_load.dashboard_builtin_series`
  (`migrations_v2/202609100900_training_load_v15_dashboard_catalog_and_dashboards.sql:118`, seed
  `migrations_v2/202609101200_training_load_v18_dashboard_catalog_seed.sql:17-25`): `rpe`, `srpe`,
  `duration_minutes`, `session_count`, `last_session_date`. A separate, deliberate mini catalog
  without a link to `metric_definitions` (ADR-004). **Out of this project.**

### A5. Separate systems that are not metric definitions

- `training_load.session_feedback` (`migrations_v2/202608310900_training_load_v1_session_feedback.sql:63`):
  `rpe`, `duration_minutes`, `srpe` as a generated column (ADR-004).
- `tests.test_parameters` (`migrations_v2/202608220900_tests_v42_schema.sql:205`) and its derived
  parameters, presentation and criteria tables: a richer parameter system (`integer`, `ordinal`,
  `decimal_places`, formulas with `definition_version`) written only by seed migrations and not
  linked to Metrics Core.
- `tests.legacy_import_map` (:2066): the only source→target map in the repository, row-level UUID
  provenance without field, unit or conversion.

### A6. The existing API for creating and versioning OptiMove variables, and the missing UI

`backend/src/routes/trainingLoadMetrics.js` (mounted at `/api/training-load/metrics`): GET/POST
`/domains` (:182, :191) and `/domains/:id/archive` (:205); the same for `/categories` (:217, :226,
:240); GET `/definitions` (:256) and `/definitions/:id` (:272); POST `/definitions` (:283); PATCH
`/definitions/:id` (:297); POST `/definitions/:id/archive` (:309); PUT
`/definitions/:id/scope-capabilities` (:328); GET/POST `/definitions/:id/versions` (:340, :351);
POST/DELETE `/definitions/:id/hide` (:367, :377); GET/POST/DELETE `/structure-links` (:391, :403,
:418); POST `/events` (:486); `/occasions/:id`, `/occasions/:id/history`, `/occasions/:id/correct`,
`/occasions/imported-correction` (:554); GET `/results` (:575). Service:
`backend/src/trainingLoadMetricsCatalog.js` (`createDefinition` :231-284 writes version 1 with unit,
value type, bounds, `conditionDescription`, `dailyAggregationMethod` and the scope capabilities;
`createDefinitionVersion` :452; `updateDefinitionCosmetic` :383-403; `archiveDefinition` :416-439).
Ownership of catalog objects is a client-requested scope checked by `resolveCatalogOwnerScope` in
`backend/src/trainingLoadMetricsAccess.js:78-108` (`system` only for a platform admin, `club` /
`team` by the manage right, `user` by default).
**Since C98** (owner, 2026-10-26; the canonical-guard pull request, no migration): for a `system` or
`club` definition - a canonical variable - this API's create (`POST /definitions` with that
`ownerScope`), cosmetic edit, level change, archive and new version answer a caller authorized for
the row (for a create: for the scope) `409 {"error":"System and club variables can only be changed in
Training Load > Data configuration.","code":"canonical_variable_read_only"}` and write nothing; the
check sits in the service, always after the existing right check (`definitionWriteRefusal`,
`isCanonicalOwnerScope`, `CANONICAL_VARIABLE_READ_ONLY`). The three writers that lock the row
`FOR UPDATE` (levels, archive, new version) decide on an unlocked read first
(`definitionWritePreCheck`), so a caller refused on the committed row never takes or waits for the row
lock; a caller that read allows is decided again on the row read under the lock, and may be refused
there if the row changed meanwhile. The two writers that take a body (levels, new version) judge it
only after that: the order is the right (`404`), then the canonical variable (`409`), then the body
(`400`), then the lock and the second decision, then the write - so a missing, hidden or foreign id
never answers `400`, and a canonical variable answers `409` whatever the body. A definition that is
missing, not visible or not the caller's to manage answers the byte-identical
`404 {"error":"Metric definition not found."}` - the body the routes already send for a malformed id
(ADR-006, never `403`); the archive of a domain or category and the delete of a structure link answer
`404 {"error":"Not found."}` the same way. `team` and `user` definitions, the reads, the per-user hide,
and creating domains, categories and structure links are unchanged. Tests:
`backend/tests/metrics-core-canonical-guard.test.mjs`.

**What that existing API does today, as checked out — not the M2 contract of section G:** the gate
is the manage right alone, with no active-workspace check; a create for a foreign club or team answers
`403` with a sentence ("That club is outside your access.", :98; "That team is outside your access.",
:104), while a write on an existing row the caller may not manage answers the ADR-006 `404` since
C98; `requireMetricsScope` (`routes/trainingLoadMetrics.js:128-135`)
admits every coach-capable workspace, so a coach may create `team`- and `user`-owned definitions;
`respondToWriteError` (:110-113) forwards a `P0001` trigger message as `400 {error: <message>}` and
maps `23505` to `409` — a deliberate choice recorded in `.claude/rules/backend-security.md`. Whether
M3 hardens the rest of this API (stable codes) or keeps it is an open item of section K (the identical
404 for an existing row and the canonical variables are decided by C98); the M2
routes of the new tables follow the stable-code / identical-404 contract from the start (section D).

**No frontend writes through the older Metrics Core API.** The frontend calls only its four GET routes
(`frontend/training-load-analysis-data.js:1532-1540`, `frontend/training-load-calendar-data.js:347-362`)
for the Activities "Choose metrics" picker and the dashboard metric pickers. Since M3a (section H), the
Training Load tab **Data configuration → Variables** (`frontend/metric-variables-*.js`) writes canonical
variables through the M3-0 admin API only: `POST /api/training-load/sources/metrics/variables` and
`POST …/variables/:variableId/versions` (J3). Settings has no metrics
section (`frontend/navigation.js:133-151`). Labels and units reach the Activities drawer from the
catalog (`frontend/training-load-calendar-view.js:529`, `:657`) and the cell unit from
`unit_at_capture` (:453-466).

### A7. The current GPEXE candidate / preview / approve / import flow

1. A check (`backend/src/gpexeImportService.js` `startCheck` :790) reads GPEXE through the bound
   connection (`backend/src/sourceImportCredentialResolver.js`), stages observations per check (v33)
   and publishes candidates with `raw_bundle`, `bundle_hash`, `preview`, `preview_hash`
   (`migrations_v2/202609191000_training_load_v22_gpexe_in_app_import.sql:250-265`).
2. The preview is a rolled-back run of the real writer under the team lock
   (`backend/src/gpexeImportPreview.js:151-154`); its value entries carry
   `{metricKey, label, unit, previous, value, change}` (:126-141).
3. Approve (`routes/gpexeImport.js:167`, batch :202) runs `approveCandidate` (:2091) →
   `previewLocked` (:2164) → `importGpexePlanLocked` in one transaction; while
   `GPEXE_IMPORT_APPLY_ENABLED` is not `"true"` (`applyEnabled`, :40-42) it refuses with
   `409 import_switch_off` before taking a database connection (:2098).
4. The writer (`backend/src/gpexeImportWriter.js`) creates the v11 connection, the event, segments,
   participants, the v20 threshold binding, occasions (`entry_method = 'api_import'`) and
   `metric_values` with `unit_at_capture = spec.unit`, `is_derived = false`; a whole session is
   `source_rollup / complete`, a drill `standalone / not_applicable` (:120-122); then
   `training.materialize_activity_group_from_metric_event` (:622).

### A8. The hard-coded mapping and the team-owned `gpexe_*` definitions

- `GPEXE_METRIC_SPECS` (`backend/src/gpexeImportMapper.js:125-178`) is the whole field→metric
  contract: eleven specs with `key`, `label`, `unit`, `dailyAggregationMethod`, `definition`
  (`confirmed` / `unconfirmed`), a `sourceContext` (`field`, `sourceUnit`, `conversion`, zone and
  threshold context) and an `extract` function. `GPEXE_DERIVED_NOT_IMPORTED` (:180-186) lists the
  derived values that are deliberately not imported.
- The writer's `ensureMetricDefinitions` (:168-224) **creates a team-owned definition per key** —
  `key = metric.key` (`gpexe_*`), `label` = the GPEXE name (`TIME`, `TotDist`, `SPEEDmax`, …),
  `short_label = label`, `description = "Imported from GPEXE: <field>"`, `owner_scope = 'team'`
  (:204-208) — with version 1 carrying `unit`, `value_type = 'numeric'` and the source mapping only
  as JSON in `condition_description` (`conditionDescriptionFor`, :160-162: `{ source, definition,
  sourceContext }`), scope capabilities `session` + `component`. A later import reuses the
  definition only when label, unit, value type, daily aggregation and that JSON are byte-equal,
  otherwise `metric_definition_mismatch` (:194-200).
- The GPEXE name is therefore already the canonical label: the Activities drawer and the dashboards
  read the catalog label and would show `TotDist (m)` after an import; only the Imports screen hides
  it behind the hard-coded `METRIC_TEXT` (`frontend/gpexe-import-view.js:130-142`). The same keys
  are duplicated in `SOURCE_ATHLETE_VALUE_KEYS` (`gpexeImportService.js:1473`), `LINK_CONTEXT_KEYS`
  (`frontend/gpexe-import-view.js:1527`) and `MAP_VALUE_LABELS` (:1027, which hard-codes the units
  although `GET …/source-athletes` returns `units`, `routes/gpexeImport.js:229`).
- The mapping is implicit, hard-coded, without status, version or audit, keyed and labelled by the
  GPEXE name, multiplied per team, and not generalizable to another source without new code.

### A9. Production state (as recorded in `docs/ai/CURRENT_STATE.md`)

No GPEXE metric fact has ever been imported into the deployed or the local OPTIMOVE database, and
no `gpexe_*` definition exists there — inferred from two recorded facts, not from a query of either
database: every real check ended before an approval, and `GPEXE_IMPORT_APPLY_ENABLED` is off in
every environment. The `gpexe_*` keys live only in the `preview` JSON of the stored candidates
(three rows on the owner's Imports screen on 2026-10-11; the deployed database was not queried). A
change of those keys will show every stored candidate as *changed* once, through `preview_hash`.

---

## B. The current GPEXE map

Scope: S = whole session, D = drill. "e03 pilot" = real e03 answers of 2026-09-17 kept as
`backend/tests/_gpexe-fixtures.mjs`. On `server3` / `rest_v1` the *shape* of the listed fields is
observed (owner-run probe of 2026-10-01 and the checks of 2026-10-06 to 2026-10-11,
`docs/ai/gpexe-rest-v1-compatibility.md` sections 1–4); **the units are not verified there**
(`docs/ai/gpexe-rest-v1-compatibility.md:95`, `:227`; gate (2) under "Separate tasks" in
`docs/ai/CURRENT_STATE.md`).

| Source field | Current key (label) | Conversion → unit | Scope | Proven on e03 | Proven on server3 | Not proven | Stored today | Safe for a future mapping |
|---|---|---|---|---|---|---|---|---|
| `athlete_session.total_time` | `gpexe_time_min` (TIME) | ÷ 60 → min | S, D | field, unit s, meaning | field present, finite number | unit and meaning on server3 | yes | after the server3 unit is verified |
| `athlete_session.total_distance` | `gpexe_total_distance` (TotDist) | 1:1 → m | S, D | field, unit m, meaning | field present | unit on server3 | yes | after the server3 unit is verified |
| `athlete_session.max_v` | `gpexe_max_speed` (SPEEDmax) | × 3.6 → km/h | S, D | field, unit m/s, meaning | field present | unit on server3 | yes | after the server3 unit is verified |
| `more.complementary_data.power[].distance` (zone with exact `extremes`) | `gpexe_power_zone_25_60_distance`, `_60_75_`, `_75_plus_` | 1:1 → m | S, D | field, zone model, unit m, bound unit W/kg | `/more/` field present | unit and bound unit on server3; the bounds themselves are the team's configuration, not a GPEXE contract | yes | only through a mapping version that carries the bounds (section E) |
| `more.complementary_data.speed[].distance` (zone [7, ∞) m/s) | `gpexe_sprint_distance_7mps` | 1:1 → m | S, D | as above | as above | as above | yes | as above |
| `more.events.acceleration_events_count`, `deceleration_events_count` (threshold +2.5 m/s² for acceleration and −2.5 m/s² for deceleration, 0.3 s, checked against the answer; `gpexeImportMapper.js:145-153`) | `gpexe_acceleration_events`, `gpexe_deceleration_events` | 1:1 → n | S, D | field, meaning as GPEXE's own event count | `/more/` field present | threshold and duration are the team's configuration; units on server3 | yes | only through a mapping version that carries the threshold |
| `details.players[athlete].tot_burst_events`, `tot_brake_events` (`{unit:"number", value}`) | `gpexe_burst_events`, `gpexe_brake_events` | 1:1 → n | S, D | shape | shape on server3 (2026-10-06, 2026-10-09) | **the meaning**; `unit:"number"` is a shape, not a physical unit | yes, `definition: "unconfirmed"` | not until GPEXE confirms the meaning |

**Control fields, never stored as a value:** `teamSession.id`, `team`, `category_name` (since ST-2 no
category is refused and the mapper derives no session type from it: the plan carries it as `event.categoryName`, and
the session type is OptiMove's, decided by `resolveSessionType` in `gpexeSessionType.js` - the imported session's own
type, the approver's choice, or the team's suggestion for the category; `docs/ai/session-type-plan.md` section 15),
`start_timestamp`,
`updated_on` (→ `source_reported_at`), `drills_count`, `is_stats_valid`; `end_timestamp` is parsed
and never written; `athleteSession.id`, `athlete`, `track`, `teamsession`, `drill`,
`is_stats_valid`; `track.athlete`, `timezone`, `timestamp`, `utc_timestamp`; the threshold set
(`id`, `team`, `validity_start`, `validity_end`, `power_thresholds`, `speed_thresholds`, the
acceleration / deceleration threshold and duration) → the v20 snapshot; `zone.extremes`,
`is_ready`; `events.*_threshold_value`, `*_duration`.

**Dropped by the projection:** everything else — `BUNDLE_FIELDS` and `DETAILS_CONSUMED_FIELDS` in
`backend/src/gpexeRestV1Adapter.js` (:85-94, :431); of the 43 keys of the recorded threshold
answer (`backend/tests/fixtures/gpexe-team-thresholds-1473.json`, the real e03 answer with the
`user` field removed) the adapter keeps 10.

**Derived values are not imported** (owner decision 2026-09-17): m/min, Acc+Dec, Burst&brakes, HMLD
≥ 25 W/kg, EXPDist ≥ 60 W/kg wait for a derived-metrics feature with a formula and a formula version.

**Stated plainly.** The server3 units for time, distance and max speed are not confirmed. The
burst / brake shape is observed, its semantics are not confirmed. Zones and thresholds are not a
universal source semantics; they are the team's configuration, confirmed per session against the
fetched threshold set (`zoneDistance`, `gpexeImportMapper.js:64-74`; `eventCount`, :102-109) and
snapshotted per event (v20); they must stay bound to a concrete approved contract and to the event
snapshot.

**Multiple tracks today.** Rows of one athlete with more than one `track` are skipped with the
anomaly `multiple_tracks` (`gpexeImportMapper.js:312-316`), shown as GPS *needs manual review*
(`gpexeImportPreview.js:62`); an athlete imported earlier blocks the session as
`identities_missing_from_source` with the step `fix_in_gpexe_or_undo` (:341-348); the approval
records a `record_unusable` observation (`training.activity_source_observations`,
`migrations_v2/202609251000_training_load_v25_activity_roster_foundation.sql:643`). A row whose
track was not fetched fails the session (`track_missing`, :318). No selection, sum or merge exists.

---

## C. Architectural decisions of the owner (accepted 2026-10-11)

1. Metrics Core (`metric_definitions` + `metric_definition_versions` + scope capabilities +
   classification) is the only canonical registry. No parallel Variable Registry is built.
2. An OptiMove variable is created independently of any source. A source never creates a canonical
   definition automatically; the importer stops creating `gpexe_*` definitions (M4).
3. Canonical ownership in the mapping flow is `system` or `club`. `team` and `user` ownership stay
   available in Metrics Core but are not a mapping target.
4. Several different sources may fill the same canonical variable.
5. Two sources for the same fact are never merged and no winner is chosen automatically; the
   existing conflict mechanism stays fail-closed.
6. A mapping is explicit, versioned and audited.
7. Activation is bound to a team binding and to one exact, immutable mapping version.
8. A new mapping version inherits no activation; re-activation is explicit per binding, done in the
   same transaction as the replacement only for explicitly listed bindings.
9. A new canonical semantic version is refused while an active mapping version pins the old one.
10. Fact provenance is a separate append-only 1:1 table.
11. v11 and v27 are linked by a stable, write-once source-instance identity on the Metrics Core
    connection; Metrics Core never holds a credential.
12. Conversions are controlled linear numeric conversions only (`value × scale + offset`); boolean
    and text mappings stay outside M1 / M4. (M1 represents the factor as `scale`, `scale_divisor`
    and `offset` so that 1/60 and 1/3.6 are exact rational constants — a representation found in
    the code review of this document, not a new kind of conversion; accepted by the owner on
    2026-10-12, C34.)
13. Historical facts are never retroactively reinterpreted: a changed mapping, unit proof, threshold
    set or conversion row creates new versions and new facts, never a rewrite.
14. A `required` activation whose value is missing for any athlete the existing rules admit blocks
    the whole candidate. No partial import. Never a zero.
15. An `optional` value may be left out with a reason; it never becomes a zero.
16. A mismatch of unit, value shape or threshold contract blocks the whole candidate.
17. `nothing_to_import` is never Ready.
18. Multiple tracks stay fail-closed until a separate M5; no sum, max, weighting or merge.
19. Dashboards use the canonical `metric_definition_id`; the source filter and the conflict display
    stay available.
20. `dashboard_builtin_series` stays separate (ADR-004) and outside this project.
21. The source metric contract is versioned (model A, section D); a wrongly confirmed contract gets
    a new revision; the old one is retired, never changed.
22. `unit_conversions` is the database-checkable gate of every conversion and of the equivalence of
    zone and threshold bounds; the mapping version keeps its own copies of the factors.
23. The requirement (`required` / `optional`) lives on the activation, without a default.
24. A `team`-owned v27 connection may host an activation only when the binding and ownership guards
    prove the same team and club unambiguously; otherwise fail-closed.
25. `rounding_decimals` stays nullable and unused in the first pilot.
26. A canonical zone variable is its own definition with the bounds in `condition_description`.
27. The mapping identity (T3) may be created before the unit is proven; a mapping version (T4) only
    after.
28. The mapping preview over a saved candidate stays aggregate, without rows per athlete.
29. Generic `observed` source metric revisions are seeded without confirmed units and without any
    active mapping.
30. Club mapping proposals are part of the M1 model and the M3 UI; activation and ending of an
    activation are platform-admin only in the first scope. **Superseded for T5 by C106** (2026-10-30): the club's own
    admin may also start and end an activation on its club's bindings.
    **Superseded for a club mapping's status changes by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged
    and v52 deployed):** the club's active admin, in its club's workspace, also activates, replaces and disables its
    club's mapping versions (C108).
31. `source_host_key` stays beside `source_instance_key`.

Decided by the owner's external review of PR #156 (2026-10-12), after the internal reviews raised
them (review history in K2):

32. A parameter fingerprint on T4, with a checked copy on T5: one generic source field may feed
    several canonical zone variables, one per distinct proven parameter set; the fingerprint is
    computed server-side from the canonicalised parameter contract, stable and versioned, never a
    client string, free of athlete, session and team identity, and part of the relevant unique and
    FK contracts (section E, "Parameter fingerprint").
33. The active canonical target of a source metric with given parameters is unique **per owner**,
    not globally: the platform may hold a system mapping, each club its own mapping of the same
    field and parameters towards its own club variable, enforced by the database through a checked,
    non-null owner key on T4 (`'system'` or the club id, D6); none is activated automatically, and when a system and a club mapping
    coexist the platform admin chooses explicitly which one a binding uses. T5 still admits only
    one open activation per (field, parameters) and per (canonical, scope) on a binding.
    **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** the club's admin
    chooses too, for its club's versions (already de facto by C106).
34. The exact rational conversion `canonical = source × scale / scale_divisor + offset`:
    `scale_divisor > 0`, identity as `1, 1, 0`, no binary floating-point arithmetic in the import
    writer, every historical mapping version keeps its own factors, a retired `unit_conversions`
    row changes no history — still a linear numeric conversion, not a new kind of formula. Factors
    are normalized where possible: **the normal form of D5 is a mandatory contract of the
    system**, guaranteed in two layers. **The database** guarantees finite factors (no NaN, no
    infinity), the CHECK `scale = 1 or scale_divisor = 1`, and either (a) for different units,
    that the mapping version's factors equal the single active `unit_conversions` row of that unit
    pair, or (b) for string-equal units, the identity tuple `(1, 1, 0)` without a
    `unit_conversions` row. **The M2 API** guarantees the
    canonical choice of representation and refuses any other form of the same value (for example
    `(1, 0.25)` instead of `(4, 1)`). M1 by itself does not claim to tell apart numerically equal
    written forms such as `3.60` and `3.6`: PostgreSQL `numeric` treats them as the same value. A
    conversion the normal form cannot represent is refused (D5).
35. A team-owned connection never hosts a club mapping in M1 / M2; only contracts whose ownership
    and same team / club the database can prove are allowed; a later widening is a separate owner
    decision.
36. The source-instance unique stays partial (active instances only), the writer refuses
    `session_imported_under_another_instance` fail-closed, a held instance is ended only by an
    explicit platform-admin operation in M2, no history is moved to a new team automatically, and
    every historical fact keeps pointing to the old instance; ending an instance deletes no event,
    fact or provenance row.
37. ADR-007 is narrowed to the decisions the implemented system already proves (Metrics Core is the
    canonical registry; facts of several sources are never merged and a conflict stays visible; a
    historical fact is never reinterpreted by a change of the current definition). "A source never
    creates a canonical definition" and "a mapping is explicit, versioned and audited" stay
    accepted future design in this document, not an implemented ADR, until M1–M4 are merged.
38. `bound_operator` is part of the versioned source contract: NULL until the meaning is confirmed,
    confirmed together with the meaning evidence, a closed operator set, the canonical
    `condition_description.operator` semantically equal, a changed operator a new revision, an old
    fact bound to the old contract.
39. The storage scale S = 9 decimals: decimal arithmetic, round half away from zero, the same rule
    in the writer and in the database check (the check accepts exactly the value the rule produces
    and no other, D8), `rounding_decimals` a future
    presentation field without effect on the pilot, a display free to show fewer decimals without
    changing the stored value, and a characterisation test proving that today's GPEXE values stay
    equivalent within the existing `1e-9` contract.

Decided by the owner for the M1 SQL (2026-10-12), where sections D and E did not fix a detail
(each is built in migration v34 and tested in `backend/tests/source-metric-mapping-m1.test.mjs`):

40. **`evidence_ref` shape** (every `evidence_ref`, `unit_evidence_ref`, `meaning_evidence_ref` and
    the T8 reference): a repository-relative `path#anchor` of 1–300 characters; the path starts with
    `docs/`, never with `/`, has no empty, `.` or `..` segment (so no `//`); exactly one `#` with both
    parts non-empty; no URL, space, colon or control character
    (`^docs(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+#[A-Za-z0-9_-]+$`). That the file and the anchor exist is
    proven by a test for every seeded reference; an anchor is a real Markdown heading slug or an
    explicit stable `<a id>` anchor.
41. **Bounded single-line text**: `btrim(value) = value`, 1–N characters, no C0, DEL or C1 control
    character and no U+2028 / U+2029 (widened by C53 to the listed invisible and bidi characters); a
    nullable column applies the same rule when it is not NULL, and
    an empty string is never a stand-in for NULL. N is 500 for T2a `retired_reason`, T2b `unit_note`
    and `retired_reason`, `unit_conversions.retired_reason` and T4 `disable_reason` (and, as before, for
    `conversion_note` and the T5 / T8 `reason`; 80 for `source_label`).
42. **T2b immutability and lifecycle**: the revision identity, the hypothesis (`expected_*`,
    `unit_note`), the shape, the parameter kind and the levels never change; a proof column moves from
    NULL to a value only through its own verification act (unit, or meaning with the operator), with its
    actor, time and reference, once, never overwritten or cleared; any change to the real contract is a
    new revision; the generic `evidence_ref` is written once, in the same change that raises
    `evidence_status` from `unproven` (the database requires `evidence_ref` exactly when the status is not
    `unproven`). A revision is created only for an `active` T2a field, activating a revision needs an
    `active` field, a T5 row is inserted only open, and a T2a field is not retired while one of its
    revisions is `draft` or `active` or an activation of it is open.
43. **Parameterized revisions**: an `event_threshold` revision uses its proven bound unit exactly like a
    zone; a parameterized revision with a proven value unit must have a proven bound unit; the operator
    is confirmed with the meaning (C38).
44. **Errors**: an acting user who is not allowed raises SQLSTATE `42501`; every other explicit trigger
    refusal raises `23514`; messages are fixed text without an id, a value or a source answer. Native FK,
    UNIQUE, NOT NULL and CHECK errors keep their own codes; `23514` is not a mask for them.
45. **Role checks**: an active platform admin as in v21 and an active club admin as in v26 (an active
    role, an active user and, for a club admin, an active club, the rows held `FOR SHARE`, one stable lock
    order); the club-admin basis only where sections D / G allow it (a club mapping's submission); an
    acting-user check only on the columns D / G name (no extra check on `created_by`, `retired_by` or
    T8 `performed_by`, whose FKs and paired-field rules stay); the M2 service authorizes every write
    before any trigger runs, and an audit actor is never taken as authorized because its id exists.
46. **The Metrics Core guard in M1**: the guards M1 adds are the decision-9 guard on
    `metric_definitions` and the scope-capability guard of section E; no M1 trigger or seed creates a
    canonical definition (tested). The GPEXE importer still creates its team-owned `gpexe_*`
    definitions: this is **temporary compatibility, not a departure from the contract** (decision 2) —
    a database-wide refusal now would break the existing importer, and removing the automatic creation
    belongs to M4, before the switch is turned on.
47. **The undo script in M1**: T6's append-only trigger is in `PROTECTED_TRIGGERS` already in M1, and the
    disposable undo removes a value's provenance first, in the same transaction; no production history or
    trigger protection is bypassed.
48. **T8 shape per action**: `request_key uuid` and `request_hash` (64 lower-case hex characters) are set
    together or not at all; every action has one shape of target columns, from / to status, reason and
    evidence (table in D10); no audit row may fail to identify a supported object.
49. **No fact through an ended activation**: a T6 insert holds its activation `FOR SHARE` and refuses an
    ended one; ending an activation never changes or removes a historical T6 row, and no fact is moved to
    a newer activation. Either the fact is written while the activation is open and the ending waits for
    it, or the ending lands first and the fact is refused (concurrency-tested in both orders).
50. **The seed values of D12**: `source_label` `TIME`, `TotDist`, `SPEEDmax` (the GPEXE names of
    section B) and the neutral `Power zone distance`, `Speed zone distance`, `Acceleration events`,
    `Deceleration events`, `Burst events`, `Brake events`; `unit_note` "Expected unit is a hypothesis
    from the e03 pilot; not proven on server3." (burst / brake add "The observed unit "number" is a
    shape; the meaning is unconfirmed."); every seeded revision supports session and drill (section B,
    S and D), `value_shape = 'number'` for time, distance and max speed, status `observed`, never
    `verified`; `evidence_ref` `docs/ai/gpexe-rest-v1-compatibility.md#2-the-table` for the revisions and
    `docs/ai/gpexe-metric-variable-mapping-discovery.md#d5-unit-conversion-seed` for the four unit
    conversions; `seed_migration` the migration's own `schema_migrations` name
    (`migrations_v2/202610121000_training_load_v34_source_metric_mapping.sql`,
    `^migrations_v2/[0-9]{12}_[a-z0-9_]+\.sql$`). No server3 unit or meaning is confirmed by the seed.

Decided by the owner after the internal reviews of M1 (2026-10-12; the five points those reviews
raised, formerly listed as open in section K), built in v34 and tested in the same suite:

51. **A canonical definition named by a mapping keeps its owner.** Once any T3 row names a
    `metric_definitions` row, its `owner_scope`, `owner_user_id`, `owner_club_id` and `owner_team_id`
    never change (`23514`, trigger `metric_definitions_source_metric_owner_guard`); without a mapping the
    owner may change as before. Creating a mapping locks the definition `FOR SHARE`; an owner change is
    an `UPDATE` of that row, which takes the row's lock itself before the trigger runs (the owner columns
    are in the definition's unique key, so it is the strongest row lock) — the trigger takes no extra
    lock (owner's external review of `ff0ba57`: a redundant `FOR UPDATE` is not kept). The two
    serialize: the mapping first → the owner change is refused; the owner change first → the mapping
    checks the new owner (and is refused when it no longer fits). Tested in both orders.
52. **The conversion gate is checked again at activation.** For different units the T4 transition to
    `active` locks the active `unit_conversions` row of the value pair and of the bound pair `FOR SHARE`
    (the first table of the lock order) and requires the version's factors to equal it again; a retired
    row fails the activation, a new active row with the same factors passes; equal units stay the
    identity `(1, 1, 0)` without a row. Existing `active` versions and history are not changed by a later
    retirement. Retirement vs activation tested in both orders.
53. **Invisible and bidi characters in free text.** Every bounded single-line free-text column (C41:
    `source_label`, each `retired_reason`, `unit_note`, `conversion_note`, `disable_reason`, the T5
    and T8 `reason`, and the `unit_conversions` unit pair) refuses, beside C41's surrounding-space and
    length rule, exactly these code points and no others (`source_metric_text_ok`): `U+0001–U+001F`,
    `U+007F–U+009F`, `U+00AD`, `U+061C`, `U+180E`, `U+200B–U+200F`, `U+2028`, `U+2029`,
    `U+202A–U+202E`, `U+2060–U+2064`, `U+2066–U+206F`, `U+FEFF`. This list is what the SQL proves; it is
    not "every format character (Cf)": other code points of category Cf — for example `U+0600–U+0605`,
    `U+FFF9–U+FFFB`, `U+E0001` and `U+E0020–U+E007F` — pass free text, and so does `U+2065`, an
    unassigned code point (not Cf) between two refused ranges. M3 still neutralizes text on display.
    The closed unit token (`source_metric_unit_token_ok`; D3, C56) is stricter: 1–30 characters, none of
    the locale's `\s`, `|` or `=`, and none of `U+0001–U+001F`, `U+007F–U+009F`, `U+00A0`, `U+00AD`,
    `U+061C`, `U+1680`, `U+180E`, `U+2000–U+200F`, `U+2028–U+202F`, `U+205F–U+206F` (so it refuses
    `U+2065`), `U+3000`, `U+FEFF`.
54. **Positive factors.** `scale > 0` and `parameter_scale > 0` (T4) and `scale > 0`
    (`unit_conversions`); the divisors stay `> 0`; an offset may be negative. A negative scale would
    invert `>` / `<` while the operator stays equal on both sides; allowing one needs a new owner
    decision.
55. **The database checks a new T6 fact against its whole chain.** On every INSERT: the activation is
    open, the binding is `active`, the Metrics Core connection the fact names is `active` (v11
    `metric_source_connections.state`, the connection whose ending is the end of the source instance,
    C36), the connection, binding and activation are one chain (the activation names the binding; the
    connection's system, host and instance key are the binding's, D9), the value's event is owned by
    the binding's team, the value's level is one the activation covers (a session-level event without a
    segment ↔ `applies_to_session`, a drill segment of a session-level event ↔ `applies_to_drill`, a
    day-level event never), and every existing exact-version, unit, source-instance and FK invariant
    holds. The trigger does not read the import switch. Lock order of a new fact: T5 → the team binding
    → the Metrics Core connection, each `FOR SHARE`; a later ending of any of them never changes an
    existing fact, but a fact never lands after the ending (INSERT vs ending of the binding, the
    connection and the activation tested in both orders). The v27 credential connection is read plain,
    for the chain only; its credential state (`verified` / `needs_reconnect`) is not a condition of a fact
    (a fact is written from a stored snapshot, not from the source). **Confirmed by the owner's external
    review of `ff0ba57` (2026-10-12):** a later *Needs reconnect* does not reinterpret data already
    confirmed; a stricter policy would be a new owner decision.

Decided by the owner at the external review of `ff0ba57` (2026-10-12):

56. **The canonical target unit is a unit token.** Metrics Core keeps its free-text units, its
    existing `metric_definition_versions` rows are not changed and no global Metrics Core constraint is
    added; but a canonical version whose unit does not pass the M1 unit-token contract (1–30 characters,
    none of the whitespace / control / zero-width / bidi / format code points the C53 unit token refuses,
    no `|` or `=`) is never a mapping target. The T4 INSERT trigger refuses it fail-closed
    (`canonical_unit_not_a_token`, `23514`); `target_unit` is the checked copy, a unit token by its own
    CHECK (`source_metric_mapping_versions_target_unit_token`), re-evaluated on every update of the row, so
    on every transition and the activation too; T6 `unit_at_capture` must equal `target_unit`, so it
    carries the same guarantee. No separate statement re-reads the unit at activation: the canonical
    version is immutable (v10 `metric_definition_versions_immutable`) and the activation re-checks under
    `FOR SHARE` that it is still the definition's current version, so such a statement could never fail
    (dead code).
57. **The M4 writer's lock contract** (future, not implemented in M1). Metrics Core locks the Metrics
    Core connection `FOR UPDATE` on every event and every source-identity insert (v11, v12), while a T6
    insert holds it `FOR SHARE` (C55). So the M4 writer: locks and checks the event and every source
    identity of the import **before its first T6 insert**; imports one team through **one importing
    transaction** in the defined lock order (the team import lock first, as today); never inserts a T6
    row and then asks for a stronger lock on that Metrics Core connection. The aim is that a `40P01`
    between a T6 `FOR SHARE` and a later `FOR UPDATE` cannot arise.
    **As built (9-B, J17 R5 and section 16; merged as PR #326 and deployed).** "First" reads as first among the importer's own locks,
    after the candidate row. The approval's order: the candidate `FOR UPDATE` → the team import lock → the team and
    its club `FOR SHARE` (J17 step 2a) → the binding `FOR SHARE` → the open activations read unlocked → T2b → T3 →
    T4 → the canonical `metric_definitions` row → T5, each `FOR SHARE` ascending by id, then compared again → the
    scope capabilities read plainly (R11) → the team's Metrics Core connection `FOR UPDATE`, its T7 keys in their own
    savepoint → the approver's role, grant and user rows `FOR SHARE` (`lock_gpexe_import_approver`, step 6b) → the
    import in `savepoint gpexe_preview_import`: identities `FOR UPDATE`, the event, the threshold-set binding,
    segments, participants, the activity, then per result the occasion, its values and their T6 rows. The check-time
    preview takes the same order without step 2a and step 6b, and rolls back. The writer's own entry
    (`importGpexeBundle`) takes the team import lock first, then the same steps. The connection is held `FOR UPDATE`
    before any identity, event or T6 row, so no stronger lock is asked for after a T6 insert.
58. **Unbind and a fact already in flight.** An Unbind (the end of a binding) may briefly wait on a
    binding row held `FOR SHARE` by a T6 insert that is already running. The wait stays under the
    existing bound (the Unbind's row `lock_timeout`, `ROW_LOCK_TIMEOUT_MS` = 2 s in
    `backend/src/sourceConnectionService.js`), a lock still held then answers the stable `try_again`
    with nothing changed, nothing waits without a bound, exactly one of the two outcomes wins
    atomically (the fact first and the Unbind after it, or the Unbind first and the fact refused), and
    an existing fact is never deleted. The Unbind code is unchanged; test 23 proves it against the real
    `unbindTeam`. (An M4 import also holds the team import lock, at which an Unbind answers `try_again`
    at once.)

Decided by the owner for the first M2 pull request (2026-10-13; the HTTP contract itself is section
J1):

59. **The scope of the first M2 PR.** The read API (T2a / T2b fields, canonical targets, unit
    conversions, T3 mappings with their T4 versions), the T3 create, the T4 draft create and the one
    transition `draft → needs_review`. Not in it: T2b unit and meaning confirmation and the revision
    lifecycle, T4 activate / disable / replacement, every T5 operation, `unit_conversions` maintenance,
    the aggregate preview, the extractor registry, ending a held source instance and the catalog
    `500 → 409` mapping of `routes/trainingLoadMetrics.js` (it moves to the PR that introduces an active
    version, because only an active version can trigger those refusals). No M2 operation writes a T5
    or a T6 row. In production no draft version can be created until a later PR proves a unit (every
    seeded revision is unproven).
60. **The owner comes from the active workspace only.** The platform workspace is the system scope (a
    platform admin; `owner_club_id` NULL, `owner_key = 'system'`); a club workspace is that club's scope
    (its active club admin, or a platform admin there for support — a club workspace exists only for an
    active `club_admin` role, `backend/src/workspace.js`); a team or private-coaching workspace, an
    athlete, another club, a revoked role, an inactive user or an archived club get nothing (the 404).
    A body never names an owner (`owner_club_id`, `owner_key`, `ownerScope` …: `400 invalid_body`);
    the right, the user and the club are checked again under `FOR SHARE` right before every write.
61. **The canonical target has the mapping's owner scope** (D4 and the v34 T3 trigger, confirmed; no
    migration needed for it - the v35 of C73 is a separate actor check): a system mapping targets a system definition only, a club X mapping a club X definition
    only; a system definition from a club workspace is `409 target_scope_mismatch`; another club's,
    a team's or a user's definition is the 404.
62. **Parameter values are decimal JSON strings** (`^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,9})?$`: at most
    12 integer and 9 decimal digits, no exponent; `durationSeconds ≥ 0`), never a JavaScript `Number`;
    parsing and arithmetic are exact decimals; before `canonical_parameters` and the fingerprint the
    server writes one canonical record (trailing zeros removed, a negative zero `0`), so numerically
    equal inputs give the same parameters and fingerprint; the database stays the final authority.
63. **Free text in a response** is only the M1-bounded `label` (T2a `source_label`, ≤80), the evidence
    references (C40 shape) and `conversionNote` (≤500), beside units; never `unitNote`, a retire or
    disable reason, a T8 `reason`, Metrics Core `key` / `label` / description, a raw
    `condition_description`, a trigger's or the database's text, or an acting user's id.
64. **Lists** have a stable order and a hard cap (fields 100, revisions per field 20, targets 200,
    conversions 100, mappings 100, versions per mapping 50); a longer result is `409 result_too_large`,
    never a cut list; the mapping list carries a version summary, the detail every version. (For the
    mappings and a mapping's versions superseded by C68: pages, not a cap.)
65. **A replay is a read of the current state.** The same user, key and request hash: the right is
    checked again, the referenced resource is read again and answered `200` with `replayed: true` —
    never a stored historical body (T8 stores none). Another body on the key: `409 request_key_reused`.
    A refusal is no request record. A lost COMMIT answer verified on a second connection: `200` (a
    create too) with `commitConfirmation: "verified_after_commit_error"`; not verified: `503
    outcome_unknown` with the key.
66. **Errors.** Only an allowlisted database refusal becomes a 4xx (the codes of J1); any other
    constraint, an unexpected `23514`, an SQL or program error is `500 internal_error` without the
    database's text. A busy pool is `409 try_again` with `Retry-After: 5`, the answer of the source and
    importer routes (`routes/sourceConnections.js`, `routes/gpexeImport.js`).

**The owner's external review of the first M2 PR (head `26a0748`, 2026-10-13: NOT READY), decided and
built in the same PR:**

67. **The answer of `POST /mappings`** is the bounded mapping summary of the list (row 4 of J1), never
    the version list.
68. **Pages, no write quota.** `GET /mappings` and the versions of `GET /mappings/:id` are read by
    keyset pages: a fixed page size (mappings 100, versions 50), the stable order of C64, `nextCursor`
    (null on the last page), no gap and no duplicate in a stable snapshot. (A mapping's `created_at` is
    its transaction's start, so one that commits after a page was read with an earlier `created_at`
    than the cursor's position appears only in a list read again from the start.) The cursor is opaque and
    strictly validated, bound to the workspace's owner key (and, for versions, to the mapping); an
    invalid cursor is `400 invalid_query`. No write refuses a mapping or a version at a count.
    `/fields`, `/targets` and `/conversions` (catalogs M2 does not write) keep their hard caps.
69. **The answer of a committed write follows the replay rule (C65).** After a COMMIT confirmed
    directly or verified on a second connection, the right, the user and the club are checked again,
    `FOR SHARE` on a new bounded connection and held while the answer is read, before anything of the
    resource is read. A right lost meanwhile answers the identical 404 and shows nothing of the resource.
    A check or a read that fails or runs past its bound keeps the write's status with `readError`, and
    names the ids of what was written only once the right was confirmed again (a replay with the same
    `requestKey` answers the rest).
70. **Every M2 read is bounded** (the F3c2d discipline): its own short transaction with a statement and
    a lock bound on the server and a client bound on the whole read; a connection that ran past its
    client bound is closed, never returned to the pool. A GET past its bound is `409 try_again`; the
    read after a COMMIT is `readError`.
71. **The facts of a version are checked again under lock.** v34 keeps every T2b fact a version create
    uses final once it was seen as the create accepted it (C42; a unit proof and a meaning proof are
    written once); the create still compares them again under `FOR SHARE` (field, parameter kind, both
    levels, both units, operator), so a later migration that allows a change answers `409 try_again`.
    The current canonical version is re-read under `FOR SHARE` of `metric_definitions`, then the levels
    under `FOR SHARE` of its scope capability rows (the v34 order): a new current version is
    `try_again`, a removed level `level_not_allowed`, and a level removal waits for the version.
72. **The 42501 allowlist is exact:** the three v34 actor texts become the 404; any other `42501`,
    whatever its beginning, is a sanitized `500 internal_error`.
73. **A database actor check on the T3 / T4 inserts and the T8 request records is a mandatory, separate
    hardening PR (v35)** before any T5 activation and before the API's real administrative use. It is
    not part of the first M2 PR, which adds no migration; the M2 API stays the only application writer
    meanwhile (test 20 of the M2 suite). **Built in v35 (J2).**

**The owner's decisions for v35 (2026-10-13), after the v35 discovery found that v34 has no actor
context the database could check and that the application and the migrations share one owner role:**

74. **The actor context** is the transaction-local setting `optimove.source_metric_actor`, set with
    `set_config(..., true)` from the authenticated server session, never from a request body. Its value
    is `<lowercase canonical user uuid>:<id of the top-level transaction>` - the id makes a
    session-level `SET` left from an earlier transaction invalid. Missing, empty, not canonical or of
    another transaction: `42501`. **Limit:** it keeps an accidental or unintended write that bypasses
    the M2 service out (a script, another module, a stale setting). The guards prove that the row, the
    acting user and the user's right agree - not that the code which set the acting user was entitled
    to. It is no defence against whoever controls the owner credentials the application and the
    migrations share, nor against any code that runs SQL through the application's pool (another
    module, an injection): either can set the setting, disable a trigger or switch
    `session_replication_role`. Separate migration and runtime roles are a separate infrastructure task
    and do not block v35.
75. **Where it is set:** in every M2 write transaction (create a mapping, create a version, submit),
    right before its first protected write - after the bounds, the per-user lock and the request-record
    lookup, so a replay, which writes nothing, sets none. GET routes set none. The setting is gone at
    COMMIT and ROLLBACK, also on a pooled connection that is used again.
76. **Scope:** T3, T4 (its insert and the `submitted_by`, `activated_by` and `disabled_by` transitions,
    the existing and the future ones) and T8. T2a, T2b, `unit_conversions` and T5 keep their v34 checks;
    every future route that writes them gets its database actor guard before it is released. A T8 row of
    any other action needs an active platform admin as the acting user (its chain comes with its PR).
77. **The audit link both ways.** A T8 row's BEFORE guard proves its operation in the same transaction:
    the mapping or version it names was written by this transaction (its `xmin` is the transaction's
    id), by the acting user, with the version's status equal to the row's `to_status` and the
    transition's user and basis; the operation has no audit row yet. At COMMIT, deferred constraint
    triggers require a `mapping_create` row for every T3 insert, a `mapping_version_create` row for
    every T4 insert and a `mapping_status` (or `mapping_version_replaced`) row with the same from / to
    status for every T4 status or actor change; otherwise the whole transaction is rolled back. A
    trivial T4 update (no status or actor change) is not checked. No schema extension was needed.
78. **Subtransactions:** a row written inside a savepoint carries the subtransaction's id as `xmin`, so
    its audit row is refused (fail closed). The M2 service uses no savepoint; a test pins the behaviour.
79. **Errors:** a refused actor is `42501`, a chain or audit violation `23514`, each with a fixed message
    without an id, name, value or SQL. Through M2 such a guard is a programming error and answers a
    sanitized `500 internal_error`. A COMMIT that PostgreSQL itself refuses with an ordinary ERROR
    (severity ERROR, a backend routine, not class 08, 57P or XX, not 40003) is a definite failure,
    nothing written; every other COMMIT error - FATAL, a connection pooler's own answer, a lost answer -
    is verified by the request key (`verified_after_commit_error` or `503 outcome_unknown`). The severity
    is the localized one the driver receives, so on a server whose `lc_messages` is not English every
    COMMIT error is verified by the request key - the safe direction. The expected loss of a right stays
    M2's own `404`. A club admin granted the platform admin role while its write runs answers `409
    try_again` (the database would derive `platform_admin`) when the grant is committed before the
    request's rights check; a grant committed after that check and before the audit row is refused by
    v35 (a sanitized `500`, nothing written; a role row that does not exist yet cannot be locked). No
    public HTTP change.

**M3-0 - the canonical-variable admin API (owner's decisions of 2026-10-14, after the M3a discovery and
the M3-0 delta discovery; as built in section J3):**

80. **Where the M3 frontend lives:** Training Load, not the general Settings. The administrator item of
    the Training Load navigation is **Data configuration**, its screen **Variables & mappings**, with the
    tabs **Variables**, **Source fields** and **Mappings**. It is shown only to an active platform admin in
    the platform workspace or a club workspace, and to an active club admin in that club's own workspace;
    coaches and athletes never see it. The existing metric pickers of the analyses and dashboards stay a
    separate function and do not change. M3-0 builds no navigation or frontend; the M3 frontend applies
    this.
81. **A new admin API for canonical variables** (J3), the only one the M3 frontend uses to create or
    version an OptiMove variable - never the older `/api/training-load/metrics` write routes. The owner
    is always derived from the active workspace (the platform workspace: the system scope; a club
    workspace: that club); the client never sends an owner, an owner key, an actor id or a basis.
82. **A durable request record (v36)**, `training_load.metric_variable_requests`: one row per successful
    admin write, in the write's own transaction, before its COMMIT. The same user, key and hash replay;
    the same key with another hash or operation is `request_key_reused`; a lost COMMIT answer is
    verified by looking the row up on another connection. The write sets the v35 transaction-local actor
    setting before its first protected write, and the row's BEFORE guard checks the acting user, the
    derived basis (the v35 functions) and that the definition and the version are this transaction's
    own. **Limit, stated:** the older `/api/training-load/metrics` API and the GPEXE team-owned writer
    keep writing Metrics Core definitions without a request row or an acting user (compatibility,
    unchanged). *Superseded in part by C98 (2026-10-26):* the older API no longer creates or changes a
    `system` or `club` definition; it keeps writing `team` and `user` definitions, and the GPEXE writer
    its team-owned ones. A deferred "every definition this transaction wrote has its request row" check is not
    built in M3-0: it could only be opt-in - scoped to the transactions that carry the acting-user setting,
    the same limit as C74 - and the admin service writes the row as the last statement of its transaction,
    before the COMMIT, which its tests prove. The guard is point-in-time: it proves that the row agrees with
    its definition and version when it is inserted, not that a later statement of the same transaction
    leaves them so (a deferred re-check of the row at COMMIT, proposed by the database review, is left to
    the owner). `expectedCurrentVersionId` is a precondition of a new version, never the idempotency of a
    request.
83. **Stable codes:** `409 variable_not_active` (a new version of an archived variable);
    `409 variable_pinned` (v34's decision 9 guard: an active mapping version pins the current version -
    unreachable before T5, mapped and tested now); `409 version_unchanged` (the new version's whole
    semantics - unit, value type, daily aggregation, minimum, maximum and condition - equal the current
    version's, compared through a deterministic normalization: exact decimals and the condition in a
    fixed field order, never a JSON text; the reason is not semantics).
84. **The key:** the server suggests it from the name, the client may send its own before the create,
    and it is immutable afterwards (shown only in Technical details). Rule `^[a-z][a-z0-9_]{0,62}$`
    (1-63 characters; Metrics Core itself stores any text, v10). The suggestion is deterministic: NFKD
    normalization; the combining marks removed; the Serbian Latin letters mapped explicitly (đ and Đ as
    `dj`; č, ć, š and ž listed too); lower case; every run of other characters one underscore;
    underscores merged and trimmed; cut to 63 characters (a trailing underscore removed); a result that
    fails the rule is no key - `400 key_required`. It transliterates no Cyrillic or other script.
85. **Fields and validation:** a canonical variable of this flow is `numeric`; its unit is a unit token
    (the v34 rule `source_metric_unit_token_ok`; the UI suggests `s`, `min`, `m`, `km`, `m/s`, `km/h`,
    `count` and `W/kg`, not a closed list), otherwise `400 invalid_unit`; the levels are `session` and
    `drill` (Metrics Core's `component`; `day` is not offered), at least one; `dailyAggregationMethod`
    is required; the condition is none, a zone (`between` with lower and upper, or one of `>=`, `>`,
    `<=`, `<` with one value) or an event threshold (one of the four one-sided operators, a value and
    `durationSeconds` of at least 0), each with a unit token - any other shape `400 invalid_condition`;
    decimals are exact strings (the M2 rule), never a binary float.
86. **B3:** the M2 reads carry the canonical target's `key` and `label` (`/targets`, every mapping
    summary and detail) and the source field's own `label` (1-80 by its CHECK). Metrics Core's own
    columns are unbounded text, so the bounds are the admin API's input limits (label 80, key 63, short
    label 20, description 500, unit 30, reason 500); a longer value written through the older API is cut
    at its limit and `truncated: true` says so.
87. **The request hash** covers the contract version (`metric-variables/v1`), the operation, the path
    ids and the canonically normalized body.
88. **Scope of the first M3:** create a variable and create a new immutable semantic version - no
    archive or reactivation, no level removal, no domains, categories or structure links. Archived
    variables stay visible read-only (`state=active|archived|all`), for their history, data and taken
    key. In a club workspace the system variables are a separate read-only reference (`scope=system`),
    never a target of a club mapping.
    **Amended by J15 (C132, accepted 2026-11-02; in force once 7i-B is merged and its migration deployed):** the club
    also uses a system variable as it is, copies it into its own set or hides it (J15 sections 2–4); system variables
    stay unchangeable by the club and never a club mapping's target.

**Migration numbering (decided 2026-10-14):** v36 is the M3-0 request record; M2b - the T2b unit and
meaning confirmations and their database actor guards - is v37, and comes before the M3 write UI of
draft mappings (M3c).

**M2b - the source-field evidence confirmation (owner's decisions of 2026-10-15, after the M2b delta
discovery; as built in section J4):**

89. **Zones (O1)** - **lifted by v42** (phase 5b, C102 / C103, J7 "As built"): a zone's meaning act takes `between`
    (a closed zone) or `>=` (the open top zone), in F3 and in the database; the text below is the rule until v42.
    How closed and open zones share one `bound_operator` per revision is unresolved: M2's
    version create takes an upper bound exactly for `between`, so one revision cannot carry a closed zone
    and the open top zone (`[7, ∞)` m/s, ≥ 75 W/kg) alike. Until the owner decides, a zone revision's unit
    may be confirmed (with its bound unit, on valid evidence), but its meaning act answers
    `409 verification_model_unresolved` whatever `boundOperator` or `evidenceRef` the body names - after
    the caller's right (the identical `404`, so a caller who may not verify never learns that a zone
    exists), the path ids, the body's keys and `requestKey`, the request record and the revision's
    existence (`404`); before the state, the operator, the reference and the right's re-check under
    `FOR SHARE` - v37 refuses a zone's meaning act in the
    database (`23514`, after v34's guard and v37's acting-user checks), and a zone revision never becomes
    `verified`. An event threshold is not blocked by this model, but is never `verified` without a proven
    threshold unit, meaning and operator (v34's CHECKs), and its operator is one-sided (`>=`, `>`, `<=`,
    `<`): v34's parameter shape of an event threshold takes no other, so `between` would leave a write-once
    proof no mapping version could ever use - it is `400 invalid_operator`, and `23514` in the database
    (internal review of M2b, 2026-10-15).
    *Decided on 2026-10-28 (C102): option A, one source field per zone shape. Until its migration is merged and
    deployed, the refusal above stands.*
90. **Fail closed (O2):** v37 refuses every T2b write but the two acts (a new revision, a state change,
    any other update: `23514`) and every T8 row whose chain is not built (every source metric, revision,
    activation, unit conversion and source instance action but the two verifications; the mapping actions
    keep v35's chain).
91. **The revision lifecycle (O3)** - a new revision R+1, its activation, the retirement and the
    replacement - is the next backend contract and must be finished before the first real production
    confirmation. M2b may be merged and deployed, but no production seed field is confirmed through it
    before then. v37 refuses every new revision and state change, so that pull request (and any later
    seeding migration) replaces v37's T2b guard or adds its own exception with its own actor guard.
92. **`evidence_status` is always derived by the server (O4):** an act that completes the proof raises it
    to `verified` (v34's CHECK demands it), otherwise it stays as it was; the first `evidence_ref` of an
    `unproven` revision is the completing act's reference (v37 checks that in the database too). The
    client never sends a status.
93. **The meaning is a reference (O5):** T2b keeps only the stable references (`unit_evidence_ref`,
    `meaning_evidence_ref`); the content of the meaning stays in the evidence document.
94. **Rights (O6):** the two acts only by an active platform admin in the platform workspace; everyone
    else (a club admin, a platform admin in a club workspace, coaches, athletes) the identical `404`,
    before the body is looked at; the field detail is read like `GET /fields`.
95. **The reference is checked by format only (O7):** in the service and in the database (v34's
    `source_metric_evidence_ref_ok`), never against a file at runtime; the evidence document and its
    anchor are merged before a real act.
96. **Rollback (O8):** the v37 rollback refuses once any confirmation exists.
97. **The evidence standard for server3 (O9):** at least two sessions and two or three athletes per
    session where the field exists, several different non-zero values, the same field, session and
    athlete compared between the raw server3 answer and the GPEXE UI, the exact factor documented, the
    evidence sanitized (no identity, no id); the meaning and the bound operator need official
    documentation or the written confirmation of GPEXE support.

**The older catalog and the canonical variables (owner's decision of 2026-10-26, after the M3a review's
findings M-1 and P-1; built in the canonical-guard pull request, no migration):**

98. **One rule for a canonical variable, no way around it through the older catalog** (supersedes the
    part of C82 and of the "decided (C81, C82)" bullet of section K that kept the older
    `/api/training-load/metrics` API "as it is" for `system` and `club` definitions and kept its `403`):
    - a `system` or `club` definition is created, versioned and otherwise changed only through the
      canonical-variable admin API (M3-0, J3); the older API's create of that scope, cosmetic edit
      (name, short name, description, icon), level change, archive and new version answer a caller
      authorized for the row (for a create: for the scope) `409 canonical_variable_read_only` and write
      nothing - an unauthorized caller keeps getting the identical `404` (or, for a create, the existing
      `403` of the scope check, which names no row); the three writers that lock the definition row
      decide on an unlocked read first and again under the lock, so a caller refused on the committed
      row never takes or waits for that lock, while a caller that read allows may still be refused under
      the lock if the row changed meanwhile (an existing row would otherwise answer later than a missing
      one while another transaction holds it, and any coach could briefly hold up the value writes of a
      definition that is not theirs - the security review of the pull request, MEDIUM, pre-existing);
    - the rule follows the owner scope, not the creation path: a `system` or `club` definition the older
      API wrote before this decision is covered too (the owner's read-only production check of
      2026-10-26 found none: no `system` or `club` definition exists there);
    - ADR-006 across the older catalog: a definition, domain, category or structure link that is
      missing, not visible or not the caller's to manage answers the byte-identical `404`, the body the
      route sends for a malformed id - never `403`;
    - unchanged: `team` and `user` definitions (coach content, never a mapping target, D4), the reads,
      the per-user hide, creating domains, categories and structure links, the M3-0 API, the GPEXE
      writer;
    - which fields are permanent: the key, the owner and the value type never change; the semantics
      (unit, the day's combination, allowed values, condition) change only by a new immutable M3-0
      version; the name, short name, description, icon and the status (archive) have no route today and
      may change later only through a controlled M3-0 route with its request record and acting user (a
      separate owner order); the levels have no route either, and may later at most be added to by such
      a controlled change, never removed;
    - unchanged as well: the classification of a canonical variable through structure links (a caller
      links it into the domains and categories of their own scope); governing it like the variable itself
      would need its own owner decision;
    - the 409 sentence names Training Load > Data configuration, the screen of Draft PR #218; until that
      screen is deployed only an API client can meet the sentence (no frontend writes through these
      routes) — the screen is merged and deployed since 2026-10-26 (PR #218, `6c7dfa4`);
    - the order of the answers on an existing row (the independent review of the pull request, MEDIUM):
      the right (`404`), then the canonical variable (`409`), then the body (`400`), then the lock and
      the second decision, then the write; a missing, malformed, hidden or not-manageable id answers the
      identical `404` with no body, an empty or a wrong body alike, and nothing is written before the
      right and the body are both settled. A body that is not readable JSON never reaches a route: the
      app-wide parser (`backend/src/server.js`) answers `400 {"error":"invalid_json"}` before routing,
      the same for every id and every caller (unchanged by C98);
    - known and accepted (the independent review, LOW): in an athlete workspace a malformed id answers
      the route's `404` (the id is checked before the workspace), any well-formed id - existing or not -
      the workspace's `403 Forbidden`; the answer differs by the id's form only, never by whether a row
      exists. The cosmetic edit (`PATCH`) decides on an unlocked read and then updates without a lock
      or an owner-scope condition: a row whose owner changed between the two would be renamed, but no
      code path changes a definition's owner (only raw SQL could, the next limit); the three writers
      that lock the row decide again under the lock;
    - limit, stated: raw SQL and whoever holds the database credentials can still bypass it (the v35
      limit); a database guard for canonical rows stays an optional later hardening (a migration), before
      M4.
99. **R2: renaming, archiving and restoring a canonical variable, and a team coach for club variables**
    (changes C80, C81 and C88 for club variables; the contract is section J3b; not implemented yet,
    migration v38).
    - **The owner's words** (all in the *Rukovodilac*'s chat, owner turns checked by the executor):
      - the request, 2026-10-26: „Stavio sam ali bilo bi dobro da mogu preimomenovati kanonsku varijablu i
        arhivirati” (`5153b50a`, 22:10:18 UTC) and „Zašto trener ne moze imati opciju da moze da menja.”
        (`f8936f87`, 22:12:46 UTC);
      - option 2 of the *Rukovodilac*'s proposal of 22:13:40 UTC: „Slažem se sa tobom idemo za sada tako pa
        ćemo menjati ako bude potrebe” (`92449c5f`, 22:16:26 UTC);
      - the contract and the answers below, 2026-10-27: „ok ugovor 2b, Q10 ne” (`bf9dce82`, 06:34:26 UTC),
        accepting the contract of PR #224 at `fcde740` with the recommended answers. The *Rukovodilac*'s
        GO on `fcde740` came before it (06:26 UTC); the *Nezavisni revizor*'s GO on `fcde740` followed
        (06:45 UTC), and its findings were folded into J3b without changing any of these answers.
    - **Who:** a system variable - an active platform admin in the platform workspace. A club variable - the
      club's active admin in its workspace, or a platform admin there, and **an active coach of an active
      team of that club, in that team's workspace** (the team's club from `public.teams.club_id`, never the
      request). The coach gets rename, archive and restore only - never create, a new version, the key
      suggestion, the Source fields and Mappings views or the M2 routes (each the identical 404). A coach may
      archive a club variable other teams use (an archived variable accepts no new values from anyone in
      the club until it is restored).
    - **Never through R2:** the key, the owner, the levels, the semantics.
    - **The rule it departs from:** a club-owned catalog row was managed only by the club's admin
      (`canManageCatalogRow`, C80, C81, C88). A definition has no data workspace, so ADR-002's second
      contract does not apply.
    - **The answers** (the contract's questions, kept by number):
      - Q3: a reason is required for an archive, optional for a restore (at most 500 characters).
      - Q4: a pinned variable (an active mapping version uses it) is renamed only by an admin; a coach gets
        `409 variable_pinned`. Archiving a pinned variable stays refused for everyone (decision 9).
      - Q5: an archived variable is not renamed; restore it first.
      - Q6: an admin acts in a team workspace only as that team's coach; the basis written is always the
        strongest the database derives.
      - Q7: a coach reads a reduced view (id, key, label, short label, description, state, owner scope,
        `truncated`, `actions`, the rename precondition token), in every answer; accepted disclosure: the
        actions and `409 variable_pinned` / `409 restore_by_admin` tell a coach that a mapping pins a
        variable or that an admin archived it.
      - Q8: a coach restores only what a coach archived. The deciding row is the request linked to the
        definition's most recent `archive` change (the largest `seq`, assigned under the definition's lock);
        a legacy archive without a change row counts as an admin's.
      - Q9: the admins read the change history, through a later read; R2 writes it from the first change.
      - Q10: **not in R2.** The known gap of the invisible-character list is closed by a separate small PR
        (the *Rukovodilac* recommends it before phase 2c); until then it is an accepted risk (J3b.4.5). Built in
        two parts: part A, PR #229, closes it in the services and the frontend (J3b.9); part B, the database twins,
        goes into v39 (its own migration, v40, since R5 of C100).
      - Q11: no write quota for coaches (as C68).
    - **Numbering:** R2 is v38, the revision lifecycle v39 (recorded in the plan by PR #226).
100. **The source-field revision lifecycle (C91) and Q10 part B: migrations v39 and v40** (the contract is J5,
    `docs/ai/v39-revision-lifecycle-contract.md`; merged and deployed with PR #241, `290b6cf`).
    - **The owner's words** (in the *Rukovodilac*'s chat, owner turn `e59003dd`, 2026-10-27 14:33:31 UTC, checked by
      the executor), verbatim, exactly as in the code span (every quotation mark in it is the owner's):
      `Odobravam merge PR #238.“ O1–O9 (dovoljno „sve po preporuci“).`
    - **How they are read.** The message repeats the wording the *Rukovodilac* had proposed to the owner.
      - The *Rukovodilac* reads it as the owner's answer "everything as recommended" to all of O1–O9 (its message
        `c6f5ecb7`, 14:34:14 UTC). It asked the owner to name any question he meant otherwise (its message of
        14:34:25 UTC).
      - That reading is the *Rukovodilac*'s, not the owner's own words. The owner's own word on the merge of the pull
        request that records it confirms it (PR #240, in the executor's chat or by merging it himself).
      - At 14:34 UTC the message's first sentence was not taken as approving PR #238's merge: under section 2 of the
        plan as it then stood, a "Never by relay" merge was approved only in the executor's chat or by the owner
        merging it himself. PR #238 was merged later the same day on this turn and on the owner's turn `58ef3d24`
        (17:32:55 UTC), by the *Rukovodilac*'s decision `c9cb6a1a` (17:33:33 UTC): a one-off departure, recorded in
        the plan, section 2 ("PR #238, a recorded departure, not a precedent").
    - **The owner's answers** (J5.6), each the contract's proposal:
      - O1: an active platform admin in the platform workspace creates, activates, retires and replaces a revision;
        never a club admin.
      - O2: if the active revision R is `verified`, its replacement R+1 must be `verified` (L4); no other
        comparison, a service rule only.
      - O3: an active revision may be retired with no successor (L5), with a reason. L3 may then activate an
        unverified revision, which is safe: no mapping version becomes `active` on a revision that is not
        `verified`.
      - O4: retiring a revision (L2, L4, L5) disables every `needs_review` mapping version pinned to it,
        automatically, with a fixed reason. Drafts stay drafts. An `active` version or an open activation is refused
        until phase 7.
      - O5: no separate "void" act; a wrong confirmation is corrected by L4 or the field is stopped by L5. L5 never
        depends on phase 7's routes: phase 7 extends the pinned step in the same release.
      - O6: Q10 part B as migration v40 (J5.4).
      - O7: (i) the automatic disable reaches club-owned `needs_review` versions, and the answers carry counts
        only. (ii)(a) a pinned version of an archived club is `409 club_archived`, naming those clubs' ids to the
        platform admin, until the club is restored. (iii) no notification to the club's admins in v39.
      - O8: no separation-of-duties rule in v39; every act stays attributed.
      - O9: the seed exception of J5.3 as written. Every future seeding migration needs its own owner order that
        names it.
    - **The *Rukovodilac*'s decisions** (J5.6; its review `425977cd` and its R5 decision):
      - R1: L4 is one route and one transaction.
      - R2: a starting status `documented` or `observed` with a reference is allowed; the L1 route's default is
        `unproven`.
      - R3: the response shapes, codes and order as proposed.
      - R4: moved to the owner as O9.
      - R5: two migration files in the phase 4 pull request, v39 (the lifecycle) and v40 (Q10 part B), each with its
        own rollback, preflight and post-check (replacing J3b.9's "no v40").
      - R6: the lifecycle's frontend stays phase 6.
      - R7: L1 refuses a 21st revision of a field (`409 revision_limit`) until the revision reads are paged, in a
        separate small pull request.
    - **The gates before the implementation** (J5, gates 2–4):
      - gate 2, the v37 production post-check: **closed by the owner's statement** (in the *Rukovodilac*'s chat,
        owner turn `38f0b6d6`, 14:42:12 UTC, checked by the executor; verbatim: „Post‑check migracije v37 radi sve
        normalno, stari servis ja vise ne osvežavam, on je na supabase vec i neaktivan“). It is recorded as the
        owner's statement that the post-check passed; no block values were pasted;
      - gate 3, the old Render service: **closed by the same statement**. It runs on Supabase, is inactive, and the
        owner no longer deploys it. The *Rukovodilac*'s condition (its message `55ca36ed`, 16:32:18 UTC): it stays
        inactive during and after the deploy of v39 and v40. If it shares the Supabase project, its older code may
        not run again against the migrated database without a new decision;
      - gate 4, the plan naming both migrations: met by PR #240 (phase 4's heading and lines, and section 6 of the
        plan).

      The merge, its migrations v39 and v40 and their production pre- and post-checks each need the owner's order
      that names them.
101. **Domains and categories of canonical variables (phase 12)** (the contract is J6,
    `docs/ai/phase12-domains-categories-contract.md`; 12b and 12c are merged and deployed, and J6 records them as
    built).
    - **The owner's words**, in the *Rukovodilac*'s chat. The executor checked both turns. They are verbatim, exactly as
      in the code spans; each line of the second message is its own span:
      - owner turn `bfb556e0`, 2026-10-28 12:39:04 UTC: `O2 oblici veze: varijabla→kategorija, varijabla→domen,
        kategorija→domen; nikad sve tri odjednom. Preporuka: da. OVO MI NIJE JASNO zar varijabla ne moze da pripada
        kategoriji a ta kategorija domenu`;
      - owner turn `3d1bb779`, 12:41:33 UTC: `onda prihvatam sve ova pitanja kako si odgovorio. osim toga idemo na
        rezultate ovih provera  Success. No rows returned za prva dve provre, treća categories_with_several_domains` /
        `0` / `canonical_triples` / `0`.
    - **How they are read.**
      - The first message repeats O2 as the *Rukovodilac* had put it to the owner, and asks whether a variable may belong
        to a category that belongs to a domain.
      - The *Rukovodilac* answered, as it reported to the executor, that O2 does not limit that case. The variable's
        domain follows from the two links (variable → category, category → domain). A triple row would repeat it and
        could disagree with them. A direct variable → domain link stays for a variable without a category.
      - The second message accepts "all these questions as you answered". The *Rukovodilac* reads it as O1–O9 accepted
        as it recommended them. Its recommendations were J6's proposals as reviewed at `5b9ee9d` (its message to the
        executor, 12:42 UTC).
      - That reading is the *Rukovodilac*'s, not the owner's own words.
    - **The owner's answers** (J6 section 4), each the contract's proposal:
      - O1: the M3-0 admins only. An active platform admin works in the platform workspace (`system`) or in a club's
        workspace (`club`), and a club's active admin in its own workspace. A team coach sees the club's domains and
        categories read-only.
      - O2: three link shapes (variable → category, variable → domain, category → domain); the new API never writes a
        triple.
      - O3: a variable may sit under several categories and domains. A canonical category sits under at most one domain,
        whoever owns that domain (a partial unique index in v41). The pickers keep grouping a variable by its first link.
      - O4: a club links its own and the `system` variables into its own categories and domains, and its own categories
        under a `system` domain. `system` links point only at `system` targets.
      - O5: a stable key on domains and categories (M3-0's key rule, never changed). A row without one keeps NULL until
        an act sets it once.
      - O6: new tables `metric_classification_requests` and `metric_classification_changes`, on the v38 pattern.
      - O7: the older API is read-only for the canonical owners (`409 canonical_classification_read_only`, and v41's
        guard). `team` and `user` rows stay open to their owners.
      - O8: the coaches' visibility in the older reads is not changed in phase 12; it is recorded as a follow-up.
      - O9: as J6 reads. The count found nothing to adopt.
    - **The count** (J6 section 6, run by the owner, read-only, 2026-10-28):
      - the three tables hold no row of any owner;
      - no link points at a variable;
      - `categories_with_several_domains` = 0 and `canonical_triples` = 0.

      v41 therefore meets no legacy row. The unique index of J6 3.3 is created with nothing to block it, and v41's
      fail-closed count expects 0.
    - **What follows.**
      - 12b: the backend and migration v41. Reviewers: `db-reviewer`, `security-reviewer`, `code-reviewer` and the
        *Rukovodilac*. The *Nezavisni revizor* is not needed: no decision gives a new right.
      - The merge, v41 and its production pre- and post-checks each need the owner's order that names them.
      - 12c, the frontend, comes after 12b.
102. **The zone model (phase 5; lifts C89 once it is built)** (the options are
    `docs/ai/phase5-zone-model-options.md`, PR #250; the contract of option A is J7, accepted as C103, and built in
    the phase 5b pull request).
    - **The owner's words**, in the *Rukovodilac*'s chat. The executor checked the turn; it is verbatim, exactly as in
      the code span:
      - owner turn `bfad63ba`, 2026-10-28 16:15:39 UTC: `po preporuci neka ide, koji je last comit koji treba da uradim
        deploy`.
    - **How they are read.**
      - The *Rukovodilac* had put Z1–Z4 to the owner with its recommendations. After the owner's question „ništa mi nije
        jasno…” (16:13 UTC) it explained them more simply and asked for "A" or "po preporuci" (by the recommendation).
      - The *Rukovodilac* reads the answer as Z1–Z4 accepted as recommended (its message to the executor, queued at
        16:16:22 UTC).
      - That reading is the *Rukovodilac*'s, not the owner's own words. The second half of the turn asks which commit to
        deploy and decides nothing about zones.
    - **The owner's answers** (section 6 of the options document), each the recommendation:
      - Z1: option A, one source field per zone shape. The seeded `more.complementary_data.power.distance` keeps the
        closed zones (`between`). A new T2a field holds the open top zone (`>=`). The speed field stays one field (`>=`).
        The seeded power field and its revision 1 are not rewritten: only their meaning act gets `between`.
      - Z2: the new field's key is `more.complementary_data.power.distance.open_top`, and its label is "Power zone
        distance (open top zone)".
      - Z3: a zone's meaning act confirms `between` or `>=`. `>` only if the evidence shows that GPEXE's top zone
        excludes its lower bound.
      - Z4: each zone field needs owner-run evidence of its operator, the inclusivity of its bounds and its bound unit,
        as in C97. The first real confirmation stays a separate order.
    - **Unchanged:** v34's CHECKs, the T4 trigger with its operator equality (C38), the parameter fingerprint and the
      mapping contract (D6, D7).
    - **What follows.**
      - The ★★ contract of option A, a document first:
        - a seeding migration for the new T2a field and its revision 1, through v39's seed path (O9 of J5);
        - v37's zone refusal replaced by Z3's rule;
        - F3's change;
        - a zone operator choice in the phase 6 meaning form;
        - rollback, read-only preflight and post-check, and the tests.

        It goes to the *Rukovodilac* and the *Nezavisni revizor*, then to the owner for approval before any code.
      - The migration, its merge and its production pre- and post-checks each need the owner's order that names them.
      - The extractor's selection rule (by the zone's upper extreme) belongs to phase 7f and M4.
103. **The zone model, option A: the contract J7 and migration v42 (phase 5b)** (the contract is J7,
    `docs/ai/phase5-zone-model-contract.md`; not implemented).
    - **Reviewed:** the *Rukovodilac* and the *Nezavisni revizor* gave GO on `8c2b383` (PR #253).
    - **Decided inside the plan by the *Rukovodilac*** (J7 section 7):
      - P1 follows Z3: a zone's meaning act takes `between` or `>=`; `>` only with evidence, by a later migration;
      - P2, P3: the new field's seed evidence (`observed`, the parent's reference) and its unit note;
      - P4: no database binding of a field to its operator. The residual is recorded, and the rule "key → zone shape"
        is an obligation of 7f's contract, with its own test;
      - P5: a rollback that restores the earlier state, forward-only after the first zone confirmation;
      - P6: one ★★ pull request.
    - **The owner's words (gate 1):** „Slažem se po preporuci idi” (owner turn `cfeac86e`, 2026-10-28 21:58:15 UTC, in the *Rukovodilac*'s chat; the *Rukovodilac* reads it as the approval of the contract as a whole, which is its reading, not the owner's own words).
    - **Gate 2:** phase 5b ★★ and its gate line "migration v42" in the plan, by the owner's own word in the executor's
      chat or the owner's own merge of the pull request that adds them.
    - **What follows:** the implementation pull request (J7). Its merge, v42 and its production pre- and post-checks
      each need the owner's order that names them.
104. **Activating, disabling and replacing a mapping version: the contract J8 and migration v43 (phase 7b)** (the
    contract is J8, `docs/ai/phase7b-mapping-transitions-contract.md`; built in PR #273, merged and deployed as `5a4c480`,
    v43 directly confirmed on production by the owner's read-only post-check: J8 "As built").
    - **Reviewed:** `db-reviewer`, `security-reviewer` and `code-reviewer` (two NOT READY on the first draft, every
      finding applied; READY WITH NON-BLOCKING NOTES on the revision); then the *Rukovodilac* and the *Nezavisni
      revizor* gave GO on `f9f6bec`, and the proposal was merged as PR #266 (`69d824f`).
    - **Decided inside the plan by the *Rukovodilac*:** R1–R8 of J8 section 10, as written.
    - **The owner's words:** „A1 DA, I SVE PO PREPORUKAMA” (owner turn `f505ec21`, 2026-10-29 13:32:57 UTC, in the
      *Rukovodilac*'s chat; the executor checked it in the transcript). The *Rukovodilac* reads „sve po preporukama”
      as the acceptance of J8 as a whole and of every question as recommended; that reading is the *Rukovodilac*'s,
      not the owner's own words:
      - A1 (the owner's own word, „DA”): phase 7a, the access helpers moved to their own module with no behaviour
        change and no migration, may come before the acceptance of J8, although phase 7 is ★★ (plan section 3, A1);
      - Q1: (a) for 7b, no change: no one writes an archived club's mappings, and the pinned step answers
        `club_archived`. (c), refusing to archive a club while it holds a `needs_review` or `active` mapping version,
        is a separate task before M6. Not (b);
      - Q2: the database checks the reason and the time of a transition's audit row (G2 in v43);
      - Q3: D6 confirmed: a replacement only with `expectedActiveVersionId` and a required reason; no automatic
        replacement of a version the caller did not see;
      - Q5: L4 disables an active pinned version like L2 and L5; D3's prepared replacement comes with 7d;
      - Q6: no rule of separation of duties in 7b (as O8);
      - Q7: the pinned step also disables a club's active version from the platform workspace; the club is not told
        (O7(iii)), and the reason stays out of every answer (C63). Showing it to the club is a separate future
        decision.
    - **Not needed for 7b:** Q4 (system or club ownership of zone and threshold mappings) stays open for 7d and 7e.
    - **What follows:** the implementation pull request (J8). Its merge, v43 and its production pre- and post-checks
      each need the owner's order that names them (the exact file and its sha256).
105. **Icons of a variable after its create, and of domains and categories, now** (the visual proposal's V3 and V4,
    `docs/ai/data-configuration-visual-proposal.md` section 10).
    - **The owner's words**, in the *Rukovodilac*'s chat, checked by the executor in the transcript:
      - „takođe, ja sada nemam mogucnost da menjam ikonicu u varijabli kada kreiram i sl” (owner turn `4d301507`,
        2026-10-30 10:08:13 UTC);
      - „Oboje uradi, da ne ostavljamo za kasnije, to ce nas optereceivati” (owner turn `26cd9d0e`, 10:18:24 UTC),
        the answer to the *Rukovodilac*'s two questions: the icon change of an existing variable (I1) and icons on
        domains and categories (V4).
    - **Decided:** both now. V4 changes from "later" (the recommendation of 2026-10-28) to **now**. I1 (V3), already
      accepted, is built now as PR-1b with migration v45 (J3b.11); V4 as PR-1c with migration v46 (J6.1). (Proposed as v44
      and v45; relabelled on 2026-10-30 because PR #275 took v44 for the roster's migration.)
    - **What follows:** each pull request's merge needs the owner's order naming it, its exact migration file and its
      sha256, with the production preflight the same day. The plan's line for V4 (section 6) changes in the next plan
      pull request the owner names.
106. **A club admin also starts and ends T5 activations** (phase 7d; supersedes C30 and D7's "only a platform admin in
    the first scope" for T5).
    - **The owner's words**, in the *Rukovodilac*'s chat, checked by the executor in the transcript: „klupski admin
      treba takođe da ima mogućnost to da uradi” (owner turn `715938df`, 2026-10-30 16:03:47 UTC), the answer to the
      question whether a club admin may write T5 as well as a platform admin.
    - **The *Rukovodilac*'s reading** (its message queued at 16:04:13 UTC; its reading, not the owner's words): an
      active platform admin (the platform workspace, or the club's workspace) and the active admin of the club that
      owns the binding, in that club's workspace, start and end an activation on that club's bindings; a club admin
      with a system mapping or its own club's mapping only; never another club's mapping or binding; the identical 404
      for everyone else (ADR-006); the basis written as `platform_admin` or `club_admin`.
    - **What follows:** the 7d contract (J10, `docs/ai/phase7d-mapping-activations-contract.md`) builds it with
      migration v48, which widens T5's two basis CHECKs and the T8 rules it needs. A1, A2 and the revision lifecycle
      stay the platform admin's.
      **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** A1 and A2 on a
      club mapping are also its club admin's; the revision lifecycle stays the platform admin's. **Amended by J15
      (C132, accepted 2026-11-02; in force once 7i-B is merged and its migration deployed):** a start of a system
      version on a club's binding is refused while that club hides the variable (`variable_hidden`, after the start's
      scope check, by the binding's club), whoever starts it.
    - **The owner confirmed this breadth** with „Odobravam PR #291.” (owner turn `6b576fa7`, 2026-10-30 17:40:12 UTC,
      in the *Rukovodilac*'s chat; checked by the executor in the transcript). Before it, the *Rukovodilac* had put its
      reading to the owner in four points. A club admin:
      1. starts and ends activations for its own club's teams, in its own club's workspace;
      2. may use system mappings too, not only its club's;
      3. also ends an activation a platform admin started;
      4. never acts on another club, another club's mapping, or outside its own club's workspace.

      The owner approved the pull request without narrowing any point, so C106 stands as J10's section 2 writes it.

The owner's decisions of phases 7e–7g (2026-10-30, in the *Rukovodilac*'s chat; the executor checked each turn in its
transcript; J11 section 0.1 holds the table):

107. **OD1–OD5: the contracts J11, J12 and J13 as recommended.**
    - **The owner's words:** „Sto se tice pregleda varijabli tokom povezivanja to je ok” (turn `347e2f96`, 21:57:20
      UTC), and the answers to the five questions: „1. svaki klub kada napravi kanonske varijable za svoj tim moze
      relativne da stavi to nije toliko ni bitno on ce da napise npr 80% od vmax i preuzimace 80% od vmax npr slicno
      kao za fiksne stvari. 2. pregled smo odredili  kroz diskusiju 3. moze, 4. to smo rekli 5. to smo vec rekli dole”
      (turn `396e7078`, 22:06:19 UTC).
    - **Decided:** OD1, fixed zone bounds now, two canonical variables for two teams' different zones, a mismatch
      refused fail-closed; a relative variable such as "80 % of Vmax" is a later derived variable (phase 11 of the
      plan), not a zone mapping. OD2, the preview's fields as recommended. OD3, at least 3 athletes for min and max.
    - **The *Rukovodilac*'s reading of the short answers:** OD4, a system mapping may carry zone or threshold bounds;
      OD5, D9 for an active platform admin in the platform workspace, with a reason, refused while the owner team has
      an active binding of that source team or an open activation on one (the narrower reading).
    - **OD4 confirmed, and the order of phases 7h and 7i decided** as the *Rukovodilac* recommended: „oba pitanja po tvoojoj preporuci, e915a5b9 je deployed” (turn `e21a1604`, 22:19:50 UTC).
      The order: the path to the first controlled import first (7f-B → 7e-B → 7g-B → a minimal phase 8 → phase 9),
      then 7h and 7i, before more clubs are brought on.
108. **OD6: a club's admin does its club's mappings** (supersedes C30's "only a platform admin" for a club mapping's
    status changes once phase 7h is built, and C106's last sentence for A1 and A2 on a club mapping).
    - **The owner's words:** „Povezivanje veza i raskidanje veza izmedju varijabli radi pre svega klupski admin, moze i
      sistemski ali pre svega klupski jer je to njegov posao. Zamisli da imamo 100 klubova …” (turn `122a4df5`,
      21:56:25 UTC); „moje zone mogu da se zovu kako hocu, a da preuzimam u njih sta hocu, mislim. Rekli smo da sam mogu
      da klupski admin da radi mapiranja, i da preuzima sistemske varijable” (turn `a73981ac`, 22:08:40 UTC); „znaci
      promeni u skladu sta sam hteo, ne vidim problem, da li ti vidis” (turn `88ad60ca`, 22:09:13 UTC).
    - **The *Rukovodilac*'s reading:** a club's active admin approves (`needs_review → active`), disables and replaces
      its own club's mapping versions; system mappings, the source fields' unit and meaning, the unit conversions and
      D9 stay the platform admin's. Phase 7h, a migration, its contract J14 on the *Rukovodilac*'s order. Until it is
      built, A1 and A2 stay the platform admin's.
    - **The product rule beside it:** a club's variable is named as the club likes and its admin chooses the field that
      fills it; its physical definition (unit, zone bound, threshold) must match what GPEXE computes for the team, or
      the import refuses it fail-closed (ADR-007).
109. **OD7 and the guideline: system variables are a starter kit.**
    - **The owner's words:** „Sistemske kanonske varijable su pre svega zamisljene kao nesto sto klub moze vrlo brzo
      da koristi da mozda ih ubaci u svoje da ne mora da ih kreira ako mu odgovaraju, ako ne odgovaraju on moze i da
      ih sakrije, ne trebaju mu na primer... To je sustina, svi ce oni napraviti neki svoj skup core varijabli” (turn
      `bf4c6ce7`, 21:59:39 UTC), and turns `a73981ac` and `88ad60ca` above; „Na zalost mi mozemo porediti samo ono  sto
      klubovi budu preuzeli kao sistemske varijable, ali definitivno moramo imati slobodu klubovima da sami biraju sta
      hoce da uvoze i koriste. Takodje oni ce koristiti razlicite gps sisteme ne samo gps, tako da ovaj deo sorce
      metrics treba da imam u vidu da ce mozda imati total distance dobijen od gpexe u jednom timu, a u drugom klubu od
      catapult sistema...” (turn `d1b4e6e5`, 22:12:14 UTC); „nemoj sada da se zamaramo sa uporedjivanjem izmedju
      klubova …” (turn `67e1025c`, 22:15:23 UTC).
    - **OD7's two forms, both offered** (the *Rukovodilac*'s decision, its message queued at 22:17:27 UTC; the owner
      is not asked separately): (a) **use as is**: the system variable is mapped and activated for the club's teams
      without a copy, and the club may hide it; (b) **copy to own**: a club variable with the system variable's
      mappings as the club's draft versions, approved under OD6 (C108). Every club builds its own core set. Phase 7i
      (the two forms and hiding; hiding per club is likely a new table, so a migration), its contract J15 on the
      *Rukovodilac*'s order.
      **Made concrete by J15 (C132–C140, accepted 2026-11-02):** hiding is the table of J15 section 7.3, the copy and
      its links the tables of sections 7.1 and 7.2, and both forms the routes of section 4.
    - **Comparing clubs:** not a goal now (turn `67e1025c`). If it is ever wanted, it is possible only through system
      variables a club uses as they are (form a); a club's copy (form b) is the club's own. Nothing is built for it.
    - **Several sources** (turn `d1b4e6e5`: GPEXE in one club, Catapult in another): the accepted decisions already
      cover it: a canonical variable is created independently of any source (C2), several sources may fill the same
      canonical variable (C4), two sources for the same fact are never merged (C5), and a fact's provenance is its own
      row (C10). A new source is its own adapter, its own source fields with their unit evidence (as C97 asks for
      server3) and its own mappings; no canonical variable or screen changes for it. Not planned before the first
      import.

110. **A value out of a variable's limits, and a missing value of a required field: target C, pilot B**
     (supersedes, for the pilot, C14's "blocks the whole candidate" and section F's row 4; amends J17).
    - **The owner's words:** „1. Vrednost van granica varijable i vrednost koja nedostaje kod obaveznog polja: cilj je
      opcija C — sesija čeka, admin bira „izostavi samo tu vrednost" (podrazumevano) ili „uvezi ipak" uz obavezan
      razlog i zapis ko je odobrio. Za pilot, dok C ne postoji, opcija B — izostavlja se samo ta vrednost, ostatak
      sesije se uvozi, pregled jasno kaže zašto. Izmeni J17 (R8, C14, O6) u skladu s tim pre koda 9-B.” (owner turn
      `f2ed35f4` in the *Rukovodilac*'s chat, 2026-11-01 19:22:07 UTC; relayed with its event id and checked by the
      executor).
    - **Form B (the pilot, built in 9-B):** a converted value outside the canonical version's `min` / `max`
      (`canonical_value_out_of_range`), or a missing value under a `required` activation (`required_value_missing`),
      leaves out only that athlete's value at that level, as a "Left out" entry with its reason; the rest of the session
      imports and the candidate stays Ready if nothing else blocks it; never a zero; the value is never logged or
      returned; the review says why. C16 (unit, shape and threshold mismatches block the whole candidate) and C17
      (`no_mapped_values`, never Ready, when nothing would be written) are unchanged.
    - **Form C (the target, a separate later work):** the session waits; an administrator chooses "leave out only this
      value" (the default) or "import anyway" with a mandatory reason and a record of who approved it.
111. **Editing a canonical variable** (a separate contract after phase 9).
    - **The owner's words:** „2. Izmena varijable: naziv, kratak naziv, opis i ikona uvek se menjaju na licu mesta.
      Jedinica, dnevno sabiranje, min/max, uslov, nivoi i ključ menjaju se na licu mesta samo dok varijabla nema
      nijednu vrednost i nijedno mapiranje; posle toga samo nova verzija (ključ trajno). Svaka izmena se beleži.
      Pripremi ugovor kao poseban posao posle faze 9.” (the same turn `f2ed35f4`).
    - Not built; its contract is written after phase 9 (likely with a migration, the versions being append-only).
112. **Mapping by drag and drop: the direction for future mappings** (a direction, not a contract; it is intended to
     change C97, M2b and J16 for mappings after the pilot, once its contract is accepted).
    - **The owner's words:** „kada se budu radila mapiranja u buduce u klubovima, potrebno je da taj neko uradi prvi
      uvoz i dobije se tabela sa varijablama od strane kluba, admin izabere varijable koje hoce da mapira, za njih
      dobije vrednosti iz tabele nakon toga radi prevlacenja za dvojicu sportista (potrebno je da je mapirao na isti
      nacin i jednog i drugog. Znaci na osnovu potvrdjenog prevlacenja to ce biti dokaz. Nema potrebe za ovim
      smaranjima realno. Potrebno je samo da se ucita vrednost i za to da odredi. Znaci ono sto vidim i prevucem tamo
      tako je, Upustvo ce dobiti sta treba da vode racuna npr. Znaci napraviti userfriendly” (owner turn `7fca0a79` in
      the *Rukovodilac*'s chat, 2026-11-01 19:54:28 UTC), and, on the *Rukovodilac*'s interactive sketch of it: „ovo
      izgleda dobro, mnogo je jednostavnije i prihvatljivije, smatram da ovako nesto treba da bude u nasoj
      aplikaciji.” (owner turn `fbeca2ea`, 20:02:15 UTC). Both relayed with their event ids and checked by the executor.
    - **The direction, as the *Rukovodilac* understood it, on a sketch the owner found much simpler and acceptable**
      (not the owner's own text; its details are settled by the contract):
      - one screen, opened from the review of a first import: on one side the GPEXE columns with a raw value and its
        unit, on the other the club's or the system's variables;
      - the administrator drags a column onto a variable (on a phone: tap, then tap); the screen proposes the conversion
        from `unit_conversions` and shows, for two athletes of the same stored session, what GPEXE sends, what OptiMove
        will store and what the GPEXE screen should show (mm:ss, km/h);
      - the administrator ticks "matches"; that confirmation (who, when, which values) is the evidence; one click
        "Save and switch on for the team";
      - units that do not agree are refused, with the reason; a short guide comes with the screen.
    - **What it is intended to change:** for mappings after the pilot, the C97 evidence standard, M2b's two acts with a
      document under `docs/` (C91–C97, J4) and J16's four steps are meant to give way to the confirmed drag and its
      stored record. How far (above all the meaning act and the platform's confirmation, questions (a) and (b)) is
      settled by its contract; until that contract is accepted, C91–C97, M2b and J16 apply unchanged. The pilot keeps
      what was agreed: the P1 / P2 evidence of the three fields (PR #316 and its meaning companion) and the acts of J17
      section 10.2.
    - **Open for its contract:** (a) what remains of the meaning act and how it is recorded; (b) whether the platform
      still confirms a system field or the first administrator's confirmation counts; (c) two athletes of one session or
      of two sessions; (d) where the evidence is stored — the exact values for the administrators, no names for anyone
      else.
    - **When:** the contract ("mapping by drag and drop") is the first work after phase 9, together with the automatic
      switching-on of system mappings and C111. Nothing of it is built before its contract is accepted.
    - **Its contract:** J18, `docs/ai/c112-drag-mapping-contract.md`, proposed on 2026-11-01 on the *Rukovodilac*'s
      order (status Proposed, documentation only). Not accepted and nothing built; until it is accepted, this entry
      and C91–C97, M2b and J16 stand as written.

113. **J18's Q1–Q14 answered by the owner (2026-11-04); C113–C125**
    - **The owner's words** (relayed by the *Rukovodilac* on 2026-11-04 with the answers below; quoted where the owner's
      wording matters): Q6 „nije bitno… bitno je da je povezano ono što je povezano”; Q11 „nemamo maloletnih i ne brini o
      dozvolama”. The status of J18 stays Proposed in its header until the *Rukovodilac* amends it; its code goes after
      the U parts of J19 (`docs/ai/gps-import-flow-contract.md`) unless the owner says otherwise.
    - **C113 (Q1):** J18 is accepted as the contract of C112, with the effects of its section 8.6.
    - **C114 (Q2), by the owner, softening recommendation a2:**
      - global and system fields and system sets are confirmed by the platform, without a document: a note on the board
        "this column is column X on the GPEXE screen". Zones and thresholds the same, with an optional upload of a
        GPEXE-screen image as evidence, not required;
      - a club takes responsibility for its own mappings and thresholds, with an in-app instruction that warns what to
        check.
      - **Amends C97 for zones and thresholds:** they are no longer "document only". C97's text and the evidence
        documents stand until a pull request amends them; the unit and meaning evidence of the seeded fields (P1, P2) is
        unchanged.
    - **C115 (Q3):** b1, a club's confirmation is valid for that club only; no b3.
    - **C116 (Q4):** a global confirmation from an observation needs two sessions with two athletes each.
    - **C117 (Q5):** as recommended: one stored session, two athletes, the same pair for all rows, chosen by the server,
      values non-zero and different.
    - **C118 (Q6):** as recommended: d1, values removed after 90 days by a scheduled purge with no actor, erasure by a
      platform admin with a fixed reason code; backups follow their own retention and the removal runs before a restored
      copy is used.
    - **C119 (Q7) and C120 (Q8):** as recommended (Q7: the two-athlete values as a scoped exception to C28, J11's OD2/OD3
      and J16 sections 7 and 9; Q8: a visible per-row requirement toggle prefilled *Required*, explicit in every saved row).
    - **C121 (Q9):** as recommended: pre-placed and switched on by the same click, off until clicked, never switched
      back on by itself. **New from the owner, a delta to J18:** the admin makes the mapping and may **change** it while no
      value is written under it (no T6 row); after the first value the rule is replacement (disable, then place again).
      Versions are immutable (v34 T4), so "change" means a new version with no gap and no written value under the old
      one. What it needs from v34/T4, v43's replacement chain and the gate is checked in a proposal that goes to the
      *Rukovodilac* before any code.
    - **C122 (Q10):** yes, J18 starts, ★★.
    - **C123 (Q11):** no legal basis is needed for the stored confirmation values, nor for names and dates of birth in
      J19's U3; the gate before U3 is closed. **Condition:** if a minor athlete is ever added, the question opens again. The owner repeated it the same day: „ne treba pravni osnov, oni su članovi kluba i već se znaju njihovi podaci, a trenutno mi nikoga maloletnog nemamo”; on that basis the team coach sees the date of birth in U3 (J19 R2).
    - **Q12:** a team coach sees a club variable's name and unit (already C127).
    - **C124 (Q13):** option one: a club admin activates a club version of a field without parameters only through the
      board; a replacement is "disable in Mappings, then place again". "Ordinary columns" are fields without parameters
      (time, distance, max speed), as opposed to zones and thresholds.
    - **C125 (Q14):** option one, as already built in v53 (the copy link of J15 section 7.2).

126. **J14 accepted; O1: a club's admin activates, replaces and disables its club's mapping versions (phase 7h)**
    - **The contract:** J14, `docs/ai/phase7h-club-admin-mappings-contract.md`, merged as PR #333 (`f0578a72`) exactly
      from `3a4f7933` after both ★★ GOs; built in 7h-B with migration v52.
    - **The owner's words:** „J14 O1–O6 i J15 O1–O9 po preporuci, odobravam oba ugovora” (owner turn `95c006f2` in the
      *Rukovodilac*'s chat, 2026-11-02 20:16:10 UTC; relayed with its event id by the *Rukovodilac*'s order
      `011e7d13`, 20:16:22 UTC; checked by the executor in the transcript). The same words decide C126–C140.
    - **O1, as recommended:** J14 section 2 as written. Club X's active admin, in club X's workspace, activates,
      replaces and disables club X's own mapping versions, with A1's listed starts on club X's bindings and the ends
      they write. System mappings, a source field's unit and meaning, the conversions, D9 and the revision lifecycle
      stay the platform admin's, and the platform admin keeps everything it has today. „moze i sistemski” is read as
      "a platform admin may also do it".
    - **In force** once 7h-B is merged and v52 deployed. It supersedes C30 for a club mapping's status changes and
      amends C33, C106's last sentence, D6, D10 and section G; each place is marked (J14 section 13, R11).
      **In force since 2026-11-03:** 7h-B was merged as PR #339 (`0334ddbd`) and deployed live at 08:14:38 UTC, and
      v52 was directly confirmed on production by the *Rukovodilac*'s read-only post-check (J14 section 17).
    - **The *Rukovodilac*'s R1–R13** (J14 section 12) as recommended. R13's lock-order pull request is widened by
      J15's R13 (C132): it also moves A1 to D's order, and it comes after 7h-B and before 7i-B.
127. **O2 (J17's O16): a team coach sees a club variable's name and unit in its team's results (J14 O2 (a))**
    - A small pull request, 7h-V, merged and deployed before 7h-B's deploy. The audience: an active coach of an
      active team of that club, in that team's workspace, resolved from the active team workspace and never from roles
      held elsewhere — C99's predicate (`resolveVariableEditor`, as R17 already uses it). What is returned: only the name
      and unit of definitions that appear in results the caller already reads, never the club's catalog, and only for
      `owner_scope = 'club'` of the team's own club (an athlete's older result can carry another club's variable).
      `catalogVisibilitySql` is not touched (it is built from every role the user holds and also gates measurement
      writes); athletes are unchanged. Its tests: a coach of another club's team, the same coach in a second team's
      workspace, and a result carrying another club's variable get no name. It answers J17's O16 (J17 section 12.2);
      until 7h-V is deployed, O16's rule stands. (7h-V was deployed on 2026-11-02, live at 21:59:35 UTC, so that
      condition is met.)
    - **As built (7h-V; J14 section 16; merged as PR #337, `d3dcb641`, and deployed on 2026-11-02):** `variableNamesById` on `GET /api/training-activity/:activityId`
      (name, short name and the current version's unit of the team's own club's variables in the facts read, for C99's
      audience only; `{}` for everyone else); the Activities results header, the athlete drawer and the column picker
      read it behind the catalog; the roster names no other club's variable, for every basis; the dashboards are
      unreachable for a club variable (v16), so unchanged. Decided by the *Rukovodilac*'s V1–V7 (event `66518c44`); the
      other owners' user and team variables in the roster and in `/metrics/occasions/:id` and `/metrics/results` are a
      separate info-hiding task (V2).
128. **O3: no separation of duties inside a club**
    - The same admin may create, submit, activate, replace and disable, as C104 Q6 decided for platform admins. The
      compensating control: an active mapping writes nothing by itself, and an import stays separately approved (v23).
129. **O4: any active admin of the club**
    - Any active admin of the club may replace or disable any version of the club's mappings, whoever activated it.
130. **O5: Q1(c) and the pinned step's cap before more clubs are brought on**
    - Each is its own small pull request; neither blocks 7h's code, merge or deploy while one club exists.
131. **O6: how simple the screen becomes for a club admin**
    - (a) *Activate*, *Replace* and *Disable* for the club's admin in 7h-B; (b) *Save and activate* as its own
      frontend pull request, 7h-F, right after 7h-B; (c) J18's board later.
    - **The *Rukovodilac*'s sequencing** (its order of 2026-11-02, event `783e3591`, correcting its earlier `011e7d13`),
      which does not change O6: 7h-F and the lock-order pull request come after 7h-B in either order, and 7i-B only
      after the lock-order pull request (C132).
132. **J15 accepted; O1: what hiding a system variable does (phase 7i)**
    - **The contract:** J15, `docs/ai/phase7i-system-variables-club-contract.md`, merged as PR #334 (`93f36615`)
      exactly from `aa0b2589` after both narrow ★★ GOs; built in 7i-B with its own migration (the next free number
      after v52 and J18's).
    - **The owner's words:** „J14 O1–O6 i J15 O1–O9 po preporuci, odobravam oba ugovora” (owner turn `95c006f2` in the
      *Rukovodilac*'s chat, 2026-11-02 20:16:10 UTC; relayed with its event id by the *Rukovodilac*'s order
      `011e7d13`, 20:16:22 UTC; checked by the executor in the transcript). The same words decide C126–C140.
    - **O1, as recommended:** a per-club preference. The club no longer sees the variable in its lists and pickers,
      and it cannot be switched on for the club's teams; hiding is refused while the club's teams use it; recorded
      values, results and existing charts are never touched; *Show again* restarts nothing.
    - **In force** once 7i-B is merged and its migration deployed. It amends C88, C106 (`variable_hidden`) and D (the
      hide lock), and makes C109's hiding concrete; each place is marked (J15 section 14).
    - **The *Rukovodilac*'s R1–R13** (J15 section 13) as recommended. R13 makes the order of the pull requests
      mandatory: 7h-B → the lock-order pull request (A1 in D's order, with a route-against-route test of A1 against an
      Unbind and a club-admin revocation) → 7i-B.
133. **O2: who stops seeing a hidden variable**
    - The club's administrators and the coaches of all its teams (a coach of teams in two clubs: as decided by the
      club of the team they work in); athletes and other clubs see no change. A club's hide also stops a platform
      admin from switching the variable on for that club's teams.
134. **O3: what a copy takes over**
    - The variable exactly as OptiMove defines it now (unit, limits, zones, daily total, levels) and its active links
      to GPEXE fields, as drafts the club then activates; the name, short name, description and icon may be changed at
      once; categories are not copied.
135. **O4: the copy keeps OptiMove's internal name (key)**
    - Ready-made dashboards set up in the club's own workspace pick the copy once the club hides OptiMove's variable
      (until then a new one asks which to use); team dashboards keep using OptiMove's variable (C138).
136. **O5: one copy per club and OptiMove variable**
    - An archived copy is brought back, not copied again.
137. **O6: moving teams to the copy**
    - One step per team, keeping Required / Optional, with no moment in which a search finds the field without a
      mapping; available once a club's admin can activate its own mappings (7h-B).
138. **O7: charts of club variables (from the code, not tested)**
    - Today no dashboard can show a club variable's imported values. A separate pull request, before more clubs are
      brought on, lets a team's dashboards use its own club's variables (a migration and a security review); until
      then the move card says that the team's existing charts of OptiMove's variable get no new points after the move.
139. **O8: the pilot club stays on OptiMove's variables**
    - Copying and hiding are first used by a new club, with its own test data.
140. **O9: history after a move (from the code, not tested)**
    - Sessions imported before the move stay under OptiMove's variable; if GPEXE later changes one, its re-import goes
      to review once and keeps OptiMove's value. The copy's page says so. No tool moves old sessions (ADR-007).

**Calculated variables, step 1 (the owner's order of 2026-11-18, option B; the *Rukovodilac*'s decisions 1-10 of the same
day, J21).** A calculated variable is a Metrics Core variable whose value is OptiMove's sum of other variables, written once,
in the import's own transaction, beside its inputs (never computed again at read time). The first one is HMLD = power zone
distance 3 + 4 + 5.

141. **No switch per team.** A calculated variable is calculated for a team once all its inputs are switched on for that
    team (the screen says so).
142. **A missing input is no value.** The preview gives the reason per athlete; a partial sum is never stored.
143. **A superseded or corrected input supersedes the calculation.** The calculated value is rewritten on the new occasion
    or withdrawn when an input is missing there (tested both ways, a manual correction included); a stale sum is HIGH.
144. **From now on.** A calculated variable applies to sessions imported after it exists. Its value names its formula
    version and its input values (`computed_by_ref = { formulaVersionId, inputValueIds }`), so a later backfill needs no
    schema change.
145. **Zero is a value, missing is not.**
146. **The dashboards' query changes as little as possible** (the paths it touches are listed, and existing series are
    proven unchanged, before PR 2 is frozen).
147. **Nothing on the athlete's screens in step 1.**
148. **The undo removes the calculated values in its own transaction** (tested through the real route).
149. **v77 is ★★** (migration, materialization, the writer's transaction): preflight, post-check, rollback, harmless if
    deployed alone, applied only on the owner's order.
150. **The screen: New variable → Calculated**, the inputs chosen by name, no formula syntax.

**The condition rule (the *Rukovodilac*'s review of 2026-11-18; no migration).** A field without a condition (a revision
of `parameter_kind` `none`) never fills a variable whose current version has a condition (`condition_description`). Before
it, only the screens refused it (the board's `condition_mismatch`, Mappings' choosable check): the server took canonical
parameters `{}` for such a revision, v34's parameter check returns early for kind `none`, and v66 gates only the club
admin's basis. Now three server paths refuse it with `409 condition_mismatch` and write nothing: T4 create
(`createVersion`, after `notReadyCodeOf`), A1 (`activateVersion`, after `canonical_version_changed`; the variable's lock
statement is unchanged, and the current version's condition is read without a lock, since the version is immutable
and the variable row is held `FOR SHARE`), and the board, as defence in depth, at every way in: the save's preplaced row (`preplacedOf`), the placement of a
column on an OptiMove variable on a club board (`placementOf`'s system branch, which a save's new row also takes), and the
read, which neither offers such a version nor counts it as feeding the variable (`readBoard`). Production
held 0 such versions and 0 open activations of them (the *Rukovodilac*'s read-only check), so the refusal is outright.
The later zone-match pull request (its own ★★ migration after v77) replaces it with "refused unless the matched range is
written in the same transaction". Test: `source-metric-board-save-18-3.test.mjs` CM (both bases; mutations of the three
guards killed) and `metric-mappings.actions.test.mjs` 23 (the draft's and the activation's sentences, and a lost
activation's Check result settles on the code).

---

## D. Accepted model — **implemented as schema in M1 (v34, merged and deployed); read and first written by M2 (J1), used by the importer only from M4**

At `af11338` nothing of this section existed. Migration v34
(`migrations_v2/202610121000_training_load_v34_source_metric_mapping.sql`, rollback
`docs/runbooks/source-metric-mapping-v34-rollback.sql`) builds D1–D10 and the D12 seed as described,
with the owner's M1 decisions C40–C58; where the build adds a detail the design left open, an
**As built (M1)** note says so. No route, service, importer, mapper, preview or writer reads these
tables yet (M2, M4). **Lock order for every writer**
(admin and importer): `unit_conversions` → T2a → T2b → T3 → T4 → `metric_definitions` (the
canonical row, `FOR SHARE`) → its scope-capability rows (`FOR SHARE`, activation only) → T5 → the
team binding (`FOR SHARE`, a new T6 fact only) → the Metrics Core connection (`FOR SHARE`, a new T6
fact only) → the acting user's `user_global_roles`, `user_club_roles`,
`users` and `clubs` rows (`FOR SHARE`, after every registry row; no role or club writer ever waits
on a registry row), ascending by id within a table. The replacement sequences written in D3 and D6 are the order of **state changes**,
not of locks: an operation pre-locks every T2b, T3 and T4 row it will touch `FOR UPDATE` in this
order, then the canonical `metric_definitions` row `FOR SHARE`, then the T5 rows, before its first
modification, and inserts T5 rows ascending by binding id. The T4 INSERT trigger reads
`unit_conversions` as a plain read.

**Amended by J15 (C132, accepted 2026-11-02; in force once 7i-B is merged and its migration deployed):** a new
advisory class, the hide lock (J15 section 5), comes on every path that takes it after the path's last row lock (the
rights and, in a start, the binding, team and club) and before its state checks and its first write, several ascending
by `(club, definition)`; after it no new row lock is taken. **Amended by J14 (C126, accepted 2026-11-02; in force once
7h-B is merged and v52 deployed):** the acting user's rows are locked users first (`u, r`) in the club-admin re-check
(J14 R13); the remaining role-first branches and A1's order are the lock-order pull request, which comes before 7i-B
(J15 R13). **Built as LO-1 (J14 section 18; PR #344, merged and deployed on 2026-11-03):** every service rights check locks the users row first
(`u, g`, `u, r`, `u, r, c`), A1 takes its listed bindings and teams before its rights and the clubs right after them;
the database functions that still lock role first (v23, v26, and the trigger re-locks of v34, v35 and v38) are LO-2,
a later migration.

Every transition trigger locks the parents it reads `FOR SHARE` in the same order before reading
them (T4 → `active` locks T2b, T3, then the canonical `metric_definitions` row; a T5 insert locks
its T4 row), so "retire vs activate", "disable vs activate" and "canonical repoint vs activate"
are serialized and never check-then-act races. The guard on `metric_definitions` (decision 9)
reads T4 with a plain SELECT and never a lock, which is what keeps the order cycle-free against the
catalog writers that lock `metric_definitions` first (`trainingLoadMetricsCatalog.js:279`, :380,
:420) and against the importer (`gpexeImportWriter.js:178` before 9-B; since 9-B the importer creates no
definition and takes the canonical row only `FOR SHARE`, C57). v27 rows (connection, catalog,
binding) are read by the T5 trigger as plain reads in the v27 order connection → catalog →
binding, never locked, so an Unbind is never inverted; the one race this allows — an activation
inserted for a binding ended in the same instant — is harmless, because that binding applies to
nothing. The importer reads T5 unlocked first, then locks T2b → T3 → T4 → T5 `FOR SHARE` and
re-checks that the rows are unchanged (the F3c2g pattern; as built in 9-B it also locks the canonical
`metric_definitions` row `FOR SHARE` between T4 and T5, and the importer's full order is C57's as-built note); no admin operation ever takes a team
lock or a measurement row. Every write of M2 carries a `requestKey`; the operation's own audit row
is the request record (the F3c2f pattern, D10);
every COMMIT follows the F2 discipline (`verified_after_commit_error` / `503 outcome_unknown`,
never "nothing was changed"); a replay of a `requestKey` re-evaluates the caller's current right
before the saved answer is returned (the F3c2f rule). Every M2 route resolves ownership and the
active workspace in the service before any trigger can fire, answers the identical 404 of ADR-006
to everyone outside the rights of section G, uses stable codes only (a transition conflict is a
`409`) and never forwards a trigger's text; every new trigger raises a fixed message without an
id, so the triggers are backstops, never the first check. The acting user of every activation,
disabling and ending is verified in the database as an active platform admin (D6, D7); the same
identity check covers the revision's `unit_verified_by_user_id`, `meaning_verified_by_user_id` and
`activated_by_user_id` (T2b), `unit_conversions.created_by_user_id`, and `submitted_by_user_id`
against `submitted_basis` (an active platform admin for `platform_admin`, an active admin of the
mapping's club for `club_admin`) — a basis label never stands in for the user.

**As built (M1), lock order and reads.** The T4 transition to `active` locks, after the canonical
`metric_definitions` row, that definition's scope-capability rows `FOR SHARE` before it re-checks the
levels — the reads the trigger depends on are locked, as this section requires — so removing a level
and activating a version that applies to it never both succeed; the catalog writers lock
`metric_definitions` before touching capabilities, so the order stays cycle-free. T2a is read plain by
the T2b activation and the T5 insert: its state is implied by the chain (a T2a field is not retired
while a revision is `draft` or `active`; a revision insert locks the field `FOR SHARE`; T5 needs an
`active` T4, which needs an `active` revision), and a lock there would invert the order against a
writer that already holds T4. The T5 insert reads the v27 rows plain in the order binding →
connection joined with its catalog row (it needs the binding's connection id first), never locked;
the order of plain reads has no lock effect. The T6 insert locks its T5 row `FOR SHARE` (C49). Every
refusal is `42501` or `23514` with a fixed message (C44). A transition trigger runs after the row it
changes is already locked, so the documented order holds only when the M2 writer pre-locks T2b → T3 →
T4 as this section requires (an M2 acceptance item); a raw writer that does not can meet a clean
`40P01`, never an inconsistent row. The serialization pairs are tested in both orders with the second
operation proven to wait (`backend/tests/source-metric-mapping-m1.test.mjs` test 20, test 13 and 14).

**As built (M1), review corrections (2026-10-12):** a seed marker is accepted only inside the
seeding migration itself — it must name v34 and v34 must not be recorded yet, which is true only in
v34's own transaction (the runner records a migration after running it, in the same transaction);
afterwards a row with a marker has no acting user and is refused with `42501` on T2a, T2b and
`unit_conversions` (a later seeding migration replaces `source_metric_require_seed_window` to name
itself). Disabling a T4 version writes only its own facts (no submission or activation added on the
way). A T8 row with the club-admin basis must name a club-owned mapping (C45). The unit token refuses,
beside the locale's whitespace (`\s`), `|`, `=`, C0, DEL and C1, exactly these characters: `U+00A0`,
`U+00AD`, `U+061C`, `U+1680`, `U+180E`, `U+2000–U+200F`, `U+2028–U+202F`, `U+205F–U+206F`, `U+3000`,
`U+FEFF` — D3's "no whitespace" taken literally, widened by C53. The rollback refuses a database on
which v34 is not recorded.

**As built (M1), the owner's decisions C51–C58 (2026-10-12).** The owner freeze is a `BEFORE UPDATE OF
owner_scope, owner_user_id, owner_club_id, owner_team_id` trigger on `metric_definitions` that fires only
when one of the four changes and refuses when a T3 row names it; it takes no lock of its own — the
owner-change `UPDATE` already holds the row's lock (its strongest mode, the owner columns being in the
definition's unique key) before the trigger runs, and the T3 INSERT locks the definition `FOR SHARE`
(D4), so the two serialize on that row. The activation
(T4 `needs_review → active`) now starts with `source_metric_lock_conversions()` — the active
`unit_conversions` rows of the value pair and of the bound pair, `FOR SHARE`, ascending by id — then
locks T2b, T3, the canonical row and its scope capabilities as before, and checks the value conversion
and the bound conversion against the locked rows (C52); the T4 INSERT still reads `unit_conversions`
plain. The T6 INSERT locks T5 → the binding → the Metrics Core connection `FOR SHARE` and then reads
T4, T2b, the value chain (value → occasion → participant → event) and the v27 credential connection
plain (C55); none of those plain-read rows is locked by any M1 writer before T5, so the order stays
cycle-free. An ending of a binding (v27 Unbind, which takes the team's import lock inside its trigger)
or of a Metrics Core connection is a row UPDATE that waits for a fact holding the row `FOR SHARE`, or
lands first and the fact is refused; the real Unbind bounds that wait by its row `lock_timeout` and
answers `try_again` (C58). The T4 INSERT refuses a canonical unit that is not a unit token
(`canonical_unit_not_a_token`) and `target_unit` carries the unit-token CHECK (C56). Tests:
`backend/tests/source-metric-mapping-m1.test.mjs` 4 (C53), 8 and 9 (C54, C56), 21 (C51), 22 (C52),
23 (C55, C58) and 14 (the activation side of C49 / C55).

### D1. `source_host_catalog.api_family` (extension of v27)

`api_family text not null check (in ('api','rest_v1'))`, backfilled `e03 → api`,
`server3 → rest_v1`, immutable afterwards (extension of `source_host_catalog_immutable`,
`migrations_v2/202609271000_training_load_v27_source_credential_connections.sql:97`). A test
compares the column with `SOURCE_HOSTS[*].apiFamily` in `backend/src/sourceHosts.js:49-58`; the code
stays the authority and the database must agree. Without it the database cannot refuse an
activation of a contract proven on `rest_v1` for an `api` host. The v28 rollback script's row
comparison is to be checked in M1.

**As built (M1):** the immutability is a separate trigger beside the v27 guard
(`source_host_catalog_api_family_immutable`), so the v27 function is unchanged and the v34 rollback
restores nothing but drops its own objects; a catalog row the backfill cannot place stays NULL and
fails the migration (no guessed family); a test compares the column with `SOURCE_HOSTS[*].apiFamily`.
The v28 rollback's row comparison (label, state, note) is unaffected: it refuses under any later
migration, and after a v34 rollback the column no longer exists. The v27 runbook's "Adding a confirmed
shard" insert names `api_family` (a later data-only catalog migration without it fails, and with it
the deploy that carries it); a test runs that insert shape.

### D2. T2a `training_load.source_metric_definitions` — stable identity of a source field

- Purpose: one row per field a source offers, with no semantics. System-owned, written by a
  platform admin. Holds no athlete data.
- Columns: `id`; `source_system` (`^[a-z][a-z0-9_]{1,30}$`); `api_family` in `api|rest_v1`;
  `source_metric_key` (`^[a-z][a-z0-9_.]{1,120}$`, the field path, e.g.
  `athlete_session.total_time`, `more.complementary_data.power.distance`); `source_label` (the
  source's own name, 1–80, the only editable field); `state` in `active|retired` with
  `retired_by/at/reason` null together; `created_by_user_id`, `created_at`; `seed_migration text`
  (CHECK: exactly one of `created_by_user_id` or `seed_migration` is set, D12).
- Uniqueness: `unique (source_system, api_family, source_metric_key)`;
  `unique (id, source_system, api_family)` (composite FK anchor).
- Immutable: system, family and key always. DELETE refused. `retired` refused while a revision is
  `active` or `draft`.
- Never stores a unit, a value, a bound or a threshold. Its only free text is `source_label` and
  `retired_reason`, bounded and single-line (no control character). No free-text column of any
  table in this section is a place for an athlete's name, id, date of birth or value: the UI and
  the runbook say so in so many words, because these rows are immutable or append-only and cannot be
  erased.

### D3. T2b `training_load.source_metric_definition_versions` — the proven contract, revisioned

- Purpose: the evidence-bearing contract of a field: shape, parameter kind, levels, proven units,
  proven meaning. A correction is a new revision; the old one is retired, never changed.
- Columns: `id`; `source_metric_definition_id` → T2a; `revision_number > 0`; `value_shape` in
  `number|numeric_text|unit_value_object|zone_distance|event_count`; `parameter_kind` in
  `none|zone_bounds|event_threshold` with `(value_shape = 'zone_distance') = (parameter_kind =
  'zone_bounds')` and `(value_shape = 'event_count') = (parameter_kind = 'event_threshold')`;
  `supports_session`, `supports_drill` (at least one); every unit column of this table
  (`expected_source_unit`, `source_unit`, `expected_source_bound_unit`, `source_bound_unit`) holds
  a **unit token**: a CHECK of 1–30 characters with no whitespace, no control character, no `|` and
  no `=` (the same token the fingerprint of section E renders); `expected_source_unit`, `unit_note`
  (hypothesis, documentation only); `source_unit` (**only a proven unit, NULL until proven**);
  `expected_source_bound_unit`, `source_bound_unit` (only for `parameter_kind <> 'none'`; a zone
  revision with a proven value unit must also have a proven bound unit); `bound_operator` in
  `between|>=|>|<=|<` (only for `parameter_kind <> 'none'`; a deceleration threshold is `<=` with
  a negative value; NULL until the meaning is verified, required
  for `verified`; the operator the source applies to its bound — confirmed in the same act as the
  meaning, immutable once set, part of the proven contract; a different operator is a new revision,
  and an old fact stays bound to the old contract through its mapping version; accepted
  2026-10-12, C38); `unit_verified_by_user_id`,
  `unit_verified_at`, `unit_evidence_ref` (null together; `(source_unit is null) = (unit_verified_at
  is null)`); `meaning_verified_by_user_id`, `meaning_verified_at`, `meaning_evidence_ref` (null
  together); `evidence_status` in `unproven|documented|observed|verified` with
  `(evidence_status = 'verified') = (source_unit is not null and meaning_verified_at is not null
  and (parameter_kind = 'none' or bound_operator is not null))`;
  `evidence_ref` (required unless `unproven`); `state` in `draft|active|retired` with
  `activated_by/at` and `retired_by/at/reason`; `created_by_user_id`, `created_at`;
  `seed_migration text` (CHECK: exactly one of `created_by_user_id` or `seed_migration`, and for
  an `active` row exactly one of `activated_by_user_id` or `seed_migration`; a row inserted
  directly as `active` — not through `draft → active` — is allowed only with the seed marker,
  D12).
- Uniqueness: `unique (source_metric_definition_id, revision_number)`;
  `unique (id, source_metric_definition_id)` (anchor for T4);
  `unique (source_metric_definition_id) where state = 'active'` — **at most one active revision per
  (system, family, key)**; `unique (source_metric_definition_id) where state = 'draft'` — at most
  one draft in preparation.
- Immutable: `value_shape`, `parameter_kind`, levels from INSERT; `source_unit` and
  `source_bound_unit` write-once, only together with the verification fields; `evidence_status`
  only upwards.
- Transitions: `draft → active → retired`, `draft → retired`. `active` refused while another
  revision of the same definition is not `retired` (the partial unique enforces it physically).
  `retired` refused while a T4 version pinned to the revision is `active` or `needs_review`.
  DELETE refused.
- Audit (T8): `source_metric_revision_create`, `source_metric_unit_verified` (with `evidence_ref`),
  `source_metric_meaning_verified`, `source_metric_revision_activate`,
  `source_metric_revision_retire`.
- Never stores a value, a bound or a threshold. `evidence_ref`, `unit_evidence_ref` and
  `meaning_evidence_ref` carry a CHECK for a document-path-plus-anchor shape (a restricted alphabet,
  no space, 1–300 characters); `unit_note` and `retired_reason` are bounded single-line text without
  control characters. The D2 warning applies to every one of them.
- **Revision replacement** (M2 operation, one bounded transaction): prepared in advance (draft
  revision R+1, its unit and meaning verified and audited, new T4 versions pinned to R+1 in
  `needs_review`); then, under the lock order above: end every open T5 activation of the versions
  pinned to R → `disabled` those versions → `retired` R → `active` R+1 → `active` the new T4
  versions → new T5 activations only for the explicitly listed bindings. The new revision inherits
  nothing; old facts and old versions stay pinned to R.

### D4. T3 `training_load.source_metric_mappings` — the stable identity of one link

- Purpose: "this source field feeds this canonical variable". May be created before the unit is
  proven (decision 27).
- Columns: `id`; `source_metric_definition_id`, `source_system`, `api_family` with
  `fk (source_metric_definition_id, source_system, api_family) → T2a (id, source_system,
  api_family)`; `metric_definition_id → metric_definitions(id)`; `owner_scope` in `system|club`
  with `owner_club_id` (`system` ⇔ null club); `created_by_user_id`, `created_at`.
- Uniqueness: `unique (source_metric_definition_id, metric_definition_id)` — one lineage per pair,
  changes go through versions; `unique (id, source_metric_definition_id, metric_definition_id)`,
  `unique (id, source_system, api_family)` and `unique (id, owner_key)` (anchors; the last one lets
  T4 carry a checked, non-null owner key for the per-owner unique of D6). `owner_key text not
  null` is a generated stored column, `coalesce(owner_club_id::text, 'system')`: it is never NULL,
  so a composite FK that copies it is always checked (PostgreSQL's default `MATCH SIMPLE` skips a
  foreign key whenever a referencing column is NULL, which is why the nullable `owner_club_id` is
  not used as a copied key).
- Trigger: a `system` mapping targets a `system` canonical definition; a `club` mapping targets a
  `club` definition of the same club; the definition is `active` at creation. Identity immutable;
  DELETE refused.

### D5. `training_load.unit_conversions` — the small, append-only gate of every conversion

- Purpose: the only place a non-identity factor between two units may come from, checkable by the
  database. **It is not a metric catalog**: it holds no metric key, label, type, level or
  semantics, only a pair of free-text units of the existing registries and a factor.
- Columns: `id`; `from_unit`, `to_unit` (1–30, different); `scale numeric` (`> 0`, finite; C54 —
  `unit_conversions_scale_positive`); `scale_divisor numeric` (`> 0`, finite); `offset numeric`
  (finite, may be negative) — "finite" is a CHECK that
  refuses `NaN`, `Infinity` and `-Infinity`, all three of which a PostgreSQL 14+ `numeric` can hold;
  `check (scale = 1 or scale_divisor = 1)`; `state` in `active|retired` with `retired_by/at/reason`;
  `evidence_ref` (required, the D3 shape CHECK); `created_by_user_id`, `created_at`;
  `seed_migration text` (CHECK: exactly one of actor or seed marker, D12). The
  conversion is `canonical = source × scale / scale_divisor + offset`; the divisor exists so that
  factors such as 1/60 and 1/3.6 are exact rational constants in `numeric`, never a rounded decimal
  (a representation of the owner's linear rule, decision 12, not a new kind of conversion; accepted
  2026-10-12, C34). **Normal form:** a factor whose value is a terminating decimal is stored as
  `(that decimal, 1)` — `m/s → km/h` is `(3.6, 1)`, `m → km` is `(0.001, 1)`; a factor that is not
  (1/60, 1/3.6) is stored as `(1, d)` with `d` its reciprocal in shortest terminating decimal form —
  `(1, 60)`, `(1, 3.6)`, never `(2, 120)`, `(36, 10)` or `(5, 18)`. The CHECK `scale = 1 or
  scale_divisor = 1` refuses every pair with two non-unit factors; numeric equality makes `3.60` and
  `3.6` the same value; the M2 API refuses any other non-normal pair; the database enforces the
  exact tuple match against the single active row of the pair. **Representable range:** a
  conversion whose factor and reciprocal are both non-terminating decimals (for example 7/3), or
  whose offset is itself a non-terminating decimal (°F → °C, offset −160/9), cannot be stored in M1
  and is refused; none of the pilot's conversions (s, m, m/s, km/h) is affected, and widening the
  representation is a separate owner decision (K). The import writer never computes in binary
  floating point (D8, J M4).
- Uniqueness: `unique (from_unit, to_unit) where state = 'active'`.
- Maintained by a platform admin through M2 (T8 `unit_conversion_create` / `_retire`) or by a data
  migration. Rows are immutable; a correction is `retired` plus a new row. A T4 version keeps **its
  own copies** of the factors, so retiring a row changes no existing `active` version, no history and
  no fact; the table gates new versions **and their activation** (C52: the transition to `active`
  locks the active row of the value pair and of the bound pair `FOR SHARE` and checks the version's
  factors against it again, so a draft built from a row retired before its activation cannot be
  activated). Identity pairs need no row: the trigger accepts `1, 1, 0` when the units are
  string-equal.
- <a id="d5-unit-conversion-seed"></a>Seed (M1), as (scale, scale_divisor, offset): `s → min (1, 60, 0)`,
  `m/s → km/h (3.6, 1, 0)`, `m → km (0.001, 1, 0)`, `km/h → m/s (1, 3.6, 0)`. These four rows are SI
  definitions; their `evidence_ref` points here (`#d5-unit-conversion-seed`, a stable explicit anchor).

### D6. T4 `training_load.source_metric_mapping_versions` — the immutable mapping contract

- Purpose: one approved way to turn one source revision into one canonical version, with the
  conversion and the semantic parameters snapshotted.
- Columns: `id`; `mapping_id`, `source_metric_definition_id`, `metric_definition_id` with
  `fk (mapping_id, source_metric_definition_id, metric_definition_id) → T3 (id, …)`;
  `owner_key text not null` (the checked copy of the mapping's owner through `fk (mapping_id,
  owner_key) → T3 (id, owner_key)`; T3's `owner_key` is never NULL — a club id, or `'system'` —
  so this FK is checked for every row, system rows included, which a copy of the nullable
  `owner_club_id` would not be under PostgreSQL's default `MATCH SIMPLE`; the INSERT trigger fills
  it from T3 and refuses a supplied value that differs; immutable from INSERT. It exists because
  status lives on this table and ownership on T3, and a partial unique index cannot join — so the
  per-owner unique below is enforced by the database, not by the application);
  `source_metric_version_id` with `fk (source_metric_version_id, source_metric_definition_id) → T2b
  (id, source_metric_definition_id)` (**the exact revision**); `version_number > 0`;
  `metric_definition_version_id` with `fk (metric_definition_version_id, metric_definition_id) →
  metric_definition_versions (id, metric_definition_id)` (the exact canonical version);
  `conversion_kind` in `numeric_linear` (M1); `scale` (`> 0`, finite, C54), `scale_divisor` (`> 0`,
  finite), `offset` (finite), `check (scale = 1 or scale_divisor = 1)`, `rounding_decimals` (null or 0–6, a presentation field unused in the pilot; the
  storage scale of an imported value is the fixed S = 9 decimals of D8, not this column); `source_unit`, `target_unit` (copies,
  checked against the revision and the canonical version; both unit tokens by their CHECKs, C56); `conversion_note` (bounded single-line text, 1–500; required when the
  units differ); `parameter_kind` (copy of the revision); `source_parameters jsonb`,
  `canonical_parameters jsonb` (flat objects, no secret-named key, see section E);
  `parameter_fingerprint text not null` (computed by the INSERT trigger, never taken from the
  caller; `''` for `parameter_kind = 'none'`, otherwise `v1:` plus the SHA-256 hex of the canonical
  parameter text defined in section E, "Parameter fingerprint"; it lets one source field feed
  several canonical zone variables, one per distinct bound set, and carries no athlete, session or
  team identity);
  `parameter_scale` (`> 0`, finite, C54), `parameter_scale_divisor` (`> 0`, finite),
  `parameter_offset` (finite, may be negative), `check (parameter_scale = 1 or parameter_scale_divisor = 1)`;
  `applies_to_session`,
  `applies_to_drill` (at least one); `status` in `draft|needs_review|active|disabled` with
  `submitted_by/at`, `submitted_basis` (`platform_admin|club_admin`), `activated_by/at`,
  `activated_basis` (`platform_admin`), `disabled_by/at`, `disabled_basis` (`platform_admin`),
  `disable_reason` (bounded single-line text); `created_by_user_id`, `created_at`.
  **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** on a club mapping
  both bases may also be `club_admin` (v52).
- Uniqueness: `unique (mapping_id, version_number)`; `unique (mapping_id) where status = 'active'`
  — one active version per mapping; **the active canonical target of a source metric with given
  parameters is unique within one owner** (owner decision of 2026-10-12, C33), enforced by one
  partial unique index over the checked owner key: `unique (source_metric_definition_id,
  parameter_fingerprint, owner_key) where status = 'active'` — the system scope is the single key
  `'system'` and each club its own id, which is exactly the owner's "system: (field, fingerprint);
  club: (field, fingerprint, owner_club_id)" — so the platform may hold a system mapping of a (field, parameters) pair,
  each club its own mapping of the same pair towards its own club variable, and none of them is
  ever activated automatically; within one owner the same pair never has two active targets, and
  the three power zones of one field are three fingerprints that may all be active; `unique (id,
  mapping_id, source_metric_definition_id, metric_definition_id, parameter_fingerprint)`, `unique
  (id, mapping_id)` and `unique (id, source_metric_version_id)` (anchors for T5 and T6 — PostgreSQL
  requires a unique constraint with exactly the referenced columns). Supporting indexes:
  `(source_metric_version_id)`, `(metric_definition_id) where status = 'active'`. **No global
  unique per canonical and source family**: alternative source fields of the same API family may
  hold active versions towards the same canonical variable; exclusivity is decided at the
  activation (T5), where a binding may hold only one open activation per (field, parameters) and
  one per (canonical, scope), so when a system mapping and a club mapping of the same pair both
  exist the platform admin chooses explicitly which one that binding uses. The refusal within one
  owner is `409 source_metric_target_taken`; it names only the owner scope of the mapping being
  activated.
  **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** when a system and a
  club mapping of the same pair both exist, the club's admin also chooses, for its club's versions.
- INSERT trigger (fail-closed, also for direct SQL): a row is inserted only as `draft` (every
  later state is a checked transition, so no direct insert skips the active-platform-admin
  check); the revision is `draft` or `active` with
  `source_unit not null`; `source_unit` equals the revision; the pinned canonical version is
  `numeric` and its `unit` is not NULL and 1–30 characters (`metric_definition_versions.unit` is
  nullable free text, v10:143 — a version without a unit is not a mapping target,
  `canonical_unit_missing`) and a unit token (C56, `canonical_unit_not_a_token`), and `target_unit` equals it; `parameter_fingerprint` is computed by
  the trigger from `source_parameters`, never taken from the caller; levels ⊆ the revision's and ⊆ the definition's
  scope capabilities (`session` ↔ `session`, `drill` ↔ `component`); the value conversion is `1, 1, 0`
  (scale, divisor, offset) for string-equal units, otherwise exactly one active `unit_conversions`
  row `(source_unit → target_unit)` with the same `scale`, `scale_divisor` and `offset`; the
  parameter rules of section E.
- Transition to `active`: the revision is `active` and `verified`; the canonical definition is
  `active` with `current_version_id` equal to the pinned version; the parameter equivalence is
  re-checked, and so are the levels against the definition's current scope capabilities (a level
  removed while the version was `draft` or `needs_review` is caught here, the BEFORE DELETE guard
  of section E covering `active` versions only); `activated_basis = 'platform_admin'` **and** `activated_by_user_id` is an active
  platform admin at that moment — the trigger locks that user's `user_global_roles` row `FOR SHARE`
  and checks `users.is_active` (the v21 / v23 precedent), SQLSTATE `42501` otherwise; the basis
  label alone never proves the right. Transition to `disabled`: refused while an open T5 activation
  references the version; the same identity check on `disabled_by_user_id`. A club admin may only
  submit (`draft → needs_review`, `submitted_basis = 'club_admin'`); every other transition is a
  platform admin's. Transitions: `draft → needs_review → active → disabled`,
  `draft → disabled`, `needs_review → disabled`; nothing leaves `disabled`. All non-status columns
  immutable from INSERT. DELETE refused.
  **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** on a club mapping its
  club's active admin also activates, replaces and disables (not only submits), with the basis `club_admin`.
- Guard on `metric_definitions`: BEFORE UPDATE OF `current_version_id` or `state` refuses while an
  `active` T4 version pins the old current version (decision 9). The explicit order is: disable the
  mapping version → new canonical version → new mapping version → activate. No computed "stale"
  state exists.
- **Version replacement** (M2 operation `activate version N+1`, one bounded transaction, lock order
  above): end every open T5 activation of version N with `end_reason =
  'mapping_version_replaced'` → `disabled` N → `active` N+1 → new T5 rows only for the explicitly
  listed bindings, each with its own `requirement` and audit row. Every intermediate state satisfies
  the constraints; a failure rolls everything back; a lost COMMIT answer is verified on a second
  connection by `request_key`. Disabling without a replacement is the same sequence without the
  last two steps (`mapping_version_disabled`). Both sequences end every open T5 row of the version,
  including rows whose binding has meanwhile ended, so a stale activation never blocks a disable.

### D7. T5 `training_load.source_metric_mapping_activations` — the permission for one version on one binding

- Purpose: "this team binding may import through exactly this mapping version". Written and ended
  only by a platform admin in the first scope. **Superseded by C106** (2026-10-30): the club's own admin may also
  start and end an activation on its club's bindings (J10).
- Columns: `id`; `mapping_version_id`, `mapping_id`, `source_metric_definition_id`,
  `metric_definition_id`, `parameter_fingerprint` with `fk (…) → T4 (id, mapping_id,
  source_metric_definition_id, metric_definition_id, parameter_fingerprint)` (checked copies, so the
  partial uniques below can name them); `source_team_binding_id`, `team_id` with `fk (source_team_binding_id,
  team_id) → source_team_bindings (id, team_id)` (M1 adds `unique (id, team_id)` to the v27 table);
  `applies_to_session`, `applies_to_drill` (checked copies of the version); `requirement` in
  `required|optional` **without a default**; `activated_by_user_id`, `activated_basis`
  (`platform_admin`), `activated_at`, `reason` (bounded single-line text, 1–500); `ended_at`, `ended_by_user_id`, `ended_basis`
  (`platform_admin`), `end_reason` in `admin_ended|mapping_version_replaced|mapping_version_disabled`
  (null together; there is no reason for an ended binding, because an Unbind never writes this row).
- Uniqueness: `unique (source_team_binding_id, source_metric_definition_id, parameter_fingerprint)
  where ended_at is null` — a source metric with given parameters at most once per binding (the
  three power zones of one field are three open rows); supporting index `(mapping_version_id) where
  ended_at is null`; `unique (source_team_binding_id, metric_definition_id)
  where ended_at is null and applies_to_session` and the same `where … and applies_to_drill` — **on
  one binding and one scope a canonical variable has one activated source**; `unique (id,
  mapping_version_id, source_team_binding_id)` (anchor for T6).
- INSERT trigger: `activated_by_user_id` is an active platform admin (the same `FOR SHARE`
  identity check as T4; the basis label is never enough), and the ending UPDATE checks
  `ended_by_user_id` the same way; the version is `active`; the binding is `active`; the binding's
  `source_system` equals the field's; the `api_family` of the binding's connection host (`source_host_catalog`,
  through `connection.host_key`) equals the field's; the mapping's owner is read from T3 (never from
  an unchecked value of the caller; T4's `owner_key` is its checked copy); a `system` mapping on any binding, a `club`
  mapping only on a binding whose connection is club-owned by that club; a `team`-owned connection
  (allowed by v27, created by no route today) may host a `system` mapping only when
  `connection.owner_team_id = binding.team_id`, and **never a club mapping** — the v27 team-move
  guard protects only club-owned connections (`source_team_binding_guard_team_move`, v27:410-427),
  so the database cannot prove the club stays the same, and decision 24 says fail-closed; the level
  copies equal the version. The trigger locks the T4 row `FOR SHARE` (so a concurrent disable is
  serialized) and reads the v27 rows (connection, catalog, binding) as plain reads in the v27 order,
  never locked.
- UPDATE only of the ending fields; DELETE refused. An Unbind does not touch the row: the binding
  becomes `ended`, a new bind is a new id, so the old activation applies to nothing and stays as
  history. A team or club archive makes the import impossible through the existing resolver rules;
  the activation stays as history.
- **An activation never exists without a verified source contract**: it requires an `active` T4
  version, which requires an `active`, `verified` revision with a proven unit.

### D8. T6 `training_load.metric_value_source_provenance` — 1:1 with the value, append-only

- Purpose: every imported fact permanently names what produced it. Never read by any coach-facing
  reader: `canonical_activity_results()` and the dashboard query project explicit `metric_values`
  columns and do not touch this table.
- Columns: `metric_value_id` (PK, → `metric_values(id)`); `activation_id`, `mapping_version_id`,
  `source_team_binding_id` with `fk (…) → T5 (id, mapping_version_id, source_team_binding_id)`;
  `mapping_id` with `fk (mapping_version_id, mapping_id) → T4 (id, mapping_id)`;
  `source_metric_version_id` with `fk (mapping_version_id, source_metric_version_id) → T4 (id,
  source_metric_version_id)`; `metric_source_connection_id → metric_source_connections(id)`;
  `source_unit` (not null); `source_value_numeric` (not null, finite); `recorded_at`.
- Trigger: the value's `metric_definition_id` and `metric_definition_version_id` equal the ones
  pinned by the mapping version; `unit_at_capture = target_unit`; `source_unit` equals the pinned
  revision's `source_unit`; the arithmetic holds at the **storage scale S = 9 decimals** under one
  rule, applied by both sides (C39): the writer stores `value_numeric` = the exact value
  `(source_value_numeric × scale + offset × scale_divisor) / scale_divisor` rounded to 9 decimals,
  half away from zero, computed in decimal arithmetic; the trigger accepts exactly that value and
  no other, with multiplications only, so it never depends on PostgreSQL's numeric division scale:
  with `n = source_value_numeric × scale + offset × scale_divisor`, `d = value_numeric ×
  scale_divisor − n` and `h = scale_divisor × 5 × 10^-10` (half a unit of the 9th decimal, scaled),
  the trigger requires `scale(trim_scale(value_numeric)) <= 9` **and** (`abs(d) < h` **or**
  (`abs(d) = h` and `sign(d) = sign(n)`)). The first condition puts the value on the 9-decimal grid
  (trailing zeros beyond the 9th decimal do not matter); `abs(d) < h` picks the unique nearest grid
  value; the tie case `abs(d) = h` admits only the neighbour away from zero. All of it is exact
  `numeric` arithmetic (`scale()` exists since PostgreSQL 9.6; `trim_scale()`, used here and by the
  fingerprint, needs PostgreSQL 13 or later, which J M1 verifies on the local and the deployed
  server before relying on it). Exact
  equality without rounding is for the constants of section E only, never for a quotient such as
  `seconds / 60`, which is not a terminating decimal. S is a storage rule of M1; a display may show
  fewer decimals without changing the stored value, and `rounding_decimals` stays an unused
  presentation field without effect on the pilot (C25, C39);
  the binding's connection `host_key` equals the instance's `source_host_key`; the value's occasion → identity →
  the same `metric_source_connection_id`; that connection's `source_system` and
  `source_instance_key` equal the binding's `source_system` and `source_team_id`.
- Append-only through a dedicated function (`forbid_update_delete` formats `old.id`, v10:175, and
  T6 has no `id` column — its key is `metric_value_id`), plus a `BEFORE TRUNCATE` guard in the v27
  `source_history_no_truncate` style (v27:393-401); the same TRUNCATE guard protects every
  append-only or history table of this section (T2a, T2b, T3, T4, T5, T8, `unit_conversions`).
  Supporting indexes: `(activation_id)`, `(source_team_binding_id)`. All FKs `on delete restrict`.
  The undo script's `PROTECTED_TRIGGERS` list (`backend/scripts/gpexe-undo-imported-session.mjs`)
  gains T6's append-only trigger, otherwise "delete T6 first" cannot run — **as built, already in
  M1 (C47)**, with the provenance removed first, in the same transaction, on disposable databases only.
- **As built (M1), C49:** the insert trigger also holds the T5 row `FOR SHARE` and refuses an ended
  activation, so no fact is written through an activation after its end.
- **As built (M1), C55:** the insert trigger then holds the team binding and the Metrics Core
  connection `FOR SHARE` and refuses an ended binding (`a fact is never written through an ended
  binding`), an inactive connection (`… through an inactive source instance`), a value whose event is
  not owned by the binding's team (`the value must belong to the binding's team`) and a value at a level
  the activation does not cover (`the value's level is not one the activation covers`); the import
  switch is not read. The M4 writer checks the same before it writes, for its stable codes; the
  trigger is the backstop.
- The content hash of an imported occasion (`gpexeImportWriter.js` `importedOccasionContentHash`,
  :99-116) gains the mapping version id and the source value and unit, so an identical session
  re-imported under a new mapping version is `needs_review`, never a silent supersede.
- Never stores: raw JSON, a name, an id of a person, a credential.
- Comparison that led to this choice (nullable columns on `metric_values` were the alternative): a
  separate table gives NOT NULL integrity with no half-filled state, keeps provenance out of every
  existing reader by construction, costs one join only when provenance is asked for, and behaves
  identically under RESTRICT, backup and retention. The undo script must delete T6 before the values
  in the same transaction (M4).

### D9. T7 — the write-once source instance identity on `metric_source_connections` (v11)

- Two columns, null together, write-once (set only from NULL, never changed): `source_host_key`
  (format as v27) and `source_instance_key` (`^[A-Za-z0-9._:-]{1,64}$`; for GPEXE the canonical
  Team ID). Partial unique `(source_system, source_host_key, source_instance_key) where state =
  'active'` — one active Metrics Core instance per source team.
- Why this and not a FK to the credential connection or a link table: a credential connection can be
  replaced (a duplicate after a lost Create, a later dedicated account) and bound to several teams,
  while the v11 row must outlive all of that so that the `team_session:<id>` dedup of v20 keeps
  working; a link table would duplicate what every T6 row already records (instance and binding).
- No Metrics Core table references or copies a credential column: there is no FK to
  `source_credential_connections`; the T5, T6 and T7 triggers select only `host_key`, `source_system`
  and the owner columns of a connection; every M2 reader of T5 / T6 projects explicit columns and
  never joins the credential connection. A fact stays readable after an Unbind, a Reconnect or an
  archive (everything RESTRICT, no row is deleted). Replacing a connection touches no fact. The
  writer (M4) refuses `source_instance_changed` when the binding's source team differs from the
  instance key.
- **A re-bind of the same source team to another OptiMove team** (allowed by v27 after an Unbind
  for a future source; for GPEXE today unreachable, because v30 binds only a team's own approved
  pair with one canonical Team ID across all settings rows (`refuse_unapproved_gpexe_binding`,
  v30:111-141; `gpexe_team_settings_canonical_team_id_key`, v30:175) and v24 freezes the first
  team's settings once GPEXE data exists — so this rule is defence in depth):
  the partial unique keeps the first team's instance `active`, so the new team's first import is
  refused fail-closed with `source_instance_held` and nothing is written. The old instance is ended
  (`state = 'inactive'`) only by a platform admin through an explicit, audited M2 operation
  (`source_instance_end` in T8); ending an instance deletes no event, identity, occasion, value or
  provenance row, moves no history to the new team, and every historical fact keeps pointing to the
  old instance; after that the new team's writer creates its own instance (accepted 2026-10-12,
  C36). The shape of that operation is an item of section K. Because the unique is partial (`active` only),
  an ended instance and the new team's instance share the same source team: to keep the v20 dedup
  across them, the writer refuses `session_imported_under_another_instance` when the session's
  external id already exists under any v11 row with the same `(source_system, source_host_key,
  source_instance_key)`, whatever its state — one GPEXE session is never imported into two OptiMove
  teams. The unique stays partial (decided, C36; review history K2 item 5).

### D10. T8 `training_load.source_metric_audit` — append-only, without a value-bearing column

**Extended by J18's M-A (v65), in force once it is deployed:** the nullable `confirmation_id` (a typed foreign key to
T9, never a value) and the actions `mapping_confirmation`, `confirmation_values_expired` and
`confirmation_values_erased` (section J18, "18-1, as built").

- Columns: `id`; `action` in a closed set (`source_metric_create`, `source_metric_revision_create`,
  `source_metric_unit_verified`, `source_metric_meaning_verified`, `source_metric_revision_activate`,
  `source_metric_revision_retire`, `source_metric_retire`, `mapping_create`,
  `mapping_version_create`, `mapping_status`, `mapping_version_replaced`, `activation_start`,
  `activation_end`, `unit_conversion_create`, `unit_conversion_retire`, `source_instance_end`); nullable FKs to T2a, T2b,
  T3, T4, T5, `unit_conversions`, `metric_source_connections` (for `source_instance_end`) and
  `team_id`; `from_status`, `to_status`; `reason` (1–500);
  `evidence_ref` (1–300); `performed_by_user_id`; `basis` in `platform_admin|club_admin`;
  `performed_at`; `operation_id uuid not null` (every row of one operation shares it);
  `request_key`, `request_hash` (set on exactly one row per operation — the operation's own action
  row, e.g. `mapping_version_replaced` or `activation_start` — which is the request record; the
  other rows of the same transaction carry NULL and are found through `operation_id`);
  `unique (performed_by_user_id, request_key) where request_key is not null`, so a replay finds one
  row and a second body on the same key is `request_key_reused`; `unique (operation_id) where
  request_key is not null`, so one operation has exactly one request record.
- No `metadata jsonb` and no structured value-bearing column. Its free text is bounded and
  format-checked: `evidence_ref` has the document-path-plus-anchor CHECK of D3 and `reason` is
  single-line text of 1–500 characters without control characters. Both are typed by an
  administrator, so the UI and the runbook say in so many words that no athlete name, id, date of
  birth or value is entered there — the row is append-only and cannot be erased — and the M6 unit
  evidence is a document reference, never a value. Append-only trigger as `source_connection_audit`
  (v27:585).
- **As built (M1), one shape per action (C48).** The FK columns are `source_metric_definition_id`,
  `source_metric_version_id`, `mapping_id`, `mapping_version_id`, `activation_id`,
  `unit_conversion_id`, `metric_source_connection_id` and `team_id`; every action sets exactly its
  targets and no other; the composite FKs `(source_metric_version_id, source_metric_definition_id)` and
  `(mapping_version_id, mapping_id)` and a trigger (an activation row names its own version and team)
  keep the targets consistent; `from_status` / `to_status` come from `draft | needs_review | active |
  disabled | retired | inactive`; the basis is `platform_admin` except where a club admin may act.

  | Action | Targets | From → to | Reason | Evidence | Club admin |
  |---|---|---|---|---|---|
  | `source_metric_create` | T2a | — → `active` | | | |
  | `source_metric_retire` | T2a | `active` → `retired` | required | | |
  | `source_metric_revision_create` | T2a, T2b | — → `draft` | | | |
  | `source_metric_unit_verified` | T2a, T2b | — | | required | |
  | `source_metric_meaning_verified` | T2a, T2b | — | | required | |
  | `source_metric_revision_activate` | T2a, T2b | `draft` → `active` | | | |
  | `source_metric_revision_retire` | T2a, T2b | `draft` or `active` → `retired` | required | | |
  | `mapping_create` | T3 | — | | | yes |
  | `mapping_version_create` | T3, T4 | — → `draft` | | | yes |
  | `mapping_status` | T3, T4 | `draft` → `needs_review`; `needs_review` → `active`; `draft`, `needs_review` or `active` → `disabled` | required for `disabled` | | `draft` → `needs_review` only |
  | `mapping_version_replaced` | T3, T4 (the new version) | `needs_review` → `active` | required | | |
  | `activation_start` | T4, T5, team | — | required | | |
  | `activation_end` | T4, T5, team | — | | | |
  | `unit_conversion_create` | `unit_conversions` | — → `active` | | required | |
  | `unit_conversion_retire` | `unit_conversions` | `active` → `retired` | required | | |
  | `source_instance_end` | v11 connection (team optional) | `active` → `inactive` | required | | |

  **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** on a club mapping
  the club-admin column also admits every `mapping_status` transition and `mapping_version_replaced` (v52 changes
  only those three branches of `row_ok`); activations already as C106 (v48's `row_ok`).

### D11. Invariants, stated once

1. One stable identity per source field (T2a unique).
2. At most one active source metric revision per (system, family, key) and at most one draft (T2b
   partial uniques).
3. An old mapping version and an old fact stay pinned to the old revision (T4 → T2b FK, T6 → T4 FK;
   both append-only).
4. One active version per mapping (T4 partial unique).
5. Within one owner (the system, or one club) the same source metric with the same parameters
   never has two active canonical targets (one T4 partial unique over the checked owner key,
   by field identity and parameter fingerprint); different owners may each hold their own.
6. Alternative source fields of the same API family may exist for the same canonical variable (no
   global unique on T4 by canonical and family).
7. On one binding and one scope a canonical variable has at most one activated source (T5 partial
   uniques; a canonical variable with no activated source is allowed, section F).
8. An activation references the exact mapping version (T5 composite FK).
9. A fact references the source revision, the mapping version, the activation, the binding and the
   Metrics Core source instance (T6 composite FKs and trigger). That every imported value has its
   T6 row is the writer's and the architecture test's guarantee (M4), not a database constraint:
   the database cannot force the pair, it can only refuse an inconsistent one.
10. No activation exists without a verified source contract (T5 → active T4 → active verified T2b
    with a proven unit).
11. No conversion factor exists outside `unit_conversions` and the versions' own immutable copies.

### D12. Seed of M1 (data only)

Nine T2a identities for `gpexe` / `rest_v1`, each with one T2b revision 1 in state `active`,
`evidence_status = 'observed'`, **all units NULL**, `expected_*` as a hypothesis labelled as coming
from the e03 pilot, no parameters, `evidence_ref` to `docs/ai/gpexe-rest-v1-compatibility.md`:
`athlete_session.total_time` (expected `s`), `athlete_session.total_distance` (`m`),
`athlete_session.max_v` (`m/s`), `more.complementary_data.power.distance` (`zone_distance`, expected
`m`, bound `W/kg`), `more.complementary_data.speed.distance` (`zone_distance`, expected `m`, bound
`m/s`), `more.events.acceleration_events_count` and `deceleration_events_count` (`event_count`,
expected `count`), `details.players.tot_burst_events` and `tot_brake_events` (`unit_value_object`,
expected `count`; the observed `unit: "number"` is a shape, the meaning is unconfirmed). The `api`
family (e03) is not seeded (F3c4 retires it). `bound_operator` is NULL on every seeded revision
(unproven, like the units). No T3, T4 or T5 row; the four `unit_conversions` rows of D5. No
canonical definition is seeded. Seed rows have no acting user: `created_by_user_id` and
`activated_by_user_id` are nullable only together with a non-null `seed_migration text` naming the
migration (CHECK: exactly one of actor or seed marker); every row created through M2 carries an
actor and no seed marker. **As built (M1):** the labels, notes, references and the marker are those
of C50; the rollback refuses unless these rows are exactly the seed.

---

## E. Units, zones and thresholds

- **Expected versus verified.** `expected_source_unit` and `unit_note` are a hypothesis and never
  enter a mapping. `source_unit` is NULL until a platform admin confirms it in one act that writes
  the unit, `unit_verified_by/at`, `unit_evidence_ref` and the T8 row
  `source_metric_unit_verified` with the same reference (built by M2b, J4).
- **Unit and meaning are confirmed separately.** `verified` is possible only when both are
  confirmed (the T2b CHECK). A seen shape proves neither (burst / brake).
- **A mapping version exists only after the unit is proven** (T4 INSERT trigger); a mapping identity
  may exist before.
- **`unit_conversions` is not a metric catalog** (D5). A version keeps its own copies of every
  factor; retiring a conversion row changes no history.
- **Source and canonical parameter snapshots.** For `parameter_kind = 'none'` both JSON objects are
  empty and `parameter_scale = 1`, `parameter_scale_divisor = 1`, `parameter_offset = 0`. For `zone_bounds`: `source_parameters`
  is exactly `{operator, lower, upper|null, unit}` with `operator = revision.bound_operator`,
  `unit = revision.source_bound_unit` and `lower < upper`; `canonical_parameters` is exactly
  `{operator, lower, upper|null, unit}` and must equal the normalized `condition_description` of
  the pinned canonical version (`operator = cd.operator`, `lower = cd.min` or `cd.value`, `upper =
  cd.max` or null, `unit = cd.unit`; any other shape of `condition_description` is refused). For
  `event_threshold`: `source_parameters` is exactly `{operator, threshold_value, duration_seconds,
  unit}`, `canonical_parameters` exactly `{operator, value, duration_seconds, unit}` equal to the
  normalized `condition_description` (a deceleration threshold is `operator = '<='` with a negative
  value on both sides, so the equivalence holds with `parameter_scale = 1`).
- **Parameter fingerprint** (T4, copied to T5; owner decision of 2026-10-12, C32). Computed
  server-side by the T4 INSERT trigger from `source_parameters` only; a client never supplies it.
  Canonical text, version 1: `<parameter_kind>` followed by every key of `source_parameters` as
  `|<key>=<value>` with the keys sorted bytewise ascending (so for `zone_bounds`:
  `lower`, `operator`, `unit`, `upper`; for `event_threshold`: `duration_seconds`, `operator`,
  `threshold_value`, `unit`); a numeric value is rendered through `trim_scale()` in plain decimal
  notation (no exponent, no trailing zeros, so 25 and 25.0 agree); a JSON null (an open top zone's
  `upper`) is rendered as the four characters `null`; a text value (`unit`, `operator`) is rendered
  as its UTF-8 bytes without quotes. The shape CHECK admits no other key, requires `jsonb_typeof`
  `number` for `lower`, `upper` (or `null`), `threshold_value` and `duration_seconds` and `string`
  for `unit` and `operator`, takes `operator` from the closed set of D3, and requires `unit` to be a
  unit token of D3 (1–30 characters, no whitespace, control character, `|` or `=`), so the
  canonical text is unambiguous and nothing else can enter.
  `parameter_fingerprint = 'v1:' || encode(sha256(convert_to(canonical_text, 'UTF8')), 'hex')`
  (`sha256` takes `bytea`; 64 lower-case hex characters after the prefix); `''` for
  `parameter_kind = 'none'`. Two CHECKs hold it in shape: `(parameter_kind = 'none') =
  (parameter_fingerprint = '')` and `parameter_fingerprint = '' or parameter_fingerprint ~
  '^v[0-9]+:[0-9a-f]{64}$'`. The prefix is the canonicalisation version: a change of the rule is
  `v2:`, applied only to new versions, never to a stored row, so an old mapping version keeps the
  fingerprint it was activated with. The fingerprint contains bounds, units and the operator only —
  never an athlete, session, team, club or connection identity, and never a measured value. The
  M2 API computes the same text and hash to show it; the database value is authoritative and a
  test proves the two agree.
- **Database-checkable equivalence.** The T4 INSERT trigger (and the transition to `active`)
  checks `canonical.lower × parameter_scale_divisor = source.lower × parameter_scale +
  parameter_offset × parameter_scale_divisor` (and `upper`, null ↔ null; `value` for a threshold;
  `duration_seconds` equal without conversion) — multiplications only, in exact `numeric`
  arithmetic, so `25.2 × 1 = 7 × 3.6` holds without tolerance and without a division; string-equal
  bound units require `1, 1, 0`; different bound units require an active `unit_conversions` row
  with the same `parameter_scale`, `parameter_scale_divisor` and `parameter_offset`. A direct SQL writer therefore cannot create, let alone activate, a version
  whose bounds are not equivalent.
- **The operator is part of the contract too.** `canonical_parameters` carries `operator`
  (`between` for a closed zone, `>=` for an open top zone, `>`, `>=`, `<` or `<=` for an event
  threshold; a CHECK couples them: `between` ⇒ `upper` not null, any other operator ⇒ `upper`
  null) and the trigger requires it to equal the revision's proven `bound_operator` (D3); a canonical
  `condition_description` whose `operator` differs is refused, so `>` and `>=` are never confused
  silently (`condition_description` is "descriptive" in v10:153, which is why the mapping contract
  pins it here).
- **Scope capabilities under an active mapping.** A `BEFORE DELETE` guard on
  `metric_definition_scope_capabilities` refuses to remove a level while an active T4 version
  applies to it (the v3 guard, :62-83, protects only a level with history); the order is disable
  the version first, then remove the level.
- **The bound of a zone is part of the meaning of the canonical variable**, so each zone is its own
  canonical definition (system or club) with the bound in `condition_description`, e.g. a sprint
  distance variable with `{"operator": ">=", "value": 25.2, "unit": "km/h"}` and value unit `m`;
  the mapping version towards it carries `{lower: 7, upper: null, unit: "m/s"}`. Metrics Core has
  no parameterized variable (one value per occasion and definition), so this is the only shape the
  existing model supports without a change.
- **The real threshold set stays a snapshot on the event** (`metric_event_source_bindings`, v20).
  At import the mapper does what `zoneDistance` and `eventCount` do today, with the bounds and
  thresholds taken from the version instead of the code: both bounds in the team's threshold set
  valid on the session date, no intermediate threshold, a zone with exactly those `extremes`; the
  answer's threshold value and duration equal to the version's.
- **A mismatch with the approved threshold contract blocks the candidate**
  (`source_threshold_contract_mismatch`): it is a property of the session, not of one athlete; the
  remedy is a new version with new bounds, or a correction in GPEXE. `zones_not_ready` and
  `zone_distance_missing` are a missing value of one athlete (section F).
- A change of the team's thresholds never reinterprets a historical fact: T6 points to the version
  with its bounds, the event to its snapshot.

---

## F. Required / optional and the fail-closed table

**Amended for the pilot by C110 (2026-11-01):** row 4 (a `required` value missing) and a converted value outside the
variable's `min` / `max` leave out only that value (form B), not the whole candidate. Row 4, its visibility, the audience
list and the skip-code paragraph below are written that way now; the unit row and the skip-code paragraph also carry
J17's R7 (the details literal is a shape). J17 builds it in 9-B.

| Case | Behaviour | Visibility |
|---|---|---|
| Source field without a T2a identity | Never stored (the projection already drops it); never a canonical definition; only a sanitized count per session | Admin: count; coach: nothing |
| Known source metric without an open activation on this binding | Not imported; the candidate may be actionable | Admin: the source labels; coach: a count |
| Athlete not linked, not an active member, more than one track, invalid statistics, more than one whole-session row | The existing rules and codes unchanged: `athlete_not_linked`, `athlete_not_in_team`, `multiple_tracks`, `stats_invalid`, `whole_session_row_count`, `identities_missing_from_source` | As today |
| `required` activation, value missing for any athlete the existing rules admit to the import, on any level the activation covers | **In the pilot (C110, form B): only that value is left out, as a Left-out entry with `required_value_missing`; the other values and athletes are imported; never a zero.** The accepted target (form C, later) holds the session for an administrator's choice. Before C110 this row read: the whole candidate `blocked`, no partial import of the other athletes | The plain reason on the Left-out entry for every level; the code for the two admins (J17 section 6.1) |
| `optional` activation, value missing | The value is left out with its reason ("Left out", never a zero); the candidate stays actionable if nothing else blocks it | As today's skip entries |
| Unit in the answer differs from the revision / version (`unit_value_object.unit`, threshold units) | **Whole candidate `blocked`, `source_unit_mismatch`**, also for `optional`. The details literal of burst and brake (`unit: "number"`) is a shape, not a unit: another literal is `source_shape_mismatch` (J17, R7), and the proven unit is compared with the mapping version, never with that literal | Blocked |
| Value shape differs from the revision | **Whole candidate `blocked`, `source_shape_mismatch`** | Blocked |
| Team zone or threshold differs from the version's `source_parameters` | **Whole candidate `blocked`, `source_threshold_contract_mismatch`** | Blocked |
| Activation ended, mapping version `disabled`, source revision `retired`, or binding ended after the preview | The preview hash includes the set of `(activation_id, mapping_version_id)`; approve recomputes → `409 preview_changed`; the next check → `blocked`, `mapping_not_usable` (as built in 9-B: an approval recomputes under its locks — a binding ended or of another team, `mapping_not_usable`; no open activation left, `no_mapped_values`; a change while the import holds its locks, `preview_changed` with nothing stored; a check of a team whose binding ended fails `binding_ended`) | Blocked |
| No value would be written for any athlete — no open activation on the binding, or every mapped value of the admitted athletes left out | **Whole candidate `blocked`, `no_mapped_values`**, never Ready (J17 R4; built in 9-B). `nothing_to_import` keeps its meaning: a preview whose status is `no_changes` | The precise code for the two admins; `data_setup_incomplete` and the coach sentence for everyone else |
| Re-run of the same session | The identity `(connection, external_id)` and the content hash (now including the mapping version, source value and unit) decide: identical → `unchanged`; a new mapping version → `needs_review` with `changesToImported`, never a silent supersede; the same `requestKey` never writes twice | As today |
| Two sources for the same athlete and event | Two events under two v11 connections, two facts; `metric_values` `unique (occasion_id, metric_definition_id)` refuses a duplicate inside one occasion; `resolveFactsToRows` reports a conflict and never sums; no winner is chosen | Conflict shown in dashboards |

No unknown metric ever creates a canonical definition (an architecture test in the B7 style refuses
any INSERT into `metric_definitions` from the importer modules, M4). The writer never writes a zero
and never a value without a T6 row.

**Audience of every refusal code of this section** (as built in 9-B, J17 section 6.1 and R18; it replaces the F3c2g
rule this paragraph stated before). The blocking codes are `mapping_not_usable`, `source_threshold_contract_mismatch`,
`source_unit_mismatch`, `source_shape_mismatch`, `no_mapped_values`, `source_instance_held`, `source_instance_changed`
and `session_imported_under_another_instance`. Each request has one audience level, from the route's own access check
(`importAudienceOf`; `backend/src/gpexeImportAudience.js`):
- `platform` (an active platform admin) reads the stored preview as it is: every precise code in `blockedSourceCode`
  and `preview.blocked`, the activation and mapping-version ids, the parameter fingerprints, the Left-out codes and
  source reasons, the labels of the fields not switched on, and the preview hash of a blocked candidate;
- `club_admin` (the owning club's active admin, in that club's workspace only) reads the same, except that the three
  instance codes read `mapping_not_usable` with its sentence (only a platform admin learns that another instance or
  holder exists) and a blocked candidate has no preview hash;
- `other` (every coach, a granted coach included, and a club admin acting in a team workspace) reads the stable code
  `data_setup_incomplete` and the sentence "This session can't be imported until an administrator finishes its data
  setup." for every blocking code; no activation, mapping version, fingerprint, Left-out code or source reason; only
  the count of the fields not switched on; a club variable as "Club variable" unless C99 admits that coach to it (J17
  R17); no preview hash for a blocked candidate.
`blockedCode` is `data_setup_incomplete` for all eight codes at every level. No refusal names another team, club,
connection, instance or holder. `nothing_to_import` (a preview with nothing new) and `source_metric_target_taken` (a
mapping-service refusal) are not importer refusals of a mapped value. `required_value_missing` and
`canonical_value_out_of_range` (C110) are not refusals but Left-out reasons: every level sees the plain reason on the
Left-out entry, the two admins the code.

**Where the skip codes land in this table** (since 9-B the extractor registry's codes, classified by `SKIP_CATEGORY` in
`sourceMetricExtractors.js`; before it the mapper's own, `gpexeImportMapper.js:64-74`, `:102-109`, `:111-118`, `:125-178`
at `af11338`): session-level threshold contract — `team_threshold_missing`,
`team_threshold_split`, `threshold_mismatch`, `duration_mismatch`, `zone_boundary_missing`,
`zone_boundary_ambiguous` (the zone extremes follow the team's threshold set, so a missing or
doubled zone is a property of the session, as section E says) → `source_threshold_contract_mismatch`
(whole candidate); shape — `unexpected_unit` → `source_shape_mismatch` (whole candidate; J17, R7: the details
literal is a shape; before R7 this read `source_unit_mismatch`); a missing
value of one athlete — `zones_missing`, `zones_not_ready`, `zone_distance_missing`,
`events_missing`, `count_missing`, `details_not_fetched`, `field_missing`, `value_missing`,
`total_time_missing`, `total_distance_missing`, `max_v_missing` → `required_value_missing` (whole
candidate; in the pilot a Left-out entry of that value only, C110) under a `required` activation, a "Left out" entry
under an `optional` one.

---

## G. Roles

- **Platform admin** (platform workspace or the club's workspace for support): system canonical
  definitions; the source metric catalog (T2a / T2b), unit and meaning confirmations;
  `unit_conversions`; T3 / T4 for system and club mappings and every status transition except a
  club admin's own `draft → needs_review` (the platform admin alone activates and disables); T5
  activation and ending; the action "activate for every active binding of this connection" (N
  explicit rows, each audited, never a future binding); ending a held source instance (D9). When a
  system mapping and a club mapping of the same source field and parameters both exist, the
  platform admin chooses explicitly, at activation, which one a given binding uses (the T5
  uniques admit only one of them per binding). The database verifies the acting user of every
  activation, disabling and ending as an active platform admin (D6, D7), not only the basis label.
- **Club admin** (own club workspace): creates and versions club canonical definitions through the
  existing Metrics Core API; creates a T3 identity and T4 draft for a club variable and submits it
  (`draft → needs_review`, `submitted_basis = 'club_admin'`), including a mapping of a source field
  and parameters that a system mapping or another club's mapping already uses, towards the club's
  own variable (the per-owner uniques of D6); reads system T2a / T2b / T3 / T4 and
  the T5 state of the club's own bindings — M2 returns those rows without the acting users' ids
  (`created_by`, `activated_by`, `disabled_by`, `ended_by` of platform admins), so an id without a
  reason is never shown. **Does not activate, disable or end an activation** in
  the first scope: the `*_basis` CHECKs allow `platform_admin` only, and the T4 / T5 triggers verify
  that the acting user is an active platform admin (D6, D7), so the rule holds against direct SQL
  as well.
  **Amended by C106 (activations) and by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52
  deployed):** a club mapping's version is also activated and disabled, and its activations ended, by its club's
  admin.
- **Coach**: nothing in the mapping flow — no source metric, mapping, version or activation, and no
  canonical definition as a mapping target. The existing catalog API still lets a coach create
  `team`- and `user`-owned definitions (A6); those are not mapping targets. The Imports screen keeps
  its stable sentences.
- Any widening of rights needs a separate owner decision, a migration of the CHECKs and a contract
  change. Everyone else — a coach, an athlete, a team workspace, another club, the wrong workspace,
  an archived club or team, a revoked role — gets the identical 404 of the M2 routes (ADR-006),
  with stable codes only and never a trigger's text.

---

## H. UI goal (M3)

Three administrator views - since C80 in **Training Load → Data configuration → Variables & mappings**
(the tabs Variables, Source fields and Mappings), not in Settings:

- **Variables** — the write UI over the canonical-variable admin API of M3-0 (J3, C81; never the older
  `/api/training-load/metrics` write routes): create a canonical variable (name, short name, description,
  numeric, a canonical unit token, minimum and maximum, the session and drill levels, the daily
  aggregation, a zone or threshold condition) and a new semantic version; archived variables read-only;
  in a club workspace the system variables as a read-only reference (C88). Not a new registry.
  *As built (M3a, PR #218, merged and deployed as `6c7dfa4`; frontend only):* the Training Load tab **Data configuration** shows
  this view (`frontend/metric-variables-{data,view,actions}.js`), offered only from the active workspace
  (platform, or a club workspace); the server still decides on every request. It sends only the J3 bodies
  (never an owner, actor or basis), checks the J3 input rules before sending, keeps one write at a time,
  and shows a lost answer as *Result not confirmed* · *Check result*, which sends the same request key and
  body again. At M3a the Source fields and Mappings views were not built, so the tab showed Variables alone (Source
  fields since phase 6, below).
  Tested with a fake fetch (jsdom) and in Chromium at 1280 / 390 / 375 / 360 px against an in-page fake
  of the M3-0 routes. **The integration with the real API is confirmed** (2026-10-26, on disposable
  databases migrated through v37; the branch's real server in process and the real frontend in Chromium;
  the record is in PR #218):
  the executor's run on head `6436461` (57 of 59 checks; the two others are the client's intended
  normalisation of whitespace and of "-0") and the *Rukovodilac*'s own run on the same head (16 of 16).
  Not checked on a physical device (iOS `datalist`, WebKit `select`).
  *As built (phase 2c, R2 in this view; frontend only; J3b.10):* the view is also offered in a team workspace
  of a club, to its coach, in the reduced view (Q7): the club's variables, renamed, archived and restored,
  never created or versioned. A team workspace gets the Variables view only, never Source fields or Mappings
  (C99). Rename, Archive, Restore and New version are offered only as the server's `actions` name them.
  *As built (12c, domains and categories, PR #249; frontend only; J6):* a switch between the variables and **Domains &
  categories**, a tree of domains with their categories, the domain or category filter of the list, and a variable's
  categories and domains in its detail. Every act is offered only as the server's `actions` name it; a coach reads.
- **Source metrics** — source system and API family, field key and label, revisions with expected
  and proven units, value shape, session / drill scope, evidence status and references, unit and
  meaning confirmation.
  *As built (phase 6, PR #251, merged as `cf387f2`, deployed with `0b947ab`; frontend only, over J4):* the **Source fields**
  view (`frontend/source-fields-{data,view,actions}.js`) behind a **Variables | Source fields** sub-navigation, offered
  in the platform workspace and a club workspace, never in a team workspace (C94, C99). It lists the fields by source
  and API family with their unit (confirmed, or the expected unit marked as not proven), the meaning, the levels and the
  evidence status, with a legend of the four statuses. A field's detail shows its revisions, their evidence references,
  the history of its confirmations and, under Technical details, the ids. A platform admin in the platform workspace
  gets the two acts F2 and F3; a club admin reads. A zone's meaning act was shown as not possible
  (`verification_model_unresolved`, C89) until phase 5b; since v42 it is offered as any other, with a required choice of
  the zone's operator (J7). The revision lifecycle (L1–L5 of J5) has no UI yet.
  *Since PR-1 (Data configuration visual polish, layout C; frontend only besides J3's icon):* the sub-navigation and the
  Variables | Domains & categories switch are gone. Data configuration opens on a **start screen** of cards like the
  coach's Home - Variables, Domains, Categories and, for an administrator, Source fields - each with its count and its
  first rows, taken from the reads the screens already make (no read of its own, no new API). Domains and Categories are
  screens of their own (a domain a filled tile, a category an outlined one, archived items in a folded group of their
  own), each screen has a way back to the start screen, and a variable shows its icon (J3). Source fields gets a tile
  per kind of value and its legend as four badges. The proposal's section 11 records PR-1 as built.
  *Since the language pass (PR #261, merged as `d29776f`, not yet deployed; frontend only):* Source fields opens with a
  one-sentence introduction, and its legend is one chip, *What the evidence badges mean*, closed until it is tapped. A
  field's key and its source's data family stand only under Technical details, in the detail and in the forms. A group
  of the list is headed by the source's name, and the family is named only where the loaded list holds two families of
  one source. The proposal's section 13 records it as built.
  *Since PR-2 (PR #263, merged as `00b3958`, not yet deployed; frontend only, over J6's link create and remove):* on the
  Categories screen, on a computer, an administrator drags a variable from a tray of the workspace's own active
  variables onto one of its own active categories. A drop is the link create with its own request key; Undo, for 10
  seconds, is the link remove with a new one. Phones, the keyboard and a team's coach keep *Add to a category*. The
  proposal's section 12 records it as built.
- **Mappings / activations** — choose an existing OptiMove variable, show the source and canonical
  units, scale / offset, parameters for zones and thresholds, scope, Draft / Needs review / Active /
  Disabled, activation per binding with `required` / `optional` (platform admin only, section G), the
  aggregate preview over a saved candidate (no raw answer, no row per athlete; allowed only to a
  caller who may see the candidate's team — a platform admin, or the club's admin in that club's
  workspace — and, for a club mapping, only over a candidate of the mapping's own club, otherwise
  the identical 404, decided before `snapshot_expired` is answered; min and max only from a minimum
  count of athletes, section K), history and audit. Every free-text field of these views carries
  the sentence that no athlete name, id, date of birth or value is entered.

Every control follows the existing mobile rules (`.claude/rules/frontend.md`): 44 px targets,
16 px inputs, checked at 360 / 375 / 390 px.

---

## I. Multiple tracks

Today's behaviour is in section B. Why no automatic merge is acceptable: duration and distance may
be summed only when the tracks do not overlap in time, which the bundle does not tell; top speed is
semantically a maximum, but only it; burst / brake and acceleration counts sum only for disjoint
tracks; zone distances likewise; drill rows come per track and the drill index need not agree;
time-weighting needs a duration per track the bundle does not carry; keeping both as separate
records breaks "one whole-session row per athlete" and creates a dashboard conflict.

Decision: the status quo stays (the athlete is not imported, `needs_manual_review`, the existing
codes). A future **M5** may offer a manual choice of one track with an audit and an observation for
the rejected track, only on a new owner decision. No automation.

---

## J. Plan M1–M6

| PR | Scope | Explicitly not changed | Review triggers | Reviewers | Acceptance criteria | Production gates |
|---|---|---|---|---|---|---|
| **M1 schema foundation** — merged and deployed (PR #159, `15efd7a`; v34, `backend/tests/source-metric-mapping-m1.test.mjs`; v34 confirmed on production by the owner's read-only post-check) | Migration: D1 `api_family`, T2a, T2b, T3, `unit_conversions`, T4, T5, T6, T7, T8, `unique (id, team_id)` on `source_team_bindings`, the `metric_definitions` guard; the D12 seed; rollback script (refuses once any T3–T6 row exists, once T2a / T2b / `unit_conversions` differ from the seed, or under a later migration); tests on a disposable database (apply / rollback; every trigger, CHECK and partial unique with a mutation that the test kills; two concurrent activations; the equivalence trigger with equal and different bound units; T6 consistency); the undo script extended to delete T6 first (disposable only); every new trigger raises a fixed message without an id; the identity triggers of D6 / D7 (active platform admin, `42501`); the shape CHECK of every `evidence_ref` and the bounded single-line CHECK of every free-text column | The importer, routes, frontend, the v33 flow, `GPEXE_IMPORT_APPLY_ENABLED`, every persistent database | 1 (migration, rollback), 2 (`owner_scope` in triggers), 4 (lock order, idempotency) | `db-reviewer`, `security-reviewer`, `code-reviewer`; external review by the owner | No active mapping after the migration; `api_family` equals `sourceHosts.js`; rollback rehearsed; the identity triggers refuse a non-platform-admin actor with `42501`; the shape CHECKs refuse a space or a control character; a T4 row whose `owner_key` differs from its T3 row is refused (system rows included), and the generated T3 `owner_key` is proven to work as an FK target and to drop cleanly in the rollback; the T6 check accepts exactly the round-half-away-from-zero value at 9 decimals and refuses its other neighbour in a tie; the fingerprint of a fixed parameter set equals a value computed independently; the server version of the local and the deployed database is PostgreSQL 13 or later (`scale()`, `trim_scale()`) before the migration relies on it; existing Metrics Core and GPEXE suites pass under the T1 runner | The migration reaches the deployed database only through a merge and deploy the owner orders (`.claude/rules/database-safety.md`); no data beyond the seed; the local OPTIMOVE database only on a separate order |
| **M2 admin API** | Routes under `/api/training-load/sources/metrics…` for T2a / T2b (list, create, revise, verify unit, verify meaning, activate / retire a revision), T3 / T4 (create, version, transitions, replacement), T5 (activate, end, "every active binding of this connection"), `unit_conversions`, T8 reads; `requestKey` on every write; the aggregate preview over a saved candidate (count of athletes with a value, min, max, units before and after; `snapshot_expired` when the raw snapshot is purged); the extractor registry keyed by `source_metric_key` (`source_metric_unsupported` otherwise); the lock order and the bounded transactions of D3 / D6; ownership and the active workspace resolved in the service before any trigger; stable codes only, a transition conflict `409`; the preview's authorization (H); the platform-admin operation that ends a held source instance (D9) | The importer, the UI, migrations | 2 (auth, info hiding), 4 (transactions, idempotency) | `code-reviewer`, `security-reviewer`; external review | Secret scan of every response and audit row; info-hiding tests per role and workspace; a test that no response carries a trigger's text or an SQLSTATE; a replay re-checks the caller's right; the preview never returns `raw_bundle` or a row per athlete and answers the identical 404 before `snapshot_expired` to a caller outside the candidate's club; every transition audited | None (no production data changes without an admin acting) |
| **M3 frontend** | The three views of section H (Training Load → Data configuration, C80) over the M3-0 admin API (J3) and the M2 routes; rights of section G | Backend, the import | New user flow | `code-reviewer`, `mobile-qa`, `ux-design-reviewer`; browser QA at 1280 / 360 / 375 / 390 px | A canonical variable created through the UI is a Metrics Core row created through the M3-0 admin API; activation is an explicit step whose confirmation names source, mapping version, team and binding | None |
| **M4 GPEXE importer integration** — built in 9-B, merged as PR #326 (`b6c2254`) and deployed on 2026-11-02 (J17 section 16 "As built (9-B)"). Changed by J17: R12, the Link athletes helper values are read from the snapshot through the three `athlete_session` extractors, not from the preview; R13 and J17 section 7.1, see the acceptance column | The mapper reads the open activations of the binding instead of `GPEXE_METRIC_SPECS`; the writer takes `metricDefinitionId` and version from the plan, creates no definition, writes T6 and sets the T7 keys at the first import; content hash and preview hash include the mapping version, source value and unit and the activation set; the preview carries the canonical name and unit plus the source value; helper values of Link athletes and `METRIC_TEXT` move to the source metric keys of the preview; the fail-closed table of section F plus `source_instance_held` (D9); the writer's arithmetic in decimal at the storage scale S = 9 of D8 (half away from zero; the T6 trigger accepts exactly the value this rule produces), never binary floating point; `session_imported_under_another_instance` (D9); the undo script already removes T6 first (done in M1, C47); the B7-style architecture test | The switch, Link, multi-track, the list and drill reads | 1 (persistent write path), 3 (canonical identity), 4; the five-point rule for transactions with an external effect | `code-reviewer`, `security-reviewer`, `db-reviewer`; external review | A characterisation test: the fixture with activated mappings yields the same numbers as today within the preview's existing `1e-9` tolerance (`gpexeImportPreview.js:137`; today's mapper divides in binary floating point, the new writer computes in decimal at the storage scale S = 9); without an activation zero values are imported and nothing is written to `metric_definitions`; the stored candidates turn *changed* exactly once (amended by J17 R13 and section 7.1, as built in 9-B: a check reports them unchanged, because the bundle is the same, and its finalization refreshes their preview to version 3 and its hash; or an approval refused `preview_changed` stores the version 3 preview, and the next approval imports once — J17 Arm C) | The switch stays off |
| **M5 multiple tracks** | Only on a new owner decision: a manual choice of one track with audit and observation | Everything else | 3, 4 | `code-reviewer`, `security-reviewer` | Decided with the order | Decided with the order |
| **M6 units, pilot mapping, controlled first import** | Owner-run: gate (2) for `total_time`, `total_distance`, `max_v` on server3; the admin confirms units and meanings with references, creates the system variables, takes the mappings `draft → needs_review → active`, activates them on the First team binding with explicit requirements; one check with the switch off; then the decision on the first controlled import | No code beyond small fixes | 5 (only real evidence counts) | External review by the owner | The preview of a saved candidate shows the converted values in the canonical units | Conditions 1–3, 6 and 7 of `docs/ai/CURRENT_STATE.md` "Separate tasks", a fresh verified backup, the owner's explicit order for the switch and for every approval |

M2 is delivered in parts. **The first M2 PR** (C59) builds the contract of J1; the rest of the M2 row
(the T2b confirmations and revision lifecycle, T4 activate / disable / replacement, T5, `unit_conversions`
maintenance, T8 reads, the aggregate preview, the extractor registry, ending a held instance, the catalog
`500 → 409`) waits for later M2 PRs on the owner's orders.

**M3-0** (decisions C80–C88) adds the canonical-variable admin API and its request record, migration v36
(J3), before the M3 frontend. **M2b** - the T2b unit and meaning confirmations and their database actor
guards - is migration **v37** and comes before the M3 write UI of draft mappings; it is built in J4
(decisions C89–C97), and the revision lifecycle (C91) follows it.

### J1. M2 HTTP contract — the first M2 PR (approved by the owner on 2026-10-13; as built)

Router `backend/src/routes/sourceMetrics.js`, service `backend/src/sourceMetricMappingService.js`,
mounted at `/api/training-load/sources/metrics` behind `requireAuth` (before the source connections).
PA = an active platform admin, CA = an active club admin; WS = the active workspace (C60). Every other
caller — and every resource it may not see — gets the identical `404 {"error":"notFound"}`.

| # | Route | Who / WS | Input | Server-derived (never from the client) | Success | Refusals | Reads / writes |
|---|---|---|---|---|---|---|---|
| 1 | `GET /fields` | PA (platform or club WS), CA (own club WS) | query `sourceSystem`, `apiFamily` (optional) | — | `200 {fields:[{id, sourceSystem, apiFamily, key, label, state, extractorAvailable, revisions:[…]}]}` (`extractorAvailable`: 7f, J12); order system, family, key (`collate "C"`), revisions by number descending | `400 invalid_query`, `409 result_too_large`, `409 try_again`, `404` | reads T2a, T2b |
| 2 | `GET /targets` | PA platform WS → system; PA / CA club WS X → club X | — | the owner from the WS | `200 {targets:[{id, ownerScope, key, label, truncated, currentVersion:{id, versionNumber, unit, canonicalParameters}, scopes, versionReady, notReadyCode}]}` (`key`, `label`, `truncated`: B3, C86); order `id`; `unit` only when a unit token; `canonicalParameters` the normalized form or null | `409 result_too_large`, `409 try_again`, `404` | reads Metrics Core |
| 3 | `GET /conversions` | as 1 | — | — | `200 {conversions:[{id, fromUnit, toUnit, scale, scaleDivisor, offset, evidenceRef}]}`; active rows; order units (`collate "C"`); exact decimal text | `409 result_too_large`, `409 try_again`, `404` | reads `unit_conversions` |
| 4 | `GET /mappings` | platform WS → system; club WS X → system + club X | query `cursor` (optional) | visibility from the WS | `200 {mappings:[{id, ownerScope, sourceMetric:{id, key, apiFamily, label}, metricDefinitionId, target:{key, label, truncated}, createdAt, latestVersion, activeVersionId, versionCounts}], nextCursor}` (the labels: B3, C86): one page of at most 100, order system first, `createdAt`, `id`; `nextCursor` null on the last page (C68) | `400 invalid_query`, `409 try_again`, `404` | reads T3, T4 |
| 5 | `GET /mappings/:mappingId` | as 4 | query `cursor` (optional) | — | `200 {mapping, nextCursor}`: the mapping with one page of at most 50 of its versions (all statuses), by number descending | `400 invalid_query`, `409 try_again`, `404` | reads T3, T4 |
| 6 | `POST /mappings` | PA platform WS → system; PA / CA club WS X → club X | `requestKey`, `sourceMetricId`, `metricDefinitionId` | owner scope, club, `owner_key`, source system, API family, actor, T8 | `201 {mapping, replayed:false}`, `mapping` in the summary shape of row 4 (never the version list); replay or verified COMMIT `200` | `400 invalid_body`, `415 jsonRequired`, `404`, `409 target_scope_mismatch`, `source_metric_retired`, `target_not_active`, `mapping_exists` (+`current.mappingId`), `request_key_reused`, `try_again`, `503 outcome_unknown`, `500 internal_error` | writes T3 + T8 `mapping_create` |
| 7 | `POST /mappings/:mappingId/versions` | the mapping's owner WS only | `requestKey`, `sourceRevisionId`, `appliesToSession`, `appliesToDrill`; `conversionNote` (required when the units differ); `sourceParameters` (`{lower, upper}` or `{thresholdValue, durationSeconds}`, decimal strings) | version number, canonical version (current), both units, factors (`1, 1, 0` or the one active row in the D5 normal form), parameter kind, operator, bound unit, canonical parameters, parameter factors, fingerprint (checked against the database), `owner_key`, status `draft`, actor, T8 | `201 {version, replayed:false}`, `version` one version in the shape of row 5; replay or verified COMMIT `200` | `400 invalid_body`, `invalid_parameters`, `conversion_note_required`; `415 jsonRequired`; `404`; `409 revision_not_usable`, `unit_not_proven`, `parameters_not_proven`, `target_not_active`, `canonical_not_numeric`, `canonical_unit_missing`, `canonical_unit_not_a_token`, `conversion_unavailable`, `conversion_not_normal`, `bound_conversion_unavailable`, `condition_description_unsupported`, `parameters_not_equivalent`, `level_not_allowed`, `request_key_reused`, `try_again`; since 7f (J12) `source_metric_unsupported` and `parameters_unsupported`, after the revision's `409`s and before `target_not_active`; `503 outcome_unknown`; `500 internal_error` | writes T4 + T8 `mapping_version_create` |
| 8 | `POST /mappings/:mappingId/versions/:versionId/submit` | as 7 (CA only its own club's mapping) | `requestKey` | `submitted_by`, `submitted_at`, `submitted_basis` (from the role), T8 | `200 {version, replayed}` | `400 invalid_body`, `415 jsonRequired`, `404`, `409 version_not_draft` (+`current.status`), `revision_not_usable`, `request_key_reused`, `try_again`; `503 outcome_unknown`; `500 internal_error` | writes T4 status + T8 `mapping_status` |
| 9 | `GET /mappings/:mappingId/versions/:versionId/preview` (phase 7e, J11) | 7d's audience (`mayManageActivations`): PA platform WS (system mappings, any club's candidate); PA / CA club WS X (system mappings and club X's, over club X's candidates) | query exactly one `candidateId` (a UUID); nothing else | the candidate's scope (its team's current club; the team and the club active), its snapshot state (purged, or past `raw_expires_at`), its uncompressed size, its family (its last check's `source_path` and the host's `api_family`), the version's factors and parameters | `200 {preview:{candidateId, versionId, sourceUnit, targetUnit, minimumAthletes:3, levels:{session, drill}}}`; a level `null` when the version does not apply to it, else `{athletesWithValue, min, max, minCanonical, maxCanonical}` (decimal text; min / max `null` below 3 athletes) | `404` (every other caller, a malformed id or query, a version not of the mapping, a candidate outside the scope — before every `409`); `409 snapshot_expired` (+`current.reason` `purged` / `expired`), `candidate_too_large`, `candidate_source_mismatch`, `source_metric_unsupported`, `parameters_unsupported`, `candidate_not_importable` (+`current.reason`, the mapper's code), `try_again`; `500 internal_error` | reads T2a, T2b, T3, T4, `gpexe_import_candidates`, `gpexe_import_checks`, `source_host_catalog`, teams, clubs in one REPEATABLE READ READ ONLY read; writes nothing |
| 10 | `GET /source-instances` (phase 7g, J13) | PA platform WS only | query `state` (`active` by default, `inactive`, `all`), `sourceSystem`, `cursor`, each at most once; nothing else (read from the raw query string) | — | `200 {instances:[{id, sourceSystem, sourceHostKey, sourceInstanceKey, state, createdAt, ownerTeamId, ownerTeamName, held, endedAt}], nextCursor}`: the team-owned connections that hold a T7 instance, by id, pages of 100 (C68); `held` true for an active instance an active binding of another team names (the same system, host and source team); `endedAt` the time of its `source_instance_end` row | `404` (every other caller, before the query); `400 invalid_query`; `409 try_again`; `500 internal_error` | reads `metric_source_connections`, teams, `source_team_bindings`, `source_credential_connections` (`host_key` only), T8 |
| 11 | `POST /source-instances/:connectionId/end` (phase 7g, J13) | PA platform WS only | `requestKey`, `reason`, `expected:{sourceSystem, sourceHostKey, sourceInstanceKey}` | the owner team, actor, basis, T8 | `200 {instance, replayed}` (the row of 10, `state` `inactive`); replay `200` with `replayed: true`; verified COMMIT `200` with `commitConfirmation`; a committed end whose answer could not be read `200 {readError, replayed}`, with `connectionId` only once the right was confirmed again (as every M2 write) | `404`, `415 jsonRequired`, `400 invalid_body`; `409 instance_not_held` (+`current.id`), `instance_mismatch` (+`current`, the row), `instance_already_ended` (+`current`, the row), `instance_binding_active` (+`current.bindingId`, `teamId`), `instance_in_use` (+`current.activationId`, `bindingId`), `request_key_reused`, `try_again` (the owner team's import lock; a row lock not granted in its bound; the owner changed between the plain read and the lock; a keyless connection that became an instance before the re-read; a request record taken meanwhile; and, as every M2 write, the per-user lock, a statement timeout or a deadlock); `503 outcome_unknown`; `500 internal_error` | under the owner team's import lock: writes v11 `state` (`active → inactive`) + T8 `source_instance_end` (guarded by v50) |
| 12 | `GET /field-inventory` (I2, `docs/ai/gpexe-field-inventory-plan.md` section 7.2) | PA platform WS (every connection); PA / CA club WS X (club X's connections: club-owned, and team-owned by club X's own teams) | query `state` (`not_supported` by default, `covered`, `all`), `endpoint` (one of I1's six), `cursor`, each at most once; nothing else | the visible connections from the WS | `200 {fields:[{endpoint, name, kind, unitWord, answersSeen, lastSeenOn, covered, connectionCount (platform WS only)}], nextCursor}`: one row per (endpoint, name), 200 a page, `collate "C"`; `covered` = an active gpexe / rest_v1 T2a key names it (a literal prefix for the zone family); a club WS sees `unitWord` only for an active conversion's unit; `team_thresholds` only with `endpoint=team_thresholds`, for the platform WS (a club WS gets an empty list); never a connection or check id, label, club or team | `400 invalid_query`, `409 try_again`, `404` | reads I1's `source_field_observations` (v72), T2a, `unit_conversions`, `source_credential_connections`, `teams`; one bounded read (C70) |

- **Lock order of a write** (C57 order, section D): the per-user advisory lock (bounded, 5 s) → the
  request record lookup → active `unit_conversions` rows `FOR SHARE` (value pair, then bound pair,
  ascending id) → T2a / T2b `FOR SHARE` → T3 (`FOR NO KEY UPDATE` for a version, serializing its
  number; `FOR SHARE` for a submit) → T4 `FOR UPDATE` (submit) → `metric_definitions` `FOR SHARE` (its
  current version re-checked) → its scope capability rows `FOR SHARE` (the levels re-checked; a version
  create) → role, user and club `FOR SHARE` → the row, its T8 request record → the bounded COMMIT. A
  version create compares the T2b facts it used again under their lock (C71). `statement_timeout` 10 s, `lock_timeout` 2 s on rows; `55P03`, `40P01`, `57014` →
  `409 try_again` (logged by SQLSTATE only).
- **Answers of a write** never go through a page: a mapping write answers (and replays) the bounded
  summary of row 4, a version write and a submit one version, each re-read only when the active
  workspace may write that mapping (its `owner_key`). After the COMMIT the right, the user and the club
  are checked again first, on a new bounded connection (C69): a right lost is the identical 404 with
  nothing of the resource; a check or a read that fails or runs past its bound keeps the status (`201` /
  `200`) with `{readError: true, replayed: false}`, plus `mappingId` / `versionId` of what was written
  only once the right was confirmed again.
- **Pages** (C68): the cursor is the base64url of a small JSON object, opaque to a client; the server
  accepts exactly its keys, its version, its kind, the workspace's owner key (and the mapping) it was
  issued for and a well-formed position (a real instant, not before 2000), or answers `400 invalid_query`; a query parameter other than
  one `cursor` is `400 invalid_query` too. Keyset on (system first, `created_at`, `id`) and on the
  version number.
- **Every read is bounded** (C70): REPEATABLE READ READ ONLY (READ COMMITTED when it holds the right's
  `FOR SHARE` locks), `statement_timeout` 5 s and `lock_timeout` 2 s on the server, 8 s on the client for
  the whole read; past the client bound the connection is closed. The access check of a club workspace,
  every GET, the name of an existing mapping and the answer after a COMMIT all read this way.
- **Every answer of the router** (a `404` and a refusal included) carries `Cache-Control: no-store`;
  a POST without a JSON body is `415 jsonRequired`.
- **The database allowlist:** `23505 source_metric_mappings_pair_key` → `mapping_exists`; `23505
  source_metric_mapping_versions_number_key` and `source_metric_audit_one_request_per_key` → `try_again`;
  `42501` → the 404 only when its message is exactly one of the three v34 actor refusals (C72; logged by
  its code only), any other `42501` is a `500`; `23514` only when the message is exactly one of the fixed v34 trigger texts the
  service lists (each to its code). Everything else is `500 internal_error`; only the code and the
  route template are logged.
- **Tests:** `backend/tests/source-metric-mapping-m2.test.mjs` (disposable database, the real HTTP stack);
  mutation evidence for the authorization, scope, conversion, idempotency and transaction guards.

### J2. v35 — the database actor guards (as built)

Migration `migrations_v2/202610131000_training_load_v35_source_metric_actor_guards.sql`, rollback
`docs/runbooks/source-metric-mapping-v35-rollback.sql`, tests `backend/tests/source-metric-mapping-v35.test.mjs`.
Functions, triggers and two partial indexes, no table, column or data; v34's own functions are not changed
and run first (trigger order is by name).

| Table and event | v35 guard (BEFORE unless deferred) | Refusal |
|---|---|---|
| any guarded write | `source_metric_context_actor()`: the setting is `<lowercase uuid>:<pg_current_xact_id()>` | `42501` no acting user |
| T3 INSERT | `created_by_user_id` = actor; system: an active platform admin; club: an active platform admin of an active club, or that active club's active admin | `42501` |
| T4 INSERT | `created_by_user_id` = actor; the actor may write the mapping's owner scope | `42501` |
| T4 UPDATE of status or an actor column | the transition's `submitted_by` / `activated_by` / `disabled_by` = actor; its basis = the derived basis | `42501` |
| T8 INSERT | `performed_by_user_id` = actor; mapping actions: owner scope and derived basis, the named mapping (`mapping_create`) or version (other actions) written by this transaction with the matching user / status / basis, once; other actions: an active platform admin | `42501` / `23514` |
| T3 INSERT, deferred | a `mapping_create` row for it | `23514` at COMMIT |
| T4 INSERT, deferred | a `mapping_version_create` row for it | `23514` at COMMIT |
| T4 UPDATE of status or an actor column, deferred | a `mapping_status` / `mapping_version_replaced` row with the same from / to status | `23514` at COMMIT |

- **The derived basis** (`source_metric_actor_basis`): an active platform admin (role and user active)
  is `platform_admin` - for a club mapping only while the club is active; otherwise the active admin of
  the mapping's active club is `club_admin`; otherwise none. A platform admin who also holds the club
  admin role is `platform_admin`, as in M2. Consequence for later writers: while a club is archived no
  one - not even a platform admin - writes a version transition or an audit row of its mappings (a
  disable or a clean-up included); whether a disable should ignore club activity is an M3 decision (K).
- **Lock order:** the v34 guard of each table first; then the mapping row `FOR SHARE` (M2 already holds
  it: `FOR NO KEY UPDATE` for a version, `FOR SHARE` for a submission, its own new row for a create);
  then the acting user's role and user rows and the club row `FOR SHARE` - the rows and the order of M2's
  own right re-check. A revocation waits for a write that holds them, and a write waits for a revocation
  in flight and is then refused. A version create and a submission of the same mapping serialize on the
  mapping row without a deadlock.
- **M2:** `ACTOR_CONTEXT_SQL` in `runWrite` before the operation; `commitCertainlyRefused` classifies a
  COMMIT error as a definite refusal only when PostgreSQL itself raised an ordinary ERROR (C79), else it
  is verified by the request key; `rightsStillHold` answers `try_again` for a club admin who has become
  an active platform admin before its check (a later grant: v35's sanitized `500`, C79). Two partial
  indexes serve the audit lookups
  (`source_metric_audit_v35_mapping_create_idx`, `source_metric_audit_v35_version_idx`).
- **Production preflight** (read-only, for the owner, run block by block):
  `docs/runbooks/source-metric-mapping-v35-preflight.sql`; **production post-check**
  `docs/runbooks/source-metric-mapping-v35-postcheck.sql` (run by the owner on 2026-10-14 after the
  deploy of `ed13f8a`: all eight blocks as expected).

### J3. M3-0 — the canonical-variable admin API and its request record v36 (as built)

Service `backend/src/canonicalVariableAdminService.js` (it shares M2's write and read machinery,
`adminWriteKit` of `sourceMetricMappingService.js` - one runWrite with a pluggable request store, one
bounded read, one right re-check), routes in `backend/src/routes/sourceMetrics.js`, migration
`migrations_v2/202610141000_training_load_v36_metric_variable_requests.sql`, rollback
`docs/runbooks/metric-variable-requests-v36-rollback.sql`, preflight
`docs/runbooks/metric-variable-requests-v36-preflight.sql`, tests `backend/tests/metric-variables-m3-0.test.mjs`.
Access, `401`, the identical `404 {"error":"notFound"}`, `Cache-Control: no-store`, `415 jsonRequired` and
`Retry-After: 5` on `try_again` are J1's.

| # | Route | Input | Server-derived | Success | Refusals |
|---|---|---|---|---|---|
| V1 | `GET /variables` | query `scope` (`own`, default, or `system`: in a club workspace the system variables as a read-only reference), `state` (`active`, default, `archived`, `all`), `cursor` | visibility from the workspace | `200 {variables:[variable], nextCursor}`: a page of at most 100 in (`created_at`, `id`) order; the cursor bound to owner key, scope and state | `400 invalid_query`, `409 try_again` |
| V2 | `GET /variables/key-suggestion` | query `label` | the key (C84) | `200 {key, taken}` (`taken`: the workspace's owner already holds it, in any state) | `400 invalid_query`, `400 key_required` |
| V3 | `GET /variables/:id` | query `cursor` | - | `200 {variable, nextCursor}`, the variable with `versions` (a page of 50 by number descending, `current` and `reason` per version); own, or the system reference in a club workspace | `404`, `400 invalid_query` |
| V4 | `POST /variables` | `requestKey`*, `label`*, `shortLabel`, `description`, `key`, `iconKey` (PR-1), `unit`*, `levels`*, `dailyAggregationMethod`*, `minValue`, `maxValue`, `condition` | owner, actor, basis, `numeric`, `active`, version 1, `current_version_id`, `drill → component`, the key when none is sent, the request record | `201 {variable, replayed:false}`; replay or verified COMMIT `200` | `400 invalid_body`, `invalid_unit`, `invalid_condition`, `key_required`; `404`; `409 key_taken`, `request_key_reused`, `try_again`; `503 outcome_unknown`; `500 internal_error` |
| V5 | `POST /variables/:id/versions` | `requestKey`*, `expectedCurrentVersionId`*, `unit`*, `dailyAggregationMethod`*, `minValue`, `maxValue`, `condition`, `reason` | the version number, `numeric`, the repoint, actor, basis, the request record; key, owner and levels never change | `201 {variable, version, replayed:false}`; replay or verified COMMIT `200` | `400 invalid_body`, `invalid_unit`, `invalid_condition`; `404`; `409 current_version_changed` (+`current:{versionId, versionNumber}`), `variable_not_active`, `variable_pinned`, `version_unchanged`, `request_key_reused`, `try_again`; `503 outcome_unknown`; `500 internal_error` |

- **The icon (PR-1, Data configuration visual polish; no migration):** V4 takes an optional `iconKey`, a key of the
  built-in icon library (`backend/src/iconKeys.js`, generated with `frontend/icon-library.js` from one manifest; a
  test proves the two lists agree). Anything else - an alias of the library, a stored value such as `icon:run`, a URL,
  another type - is `400 invalid_body`, nothing written. It is stored as `icon:<key>` in the existing
  `metric_definitions.icon_url` (v36's guard does not read the column). A create without `iconKey` (or with `null`)
  hashes exactly as before the icon existed, so a replay of an older request keeps its answer; an icon joins the request
  hash only when one is sent. V5 takes no icon. Every read (V1, V3, the reduced view of J3b.8, a write's answer) gives
  `icon`: the key when `icon_url` is `icon:<key>` of a key of the current library, `null` for none and for any other
  stored value - an older URL, an alias such as `icon:dumbbell`, an unknown key (an older URL is never sent; the
  frontend's renderer would draw the alias, the reads never name it; test 4 of `canonical-variables-r2.test.mjs` for the
  coach's view). A released key is never removed: `scripts/icon-library/released-keys.json`. Changing the icon of an existing variable is not in it: v38's change record
  covers the label, short label, description and state only, so that needs its own migration (the proposal's I1, the
  owner's V3: PR-1b, on the owner's order naming it). Test 18 of `metric-variables-m3-0.test.mjs`, with mutations.
- **A variable:** `{id, key, label, shortLabel, description, icon, ownerScope, state, editable, levels, currentVersion:{id,
  versionNumber, unit, valueType, dailyAggregationMethod, minValue, maxValue, condition, createdAt}, mappingTarget:{ready,
  notReadyCode}, createdAt, updatedAt, truncated}` - no acting user's id. `condition` is the API's normalized form or
  `{kind:"unsupported"}` for any other stored shape (never the stored JSON). `mappingTarget` is M2's readiness, plus
  `target_not_active` for an archived variable and `target_scope_mismatch` for the system reference in a club workspace.
  A `day` level written by the older API is not shown.
- **A new version replaces the whole semantics** (V5): unit, daily aggregation, minimum, maximum and condition are
  taken as sent; a field left out is cleared, never carried over from the current version, so the M3 frontend sends the
  full semantics. Each version carries its `reason`, also for the system reference read in a club workspace (a
  platform admin's note on a global variable; accepted at the M3-0 security review).
- **Lock order:** a create - the per-user advisory lock (bounded, the M2 key) → the request record → the role, user and
  club rows `FOR SHARE` (the right again) → its own new rows → the request row → the bounded COMMIT. A new version - the
  advisory lock → the request record → `metric_definitions` `FOR UPDATE` (the catalog writers' first lock) → the role,
  user and club rows `FOR SHARE` → the version insert and the repoint (the v34 pin guard) → the request row → the
  COMMIT. The same order as M2 (definition before the right); no new lock edge. A deadlock with another order is answered
  by PostgreSQL and becomes `try_again`.
- **The COMMIT:** M2's rule (C79): a definite refusal only when PostgreSQL itself raised an ordinary ERROR; every other
  COMMIT error is verified by the request record on another connection (`200` with
  `commitConfirmation:"verified_after_commit_error"` or `503 outcome_unknown`). The answer after a COMMIT checks the
  right again on a new bounded connection (a right lost: `404`; a read that fails: `readError` with `variableId`).
- **v36:** one table (checks; foreign keys to the user, the club, the definition and - composite - its version;
  uniques: one per user and request key, one per version, one `variable_create` per definition), its BEFORE INSERT
  guard (the acting user: `42501`; the derived basis: `42501`; the request following its own operation - the definition
  of the row's owner, written by this transaction (for a create, created by the acting user), active, its current
  version the row's version, created by this transaction and this user, version 1 for a create, a later one for a new
  version: `23514`; point-in-time, C82), and append-only triggers (`23514`). Fixed messages. Depends on the v35 functions; the v35 rollback refuses while v36 is recorded. No data
  change.

### J3b. R2 — renaming, archiving and restoring a canonical variable (accepted 2026-10-27; built in PR #227, migration v38, merged and deployed as `e556d08` — see J3b.8)

The contract the owner accepted as C99 (PR #224 at `fcde740`; the reviews of `code-reviewer`, `security-reviewer`
and `db-reviewer`, of the *Rukovodilac* and of the *Nezavisni revizor*; the latter's MEDIUM on the order of changes
and LOWs on Q10 and the lock order folded in when it moved here). The Q-numbers name the owner's answers in C99. Phase
2b of `docs/ai/metrics-core-plan.md` implements it as migration v38; phase 2c is its Variables-tab part.

#### J3b.1 Facts it builds on (verified at `e489eeb`)

**Where the names and the state live.**
- `label`, `short_label`, `description`, `icon_url` and `state` (`active` / `archived`) are columns of
  `training_load.metric_definitions` itself (v10, `202609041400_…_v10_metrics_catalog.sql:102-128`), not of a version.
- A version (`metric_definition_versions`) holds the semantics only, and is append-only.
- So a rename or an archive changes the definition row and never creates a version.
- The key is part of the owner-scoped unique `unique nulls not distinct (owner_scope, …, key)`. The unique covers
  archived rows too, so a restore can never collide.
- Metrics Core text is unbounded and unchecked in the database (v10). A label, short label or description written
  through the older API before C98 may be longer than the admin API's output bounds, or span several lines.

**The M3-0 admin API.**
- Routes: `backend/src/routes/sourceMetrics.js:144-182`; service: `backend/src/canonicalVariableAdminService.js`.
- It reads, creates and versions. It has no rename, archive or restore.
- Its audience is `resolveMappingAdmin()` (`sourceMetricMappingService.js:202-220`): a platform admin (platform
  workspace: the system scope; a club workspace: that club), or the club's own active admin in that club's workspace.
- Everyone else, a team workspace included, gets the identical `404 {"error":"notFound"}`. That 404 comes before the
  body is looked at (`sourceMetrics.js:177-181`), and a malformed id is a 404 before the body too
  (`canonicalVariableAdminService.js:535`).
- The rights are checked again inside every write, on a replay and before the answer after a COMMIT, by
  `rightsStillHold()` (`sourceMetricMappingService.js:227-258`). Its branches are `platform_admin` and `club_admin`
  only. A club admin who has become a platform admin answers `409 try_again`.

**The request record v36** (`migrations_v2/202610141000_training_load_v36_metric_variable_requests.sql`).
- It allows only `variable_create` and `variable_version_create`.
- It requires a version written by the same transaction (`metric_definition_version_id not null`,
  `one_per_version`).
- It allows only the bases `platform_admin` and `club_admin`, derived by v35's
  `training_load.source_metric_actor_basis()`: platform admin first, as one joined `FOR SHARE`.
- Its insert guard requires an active definition and a version of this transaction (v36:106-133). A row written
  inside a savepoint is refused through the xmin comparison with v35's `source_metric_current_xmin()`.

**Decision 9** (v34, `…_v34_source_metric_mapping.sql:1225-1238`).
- A BEFORE UPDATE OF `current_version_id, state` trigger refuses a new version, and any state change, while an
  active mapping version pins the current version. It answers `23514`, which M3-0 maps to `409 variable_pinned`
  (`canonicalVariableAdminService.js:423`).
- A rename does not fire it.
- The activation of a mapping version takes the canonical definition `FOR SHARE` and refuses one that is not active
  or whose pinned version is not current (v34:1178-1182). So an archive (`FOR UPDATE`) and an activation already
  serialize in both orders.
- A mapping (T3) targets only a `system` or `club` definition of the same owner, active at its creation (D4).

**C98 (PR #219).** The older API `/api/training-load/metrics` refuses every write to a `system` or `club` definition
with `409 canonical_variable_read_only` (`trainingLoadMetricsCatalog.js:37-41, 240, 325, 386, 425, 465`). No other
code under `backend/src` changes the four columns of a canonical definition. The GPEXE writer updates only
team-owned rows (`gpexeImportWriter.js:216`), and no migration updates them.

**What archiving does, everywhere.**
- The older catalog's default list shows only `active` definitions (`trainingLoadMetricsCatalog.js:163-168`).
- A dashboard series may be newly bound only to an active metric (`trainingLoadDashboardWidgets.js:52-56`). An
  already bound series keeps reading its full history (`trainingLoadDashboardQuery.js:34-36`).
- Cloning a template resolves its metrics among active definitions only (`trainingLoadDashboardWidgets.js:109`).
- **A new value can no longer be entered** for an archived definition: `400 … is archived and cannot accept new
  values` (`trainingLoadMetricsMeasurements.js:200`, the create path `:429` with `requireActive`).
- Existing values and versions are never touched. Restoring undoes all of this.

**Who sees a club variable today.** The older catalog shows a `club` definition only to that club's admins and to a
platform admin (`catalogVisibilitySql`, `trainingLoadMetricsAccess.js:116-134`). It manages one through
`canManageCatalogRow` (`:61-67`, the club admin). **A team coach sees no club variable today.**

**A team workspace.**
- It carries the team and its `club_id`, which may be null (`backend/src/workspace.js:60`).
- The coach role is `public.user_team_roles` (`role = 'team_coach'`, `is_active`). `public.teams` has `club_id` and
  `is_active`.
- The repository's only team-coach database lock is `training.lock_activity_decider`, as redefined by v26
  (`…_v26_activity_roster_decisions.sql:732-766`). It locks the team, then the club (`coalesce(is_active, true)`),
  then the role and the user in one joined `FOR SHARE`.
- A value entry for a definition takes it `FOR SHARE` (`trainingLoadMetricsMeasurements.js:178-181`), so an entry
  and an archive (`FOR UPDATE`) serialize.

#### J3b.2 HTTP contract

All routes sit under `/api/training-load/sources/metrics`, behind `requireAuth`, with `Cache-Control: no-store`,
same-origin JSON and the M3-0 error envelope. Every write is idempotent by `requestKey`, and the request hash covers:
- the contract version `metric-variables/v1`;
- the operation;
- the variable id;
- the normalized body, the precondition token included, as M3-0 includes `expectedCurrentVersionId`.

**Answers.**
- `200 { variable }`. A replay adds `replayed: true`, and a verified lost COMMIT adds `commitConfirmation`.
- A read that fails after a COMMIT keeps the status, with `readError`, as in M3-0.
- `503 outcome_unknown` carries only `{ error, message, requestKey }`: repeat with the same key. There is no verify
  path, as in M3-0.

**The order of the answers, for every R2 route:**
1. the identical 404 when the caller has no right to this route in this workspace — before the body;
2. `415 jsonRequired`;
3. a JSON body that is not an object: `400 invalid_body` (the router's `jsonObjectBody`, before the service);
4. a malformed `variableId`: the identical 404;
5. `400 invalid_body` for an object of the wrong shape;
6. *inside the write:*
   - a replay of the same key answers here, before any precondition;
   - then the definition: not visible or not writable by this caller is the identical 404 (an unlocked read first,
     so a refused caller never waits for the lock);
   - the definition `FOR UPDATE`;
   - **the rights again, `FOR SHARE` (J3b.5)**: lost means the identical 404, never a 409;
7. the 409s of each route below;
8. rename only (Q10, J3b.9): `400 invalid_body` for a value that changes and breaks the text rule. A field's type
   is still checked at step 5.

**Reads, for a coach in a team workspace** (`GET /variables`, `GET /variables/:variableId`):
- the owner is the team's club;
- the view is the reduced one of Q7;
- `editable` is true only for that club's variables;
- `actions` lists what this caller may do now.

For the admins the reads are unchanged, except that they gain the same `actions` field, which then also names
`newVersion`.

**Admin-only routes.** `GET /variables/key-suggestion`, `POST /variables`, `POST /variables/:id/versions` and the M2
routes answer a coach the identical 404 (step 1).

**The rename precondition token.** Every read of a variable carries `labelsToken`: the server's SHA-256 of the JSON
array `[label, shortLabel, description, state]` of the **stored** row (a NULL is JSON `null`, never `""`). The server
compares it only under the definition lock. The client sends it back. The server never
compares the client's text with the stored text, so a stored value that the output cut (`truncated`), or that spans
several lines, can still be renamed.

**`POST /variables/:variableId/rename`**

```
{ "requestKey": uuid, "labelsToken": text,
  "label"?: text, "shortLabel"?: text|null, "description"?: text|null }
```

- At least one of the three fields is present.
- A field that is left out stays unchanged. `null` clears the short label or the description.
- The new values follow M3-0's text rules: one line of visible characters without surrounding spaces; at most 80
  for the label, 20 for the short label and 500 for the description; C53, widened by Q10 (J3b.9).

The 409s, in this order:
1. `409 variable_not_active`: archived (Q5);
2. `409 variable_changed`: `labelsToken` is not the stored one. The answer carries the current reduced view and
   token;
3. `409 rename_unchanged`: the new values equal the stored ones;
4. a coach on a pinned variable: `409 variable_pinned` (Q4).

**`POST /variables/:variableId/archive`**

```
{ "requestKey": uuid, "reason": text }
```

`reason` is required (Q3). The 409s, in this order:
1. `409 variable_not_active`: already archived;
2. `409 variable_pinned`: decision 9.

**`POST /variables/:variableId/restore`**

```
{ "requestKey": uuid, "reason"?: text }
```

The 409s, in this order:
1. `409 variable_active`: not archived;
2. a coach on a variable an admin archived: `409 restore_by_admin` (Q8);
3. `409 variable_pinned`: decision 9 also fires on a restore. It is not reachable today, since an activation needs
   an active definition, but it is mapped and tested.

**Common codes.**
- `409 request_key_reused`.
- `409 try_again`, with `Retry-After`. It covers `55P03`, `40P01` and `57014`, and a stronger basis that appeared
  during the request.
- Every other database refusal is a sanitized `500`.

#### J3b.3 Authorization of a coach, and info hiding

**The resolver.** A new resolver for the variable routes, `resolveVariableEditor(req)`, keeps `resolveMappingAdmin()`
unchanged for the M2 routes.
- In the platform workspace and in a club workspace it works exactly as `resolveMappingAdmin()`.
- In a team workspace it reads from the database, never from the workspace list:
  - the team: active, with a non-null `club_id`;
  - the club: active;
  - the user's active `team_coach` role on that team;
  - the user: active.
- The owner is then `{ scope: club, clubId: team.club_id }`.
- **The basis is the strongest the user holds for that club**, by the database's own precedence: platform admin,
  then the club's admin, then the team's coach.
- `teamId` (and later `basis_team_id`) is recorded only when the basis is `team_coach`.
- Under Q6, holding the coach role on the team is required to act in a team workspace at all. The database cannot
  check that requirement when the basis is not `team_coach`, so it is the service's. Inside the write it is not
  checked again for an admin basis, which is harmless: the admin could act from the club workspace.
- An active team or club means `coalesce(is_active, true)`, as v26 and v35 do.

**The shared rights check gets a `team_coach` branch.** `rightsStillHold()` is used by the write, the replay and the
answer after a COMMIT; its existing branches stay as they are. The new branch:
1. probes the stronger bases as v35 does, each as one joined statement:
   - the platform role and the user (`for share of g, u`);
   - the club's admin role, the user and the club.

   Either found means `409 try_again`.
2. then the team, the club again, and the coach role with the user in one joined statement, all `FOR SHARE`. The
   team must be active, with `club_id` equal to the owner club.

A joined `FOR SHARE` locks only the rows it returns. So the probes lock rows only when they find a stronger role, and
then the answer is `try_again` anyway. For a coach without a stronger role, the order is v26's
`lock_activity_decider` order: team → club → coach role + user.

All these locks are `FOR SHARE`, and each writer that contends with them is a single-row UPDATE (a team or club
archive, a role revoke). A deadlock therefore needs such a writer, and would surface as `40P01`, which is `try_again`.

The same order is used by the database function of J3b.4.2. The M2 routes never reach the new branch, because their
resolver never returns `team_coach`.

**The identical 404.** Every case below answers `{"error":"notFound"}`, the same bytes as a missing id, whatever the
route and the body:
- a coach of another club's team;
- a team without a club;
- an archived team or club;
- a revoked role;
- an athlete or private-coach workspace;
- a system variable for a coach's write;
- a right lost during the request.

#### J3b.4 The database: migration v38

**Numbering.**
- R2 is ready before phase 4, which waits for the owner's v37 post-check and its own decisions.
- R2 is **v38**, and the revision lifecycle is **v39** (the owner's decision; recorded in the plan by PR #226).
- The migration runner orders files by their unique 12-digit prefix (`migrate.js:722-742`). "v38" is a label; the
  file must sort after the newest file on `main` when the branch is finished (today
  `202610191300_media_upload_lifecycle.sql`).

##### J3b.4.1 The request record (v36's table, widened, v36's guard untouched)

**What changes in the table:**
- `operation` adds `variable_rename`, `variable_archive` and `variable_restore`.
- `metric_definition_version_id` becomes nullable, with an "iff" check: it is not null exactly when the operation is
  `variable_create` or `variable_version_create`.
- The composite FK `(version_id, definition_id)` is `MATCH SIMPLE`: a null version id skips it, which is intended.
  The plain definition FK still applies.
- `basis` adds `team_coach`, with a new column `basis_team_id` (FK `public.teams`, RESTRICT). Two "iff" checks:
  - `(basis = 'team_coach') = (basis_team_id is not null)`;
  - `team_coach` only for the club scope and the three R2 operations.
- New: `metric_variable_change_id` (unique, FK to J3b.4.3): not null exactly for the three R2 operations.
- New: `reason`, nullable and only for the R2 operations, checked by `training_load.source_metric_text_ok(reason, 500)`
  in the database.
- A partial index on `basis_team_id where basis_team_id is not null`.

**What stays as it is:**
- The existing constraint names. The M3-0 tests snapshot them (`metric-variables-m3-0.test.mjs:325-333`).
- The uniques. There is still one row per user and key, so one key namespace covers all five operations, and the
  database itself refuses a key reused across operations. `one_per_version` still holds, nulls excluded.

**v36's insert guard function is not changed.** Its trigger is recreated with
`WHEN (new.operation in ('variable_create', 'variable_version_create'))`. A separate R2 guard function and trigger
run with `WHEN (new.operation in ('variable_rename', 'variable_archive', 'variable_restore'))`.

##### J3b.4.2 The basis

A new function, `training_load.metric_variable_change_basis(actor, owner_club, team)`. v35's
`source_metric_actor_basis()` is not changed.
- **Precedence:** `platform_admin` → the club's `club_admin` → `team_coach` (the team is active, its `club_id` is
  `owner_club`, the club is active, and the actor holds an active `team_coach` role on it).
- **Locks:** taken in exactly the order of J3b.3, `FOR SHARE`.
- The service writes the basis the database derives.

##### J3b.4.3 The change record, written by the database

A new append-only table, `training_load.metric_variable_changes`. Each row holds:
- `id`, the definition, `owner_scope` and `owner_club_id` (the guard checks them against the definition);
- the kind (`rename` / `archive` / `restore`);
- the old and new `label`, `short_label`, `description` and `state`. These carry no length or text check, since
  Metrics Core text is unbounded, and a check would make a legacy variable impossible to rename;
- the acting user;
- the full 64-bit `pg_current_xact_id()`;
- the row's own xmin, checked as below;
- `seq bigint generated always as identity`, the order of the changes;
- `changed_at`, set to `clock_timestamp()`.

**The order of changes.** The AFTER trigger assigns `seq` while the UPDATE holds the definition's row lock. So for one
definition, a later change always has a larger `seq`. **"The most recent change" of a definition always means its
largest `seq`**, never the earliest `changed_at` or a transaction's start time. An admin whose transaction began first
but wrote last therefore holds the most recent archive.

Indexes on the definition and on the acting user.

**Who writes it.** An AFTER UPDATE row trigger on `metric_definitions` (`UPDATE OF label, short_label, description,
state`) writes it.
- Its `WHEN` clause fires it only when OLD or NEW is `system` or `club`, and any of the four columns `IS DISTINCT
  FROM` its old value. Because that is tested first, the older API's writes to team and user rows
  (`trainingLoadMetricsCatalog.js:391, 430`) never reach the actor check.
- The values come from `OLD` and `NEW`, never from the client.
- It requires the v35 acting-user setting of this transaction, or it refuses with `42501`.
- `icon_url` is not audited; R2 does not change it.

**A BEFORE INSERT guard on the changes table** admits a row only when all of these hold:
- the row is written from inside a trigger, at depth 2 or more (`pg_trigger_depth() > 1`, because the guard itself
  is depth 1);
- `xact_id = pg_current_xact_id()`;
- the acting user is the v35 actor;
- the definition's xmin equals `source_metric_current_xmin()`.

This proves "some trigger in this transaction", not "that trigger", and the limits in J3b.4.5 say so. A forged row is
still caught by the request guard and by the COMMIT check below: it would need a definition updated in this
transaction, exactly one change row, and its own request.

**The key, in the database.** A BEFORE UPDATE OF `key` trigger refuses a change of the key when OLD or NEW is
`system` or `club` (`23514`). Its name sorts after v34's `metric_definitions_source_metric_owner_guard`, so v34's
messages keep winning wherever both fire.

**The owner and the levels stay as they are:**
- the owner is C51 for a mapped definition (v34) and a service rule otherwise;
- the levels are a service rule;
- R2 writes neither, and C98 refuses both in the older API.

An owner freeze for unmapped canonical rows would change C51 and break its tested interleavings
(`source-metric-mapping-m1.test.mjs` test 21), so it is not proposed.

**The R2 request guard checks, at insert:**
- the request names the acting user (`42501`);
- the request's owner equals the definition's owner and the change row's owner, and the request's definition is the
  change row's;
- the basis is the one `metric_variable_change_basis()` derives from **the definition's** owner, with `basis_team_id`
  for `team_coach` (`42501`);
- that exactly one change row of this transaction exists for this definition;
- that the request's `metric_variable_change_id` names that row;
- that the change row was made by the actor;
- that the change row's xmin and the definition's xmin equal `source_metric_current_xmin()`, so a write inside a
  savepoint is refused;
- that the definition's current four values equal the change row's new values;
- that the kind matches the operation:
  - a rename changes label columns only, with the state `active`;
  - an archive is `active → archived`, with the labels unchanged;
  - a restore is `archived → active`, with the labels unchanged;
- for a rename, the new label (80), short label (20) and description (500) with `source_metric_text_ok()`; the old
  values are exempt;
- for the `team_coach` basis:
  - Q4: no rename of a pinned variable;
  - Q8: a restore only when the definition's most recent `archive` change row (largest `seq`) has a request with the
    `team_coach` basis.

Any of these fails with `23514`.

**At COMMIT.** A deferred constraint trigger on `metric_variable_changes` requires the request row that points at
**that exact change** (`metric_variable_change_id`), in the same transaction (`23514`).
- So a rename or archive of a canonical variable by any path through the application's pool, without its own request
  row, is rolled back. An earlier request for the same definition does not count.
- A refusal at COMMIT is a definite failure (`commitCertainlyRefused`).

##### J3b.4.4 Append-only and rollback

- Both tables refuse UPDATE, DELETE and TRUNCATE.
- The rollback script (`docs/runbooks/…-v38-rollback.sql`):
  - refuses once any R2 request or change row exists, or a later migration is recorded;
  - otherwise drops the R2 objects explicitly, under a bounded `lock_timeout`;
  - restores v36's checks and recreates v36's trigger without `WHEN`;
  - is rehearsed: apply → rollback → the catalog identical to the one before v38 → re-apply.
- A read-only production preflight and post-check, on the v36 pattern, cover:
  - v37 recorded and v38 absent (preflight);
  - the constraint definitions, the triggers enabled (`tgenabled = 'O'`) and their deferred flags;
  - the indexes valid;
  - no R2 or change row;
  - no actor setting.

##### J3b.4.5 Limits, and what v38 changes for existing code

**Limits, as v35 and v36.** The guards prove that the row, the actor and the right agree. They are no defence against
whoever holds the shared owner credentials, or runs SQL through the application's pool and disables a trigger. The
changes table's own guard can be satisfied by any other trigger of the same transaction (J3b.4.3).

**A future migration** that changes a canonical definition's label or state must set the acting user, or disable the
trigger inside itself, and say so.

**Existing test statements that v38 breaks.** Found by searching every raw update of the four columns. Each one is
rewritten to disable the trigger inside its own fixture, as the v37 suites did, and none changes what it asserts:
- `source-metric-mapping-m1.test.mjs:960` and `:1341` (raw renames);
- `metric-variables-m3-0.test.mjs:665` and `:866` (`state = 'archived'` fixtures).

**Not affected:**
- `source-metric-mapping-m1.test.mjs:959` and `:1271`: decision 9 refuses them first, with the same message;
- test 21 of the same file (owner changes): no key change and none of the four columns;
- `metrics-core-canonical-guard.test.mjs:471` (user → system): the same reason.

No production writer is affected.

**An accepted risk until the Q10 PR.** The C53 list misses some invisible characters (U+3164, U+2800, U+115F/1160,
U+FFA0, U+034F, the variation selectors, the tag characters). With R2, every coach of a club writes club-wide labels,
so such a label can now come from a coach. The owner decided that the fix is a separate small PR, not R2 (Q10).
`metric_definitions` has no text check of its own (v10): the service and the R2 request guard check the new labels,
no constraint does. **Closed in the services and the frontend by PR #229 (Q10 part A, J3b.9); the database twins
follow in v39 (part B).**

#### J3b.5 Lock order, idempotency, outcome

A write follows M3-0's machinery:
1. the per-user advisory lock;
2. the request record lookup:
   - a replay re-checks the right and answers the current state, before any precondition;
   - the same key with another request is `request_key_reused`;
3. the acting-user setting;
4. the unlocked visibility read, then the definition `FOR UPDATE`;
5. **the rights `FOR SHARE`** (J3b.3), before any answer that carries data;
6. the 409 checks of J3b.2;
7. for the text rule: `source_metric_text_ok` again inside the write;
8. the UPDATE, and the AFTER trigger's change row;
9. the request row;
10. a bounded COMMIT, whose lost answer is verified by the request record on another connection.

Step 5 before step 6 deliberately departs from M3-0, where the rights follow the 409s
(`canonicalVariableAdminService.js:569-579`): `variable_changed` carries data. The same ordering in M3-0's
version route is recorded as a follow-up; R2 does not change M3-0.

The COMMIT bound and the verify window are M3-0's. After an unknown COMMIT, the connection is closed, never returned to
the pool, and its locks end when the server ends the transaction.

**Concurrent writes.**
- Two writes on one variable serialize on the definition lock.
- A rename and an M3-0 new version both lock the definition first, and neither changes what the other checks.
- An archive and a mapping activation serialize through v34 (J3b.1). R2 adds the two interleaving tests.
- An archive and a value entry serialize on the definition row (J3b.1). R2 tests both orders: an entry after the archive
  is refused, and an archive after the entry leaves the entry stored.

#### J3b.6 Tests and mutations

One suite, `backend/tests/canonical-variables-r2.test.mjs`, runs on disposable databases with the T1 runner. It
covers the following.

**Audience and the identical 404:**
- the platform admin on a system variable;
- the club admin on a club variable;
- the coach in a team workspace on a club variable;
- a coach on a system variable (write), another club, a team without a club, an archived team or club, a revoked
  role, a private-coach or athlete workspace: a byte-identical 404;
- a coach on the admin-only routes and on the M2 routes: 404.

**The order of the answers** (J3b.2):
- no right plus a bad body is 404;
- a coach with a non-JSON body is 415;
- a non-object JSON body is 400;
- a bad UUID plus an object body is 404;
- a coach's right revoked mid-request (the rights-hold seam) is 404, never a 409 with data.

**Reads:**
- the coach's reduced view (Q7): a field allowlist on both reads, the system reference, every write answer, a
  replay, `commitConfirmation` and `409 variable_changed`;
- `actions` and `editable` for each caller and state;
- a truncated or multi-line stored value can still be renamed through `labelsToken`.

**Each operation:**
- success, with the change row's old and new values;
- every 409 in its order;
- Q4 (a coach on a pinned variable versus an admin);
- Q8:
  - a coach restoring an admin's archive;
  - a legacy archive with no change row (raw, trigger off): coach 409, admin 200;
  - archive by a coach, restore by an admin, archive by an admin, then a coach's restore: 409;
  - the interleaving of the ordering rule: an admin's transaction begins first and waits; a coach archives and
    someone restores; then the admin archives. The coach's restore answers `409 restore_by_admin`, because the
    admin's archive has the larger `seq`;
- a restore of a pinned archived row;
- archive against activation in both orders (archive first: the activation refuses with `23514`; activation
  first: `409 variable_pinned`);
- archive against a value entry, in both orders.

**Basis:**
- a coach only (`team_coach`, `basis_team_id` set);
- a club admin who is also the coach (`club_admin`, `basis_team_id` null);
- a platform admin who is also the coach;
- a promotion mid-request: `409 try_again`.

**Idempotency and outcome, through the real routes:**
- a replay, also for a coach;
- a replay after the role is revoked: 404;
- a key reused across operations;
- concurrent identical requests;
- a lost COMMIT verified (the commit-fault seam);
- `503 outcome_unknown` with exactly `{error, message, requestKey}`;
- `readError` after a COMMIT;
- a deferred refusal at COMMIT;
- `try_again` on a held lock.

**Database guards:**
- no actor gives `42501`; a wrong basis; `team_coach` on system;
- a change without its request row gives `23514` at COMMIT, even with an earlier request for the same definition;
- a request without a change;
- a change row inserted outside the trigger (a direct INSERT; the mutation `> 1 → > 0` is killed);
- the request guard's identity checks (another owner, another definition, another user);
- the Q4 and Q8 database checks for the `team_coach` basis;
- a savepoint;
- a key change on a system or club row (OLD or NEW); v34's owner messages unchanged;
- append-only;
- the text rule (`source_metric_text_ok` on the new labels).

**Rollback.** The rehearsal, and a rollback refused once a row exists.

**Unchanged contracts:**
- the older API's C98 answers;
- the M3-0 create and version, and the constraint-name snapshot;
- the dashboards' "bound series keeps reading" after an archive;
- the rewritten fixtures of J3b.4.5.

**Mutations.** Every guard of J3b.3 and J3b.4 has a mutation that the tests kill.

**Reviewers.**
- For R2: `db-reviewer`, `security-reviewer` and `code-reviewer`, then the *Rukovodilac* and the *Nezavisni revizor*.
- For phase 2c (the Variables-tab part), its own PR: `code-reviewer`, `mobile-qa` and `ux-design-reviewer`. Its
  acceptance includes J4's escaped-text rendering.

#### J3b.7 Not in R2

- Changing the key, the owner, the levels or the semantics. A new version stays the M3-0 route, for admins only.
- Moving the rights check before the 409s in M3-0's version route (J3b.5): a follow-up of its own.
- A route that reads the change history (Q9).
- Domains, categories and structure links.
- The older API, which C98 keeps refused.
- Deleting a variable.
- The phase 2c frontend.
- Any production write. Merge, deploy and the migration need the owner's order that names v38.

#### J3b.8 As built (PR #227, from `e8e2b0a`; merged as `e556d08`)

**Files.**
- Migration `migrations_v2/202610271000_training_load_v38_metric_variable_changes.sql`. It sorts after
  `202610191300_media_upload_lifecycle.sql`.
- The rollback, read-only preflight and post-check: `docs/runbooks/metric-variable-changes-v38-{rollback,preflight,postcheck}.sql`.
  The suite runs the preflight on v37 and the post-check on v38; the post-check carries the migration's checksum.
- `backend/src/canonicalVariableAdminService.js`:
  - `resolveVariableEditor()`;
  - the three writes through one `runChange()`;
  - the views with `actions` and `labelsToken`.
- `backend/src/sourceMetricMappingService.js`:
  - the `team_coach` branch of `rightsStillHold()`;
  - `resolveMappingAdmin(req, known)`, which takes an already resolved workspace.
- `backend/src/routes/sourceMetrics.js`:
  - the two variable reads and the three POST routes use the editor context;
  - every other route keeps the admin context.
- Tests: `backend/tests/canonical-variables-r2.test.mjs` (disposable databases, T1 runner).

**Where the build refines the text above.**
- **Q8, the deciding row.** It is the definition's most recent change before the restore (the largest `seq`), and it
  must be an archive whose request had the `team_coach` basis. That is C99's rule that "a legacy archive without a
  change row counts as an admin's". Take a coach's archive and restore followed by a legacy archive (or one written
  with the trigger off): the archive in force has no change row, so a coach is refused. The literal "most recent
  `archive` row" would have found the coach's older archive. The service (`coachArchived()`) and the request guard
  apply the same rule, and a test covers that sequence.
- **J3b.3, the coach's locks.** These are three statements: the team, then the club, then the coach role with the
  user, each `FOR SHARE` (v26's order). Both the service and `metric_variable_change_basis()` take them so. The
  two probes for a stronger role come first, as the text says.
- **The reduced view (Q7)** carries `editable` (J3b.2) besides Q7's list, so its fields are: `id`, `key`,
  `label`, `shortLabel`, `description`, `ownerScope`, `state`, `editable`, `actions`, `labelsToken`, `truncated`, and
  since PR-1 `icon` (J3; a cosmetic key, never an `icon_url` value).
  - A team workspace reads it whoever the caller is, the basis deciding only `actions`.
  - `GET /variables/:id` there returns no versions (`nextCursor: null`) and takes no query parameter: a `cursor`
    is `400 invalid_query`.
  - `newVersion` is named only outside a team workspace.
- **The order of the answers.** It starts at the router. A body that is not JSON at all is refused by the
  application's JSON parser before any route; that is the same for every route and unchanged by R2.
  - A coach of another club has the route in its workspace. So a non-object body is `400` (step 3), and the
    variable is the identical `404` after it (step 6).
  - A platform admin whose stored workspace is a team it does not coach falls back to another workspace through
    the workspace resolver. Such a team workspace is never offered, which is what Q6 needs.
- **The text rule.** A value the rename leaves as it was is exempt, in the service and in the request guard alike
  (a legacy label longer than 80 characters stays while the description changes). Since Q10 (J3b.9) a field sent with
  its stored value is exempt too. The reason of an archive or a
  restore is checked by `source_metric_text_ok()` inside the write and by the table's own check.
- **`409 variable_pinned`** keeps its code everywhere, with a message for the case: a coach's rename, or an archive
  or restore.
- **J3b.4.5, the fixtures.** Only the two `state = 'archived'` fixtures of `metric-variables-m3-0.test.mjs` were
  rewritten, through a helper that turns the change trigger off in their own transaction. The M3-0 suite's test 3
  now expects that a team's coach (and a platform admin as that team's coach) reads the variables; the key set of
  test 6 gains `actions` and `labelsToken`.
  - `source-metric-mapping-m1.test.mjs:960` and `:1341` are not affected: that suite's databases stop at v34.
  - No other test or production code changes a canonical definition's names, state or key (searched).
- **The dashboards.** R2 changes no dashboard code, and `trainingLoadDashboardQuery.js` never reads a definition's
  state at query time (its header, lines 34–36). Test 16 binds a series, enters a value, archives through R2 and
  reads the same value again.
- **An archive against a value entry.** Test 9 pauses a real `/events` entry after it locked the definition (another
  session holds `metric_events`, which the entry writes next). The archive waits for the entry's COMMIT, and the
  value stays. The entry locks the definition twice: `FOR SHARE` around its state check, then `FOR KEY SHARE`.
  Either lock alone makes the archive wait in that test, so removing only the first one is not distinguishable
  there. That would need a pause between the two statements, which no seam provides.
- **Q3 in the database.** The CHECK `metric_variable_requests_archive_reason` requires an archive's reason, besides
  the service.
- **A stronger role granted after the rights check.** The service's probes lock only the rows they find. A grant
  committed between the probes and the request row therefore makes the request guard derive the stronger basis,
  and refuse (`42501`, "the basis is not the acting user's own"). The R2 writes answer exactly that refusal
  `409 try_again`, as J3b.2 says (`classifyChangeError()`). M3-0's create and version keep v35's documented
  sanitized `500` for the same window.
- **A platform admin in a team workspace** (Q6). A platform admin who coaches team T writes club X's variables
  through T's team workspace with the basis `platform_admin`. A platform admin is offered a club workspace only with
  a `club_admin` role there, so "the admin could act from the club workspace" (J3b.3) is not literally true for
  them. The effect is the same: the database derives `platform_admin` for any active club, a right they already
  hold.
- **The admin-only operations** (create, a new version, the key suggestion) refuse a team workspace's context in the
  service too (`adminOnly()`), besides their routes' admin context.
- **`seq` is `generated always as identity (cache 1)`.** The cache of 1 (the default, written out) keeps "a later
  change has a larger `seq`" true across sessions.
- **J3b.4.5's advice for a future migration is corrected.** A migration that changes a canonical definition's names
  or state must disable `metric_definitions_v38_record_change` inside itself and enable it again. Setting the
  acting user is not enough: the change row it would write has no request row, and the COMMIT refuses it.
- **Known limits.**
  - Both tables keep their free text for good (old and new names, a request's reason): nothing deletes or rewrites
    a row.
  - Coaches have no write quota (Q11).
  - Like v36, the tables have no row-level security. That is sound while the `training_load` schema is not
    exposed through Supabase's Data API, which this pull request does not verify. At the merge the owner found the
    Data API switched off ("No schemas can be queried"; see `CURRENT_STATE.md`).
- **The rollback** also locks `metric_definitions`, whose two v38 triggers it drops.
- **A dump and restore reads v38 back the same** (what `backend/scripts/gpexe-backup-verify.mjs` compares). The
  change trigger's `WHEN` compares the four columns one by one, not as a row, and `owner_scope::text`, not the varchar
  column. PostgreSQL stores a row comparison as nested `OR`s and an `IN` list against varchar with casts, and a
  restore rewrites both, so the restored trigger's text would differ. Test 15 dumps and restores the behaviour
  database and compares every trigger, constraint and function v38 adds or gates.

**Mutations.** The record is in PR #227's description, with the reviewers' own sets. Every guard of J3b.3 and J3b.4
has a mutation that a test kills, except redundant checks: a check whose removal another guard of the same chain still
catches. These are the R2 guard's checks of the change row's owner, transaction, xmin and author and of the
definition's xmin, and the value entry's first lock (above).

#### J3b.9 Q10 part A as built (PR #229, from `1900ed6`; no migration; merged and deployed as `a1bb932`)

The *Rukovodilac*'s decisions of 2026-10-27, following the executor's proposal: the unit token is in Q10; an emoji
with the variation selector U+FE0F is refused (without it, it passes); the database twins go into v39 as a separate
part with its own preflight block and rollback part (no v40); a rename checks only the values that change. The
*Rukovodilac*'s later decision of 2026-10-27, after the security review of the v39 contract (J5, R5), replaces "no
v40": part B is its own migration, v40, in the same pull request as v39, with its own rollback, preflight and
post-check.

- **One module.** `backend/src/metricTextRules.js` holds the lists and the two checks, without a database:
  - `TEXT_FORBIDDEN` and `boundedText()` (labels, short labels, descriptions, reasons, M2's conversion note, the key
    suggestion's label);
  - `UNIT_FORBIDDEN` and `unitTokenOk()` (M3-0's unit and condition unit, M2b's source units).

  `sourceMetricMappingService.js` and `canonicalVariableAdminService.js` import them; the latter still exports
  `unitTokenOk` for M2b.
- **The characters.** The lists are explicit, since PostgreSQL's regular expressions have no Unicode properties, so
  v39's SQL can carry the same list. Both lists add, beyond C53:
  - U+034F;
  - U+115F-1160, U+3164 and U+FFA0 (the Hangul fillers);
  - U+17B4-17B5;
  - U+180B-180D and U+180F (with C53's U+180E, U+180B-180F);
  - U+2065 (with C53's ranges, U+2060-206F);
  - U+2800 (the blank braille pattern);
  - U+FE00-FE0F (the variation selectors);
  - U+FFF0-FFFB;
  - U+1BCA0-1BCA3 and U+1D173-1D17A;
  - U+E0000-E0FFF (the tags and the variation selectors supplement).

  That is every default-ignorable code point, plus U+2800 and U+FFF9-FFFB. The text list grows from 96 to 4,245 code
  points, the unit list from 116 to 4,264 (U+2065 was in it already). The regular expressions carry the `u` flag.
- **Blanks.** A text may not start or end with a blank: U+0020 (C41's rule) or another space separator (U+00A0,
  U+1680, U+2000-200A, U+202F, U+205F, U+3000). So a text made only of blanks is refused too, and no label can look
  like another by a hidden blank at its edge (the security review of PR #229). A blank between visible characters
  stays allowed. A unit token refuses every blank already. v39's SQL twin must take the same edge rule, since
  `btrim()` trims only U+0020.
- **The frontend.** `frontend/metric-variables-data.js` carries copies of both lists. It needs no blank rule: its
  `oneLine()` removes every blank first, and an empty label is "Required.". The unit test compares the copies with
  the server's lists over every code point U+0000-U+10FFFF.
- **A rename checks the values that change.** The rename body now checks only the type of a field. The text rule runs
  inside the write, after the 409s, on each value that differs from the stored one, and the database checks it once
  more. A field left out, or sent with its stored value, is exempt, as in v38's request guard.
  - **The order of the answers moves for a bad text** (J3b.2, step 8): everything inside the write answers first.
    That is a replay or `409 request_key_reused`, the identical 404, `409 try_again`, and the rename's 409s
    (`variable_not_active`, `variable_changed`, `rename_unchanged`, `variable_pinned`). Only then comes the
    `400 invalid_body`. The codes and messages are unchanged.
  - The archive's and the restore's reasons are new values, so they are still checked in the body (step 5).
- **What a stored value keeps.** No stored label, reason or unit is rewritten. A legacy value with a character Q10 adds
  stays readable and can be kept by a rename. v39's preflight must count the rows that the database twins would
  refuse (expected 0).
- **Known limits.**
  - Create, archive and restore still check their texts in the body, before the request key's replay. So a request
    that succeeded before the deploy with a character Q10 refuses answers 400 when it is repeated afterwards with the
    same key. It is refused, never written twice, and only for the deploy window.
  - The older catalog API (`trainingLoadMetricsCatalog.js`) only trims the labels of team- and user-owned
    definitions. Club and system variables never pass through it (C98). A separate task records it.
  - Phase 2c's rename form must check only the fields that change. The frontend's `TEXT_FORBIDDEN` would otherwise
    block a stored legacy value that the server exempts.
- **Tests and mutations.**
  - `backend/tests/metric-text-rules-q10.test.mjs` (unit, no database):
    - every added code point is refused in a text and in a unit;
    - the lists equal C53's plus Q10's groups, code point by code point;
    - the frontend's copies are identical to the server's lists;
    - the blank rule;
    - ordinary names in several scripts, emoji without U+FE0F and a length counted in code points pass.
  - `canonical-variables-r2.test.mjs` test 17 checks, through the real routes, a sample of every group and a
    blanks-only text. It covers create (each text field and the unit), the key suggestion, a rename that changes a
    value (both a coach and a club admin; no change or request row written), an archive's and a restore's reason, the
    outsider's 404, and the legacy label kept by a rename.
  - The M2 suite's conversion note takes the same sample of every group. The M2b suite's unit list and the
    frontend's form test gain samples.
  - Test 17 also refuses a label that starts or ends with a non-ASCII blank, on create and on a rename.
  - Test 17 also pins the order: a reused key, a stale token and an outsider each answer before the 400.
  - 57 mutations, all killed:
    - each group removed from each of the four lists;
    - the edge-blank rule removed, narrowed to a leading blank, or without one of its blanks;
    - the rename checking every sent value, checking none, checking in the body again;
    - the write without the JavaScript text rule.

#### J3b.10 Phase 2c: R2 in the Variables view (as built; frontend only, from `a1bb932`; merged and deployed as `fdc2c2e`)

The Variables view of section H over the R2 routes of J3b.2 (`frontend/metric-variables-{data,view,actions}.js`,
`frontend/styles.css`). No backend, migration or API contract changed.

**Who is offered it.** `variablesContext()` reads the active workspace the client already holds (`/me`):
- the platform workspace and a club workspace give the administrator's view;
- a team workspace of a club (`activeWorkspace.type = "team"` with a `clubId`) gives the coach's view;
- a team without a club gets nothing.

A team workspace is offered the Variables view only, never Source fields or Mappings (C99). The frontend has
neither view yet. The server decides again on every request (J3b.3).

**The coach's view (Q7).**
- The list holds the club's variables (*This club* / *System (reference)*). It has no *New variable*.
- Its texts say that the club's variables are shared by all its teams and that a coach's change applies to every
  team of the club. The system variables read as shared by all clubs and changed only by a platform administrator.
- One variable shows its names, description and state. The key, owner and id are under Technical details.
- No facts and no versions are shown.

**Buttons from the server.** Rename, New version, Archive and Restore are offered only when the variable's
`actions` name them. A click on an action not in `actions` opens nothing. Where an action is missing, a note
says why:
- a system variable is read only;
- an active mapping uses the variable: an administrator reads that it cannot get a new version or be archived
  now; a coach reads that a data source is mapped to it, so it cannot be archived now and only an administrator
  of the club can rename it;
- an administrator archived it, so only an administrator can restore it (Q8).

On a desktop the actions sit at the right of the name. Up to 760 px they fill two columns, and an odd last button
takes the whole row.

**Rename.**
- The body is `{ requestKey, labelsToken, ...changed }`.
- A name goes into the body only when its one-line form differs from the saved name. An emptied short name or
  description is `null`.
- Nothing changed is said before sending; no request goes out.
- A saved name the server would refuse today (Q10) stays out of the body while it is untouched.

**Locked names** (the *Rukovodilac*'s remark 2 on the 2c plan, 2026-10-27).
- A name the form cannot show exactly as saved is read only, with a *Replace* button and a reason. The reasons,
  in this order:
  - the read may have cut it: `truncated` is one flag for the whole variable, so while it is set every name at
    its limit counts as cut, and the text says it *may* be longer, with a "…";
  - it holds a line break;
  - it holds spacing a field would tidy: a double space, a space at an end, a non-breaking space.
- The saved text is shown with its lines and spacing. *Replace* is described by the reason, not by the whole
  text.
- A read-only name is never sent until the coach replaces it, even after an input event for a field that is not
  on the screen.
- *Replace* starts the field from the text shown, as one line. A note above the hint says what saving loses for
  that reason. For a name that may be cut it says "any hidden part too", and that its lines are joined when it
  has any. A replaced name left as shown is still not sent.
- The description field takes the whole row of the form.

**`409 variable_changed`** (remark 3). The answer carries `current`: the reduced view with the new token. The
form stays open on it:
- a name the coach changed keeps the coach's text. When someone else changed the same name, the field says what
  is saved now, or that it is the same as the coach's text;
- every other name shows the saved value, read only again when needed;
- the new token and a new request key are used, and the coach saves again;
- the focus goes to the explanation (not to a field, so a phone's keyboard does not open);
- Cancel then reads the variable again. An unconfirmed later save is said first: *Close without checking*
  still says the result was not checked.

The form closes only when `current` is missing or no longer offers `rename` (for example, a variable now pinned
for a coach).

**Archive and restore.**
- An archive needs a reason (Q3); a restore's reason is optional.
- The archive form says what archiving does for every team of the club (for a system variable, every club),
  from J3b.1's "What archiving does": no new values can be entered and it cannot be added to a dashboard until
  it is restored. Values already recorded, its history and the dashboards that already show it stay. An
  administrator also reads that it gets no new version and no new mapping. The restore form says the reverse.
- The archive form says who can restore it later (Q8). That depends on the basis the server will write (J3b.3:
  the strongest role the user holds), which the client reads from the workspaces `/me` lists:
  - a platform workspace, or this club's workspace: "Only an administrator can restore it later; a coach
    cannot.";
  - neither: "A coach of this club's teams or an administrator can restore it later.";
  - `/me` without that list: both cases are stated.

**Refusals.**
- `variable_not_active`, `variable_active`, `variable_pinned` and `restore_by_admin` close the form with the
  sentence of its mode and read the variable again. A `variable_pinned` says that a data source is now mapped to
  the variable.
- `rename_unchanged`, `invalid_body` and `try_again` keep the form.
- A lost answer is *Result not confirmed* · *Check result*, which sends the same raw body. The R2 refusals
  settle the check (J3b.2, step 6). *Close without checking* reads the variable again.

Every text from the server is escaped, the locked names and the "saved now" notes included. On phones the
action buttons sit in a grid of columns at least 140 px wide, and the form's buttons are full width (at most
760 px).

**Evidence (before review):**
- `frontend/tests/metric-variables-r2.actions.test.mjs` (jsdom, a fake fetch) and the updated
  `metric-variables.actions.test.mjs`;
- 35 frontend mutations, all killed;
- an integration run with the branch's real server in process and the real frontend in Chromium. It ran on a
  disposable database migrated through v38. The users were a club admin, a coach of one of the club's teams, the
  club's admin who also coaches that team (in the team's workspace), and a coach of another club. It covered:
  - rename, archive and restore, and Q8;
  - the dual-role user's archive: written with the basis `club_admin`, so the plain coach gets no Restore;
  - a stale token;
  - a cut and a multi-line description;
  - a Q10 legacy name;
  - a lost answer with *Check result*;
  - isolation from the other club;
  - layout at 1280 / 390 / 375 / 360 px: no overflow, 44 px targets, 16 px fields, the actions' placement and the
    full-row description;
  - the admin's three actions at 480 / 600 / 760 px.

The record is in the pull request. Not checked on a physical device.

#### J3b.11 Changing a variable's icon — I1, "PR-1b" (discovery and decisions, 2026-10-30; merged and deployed as PR #282, v45 directly confirmed)

The *Rukovodilac*'s order of 2026-10-30, after the owner's words in its chat („ja sada nemam mogucnost da menjam
ikonicu u varijabli kada kreiram i sl”); the option I1 of `docs/ai/data-configuration-visual-proposal.md` section 3.4
(V3), accepted with V1–V5. Verified against `5a4c480`.

**What exists:**
- A variable's icon is `training_load.metric_definitions.icon_url` (v10). M3-0's create stores `icon:<key>` for an
  `iconKey` of the library (`backend/src/iconKeys.js`); a read returns `icon` only for a library key (`iconOut`), any
  other stored value as `null`. No route changes it after the create, and the older catalog refuses a canonical
  variable (C98).
- v38's change record `training_load.metric_variable_changes`: `kind` `rename` / `archive` / `restore`, the old and
  new label, short label, description and state, the user and the transaction; append-only, one per definition and
  transaction, linked at COMMIT to its request row. The AFTER UPDATE trigger `metric_definitions_v38_record_change` (of
  `label, short_label, description, state`, when one of them changed) writes it through
  `metric_definitions_record_change()`.
- The request row (`metric_variable_requests`, v36 and v38): `metric_variable_requests_change_guard()` checks the
  actor, the basis `metric_variable_change_basis()` derives (platform admin, the club's admin, a team coach for a club
  variable), the one change of the transaction, the definition's values against the change's new values, the
  operation against the kind, the texts and the coach's rules.
- **The gap:** an update of `icon_url` alone fires no v38 trigger, so it would be an unaudited write (C76). v34's
  decision 9 guards `current_version_id`, `state` and the owner columns only.

**v45** (file `migrations_v2/202610301200_training_load_v45_metric_variable_icon.sql`, named by the day it was written;
proposed as v44, relabelled v45 by the *Rukovodilac*'s decision of 2026-10-30 because PR #275 had meanwhile taken v44 for
the roster's `202610301000_training_load_v44_activity_roster_self_report.sql`; the timestamp is unchanged, and it sorts
after that roster migration, which touches no metric object). It adds no table and changes no row:
1. `metric_variable_changes` gets `old_icon_url` and `new_icon_url` (nullable; the rows before v45 keep `null`) and the
   kind `icon`. The kind's shape: `icon` keeps the state `active` and the three texts and changes the icon, and its new
   value is `null` or `icon:` and a key's shape; `rename`, `archive` and `restore` keep the icon. So one update cannot
   rename and change the icon at once.
2. The trigger's column list and its WHEN gain `icon_url`. `metric_definitions_record_change()` (replaced) writes the
   two icon columns and takes the kind `icon` when only the icon changed.
3. `metric_variable_requests` gets the operation `variable_icon` in its operation, change and coach-shape checks,
   and in the change guard's WHEN. (The reason check needs no change: it already refuses a reason on any operation
   but a rename, an archive or a restore, so an icon request carries none.) `metric_variable_requests_change_guard()` (replaced) pairs it with the kind
   `icon` and compares the definition's `icon_url` with the change's new value, like the texts.
4. The rollback refuses once any `icon` change or `variable_icon` request exists, under a later migration, and while
   the migrator holds its lock. It restores v38's two functions byte for byte, the trigger and the constraints, and
   drops the two columns. There are a read-only preflight and post-check, and a runbook.

**Route** `POST /api/training-load/sources/metrics/variables/:id/icon` `{ requestKey, expectedIconKey, iconKey }`:
- `iconKey` is a library key, or `null` to remove the icon; `expectedIconKey` is the key, or `null`, the caller saw.
- It runs through R2's `runChange`: the same resolver, owner and workspace, the identical `404`, the request row and
  its replay, and the bounded COMMIT, with the right checked again after it.
- Refusals:
  - `variable_not_active`;
  - `variable_changed` (another icon is stored), with the current variable;
  - `icon_unchanged`;
  - `400` for a key outside the library.
- The answer is the variable, as a rename answers it.
- The read's `actions` gains `icon`.

**Frontend:** the variable's detail gets **Change icon**. It opens PR-1's shared picker (`frontend/icon-picker.js`; the same dialog: 44 px targets,
Escape, the page inert behind it) with a **No icon** choice. After a success, the list, the detail and the chips show
the new icon. The new-version form does not change.

**Tests and reviews:**
- A disposable suite: the migration and the rollback rehearsal, the route, information hiding, replay, a lost COMMIT
  and the database's guards by direct SQL.
- A frontend test, and mutations of the key guards.
- `db-reviewer`, `security-reviewer`, `code-reviewer` and `mobile-qa`, then the *Rukovodilac* and the *Nezavisni
  revizor* (trigger 1).
- The merge needs the owner's order naming the pull request, the migration file and its sha256.

**Decisions of the *Rukovodilac*** (2026-10-30, within the plan and the accepted proposal V3 / I1):
- **Q1, who: the three bases of an R2 rename** — an active platform admin, the active admin of the variable's club,
  and for a club variable a coach of one of the club's active teams (J3b.3); one resolver, one database guard. The
  earlier order's "platform / club admin" was a summary, not a decision against the coach ("the same rights (R2)" of
  the accepted proposal). Everyone else gets the identical `404`; `actions` carries `icon` exactly when the caller may.
- **Q2, a pinned variable: a pin does not block the icon.** While the variable is `active`, its icon may change for
  every basis, a coach's included, even when an active mapping version pins its current version. Why: a pin protects
  what a mapping relies on — the variable's meaning, its current version and its owner (decision 9, v34, untouched) —
  and a coach's rename is refused because a name is part of what people read the mapped data as (J3b.2, Q4); an icon
  is display only, changes neither the meaning, the version nor any recorded value, and is never read by a mapping, an
  import or a dashboard query. The only state rule is `active`.
- **Q3, the file name:** `migrations_v2/202610301200_training_load_v45_metric_variable_icon.sql`, named by the day
  it was written. (Accepted first as `…_v44_…`; after PR #275 took v44 the *Rukovodilac* decided on 2026-10-30 to keep
  the timestamp and relabel it v45, so every migration label stays unique.)
- Also asked for: a direct-SQL test that an `UPDATE` of `icon_url` without the acting user or without its request
  row is refused; mutations of the `expectedIconKey` precondition, a key outside the library, `actions` per basis, the
  `icon` kind's shape guard and the rollback's refusals; the v39, R2, M3-0 and 12b suites green; the 7a architecture
  test if a new caller of the write kit is added (none is: the route goes through R2's `runChange`).

**As built** (branch `feature/variable-icon-1b-v45`, base `0592550` - built first on `01cd32d` and carried over by a
cherry-pick, no merge). **Merged** as `46e0303` from exactly `8f8fac6` on the owner's order of 2026-10-30, deployed with
`d9383adb`, and **v45 directly confirmed** on the production database by the owner's read-only post-check; `CURRENT_STATE.md`
holds the record. The one surviving mutation, G8 (the guard's "the other kinds keep the icon"), is equivalent: the
change record's shape check refuses first; the *Nezavisni revizor*'s own mutation confirmed it.
- **v45** `migrations_v2/202610301200_training_load_v45_metric_variable_icon.sql`, as items 1–4 above:
  - It locks the three tables in the order a write takes them, the request record first (a write and a replay read it
    first): `metric_variable_requests` (ACCESS EXCLUSIVE), `metric_definitions` (SHARE ROW EXCLUSIVE, so its plain reads
    go on), `metric_variable_changes` (ACCESS EXCLUSIVE). A plain read that joins the change record first can still meet
    v45 in the other order for a moment; PostgreSQL then ends one of them (40P01), and if it is v45 nothing of it is
    written (db-reviewer, MEDIUM, fixed).
  - The two v38 triggers are redefined in place (`CREATE OR REPLACE TRIGGER`, the names kept). v38's two functions are
    replaced, with comments.
  - The kind's shape: `icon` keeps the state `active` and the three texts and changes the icon, to `null` or
    `^icon:[a-z0-9]+(-[a-z0-9]+)*$` and at most 69 characters (the library's membership is the service's check; a test
    keeps every library key inside both). A replaced value stays in the change row for good, a legacy URL included.
    `rename`, `archive` and `restore` keep the icon (so one `UPDATE` cannot rename, or
    archive, and change the icon at once: `23514` on `metric_variable_changes_kind_shape`).
  - The request guard pairs `variable_icon` with `icon`, refuses any other kind that changes the icon, and compares
    the definition's `icon_url` with the change's new value, like the texts.
  - A team-owned definition's icon still changes freely (the trigger's WHEN is v38's owner condition).
- **The rollback** `docs/runbooks/metric-variable-icon-v45-rollback.sql`:
  - It refuses while the migrator runs, without v45, under a later migration, once any `icon` change or
    `variable_icon` request exists, with a v45 column missing, or with a v45 trigger disabled.
  - It restores v38's functions byte for byte (comments cleared), v38's triggers and five checks, and drops the two
    columns.
  - Rehearsed: the identical catalog before v45 (comments included), then v45 again identically.
- **Scripts:** the read-only preflight (8 blocks; v38's function bodies by `md5(prosrc)`) and post-check (6 blocks),
  and the runbook `docs/runbooks/metric-variable-icon-v45.md`.
- **The route** `POST /api/training-load/sources/metrics/variables/:variableId/icon`
  `{ requestKey, expectedIconKey, iconKey }` (`changeVariableIcon`, `backend/src/canonicalVariableAdminService.js`):
  - Both keys are a library key or `null` (`400 invalid_body` otherwise, after the right, as R2's bodies).
  - Refusals, in order: `409 variable_not_active`, `409 variable_changed` (another icon is stored; with the current
    variable), `409 icon_unchanged`.
  - It stores `icon:<key>` or `null`; a stored value that is not a library key reads as `null` and may be replaced.
  - It goes through `runChange`: the request row and its replay, `request_key_reused`, the bounded COMMIT, the right
    checked again after it.
  - `actions` gains `icon` for every caller who may rename an active variable, and for a coach of a pinned one.
- **Frontend:** **Change icon** in the variable's detail, for the callers `actions` names.
  - It opens the icon form and the shared picker at once; the form shows the choice, the saved icon, and **Remove
    icon**.
  - It is a fourth R2 change form (`CHANGE_MODES`): Save icon, the same request key on a Check result after a lost
    answer, and the leave guard ("Discard the icon you have not saved?").
  - After a save, the variable is read again; the list, the start screen's card and the Categories tray read theirs
    when shown.
  - The create form's hint no longer says that an icon cannot be changed later.
- **Tests:**
  - `backend/tests/metric-variable-icon-1b.test.mjs`: the migration, its scripts and rollback rehearsal, rights and
    the identical `404`, the order of the answers, behaviour, the pinned variable, idempotency and outcome, the
    database guards by direct SQL, no SQL or stored value in an answer or log, and a dump and restore.
  - `frontend/tests/metric-variables-icon.actions.test.mjs`.
  - Two existing suites changed because the contract changed: R2's `actions` expectations gain `icon`, and
    M3-0's test 18 now plants a stored `icon_url` with the triggers off, since v45 refuses a raw icon write without
    its actor and request row.

### J4. M2b — the source-field evidence confirmation and its database guards v37 (as built)

Service `backend/src/sourceFieldVerificationService.js` (M2's machinery, `adminWriteKit`; the revision
shape `revisionOut` shared with `GET /fields`), routes in `backend/src/routes/sourceMetrics.js`, migration
`migrations_v2/202610151000_training_load_v37_source_metric_revision_guards.sql`, rollback
`docs/runbooks/source-metric-revision-guards-v37-rollback.sql`, read-only production preflight and
post-check `docs/runbooks/source-metric-revision-guards-v37-preflight.sql` / `…-postcheck.sql`, tests
`backend/tests/source-field-verification-m2b.test.mjs`. Access, `401`, the identical `404
{"error":"notFound"}`, `Cache-Control: no-store` and `Retry-After: 5` on `try_again` are J1's; `415
jsonRequired` only for a caller who may verify.

| # | Route | Who | Input | Success | Refusals |
|---|---|---|---|---|---|
| F1 | `GET /fields/:fieldId` | as `GET /fields` (C94) | — | `200 {field:{id, sourceSystem, apiFamily, key, label, state, extractorAvailable, revisions:[revision]}, verifications:[{revisionId, act, at, evidenceRef}]}` (`act` `unit` or `meaning`; never who) | `404`, `400 invalid_query`, `409 result_too_large` |
| F2 | `POST /fields/:fieldId/revisions/:revisionId/unit-verification` | an active platform admin in the platform workspace (C94) | `requestKey`*, `sourceUnit`* (a unit token), `sourceBoundUnit` (exactly for a zone or an event threshold), `evidenceRef`* | `201 {revision, replayed:false}`; replay or verified COMMIT `200` | `400 invalid_body`, `invalid_unit`, `invalid_evidence_ref`, `bound_unit_required`, `bound_unit_not_allowed`; `404`; `409 unit_already_verified` (+`current`), `revision_retired`, `request_key_reused`, `try_again`; `503 outcome_unknown`; `500 internal_error` |
| F3 | `POST /fields/:fieldId/revisions/:revisionId/meaning-verification` | the same | `requestKey`*, `boundOperator` (exactly for an event threshold, one-sided: `>=`, `>`, `<=`, `<`), `evidenceRef`* | as F2 | `400 invalid_body`, `invalid_evidence_ref`, `invalid_operator` (also `between` on an event threshold), `operator_required`, `operator_not_allowed`; `404`; `409 verification_model_unresolved` (until v42: every zone revision, C89; since v42 a zone's meaning act takes `between` or `>=`, otherwise `400 operator_required` or `invalid_operator` with the zone's text, after the state and before the reference, J7), `meaning_already_verified` (+`current`), `revision_retired`, `request_key_reused`, `try_again`; `503 outcome_unknown`; `500 internal_error` |

- **A revision:** `{id, fieldId (in F2 / F3), revisionNumber, state, valueShape, parameterKind, supportsSession,
  supportsDrill, expectedSourceUnit, sourceUnit, expectedSourceBoundUnit, sourceBoundUnit, boundOperator,
  evidenceStatus, evidenceRef, unitEvidenceRef, meaningEvidenceRef, unitVerifiedAt, meaningVerifiedAt}` -
  never a verifier's id.
- **An act:** one `UPDATE` of the revision (its proof columns once, from NULL; `evidence_status` derived,
  C92) and one T8 row (`source_metric_unit_verified` / `source_metric_meaning_verified`, targets T2a and
  T2b, the act's reference, basis `platform_admin`, the request key and hash) in one transaction; the T8 row
  is the request record (one key space with M2's mapping writes, so a key of another operation is
  `request_key_reused`). The request hash covers the contract version (`source-fields/v1`), the action,
  both path ids and the normalized body. A wrong act is never overwritten: its correction is a new revision
  (C91).
- **Lock order:** the per-user advisory lock (the M2 key) → the request record → the T2b row `FOR UPDATE`
  (T2a read plainly: a revision that is not retired implies an active field) → the role and user rows
  `FOR SHARE` (the right again) → the T2b update (v34's and v37's guards) → the T8 row (v34's, v35's and
  v37's guards) → the bounded COMMIT (v37's deferred link). No T3, T4, canonical or binding row is locked;
  an M2 version create holds the T2b row `FOR SHARE` and serializes with an act.
- **The COMMIT:** M2's rule (C79); the right is checked again before the answer.
- **v37:** three functions, two T2b triggers (`source_metric_revisions_v37_actor_guard` BEFORE INSERT OR
  UPDATE; `source_metric_revisions_v37_audit_link`, a deferred constraint trigger AFTER UPDATE of the
  proof), one T8 trigger (`source_metric_audit_v37_revision_guard` BEFORE INSERT) and two indexes (the
  lookup `source_metric_audit_v37_revision_idx` and the unique `source_metric_audit_v37_verification_once`,
  one verification row per revision and act); no table, column or data. The acting user (the v35 setting)
  is an active platform admin (`42501`) and the user the act names (`42501`); everything else is `23514`:
  a write that is not exactly one act (C90), a zone's meaning act (C89; since v42 only one without `between` or `>=`, J7), an event threshold's meaning act
  without a one-sided operator (C89), a first `evidence_ref` other than the completing act's reference
  (C92); a savepoint fails closed. Depends on the v35 functions; the v35 and v36 rollbacks refuse while v37
  is recorded.
- **For the M3 frontend:** a unit token may hold characters such as `<` (only whitespace, `|`, `=`,
  control and invisible characters are refused), so every unit and evidence reference is rendered as
  escaped text - never into `innerHTML` or as an `href` (security review of M2b, 2026-10-15).
- **The M3 frontend as built (phase 6, PR #251):** the Source fields view of section H. Branch
  `feature/metrics-source-fields-tab-6` from `3532bc5`, head `ffce389`; merge commit `cf387f2` on 2026-10-28 at
  16:17:34 UTC, under the standing order after the *Rukovodilac*'s GO. Not yet deployed: it goes with the owner's next
  manual deploy.
  - It renders every unit and evidence reference as escaped code text, never as a link.
  - It sends only J4's bodies: `requestKey`, `sourceUnit`, `sourceBoundUnit` only for a zone or an event threshold, a
    one-sided `boundOperator` only for an event threshold, and `evidenceRef`. It never sends an owner, an actor or a
    basis.
  - It checks the reference's shape (`docs/...#anchor`) before sending.
  - It asks a last question naming the field, the value and the evidence before the write-once act.
  - It offers F2 only while the unit is not proven, and F3 only for a non-zone revision whose meaning is not proven. A
    retired field or revision, or a field it could not read again, offers neither.
  - It shows a lost answer as *Result not confirmed*. *Check result* sends the identical request (the same
    `requestKey`).
  - A refusal that closes the form is a warning ("Not saved: …"), never shown like a saved confirmation.
  - A `404` to an act says the outcome is not known, because the right is checked again after the COMMIT.
  - **Tests:** `frontend/tests/source-fields.actions.test.mjs` (26 tests), mutation evidence (13 of 13 killed). The
    browser integration QA ran 82 checks: the branch's real server in process on a disposable database migrated through
    v41 with v34's nine seeded fields (dropped afterwards), the real frontend in Chromium. They covered both acts with
    their exact bodies and one audit row each, a lost answer checked with the identical body, a zone (the meaning
    button disabled, the API's own `409`, the unit saved with its bound unit), an event threshold, the club admin's
    identical `404`, the coach without the view, and 390 / 375 / 360 px.
  - **Reviews:** `code-reviewer`, `ux-design-reviewer` and `mobile-qa` on `479489b`; every MEDIUM was fixed in
    `ffce389`, and the narrow re-reviews closed them. The *Rukovodilac* found no BLOCKER, HIGH or MEDIUM and recorded
    two LOW:
    - the first field's autofocus opens the phone's keyboard; it stays, as in the Variables forms;
    - a field's current revision is its active one, otherwise the first the server lists. Today every field has
      exactly one active revision, so this has no effect; the lifecycle UI must choose the newest explicitly.
- **What the seeded `rest_v1` fields still need (C97; none is confirmed, and none may be before C91): the nine of v34 and the
  open top zone field of v42 (J7)**

  | Field | The unit act needs | The meaning act needs |
  |---|---|---|
  | `athlete_session.total_time`, `total_distance`, `max_v` | the server3 raw value against the GPEXE UI for the same field, session and athlete (the expected factors 60 for minutes, 1, 3.6 for km/h are hypotheses) | the field's definition from GPEXE documentation or support |
  | `more.complementary_data.power.distance`, `speed.distance` | the distance unit (the UI zone table) and the bound unit from the server3 threshold set against the team's settings in the UI (W/kg, m/s) | the operator of the field's shape - `between` for the power field's closed zones, `>=` for the speed field's one open zone (Z3) - and the inclusivity of the bounds, from documentation or support (Z4, J7) |
  | `more.complementary_data.power.distance.open_top` (v42) | as the power field: the distance unit and the bound unit (W/kg) | `>=` for the open top zone (the zone whose upper extreme is null) and the inclusivity of its lower bound, from documentation or support (Z4, J7) |
  | `more.events.acceleration_events_count`, `deceleration_events_count` | `count` and the threshold's unit (the seed carries no hypothesis for it) | the operator (`>=` or `>`, `<=` or `<`) and the meaning from documentation or support |
  | `details.players.tot_burst_events`, `tot_brake_events` | `{unit: "number"}` is a shape, not a unit. **Evidence for `count`** (2026-11-16): the owner's comparison of two athletes in one session, `docs/ai/gpexe-c97-unit-evidence.md` sections 3.4–3.5. The act itself is the owner's | the meaning, which GPEXE support must confirm. **Evidence on the owner's statement** (2026-11-16, a departure from C97): `docs/ai/gpexe-c97-meaning-evidence.md` sections 1.1 and 3.4–3.5; a support confirmation would replace it |
- **Tests:** the migration and the rehearsed rollback, the database guards (no actor, another user, a
  non-platform-admin session, both acts in one update, a zone's meaning act, the COMMIT link, the audit
  chain, a savepoint, an unbuilt action), access, body validation with the JavaScript / database parity of
  the evidence reference, the two acts and the derived status for a plain field, an event threshold and a
  zone, the one-sided operator of an event threshold, the first evidence reference, the physical "once",
  the state codes, idempotency and the replay's right, concurrency (two acts, and an act against a real M2
  version create in both orders), the COMMIT, the M2 version create after a proven unit, a right revoked
  inside the write, no actor left and no leak, the nine seeded revisions untouched; mutation evidence. The M2 and M3-0 suites write their revision fixtures with v37's
  T2b triggers off (the future lifecycle PR's writes, in one transaction; v34's guard stays on).

### J5. v39 and v40 — the source-field revision lifecycle (C91) and Q10 part B (accepted; merged and deployed with PR #241)

The contract is the separate document `docs/ai/v39-revision-lifecycle-contract.md` (phase 4 of
`docs/ai/metrics-core-plan.md`), accepted on 2026-10-27 as the *Rukovodilac* reads the owner's words (C100), confirmed by the owner's own merge of PR #240. Its decisions are in section C (C100); this
section records v39 and v40 as built.

As built (PR #241, branch `feature/metrics-revision-lifecycle-v39-v40` from `0c7104c`, head `d0282d4`; merge commit
`290b6cf` on 2026-10-28 at 08:41:38 UTC, on the owner's order naming PR #241, v39 and v40). It was deployed:
`/api/health` served `290b6cf` with `ok: true` from 08:42:44 UTC. The owner ran the read-only preflights before the
merge and the post-checks after the deploy, and reported both as expected; the values were not pasted. So v39 and v40
are confirmed on production by the owner's statement.
- **v39** (`migrations_v2/202610271100_training_load_v39_source_metric_revision_lifecycle.sql`): J5.3 as written.
  Where the contract was silent, the guards close the case:
  - a lifecycle retire row's `evidence_ref` is NULL (J5.3 named the create and activate rows only);
  - a seed marker with a creator is the guard's own `42501`, before v34's CHECK, so the creator term of the seed
    predicate is observable (J5.5);
  - the acting user's right is checked before the row's named user, as v37 does for an act;
  - a state change is compared on every column but the state facts (`to_jsonb`), so a column added later is
    covered too.

  Rollback, read-only preflight and post-check: `docs/runbooks/source-metric-revision-lifecycle-v39-*.sql`.
- **v40** (`migrations_v2/202610271200_training_load_v40_source_metric_text_rules.sql`): J5.4 as written. The
  patterns are generated from `backend/src/metricTextRules.js` as ASCII escapes only; the file holds no raw
  invisible character. The fail-closed block lists 21 columns, and a test proves them equal to every CHECK that
  calls the two functions. Rollback, preflight (with the inline copy) and post-check:
  `docs/runbooks/source-metric-text-rules-v40-*.sql`; the deploy order and the recovery:
  `docs/runbooks/source-metric-lifecycle-v39-v40.md`.
- **The service and the routes** (`backend/src/sourceRevisionLifecycleService.js`, `backend/src/routes/sourceMetrics.js`):
  J5.2 as written.
  - The answers: L1 `201 { revision }`; L2 and L5 `200 { revision, disabledVersions }`; L3 `200 { revision }`; L4
    `200 { revision, replaced, disabledVersions }`. A replay adds `replayed: true`.
  - The `409` details: `draft_exists` names the draft (`current.draftRevisionId`); `revision_active_exists` and
    `revision_changed` name the active revision (`current.activeRevisionId`); `revision_not_draft` and `revision_state_changed` name the state;
    `revision_limit` the limit; `club_archived` only the archived clubs (`clubIds`, O7(ii)(a)). The router passes
    `clubIds` and nothing else new.
  - A create row carries the revision's own evidence reference; an activate or retire row carries none (v39's T8
    guard requires NULL, one sentence stricter than J5.3 first said, now in the contract).
  - **Amendment of J5.2:** L2 and L5 take `expectedState` (`draft` / `active`, the state the caller saw, in the request
    hash); the other state is `409 revision_state_changed` naming it (`current.state`), checked under the locks before
    the pinned step (`db-reviewer`, MEDIUM: a stale L2 could otherwise retire a draft activated meanwhile, with the
    pinned step). The *Rukovodilac* accepted it with its GO on `d0282d4`.
  - After the field's revisions are locked, the service reads them again by a new statement, so a draft that
    another L1 committed while this one waited is seen (L1 against L1 answers `draft_exists`).
- **Tests:** `backend/tests/source-revision-lifecycle-v39.test.mjs` (19 tests) covers J5.5:
  - the rehearsals, and the fail-closed block on a copy with a row in each of the 21 columns;
  - the preflights and post-checks, block by block, and the parity of every code point but the surrogates (four
    strings each);
  - the guards, the seed exception in a simulated window, access, L1–L5, the pinned step, the COMMIT outcome, the
    concurrency list in both orders, a right lost during the write, and the `23505` mapping by constraint name (a
    field without any revision has nothing to lock, so two L1 meet at the unique index: one draft and `try_again`).

  Mutation evidence: 26 mutations, 25 killed. The survivor (the route in the request hash) is equivalent through the
  routes, since an L3 body and an L4 body are never equal; it stays as the contract's defence in depth.
- **The other suites:** the M2, M3-0, M2b and R2 suites write their revisions through
  `backend/tests/support/source-revisions.mjs` (the lifecycle's database path, every guard on). Two exceptions, neither
  a lifecycle write:
  - M2's zone fixtures write a zone's meaning act, which the database refused until the zone model was decided (C89),
    with v37's act guard and audit link off for that one statement (`zoneMeaningAsFutureDecision`); v42 lifts that
    refusal for `between` and `>=` (J7), and the fixture is left as it is (it still passes);
  - the M2b suite's v37 rehearsal database stops at v37, so it keeps the old fixture there.
- **Known limit** (`security-reviewer`, MEDIUM, phase 4): the pinned step disables every pinned `needs_review` version
  in one transaction, with no cap on their number. M2 has no write quota (C68). Many submitted versions on one revision
  could keep L2, L4 or L5 past the 10 s statement bound, and every attempt would then answer `try_again`; O5's "a
  field can always be stopped" would not hold. It is not reachable today: no production revision has a proven unit,
  so no mapping version exists. It needs an owner decision before the first production confirmation (M6): a cap on
  open versions (against C68), or batches (phase 7).
- **Not in it:** the frontend (R6, phase 6); any write to a persistent database.

### J6. Domains and categories of canonical variables — phase 12 (accepted; 12b and 12c merged and deployed, PR #247 and PR #249)

The contract is the separate document `docs/ai/phase12-domains-categories-contract.md` (phase 12 of
`docs/ai/metrics-core-plan.md`). It was accepted on 2026-10-28 as the *Rukovodilac* reads the owner's words (C101).
- The owner's read-only count found no row in `metric_domains`, `metric_categories` or `metric_structure_links` on
  production.
- The implementation is 12b, the backend and migration v41, then 12c, the frontend. Each records what it built here,
  as J5 does.

**12b as built** (PR #247, branch `feature/metrics-classification-12b-v41` from `a07fdd1`, head `840e873`; merge commit
`9361fff` on 2026-10-28 at 14:36:08 UTC, after the owner's order naming PR #247 and v41 (14:34:18 UTC) and the owner's
report of the read-only preflight (14:35:11 UTC)). The owner started the deploy by hand; `/api/health` served `9361fff` with `ok: true` from 14:38:53 UTC (the
*Rukovodilac*'s smoke). The owner ran the read-only post-check and reported it as expected; the values were not pasted.
So v41 is confirmed on production by the owner's statement. The *Rukovodilac*'s review (GO on `840e873`) confirmed the
four choices below where the contract was open (fail closed first; the removed link's change row; the older API's link
`409` before the target checks; the older reads returning `key` and `description`) and recorded two LOW: the `409` of
an index refusal carries no `current`, and the older reads' user ids (below).
- **v41** (`migrations_v2/202610281000_training_load_v41_metric_classification.sql`): J6 3.3 as written. Where the
  contract left a choice or was silent:
  - **Fail closed first.** v41 locks the three tables (`SHARE ROW EXCLUSIVE`, under the runner's lock timeout) and then
    refuses while any `system` or `club` row exists in them (counts only, `23514`), so nothing is written between the
    count and the guards. The contract asked for a count over the new columns at the end; refusing every canonical
    row is stronger, and it matches the owner's count (1.4). So O5's act "set the key once" is not built: no canonical
    row can lack a key (`*_canonical_key`, and the guard refuses it first), and O9's legacy branch stays empty. Adopting
    a legacy row would be a new decision.
  - **The removed link's change row** is written by the link guard's BEFORE DELETE branch, from the row itself, in the
    same statement, before the row goes. The request guard then requires the link to be gone. This is J6 3.3's order
    (change, DELETE, request) in one statement. The change row has no `temporal_smoothing_enabled` column: a canonical
    link always has it `false`, because the guard refuses `true`.
  - **The records.** A change row has `object_kind` `domain` / `category` / `link` and `kind` `create` / `rename` /
    `archive` / `restore` / `link` / `remove`. A request row has the operation `<kind>_create|rename|archive|restore`,
    `link_create` or `link_remove`, the basis (`platform_admin`, or `club_admin` for a club row) and the reason (archive:
    required; restore and remove: optional; a create, rename or link: none). Both tables are append-only.
  - **The guards** (C76, O7's database twin): an INSERT, UPDATE or DELETE of a canonical row needs the v35 acting user,
    who must be the row's creator on an INSERT and hold the right `source_metric_actor_basis()` derives. A canonical
    domain or category is created active with its key and then only renamed, archived or restored (one at a time, never
    a no-op, a rename only while active), and never deleted; its identity columns never change. A canonical link
    names exactly two targets, has no temporal smoothing, stays inside its owner (O4), never points at an archived
    domain, category or variable, and is never updated. The guards lock the targets `FOR SHARE` in the service's order.
    A `TRUNCATE` of the links is refused while a canonical link exists (no foreign key references the links table, so
    no row trigger would see it); the domains and categories cannot be truncated without the change table, whose
    `TRUNCATE` is refused.
  - **The text rule** applies to a new canonical row's name (80) and description (500), and on an UPDATE only to a value
    that changes (the v38 pattern).
  - **The change and request guards:** a change row only from a v41 trigger of this transaction, by the acting user,
    for a row this transaction wrote; a request only for its own change, of this transaction, operation and owner, with
    exactly one change of its object in the transaction and the object's current values. A change without its request
    is refused at COMMIT (deferred). A write inside a savepoint is refused (fail closed).
  - **Indexes:** the key unique per owner and kind (`NULLS NOT DISTINCT`, PostgreSQL 15+); O3's index on the category of
    a canonical category -> domain link. Team and user rows stay outside both and outside every guard.
  - Rollback, read-only preflight and post-check: `docs/runbooks/metric-classification-v41-*.sql`; the deploy order and
    the recovery: `docs/runbooks/metric-classification-v41.md`.
- **The service and the routes** (`backend/src/canonicalClassificationService.js`, `backend/src/routes/sourceMetrics.js`):
  J6 3.2 as written.
  - The answers: C1 `200 { domains, categories, categoryDomains, truncated }` (at most 500 of each); C2 `201 { domain }`
    or `{ category }`; C3 `200` with the node; C4 `201 { link }`; C5 `200 { link }` with `present: false`. A node carries
    `id`, `key`, `name`, `description`, `ownerScope`, `state`, `editable`, `actions` and `namesToken`; a link its ids,
    `ownerScope`, `editable` and `actions`. A replay adds `replayed: true`.
  - The `409` codes: `key_taken`, `node_changed` (with `current`), `rename_unchanged`, `node_not_active`, `node_active`,
    `node_archived`, `variable_not_active`, `link_outside_owner`, `category_has_domain`, `link_exists`, `try_again`,
    `request_key_reused`; `400 key_required` and `invalid_body`.
  - A rename names the `namesToken` it read (the hash of the name, description and state); the key never changes.
  - Every write is an admin's (`adminContext`): a team workspace gets the identical `404` before the body is read. The
    read C1 has the variable editor's audience (`editorContext`): a team coach reads the club's and the system's
    classification, read-only.
  - The request hash names the contract `metric-classification/v1`, the operation, the id and the body; a create's
    hash names the owner too, so the same key in another workspace is `request_key_reused`. A rename, archive or
    restore locks its node `FOR NO KEY UPDATE`.
  - **C6:** `GET /variables` takes one of `domainId` and `categoryId`. A domain filter includes the variables linked to
    the domain directly and through one of its categories. Only links of the workspace's readable owners count. A
    filtered list's cursor carries its filter (`f`); an unfiltered cursor keeps its earlier form. The detail (admin and
    coach view) carries `classification: { categories, domains, truncated }` (at most 500 links), a domain through a
    category with `viaCategoryId`.
- **The older API (O7)** (`backend/src/trainingLoadMetricsCatalog.js`): create, archive and delete of a `system` or
  `club` domain, category or link answer `409 canonical_classification_read_only` after the existing right check and
  the identical `404`. A link's create answers it before the target checks: the answer does not depend on the target.
  The older reads (`select n.*`) now also return the two new columns `key` and `description`.
- **Tests:** `backend/tests/canonical-classification-12b.test.mjs` (15 tests) covers J6 section 8:
  - the rehearsal on v40 (fail closed, the preflight and post-check, every rollback refusal, the identical v40
    catalog, the re-apply) and the dump and restore;
  - access, C1–C6, the replay and the COMMIT outcome, the database guards, O3 and O4 in both the service and the
    database, the older API (O7, O8), concurrency, a right lost during a write, and the hygiene of answers and logs.

  `metrics-core-canonical-guard.test.mjs` and `training-load-metrics.test.mjs` now make canonical rows through the new
  API and expect the older API's `409` for them. The service has one test seam,
  `setClassificationWriteHoldForTests` (right before the request row), never set by the application.

  Mutation evidence: 81 mutations (v41, its rollback, the service and the older API's O7), 77 killed. The four
  survivors are second layers that no real path reaches alone:
  - the request guard's check of the change's transaction, its comparison with the node's current values and its
    check of the link's presence: each is covered by the rule of exactly one change of the object in the transaction;
  - the service's `adminOnly`: every write route resolves `adminContext` first.
- **Known limits** (as v35, v36 and v38): the guards prove that the row, the acting user and the right agree, not that
  the code which set the acting user was entitled to; they are no defence against the shared owner credentials. A future
  migration that writes a canonical row must switch the guards off inside itself and say so. The two record tables are
  append-only, so the names, descriptions and reasons they hold stay for good. A data-only restore into a schema that
  already carries v41 needs `--disable-triggers`.
- **The older reads** (`select n.*`, also reachable by an athlete) return a canonical row's `created_by_user_id` and
  `owner_club_id`, as they already do for system definitions (`security-reviewer`, LOW). Recorded as a follow-up with
  O8: an explicit column list for the older reads.
- **O8, a follow-up:** the older reads show a club's domains and categories to its club admins only, so a team coach's
  picker keeps grouping a club variable under "Other".
- **Not in it:** the frontend (12c); any write to a persistent database.

**12c as built** (PR #249, branch `feature/metrics-classification-12c-ui` from `9361fff`, head `66d9173`; merge commit
`3532bc5` on 2026-10-28 at 15:32:22 UTC, under the standing order after the *Rukovodilac*'s GO). Frontend only: no
backend, API contract or migration changed. The owner deployed it by hand with `ae29b08`. The *Rukovodilac*'s smoke:
`/api/health` served `ae29b08` with `ok: true` three times in a row (16:17:35, 16:17:56 and 16:18:16 UTC; `9361fff` until
16:16:13 UTC); without a login six protected routes answered 401 and `/api/auth/me` answered `{"user":null}`.
- **Where:** Training Load → Data configuration → Variables (C80), in `frontend/metric-classification-{data,view,actions}.js`
  and the Variables view (`frontend/metric-variables-{data,view,actions}.js`).
- **What it shows and offers** (J6 3.4):
  - a switch between **Variables** and **Domains & categories**;
  - a tree of domains with their categories, then the categories in no domain;
  - a domain's or category's panel with rename, archive (with a reason) and restore, **Place in a domain** and
    **Remove from the domain** for a category, and **Show its variables**;
  - in a variable's detail, its categories and domains (a domain reached through a category marked as such), with
    **Add to a category**, **Add to a domain** and **Remove**;
  - the list filter by one domain or one category (C6), with a note on the scope shown in a club workspace.

  A system domain or category is marked and read-only in a club workspace. A coach sees all of it and changes nothing.
- **Every act is offered only as the server's `editable` and `actions` name it.** The handlers use the view's own
  helpers, so a forged click opens nothing the server would refuse. The bodies are C2–C5's and never name an owner, an
  actor or a basis.
- **Outcomes:** the forms share the Variables form slot, so one write runs at a time, and the leave guards cover them. A
  lost answer is *Result not confirmed*; *Check result* sends the identical request (the same `requestKey`). A `404` to
  a write never says "Nothing was saved", because the right is checked again after the COMMIT.
- **Tests:** `frontend/tests/metric-classification.actions.test.mjs` (32 tests), mutation evidence (11 of 11 killed).
  The browser integration QA ran 71 checks: the branch's real server in process on a disposable database migrated
  through v41 (dropped afterwards), the real frontend in Chromium, and a club admin's, a platform admin's and a coach's
  flows, a lost answer and 1280 / 390 / 375 / 360 px.
- **Reviews:** `code-reviewer`, `ux-design-reviewer` and `mobile-qa` on `41055a9`; every MEDIUM was fixed in `66d9173`,
  and the narrow re-reviews answered READY. The *Rukovodilac* found no BLOCKER, HIGH or MEDIUM and recorded two LOW:
  - the list filter also offers archived domains and categories, marked "(archived)". Acceptable, because archived
    links stay; whether to separate active and archived in the picker's groups is a follow-up;
  - the tree places a category under its first category → domain link. O3's unique index allows no second one, so
    this is only a defence.
- **Follow-ups (LOW, not built):**
  - the removal note of a variable from a category could be conditional for a category in no domain;
  - the filter note and the empty list say "placed there" and "placed here";
  - a button from the variable's "first create one" note straight to Domains & categories;
  - on phones, the two segmented controls (view and scope) look alike, one above the other;
  - whether Place in a domain or New category should be the primary button;
  - physical device checks: the iOS keyboard with the first field focused, native select pickers with groups,
    hardware Back, a native `confirm()` in PWA mode.
- **O8 stays a follow-up:** the older reads show a club's domains and categories to its club admins only.

#### J6.1 Icons of domains and categories — V4 now, "PR-1c" (discovery, 2026-10-30; merged and deployed as PR #287, v46 directly confirmed)

C105: the owner decided V4 **now**. The *Rukovodilac*'s order of 2026-10-30 sets the shape below. Verified against
`01cd32d`.

**What exists:**
- `training_load.metric_domains` and `metric_categories` (v10) have no icon column. v41 added only `key`, its rules
  and `description`.
- v41's guard `metric_classification_node_guard()` (BEFORE INSERT / UPDATE / DELETE of both tables, for canonical
  rows only):
  - an insert names the acting user, has an active basis and its key, and its texts are bounded;
  - an update keeps the identity and owner columns, the key and the creator;
  - an update changes the name and description, or the state, never both;
  - an update must change one of them, otherwise it is refused as "changes nothing". So an update of a new column
    alone would be refused.
- The change record `metric_classification_changes`: `object_kind`, kind `create` / `rename` / `archive` /
  `restore` / `link` / `remove`, the old and new name, description and `active`. It is written by
  `metric_classification_record_node_change()`, through the AFTER INSERT triggers and the AFTER UPDATE triggers of
  `name, description, is_active` (`metric_domains_v41_record_change`, `metric_categories_v41_record_change`).
- The request record `metric_classification_requests` (operations `domain_` / `category_` + `create` / `rename` /
  `archive` / `restore`, and the two link operations; basis `platform_admin` or `club_admin`), checked by
  `metric_classification_requests_guard()`. The guard takes the expected kind from the operation's second word and
  compares the node's name, description and state with the change's new values.

**v46** (file `migrations_v2/202610301300_training_load_v46_classification_icons.sql`, proposed as v45 and relabelled v46 by
the *Rukovodilac*'s decision of 2026-10-30 after PR #275 took v44 for the roster; it sorts after PR-1b's v45,
`202610301200`, and the two touch no common object):
1. One column on each table: `metric_domains.icon_url` and `metric_categories.icon_url`.
   - Each is a nullable `text`, with a CHECK that the value is `null` or `icon:` and a key's shape
     (`^icon:[a-z0-9]+(-[a-z0-9]+)*$`). There are no URLs until step 2.
   - Library membership is the service's check.
2. `metric_classification_changes` gets `old_icon_url` and `new_icon_url` and the kind `icon` for a domain or a
   category.
   - `icon`: the node is active before and after, its name and description are kept, and the icon changes.
   - `create` may carry the new icon. `rename`, `archive` and `restore` keep the icon.
   - The rows before v46 keep `null`.
3. `metric_classification_node_guard()` is replaced. It allows an icon-only change of an active node. It refuses an
   icon change together with a name, description or state change, and on an archived node (restore first).
4. `metric_classification_record_node_change()` is replaced. It writes the icon columns and takes the kind `icon`.
   The two AFTER UPDATE triggers gain `icon_url` in their column list and their WHEN.
5. `metric_classification_requests` gets the operations `domain_icon` and `category_icon` (the guard's split takes
   `icon` as their kind). `metric_classification_requests_guard()` is replaced and also compares the node's icon with
   the change's new value.
6. **Rollback:** it is fail-closed. It drops the two columns only while every `icon_url` is `null`. It refuses once
   any change or request of the kind `icon` exists, under a later migration, and while the migrator holds its lock.
   It restores v41's three functions byte for byte, the two triggers and the constraints. There are also a read-only
   preflight and post-check, and a runbook.

**API** (12b's routes, `backend/src/canonicalClassificationService.js`):
- **Create (J6's C2 / C3):** the bodies take an optional `iconKey` (a library key). A body without it hashes exactly
  as before, so an older create still replays.
- **`POST /api/training-load/sources/metrics/classification/{domains|categories}/:id/icon`**
  `{ requestKey, expectedIconKey, iconKey }`:
  - `iconKey` is a key, or `null` to remove the icon;
  - the rights are the same as a rename: a platform admin, and a club's admin for their club, through
    `source_metric_actor_basis`;
  - it gives the identical `404`, replays, and has the bounded COMMIT;
  - refusals: `node_not_active`, `node_changed` (another icon is stored), `icon_unchanged`, and `400` for a key
    outside the library.
- `nodeOut` gains `icon` (a library key or `null`, like a variable's), and the node's `actions` gains `icon`.

**Frontend:**
- The domain and category create forms get PR-1's icon picker (now on the variable form).
- A domain's and a category's detail gets **Change icon**, with **No icon**.
- The icon shows in the Domains and Categories lists, the tiles and the chips, the variable list's filter and the
  start screen's cards.
- Without an icon, the tiles stay as today: a domain's filled tile and a category's outlined one.

**Tests and reviews:**
- A disposable suite: the migration and the rollback rehearsal (including the refusal while an icon is set), the
  routes, information hiding, replay, a lost COMMIT, and the guards by direct SQL.
- Frontend tests, and mutations of the key guards.
- `db-reviewer`, `security-reviewer`, `code-reviewer`, `mobile-qa` and `ux-design-reviewer`, then the *Rukovodilac*
  and the *Nezavisni revizor* (trigger 1).
- The merge needs the owner's order naming the pull request, the file and its sha256. If PR-1b and PR-1c are ready
  together, both orders come in one message.

**For the *Rukovodilac*:**
- **Q1, the file names:** v45 is `202610301200_…_v45_metric_variable_icon.sql`, and v46 is
  `202610301300_training_load_v46_classification_icons.sql` (accepted as v44 and v45; relabelled after PR #275 took
  v44).
- **Q2, the order of the two pull requests:** each is built from `main` on its own and touches no common object.
  Recommended: PR-1b first, then PR-1c, both from `main`.

**The *Rukovodilac*'s decisions (2026-10-30):** Q1 accepted (v46 as named). Q2: PR-1b first, then PR-1c. Added to the
order:
- (a) a test that a direct SQL `UPDATE` of `icon_url` without the acting user or the request row is refused;
- (b) mutations of `expectedIconKey`, a key outside the library, `actions` "icon" per basis, the shape of the kind
  `icon`, the guard's rule "only the icon, only on an active node", and the rollback's refusals (an icon row, a later
  migration, the lock, a non-null column);
- (c) the 12b, R2, M3-0 and 7b suites green;
- (d) frontend tests of the picker in the create forms, Change icon in the detail, and the icon in the lists, the
  chips, the cards and the filter;
- (e) `ux-design-reviewer` judges against the owner's simplicity criterion.

**As built** (branch `feature/classification-icons-1c-v46`). **Merged** as `70e9e2b` from exactly `1c97379` on the owner's
order of 2026-10-30, after PR-1b's merge, deploy and post-check, deployed with `70e9e2b`, and **v46 directly confirmed**
on the production database by the owner's read-only post-check; `CURRENT_STATE.md` holds the record:
- **Base.** Built on PR-1b's reviewed head `8f8fac6` (PR #282), so that v46's rehearsal, its preflight and the test
  migration list run after v45. The executor told the *Rukovodilac* on 2026-10-30. Until #282 merges, the pull
  request's base is PR-1b's branch; after it, `main`, with the head unchanged.
- **v46** (`migrations_v2/202610301300_training_load_v46_classification_icons.sql`):
  - **Locks:** `ACCESS EXCLUSIVE` on the request record, the change record, the domains and the categories, in that
    order. That is the order of a write: `runWrite` reads the request record, joined with the change record, before
    it writes a node.
  - **The two node columns:** each with its rule `metric_domains_icon_rule` / `metric_categories_icon_rule`: `null`, or
    `icon:` and a key's shape, at most 69 characters (a key of the library is at most 64).
  - **The change record:** `old_icon_url` and `new_icon_url`, and the kind `icon` in `…_kind_check`. Its shape
    (`…_shape`) lets a domain's or a category's row take `icon`, and keeps a link's row without an icon.
    `…_kind_shape` covers each kind:
    - `create`: no old icon, and a new one that is `null` or shaped;
    - `rename`, `archive`, `restore`: the icon kept;
    - `icon`: active before and after, the name and the description kept, the icon changed to `null` or a shaped
      value.
  - **The three replaced functions** (with comments `v46 (J6.1): …`):
    - the node guard: an icon changed with the state, the name or the description is "a change of its own", and an
      archived node "is restored before its icon changes". v41's other rules and messages are unchanged.
    - the recorder: a create carries `new_icon_url`, and an update records `icon` when only the icon changed;
    - the request guard: `domain_icon` / `category_icon` take the kind `icon`, and it compares the node's icon with
      the change's new one.
  - **The triggers:** `metric_domains_v41_record_change` and `metric_categories_v41_record_change` are redefined with
    `CREATE OR REPLACE TRIGGER`, on `icon_url` too.
  - **The request record:** the operations `domain_icon` and `category_icon` in `…_operation_check`.
  - No table, no index, no row.
- **The rollback** (`docs/runbooks/classification-icons-v46-rollback.sql`): it refuses, changing nothing:
  - while the migrator holds its lock;
  - without v46, or under a later migration;
  - while any node has an icon, any change row carries an icon value, or any request is an icon request;
  - while a v46 column is missing or a v46 trigger is disabled.

  Otherwise it takes v46's locks in v46's order, restores v41's three functions byte for byte (without a comment), the
  two triggers and the four checks, and drops the four columns.
- **The other scripts:** the read-only preflight (8 blocks) and post-check (6 blocks), and the runbook
  `docs/runbooks/classification-icons-v46.md`. The preflight's block 2 expects v45, so it runs after PR-1b's deploy.
  `.gitattributes` binds `docs/runbooks/classification-icons-v46*.sql` to LF, since the rollback restores bodies that the
  preflight compares by md5 (the v42 rule).
- **The service** (`backend/src/canonicalClassificationService.js`):
  - **The icon route:** `changeNodeIcon` goes through 12b's `changeNode`. The checks run in this order:
    `node_not_active`, then `node_changed` (with the current node), then `icon_unchanged`. A key outside the library
    is `400 invalid_body`. The operation is `domain_icon` or `category_icon`.
  - **Create:** `iconKey` is optional, a library key or `null`. A body without it, or with `null`, hashes as before
    v46, so an older create still replays.
  - **Reads:** a node's read carries `icon`, and `actions` gains `icon` on an active node the caller may change. A
    variable's classification (C6) carries each category's and domain's `icon` too.
  - `iconOut` and `ICON_PREFIX` are now exported from `canonicalVariableAdminService.js`.
  - The older API (`/api/training-load/metrics/domains` and `/categories`, `trainingLoadMetricsCatalog.js`) leaves
    `icon_url` out of its node answers, as before v46 (the code and security reviews).
  - A test proves that `expectedIconKey` is part of the request (the same key with another seen icon is
    `request_key_reused`), for this route and for PR-1b's variable icon (the *Rukovodilac*'s LOW on #282, closed
    here).
- **Frontend:**
  - A node's tile draws its own icon, or else its kind's symbol, and keeps its filled (domain) or outlined (category)
    shape. That reaches the lists, the start screen's cards, a node's detail, a domain's categories and a category's
    domain.
  - A variable's domains and categories, and the filter note under the variables list, draw small tiles. A native
    `select` cannot draw an icon, so the note says with its tile what the list is filtered by.
  - The create forms have the icon field.
  - A text beside a tile keeps its line on a phone; a title wraps a name without spaces (the mobile review).
  - A node's detail offers **Change icon** after Rename, only where `actions` names it. It opens the shared picker at
    once over an inert form: Save icon, Remove icon, "Saved now", Check result with the same request, and the leave
    guard.
- **Residual (runbook, migration header):** a variable's classification (C6) joins the categories before the domains,
  in the old server that serves during the deploy too. If it meets v46 between its two node locks, PostgreSQL ends one
  of the two (40P01) with nothing written. The preflight's quiet moment keeps this away. Every other read takes the
  domains first.
- **Tests** (disposable databases only):
  - `backend/tests/classification-icons-1c.test.mjs`, 10 tests: the rehearsal and every rollback refusal; the rights
    and the identical `404`; the order of the answers; the change and the reads; create with an icon and its hash;
    idempotency and outcome; the guards by direct SQL; the change record's own checks; no leak; dump and restore.
  - `frontend/tests/classification-icons.actions.test.mjs`, 8 tests.
  - 12b's expectations gain `icon: null` and the action `icon`.

### J7. The zone model, option A — phase 5b (accepted; merged and deployed, v42 confirmed on production)

The contract is the separate document `docs/ai/phase5-zone-model-contract.md` (phase 5b of
`docs/ai/metrics-core-plan.md`). It was accepted on 2026-10-28 (C103). In short:
- **Migration v42:**
  - it seeds one field, `more.complementary_data.power.distance.open_top`, with its revision 1, through v39's seed path;
  - it replaces the zone branch of v39's T2b actor guard: a zone's meaning act takes `between` or `>=`;
  - it adds no table, column, index or trigger.
- **F3:** a zone's meaning act needs `boundOperator` `between` or `>=`; `verification_model_unresolved` is no longer
  answered.
- **The phase 6 meaning form:** a required operator choice for a zone.

**As built** (phase 5b pull request #259; base `0eb7e10`; merged as `ed86ca8` on 2026-10-29 from exactly `9c6c6f0` on the
owner's order naming it and the migration file, deployed with `d9a02ad8`; **v42 is directly confirmed on the production
database** by the owner's read-only post-check, all seven blocks as expected and `v34_fingerprint` equal to the
preflight's; the local OPTIMOVE database is untouched):
- **Migration v42** (`migrations_v2/202610282300_training_load_v42_source_metric_zone_model.sql`), in order:
  - `share row exclusive` on T2a and T2b, then the two fail-closed refusals (`23514`, fixed messages): the field
    `.open_top` already exists; a `zone_bounds` revision already carries a meaning proof or an operator;
  - `source_metric_require_seed_window()` replaced: v42's own marker while v42 is not recorded, every other marker
    `42501` (v34's body with v42's marker);
  - the seed: the T2a row (`gpexe` / `rest_v1` / `.open_top`, "Power zone distance (open top zone)") and its revision 1
    (`zone_distance` / `zone_bounds`, session and drill, expected `m` and `W/kg`, P3's unit note, `observed` with P2's
    reference, `active`, no proof, no actor, no T8 row);
  - `source_metric_revisions_actor_guard()` replaced by v39's body with the zone branch only changed: a zone's meaning
    act needs `bound_operator` in (`between`, `>=`), else `23514` "a zone takes the operator between or >=" (a NULL
    operator included); every other branch byte for byte v39's (the test compares the two bodies);
  - comments on both functions naming v42, C102 and C103. No table, column, constraint, index or trigger.
- **F3** (`backend/src/sourceFieldVerificationService.js`): after the state and `meaning_already_verified`, a zone
  without `boundOperator` is `400 operator_required` and any other operator than `between` or `>=` is
  `400 invalid_operator`, each with the zone's text ("A zone is either a closed zone (between) or the open top zone
  (>=)."); an unknown operator is `400 invalid_operator` for every kind; the request hash keeps `source-fields/v1`;
  `verification_model_unresolved` is no longer answered.
- **The meaning form** (`frontend/source-fields-{data,view,actions}.js`; contract section 5): *Confirm the meaning* is
  offered for a zone on the same terms as any other act (`meaningBlockedByZoneModel` and the "waits for a decision on
  zones" texts are gone, and so is the code's sentence). A zone's form asks "What kind of zone does this field hold?" with two
  radio choices and nothing preselected - "Has an upper limit — a closed zone (between)" and "Has no upper limit — the
  open top zone (>=)" - and the contract's sentence on separate fields (the wording of J7 sections 4 and 5 was amended
  on the *Rukovodilac*'s word after the UX review of `0093afba`; the rule is unchanged). The body carries `boundOperator` for a zone as for an event threshold. The last question names the operator in
  the words of its choice for both kinds (phase 6's LOW note), the detail shows a confirmed operator the same way, and
  `invalid_operator` / `operator_required` read as the zone's own when the form is a zone's.
- **Scripts:** `docs/runbooks/source-metric-zone-model-v42-rollback.sql` (section 3.4: the refusals, exactly the two
  v34 delete guards off for its own transaction, `tgenabled` checked before the COMMIT, v39's and v34's bodies
  restored verbatim, their comments cleared), `…-preflight.sql` (nine blocks; the two bodies proven by their md5),
  `…-postcheck.sql` (seven blocks) and the runbook `source-metric-zone-model-v42.md` (the deploy order and the
  recovery after a lock timeout).
- **Tests:** `backend/tests/source-metric-zone-model-v42.test.mjs` (disposable; a rehearsal database through v41 and a
  behaviour database through v42): the preflight's every value; the rollback without v42; both fail-closed refusals
  (nothing left); v42 through the runner (only the two bodies change, the guard equal to v39's but for the zone
  branch, the exact seed, the post-check's every value, the seed window closed for every marker); each rollback
  refusal (nothing changed); the rollback back to v41's exact catalog, comments and content, and v42 again to the same
  catalog and seed; the database rule (`between` and `>=` saved, `>`, `<=`, `<` and NULL `23514`, the event threshold
  and a plain field unchanged, no actor and a club admin `42501`, the seed path closed); F3 through the real route on
  the three seeded zone fields (each refusal with the zone's text, nothing written; `verified` after both acts with
  one T8 row per act; the replay and `request_key_reused`; the identical `404` for a club admin and a platform admin
  in a club workspace); M2 end to end (a closed zone of 25–60 W/kg on the power field and an open zone of ≥ 75 W/kg on
  `.open_top` created; the other operator `409 parameters_not_equivalent`, and forced past the route `23514` from
  T4); a dump and restore. Ten mutations of the migration, F3 and the rollback, all killed by the test that names the
  rule. Updated for v42 (the full test migration list now ends at v42): M2b's database guard (test 2), its zone route
  test (test 3's operator and test 7) and its seed count (test 15); the v39 suite's seed snapshot (tests 6 and 14);
  the 12b suite's check that v41 was the last test migration.

### J8. Activating, disabling and replacing a mapping version — phase 7b (accepted, C104; merged and deployed, v43 confirmed on production)

The proposed ★★ contract is the separate document `docs/ai/phase7b-mapping-transitions-contract.md` (phase 7b of
`docs/ai/metrics-core-plan.md`): the routes A1 (activate; with the version it names, the replacement of D6) and A2
(disable), for an active platform admin in the mapping owner's workspace; the extension of the lifecycle's pinned step
to an active version that O5 requires (for a club's active version, the owner's Q7); and migration v43, whose guards
make the audit of a transition tell the truth (G1 always, G2 by Q2; G3 only as Q1's option (b), not recommended). The
owner decided Q1, Q2, Q3, Q5, Q6 and Q7 as recommended and accepted the contract on 2026-10-29 (C104).

**As built** (PR #273; branch `feature/metrics-mapping-transitions-7b-v43` from `aaf150a`, head `fdc584e2`; merged as
`5a4c480` on 2026-10-30 on the owner's order naming the pull request, the migration file and its sha256, after the
owner's read-only preflight; deployed, and v43 directly confirmed on the production database by the owner's read-only
post-check; the record is in `docs/ai/CURRENT_STATE.md`):
- **Migration v43** (`migrations_v2/202610291430_training_load_v43_source_metric_mapping_transitions.sql`; the contract
  proposed the name `202610301000_…`, and the file carries the timestamp of the day it was written, by the naming
  convention, on the *Rukovodilac*'s order of 2026-10-29). Functions and triggers only:
  - G1, `source_metric_audit_v43_replacement_link()` with the constraint trigger
    `source_metric_audit_v43_replacement_link` (AFTER INSERT on T8, `deferrable initially deferred`, `when (new.action in
    ('mapping_status', 'mapping_version_replaced'))`): a `mapping_version_replaced` row needs, in its operation, a
    `mapping_status` row `active → disabled` of another version of the same mapping, by the same user, whose version
    is `disabled` with `disable_reason` = the row's reason ("a replacement records the disable of the version it
    replaces in its own operation"); a `mapping_status` row `needs_review → active` needs an operation without such a
    row for its mapping ("an activation that disables another version of its mapping is recorded as a replacement");
  - G2, `source_metric_audit_v43_transition_facts()` with the trigger `source_metric_audit_v43_transition_facts`
    (BEFORE INSERT on T8, the same `when`): the row's own version exists; a `→ disabled` row's reason is the version's
    `disable_reason`; `performed_at = now()`; the transition's own time (`submitted_at`, `activated_at` or
    `disabled_at`, by `to_status`) is not null and within `[now(), clock_timestamp()]`;
  - both `23514` with fixed texts, a `v43 (J8, G1|G2)` comment on each function; `source_metric_actor_basis` and every
    other function, trigger, table, column and index unchanged. The constraint trigger has its own `pg_constraint`
    row (`contype` `t`), the only catalog row v43 adds outside `pg_proc` and `pg_trigger`.
- **A1 / A2** (`backend/src/sourceMetricMappingService.js`, `activateVersion` and `disableVersion`; the routes in
  `backend/src/routes/sourceMetrics.js`): the gate `mayTransitionMappings(ctx)` in `backend/src/sourceMetricAccess.js`
  (basis `platform_admin`, owner `system` or `club`) is asked by the route before the body (the identical `404`), and
  again by the service. The order of the answers, the bodies, the codes and the answers are J8 section 2's:
  - **Amended by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** the gate also
    admits the basis `club_admin` with a club owner (J14 section 7).
  - A1 `{ requestKey, expectedActiveVersionId, reason? }`: `reason` is refused without a replacement and required with
    one (`400 invalid_body`); the keyed row is `mapping_status` for a plain activation and `mapping_version_replaced`
    for a replacement, so the action is part of the request's identity as well as its hash;
  - A2 `{ requestKey, expectedStatus, reason }`;
  - the request hash covers the route, the mapping, the version, the target status, `expectedActiveVersionId` or
    `expectedStatus`, and the reason (R7);
  - the lock order is section 4's: the version and its mapping read plainly (owner-filtered: another owner's version
    is the identical `404`); for A1 `training_load.source_metric_lock_conversions()` itself, the same one statement
    `order by id for share` v34's trigger runs; T2a and T2b `FOR SHARE`; T3 `FOR NO KEY UPDATE`; the target version
    and, for A1, the mapping's active version `FOR UPDATE` in ascending id; the open T5 activations counted; for A1
    `metric_definitions` and its scope capability rows `FOR SHARE`; `rightsStillHold`. Only then are the states
    answered, in the order `version_not_submitted`, `active_version_changed`, `revision_not_verified`,
    `target_not_active`, `canonical_version_changed`, `conversion_unavailable` / `bound_conversion_unavailable` (the
    pair's one active row with the version's own factors, under the locks), `level_not_allowed`, `activation_open`,
    then the plain read for `source_metric_target_taken`; A2: `version_status_changed`, `activation_open`;
  - the writes: for a replacement N disabled first, then N+1 activated, N's `mapping_status` row (no request key, its
    own insert), and the keyed row last; `*_at` with `clock_timestamp()`; the reason checked once more by
    `training_load.source_metric_text_ok()` before the writes;
  - the allowlist (`classifyDatabaseError`): `23505` `…one_active_target_per_owner` → `source_metric_target_taken`;
    `23505` `…one_active_per_mapping` → `active_version_changed` with `current.activeVersionId` read after the rollback;
    `23514` with v34's three transition texts → `revision_not_verified`, `canonical_version_changed`,
    `activation_open`; G1, G2 and every other text stay a sanitized `500`;
  - the version shape gains `activatedAt` and `disabledAt` (R2), on every read and answer; the reason is never
    returned; `MAPPING_REQUESTS.find` returns `operation_id`, so the replay of a replacement names N (R7);
    `insertRequestRecord` takes a `reason`.
- **The pinned step** (`backend/src/sourceRevisionLifecycleService.js`; Q5, Q7, R8): `pinnedDecisions` disables a
  pinned `needs_review` and `active` version (`version_active` and its sentence removed); `disablePinned`'s one UPDATE
  covers both statuses; `disabledAuditRows` writes each row's real `from_status`, read under `FOR UPDATE`;
  `club_archived` covers an active club version and says "A submitted or active mapping version pinned to this
  revision belongs to an archived club, whose versions no one may change; the revision is not retired while the club
  is archived."; `activation_open` stays a refusal.
- **Scripts:** `docs/runbooks/source-metric-mapping-transitions-v43-rollback.sql` (the refusals of section 7; the T8
  lock in `ACCESS EXCLUSIVE` before its checks, the mode its `DROP TRIGGER`s need, so no lock is upgraded; the two
  triggers and functions dropped, the record removed; no row changed), `…-preflight.sql` (nine blocks; block 4 the hard
  assertion `safe_to_merge`; block 9's `advisory_locks` information only), `…-postcheck.sql` (six blocks; block 3 also
  proves each trigger calls its v43 function with its `WHEN`; block 4 hard only for no active version and no
  activation; `mappings`, `versions_total` and `mapping_audit_rows` never below the preflight's; the per-status counts
  information only, since a submission or a disable moves them) and the runbook
  `source-metric-mapping-transitions-v43.md`. G2 accepts only the database's clock: a future writer uses
  `clock_timestamp()` and the column default, and a backfill of historical transition rows would switch the T8 triggers
  off for its own transaction, as for v35.
- **Tests:** `backend/tests/source-metric-mapping-transitions-7b.test.mjs` (disposable; a rehearsal database through
  v42 and a behaviour database through v43; 17 tests): the preflight's every value and block 4 counting what it must
  stop on; v43 through the runner (exactly its two functions, two triggers and the constraint trigger's row; the
  post-check's every value); each rollback refusal; the rollback back to v42's exact catalog and v43 again; A1 plain,
  A1 replacement (N's row before the keyed row, by the INSERTs' command ids, `cmin`) and A2 from each status, with
  replays and `request_key_reused`; the router's `401` without a session; the answer order and every body rule; the
  information hiding of section 6 (a platform admin in a team workspace included; an inactive user has no session,
  `401`; the replay of an activation, a replacement and a disable from another workspace); every A1 refusal;
  decision 9; the allowlist; concurrency in both orders, **the second request always by another platform admin**, so
  it waits on a row or a transaction and never on `runWrite`'s per-user advisory lock (the test asserts the waiter's
  `pg_locks.locktype` is not `advisory`): the per-owner index race (the second activation passes the plain pre-read,
  waits on the first's `transactionid` and answers `source_metric_target_taken` through the `23505` mapping), two
  activations of one mapping, activation and disable, activation against M3-0's new version and R2's archive, against
  a conversion retirement by direct SQL, against a level removal, against L2, L4 and L5 (L4 and L5 in both orders);
  the pinned step for active versions, `club_archived` and `activation_open`; the COMMIT (verified, `outcome_unknown`
  then replayed, a definite refusal by G1 through a seam - the sanitized `500`, nothing written, the key free); a
  right lost during A1 (before a state refusal too) and during A2, and the club archived during A1 and A2 - the
  identical `404`, nothing written; G1 and G2 by direct SQL with their fixed texts; no reason sent by the suite's
  helpers, and no database text, in any answer or log line. Updated: the v39 suite's pinned-step test (an active
  pinned version is now disabled, its row from `active`), the v42 suite's check that v42 was the last test migration,
  the 7a architecture test (the gate's import), the M2 architecture test's title, and the test migration list (v43
  last).
- **Mutations:** 39 run, 38 killed by the test that names their rule - the gate and its place before the body (both
  routes), the gate admitting a club admin, the owner filter, `expectedActiveVersionId`, `expectedStatus`, a reason
  without a replacement, A2's reason, the replacement order, the keyed row last, the replay deriving `replaced`, both
  open-activation refusals, the right checked again in A1 and in A2, the state refusal after the right, the right
  check's archived club, both `23505` mappings, A1's T3 lock (without it two activations of one mapping no longer
  serialize) and A1's revision lock (without it an activation against L4 / L5 deadlocks: the v34 trigger then locks
  the revision after T3), the pinned step's active disable, its real `from_status`, its UPDATE's statuses and
  `club_archived` for an active version, each v43 branch (G1's replacement and activation branches, its reason and
  its operation; G2's reason, `performed_at`, and the lower and the upper time bound separately) and the five rollback
  refusals. **One survives as equivalent:** without the plain pre-read for `source_metric_target_taken`, the
  per-owner index answers the same code through the `23505` mapping (the pre-read is an optimization, the index the
  guarantee). Two of G1's conditions are not mutated, because no write can reach them: "another version of the same
  mapping" (v35 allows one row per version and target status) and "by the same user" (v35 makes every row's user the
  transaction's acting user, who must be the disabled version's own).
- **The level removal through the older Metrics API** (the *Nezavisni revizor*'s LOW-1): that API refuses every write
  to a canonical variable (C98, `409 canonical_variable_read_only`) before it takes any lock, and every mapping target
  is a system or club variable, so it can never remove a level of a mapping target. The race is tested as that
  catalog writes a removal (the definition `FOR UPDATE`, then the capability row; by direct SQL), in both orders: an
  activation first makes v34's guard refuse the removal; a removal first makes the activation `level_not_allowed`.

### J9. Maintaining the unit conversions — phase 7c (accepted 2026-10-30; merged and deployed, PR #293)

The proposed ★★ contract is the separate document `docs/ai/phase7c-unit-conversions-contract.md` (phase 7c of
`docs/ai/metrics-core-plan.md`): the two writes D10 names for D5, `unit_conversion_create` (`POST /conversions`) and
`unit_conversion_retire` (`POST /conversions/:conversionId/retire`), for an active platform admin in the platform
workspace only (the *Rukovodilac*'s Q1), with no edit (a correction is a retirement and a new row), the reverse pair a
row of its own (Q2) and no frontend (Q3, phase 8); and migration v47, the database actor guard C76 requires for the
new writer (the acting user on the row, the T8 chain in `source_metric_audit_revision_guard()`, the deferred audit
links, the unit-token CHECK). A retirement changes no active mapping version (D5, C34). No question is put to the
owner. Accepted on 2026-10-30 by the *Rukovodilac*'s and the *Nezavisni revizor*'s ★★ GO, with the *Rukovodilac*'s
decisions Q1–Q3 and R1–R7 (the contract's section 9).

**As built (the 7c-B pull request, PR #293: merged as `69af453` on 2026-10-30 at 18:17:43 UTC, exactly from its reviewed
head, on the owner's order naming the pull request, the v47 file and its sha256; `main` had moved before the merge by
PR #292, the central calendar's frontend and a plan document, with no migration and no shared file; deployed by the
owner on `69af453` (a manual deploy), and the *Rukovodilac*'s smoke saw `/api/health` serve it with `ok: true` three times in a row and
the conversion routes answer `401` without a login; v47 directly confirmed on the production database by the owner's
read-only post-check, all five blocks):**
- **Migration v47** (`migrations_v2/202610301700_training_load_v47_unit_conversion_guards.sql`), as section 6 of the
  contract specifies:
  - the trigger `unit_conversions_v47_actor_guard` (function `unit_conversions_actor_guard()`);
  - the conversion branch in `source_metric_audit_revision_guard()` (v39's body otherwise byte for byte);
  - the unique index `source_metric_audit_v47_conversion_once`;
  - the deferred links `unit_conversions_v47_audit_link_insert` / `_retire` (functions `unit_conversions_create_link()`
    / `unit_conversions_retire_link()`);
  - the CHECKs `unit_conversions_units_are_tokens` and `unit_conversions_factors_normal_form`, with the new function
    `source_metric_factor_pair_normal(numeric, numeric)`.
  - Rollback, read-only preflight and post-check: `docs/runbooks/unit-conversion-guards-v47-*.sql`; runbook
    `docs/runbooks/unit-conversion-guards-v47.md`.
- **The service** `backend/src/unitConversionService.js`: `mayMaintainConversions`, `createConversion`,
  `retireConversion` and the paged `listConversions` (moved out of `sourceMetricMappingService.js`, whose
  `LIST_CAPS.conversions` is gone). The routes are in `backend/src/routes/sourceMetrics.js`.
- **Choices inside the contract:**
  - the `GET /conversions` cursor names the last row by its id only: rows are never deleted (v34), so an id always
    finds its place in the order. A cursor naming no row, or an unknown parameter, is `400 invalid_query` (before 7c
    the route ignored a query);
  - the retirement's reason is checked once more by the database's text rule inside the write, as M2b's acts do.
- **Departures from section 8 of the contract, in the safer direction:**
  - **item 13:** the M2 and 7b suites write their conversion fixtures through v47's guarded path instead of switching
    v47's triggers off. The shared fixture `backend/tests/support/unit-conversions.mjs` sets the acting user and
    writes the audit row, every trigger on, so no trigger is switched off anywhere. The M1 suite stops at v34, and the
    v39 suite's raw conversion row is planted on its v38 / v39 rehearsal database, so neither meets v47. Each of the
    fixture's writers, the statement helpers included, checks first that it runs on a disposable database. The M2
    architecture test names the new writer and asserts that no module of `backend/src` runs `disable trigger` or sets
    `session_replication_role` (the *Rukovodilac*'s note (ii));
  - **M2b's test 2** expected `unit_conversion_create` to be refused as an action with no writer. Since v47 that action
    has its chain, so the test now expects v47's "must follow its own conversion change" refusal; `source_metric_create`
    keeps the "no writer of this action exists yet" case;
  - **M2's test 9** stored a `(1, 4)` row to reach `createVersion`'s `409 conversion_not_normal`. Since v47's CHECK no
    row outside the normal form can exist, so the test now shows the database refusing that row and the pair answering
    `conversion_unavailable`. `conversion_not_normal` stays in `createVersion` as a backstop that no stored row can
    reach while v47 holds;
  - **the rollback (section 6.7)** takes the audit table in ACCESS EXCLUSIVE, not SHARE ROW EXCLUSIVE: its DROP INDEX
    needs it, and taking it at once (in v47's order) avoids an upgrade later;
  - **item 9:** test 15 shows the activation's `409 conversion_unavailable` and the version left `needs_review`; v34's
    own refusal of an activation without an equal active conversion is M1's test 22, which v47 does not change.
- **Recorded, not built (the internal reviews' LOW notes):**
  - a conversion's `created_at` is not pinned to the transaction's time at INSERT (only `retired_at` is), as no M1
    table pins its creation time;
  - v47's INSERT branch also checks the basis. No behaviour test reaches that condition: BEFORE triggers fire in name
    order, so v34's `unit_conversions_guard` runs before `unit_conversions_v47_actor_guard` and refuses a creator who is
    not an active platform admin with its own `42501`. Removing the condition (measured for the 7d-B pull request) is
    caught only by the catalog tests 2–4 of `unit-conversions-7c.test.mjs` (the body's
    md5 in the post-check and the rollback's body check). It stays as a second line in case v34's guard ever changes
    (corrected in the 7d-B pull request: the note said only that v34's refusal comes first);
  - the audit guard's "once" lookup may scan the (small) audit table in a generic plan; the unique index is the
    physical guard;
  - a retired conversion's id is accepted as a `GET /conversions` cursor, so paging stays stable across a concurrent
    retirement.
- **Tests:** `backend/tests/unit-conversions-7c.test.mjs` (18 tests, disposable databases; test 1 runs the preflight's
  block 4 on every pair test 5 compares, test 17 pins full pages of 100 and the rest), with 33 mutations of the
  service, the routes, v47 and the rollback, each killed by a behaviour test, plus the M2 architecture mutation.

### J10. Activating a mapping version on a team binding — phase 7d (accepted 2026-10-30; 7d-B merged and deployed, PR #295)

The proposed ★★ contract is the separate document `docs/ai/phase7d-mapping-activations-contract.md` (phase 7d of
`docs/ai/metrics-core-plan.md`), reviewed with J9 in one round: the writers of T5, `POST /activations` (one version on
explicitly listed bindings, one operation), `POST /activations/:activationId/end` and `GET /activations`; for an active
platform admin and, since C106, the active admin of the club that owns the binding; D6's steps in A1 and A2 and O5's
in the revision lifecycle's pinned step, replacing 7b's `activation_open` refusal (R4 of J8); and migration v48 (after
v47), the database actor guard C76 requires, with the `club_admin` basis C106 adds. D3's prepared replacement in L4 is
proposed as its own pull request, 7d-C. No open owner question blocks it.

**As built (PR #295, merged as `e915a5b` on 2026-10-30 at 22:07:33 UTC on the owner's order and same-day preflight,
deployed by the owner by hand; v48 directly confirmed on the production database by the owner's read-only post-check,
all six blocks as expected, with no activation yet; `CURRENT_STATE.md` holds the record; a known nit: the v48 file ends
with an extra blank line, kept as merged):**
- **Migration v48** (`migrations_v2/202610301900_training_load_v48_mapping_activations.sql`), as section 6 of the
  contract specifies:
  - the function `source_metric_binding_club(uuid)`;
  - T5's two basis CHECKs and its table comment;
  - the T5 insert and update guards (v34's bodies with the acting user, the derived basis, the binding's club and
    `ended_at = now()`);
  - the deferred links `source_metric_activations_v48_audit_link_start` / `_end` (functions
    `source_metric_activations_start_link()` / `_end_link()`);
  - `source_metric_audit_row_ok`, v34's T8 insert guard, v35's T8 actor guard and v47's revision guard with their
    activation branches;
  - the unique index `source_metric_audit_v48_activation_once`.
  - Rollback, read-only preflight and post-check: `docs/runbooks/mapping-activations-v48-*.sql`; runbook
    `docs/runbooks/mapping-activations-v48.md`.
- **The code:**
  - `backend/src/sourceMetricActivationService.js`: S1 `startActivations`, S2 `endActivation`, S3 `listActivations`;
  - `backend/src/sourceMetricActivationSteps.js`: the T5 steps S1, A1, A2 and the pinned step share - in a module of
    their own, so the M2 service and the revision lifecycle import them without an import cycle;
  - `backend/src/sourceMetricAccess.js`: `mayManageActivations`, `activationInScope`, `bindingClubHolds` (section 7);
  - the D6 steps in `sourceMetricMappingService.js` (A1, A2) and `sourceRevisionLifecycleService.js` (the pinned
    step); the routes in `routes/sourceMetrics.js`.
- **Choices inside the contract:**
  - S1's version and field are checked once, before the per-binding pass (they are one version and one field for
    every binding); the pass then names the lowest failing binding;
  - an activation's `basis` in an answer is its activated basis;
  - S3 takes `bindingId`, `versionId` or both; a cursor names the last row's id only;
  - A1 with `activations: []` is the same request as none (the same request hash), so a replay of an A1 made before
    7d still replays (obligation (iv));
  - A1 checks and writes its listed starts after it has ended N's open activations in the same transaction, so N+1
    restarts on N's own binding (test 9).
- **Departures from section 4, in the safer direction:**
  - **S1's open-row conditions** are pre-read under S1's locks, so an S1 that meets an S2 still holding the same row
    answers `activation_exists` at once, before any wait (section 5's row "S1 against S2" describes a wait at the
    unique index); after the S2 commits, S1 starts;
  - **A1's listed bindings** are locked and checked after A1's status changes, exactly as section 4.3's write order
    says; a refusal there rolls the whole A1 back.
- **The 7b and v39 suites:** their "Phase 7d simulation" fixtures keep their raw T5 rows, now with a real team (the
  `activation_end` audit row of an end references it), and the cases that expected `activation_open` now expect the
  ends (A1's replacement, A2, the pinned step). The M2 architecture test names the T5 writers.
- **Recorded, not built (the internal reviews' LOW notes):**
  - a start's `activated_at` is not pinned to the transaction's time at INSERT (an end's `ended_at` is), as no M1 table
    pins its creation time (7c's note on `created_at`);
  - S3 with `state=ended|all` and a `versionId` has no index for ended rows by version (v34's
    `source_metric_activations_open_version_idx` is partial); a plain index on `(mapping_version_id)` when T5 grows;
  - preflight block 5 counts every binding whose connection is not club-owned, ended ones included, so it can only
    over-alarm;
  - a club admin granted the platform admin role after the request's rights check gets a sanitized `500` (v48's `42501`),
    not `try_again`; nothing is written (v35's rule, C79; the runbook says so);
  - the version-driven ends write the basis `platform_admin` as a constant, because A1, A2 and the pinned step admit only
    a platform admin; the code comment names the two places to change if they ever admit another basis.
    **Superseded by J14 (C126, accepted 2026-11-02; in force once 7h-B is merged and v52 deployed):** the version-driven
ends carry the caller's basis (J14 sections 2.4 and 7).
- **Tests:** `backend/tests/mapping-activations-7d.test.mjs` (14 tests, disposable databases), with 96 mutations of
  the services, the routes, v48 and its rollback (section 10 item 10 and more). 95 are killed by a behaviour test,
  among them the early checks of S1, S2 and S3 that stand before a locked check. Test 13 kills those: the early
  check answers the identical `404` at once while a row the locked step needs is held elsewhere, where the locked
  step would wait and answer `try_again`. One is equivalent: the route's own gate before `startActivations`, whose
  first line is the same gate, while `resolveMappingAdmin` returns no context that the gate refuses (test 13 pins
  the gate itself). The PR names the list.

### J11, J12, J13. The aggregate preview, the extractor registry, ending a held source instance — phases 7e, 7f, 7g (contracts; J11, J12 and J13 built)

Three proposed ★★ contracts, reviewed in one round on the *Rukovodilac*'s order of 2026-10-30 (queued at 18:31:50
UTC); their implementations stay separate pull requests:
- **J11, 7e** — `docs/ai/phase7e-aggregate-preview-contract.md`: `GET …/mappings/:mappingId/versions/:versionId/preview?candidateId=…`,
  the count of athletes with a value, min, max and the units before and after over one saved candidate, for the
  mapping admins of 7d within 7d's scope rule; the identical 404 before `snapshot_expired`. **No migration.** After
  7d-B and 7f-B. **Built by 7e-B**, merged and deployed (PR #303, `e6ca433`; J11 section 12, "As built"; J1 row 9).
- **J12, 7f** — `docs/ai/phase7f-extractor-registry-contract.md`: one code extractor per seeded `rest_v1` field,
  keyed by `(source_system, api_family, source_metric_key)`, `source_metric_unsupported` and
  `parameters_unsupported` at T4 create and A1 activate; it closes J7's obligations for the zone keys; two teams with
  different zones use two canonical variables. **No migration.** It proposes 7f before 7e (the preview reads through
  it). **Built by 7f-B**, merged and deployed (PR #301, `59c2192`, deployed with `be0fe1b`; J12 section 11, "As built"): the two refusals also stand at A1, after
  the right and the state refusals. **Amended by G2** (J12 section 12; `docs/ai/gpexe-field-inventory-plan.md`
  section 9): the generic plain entries of a field created by route C, the pinned set the check, the retention run and
  the supersede step keep in the stored snapshot, and the club board's guard on a created unproven field.
- **J13, 7g** — `docs/ai/phase7g-source-instance-end-contract.md`: D9's operation (`source_instance_end`) for an
  active platform admin in the platform workspace, with a reason, refused while the instance is in use, under the
  owner team's import lock; a guard on the v11 `state` and the T8 chain in a migration written after v48 is merged
  (v49 if none comes between; v49 is the calendar's, PR #298, so it is v50). **Built by 7g-B**, merged and deployed
  (PR #305, `5a2b39d`; v50 directly confirmed on production; J13 section 12, "As built"; J1 rows 10, 11): the routes, `backend/src/sourceInstanceEndService.js` and migration
  v50 (`migrations_v2/202610311200_training_load_v50_source_instance_end.sql`, which also keeps a dashboard series
  pinned to an ended instance editable: J13 section 12, item 17), dormant until M4 writes T7 keys.

**The owner's decisions** of these phases (J11 section 0.1; C107–C109), decided on 2026-10-30: OD1 team-relative
zones (not now; two canonical variables), OD2 the preview's fields, OD3 the minimum count of athletes (3), OD4 bounds
on a system mapping (yes), OD5 the shape of D9's operation (the narrower reading), OD6 a club's admin approving its
club's mapping versions (phase 7h), OD7 a club taking system variables into its own set (phase 7i).

The owner-run procedure for the unit evidence of C97 (no GPEXE request by the executor, the stored snapshots read
with read-only SQL and compared with the GPEXE UI) is `docs/runbooks/gpexe-c97-unit-evidence-owner-procedure.md`.

### J16. The Mappings screen — the minimal phase 8 (accepted; built in 8-B, PR #309)

`docs/ai/phase8-mappings-screen-contract.md`, proposed on 2026-11-01 on the *Rukovodilac*'s order and accepted by it
the same day with R1–R19 as recommended (merged as PR #308); its section 15 records the 8-B pull request as built,
merged as PR #309 (`a0b4436`).
The "Mappings / activations" bullet of section H as a guided flow of three steps (the field, the variable, the unit and
the details),
the mapping's detail with submit, activate, replace and disable, teams switched on and off by name, and the preview
over a saved session with its *Not confirmed for import* mark. Frontend only, over the routes of J1, J8, J9 (reads), J10, J11 and
J12's `extractorAvailable`: no API change, no migration. J14 and J15 stay reserved for 7h and 7i.
(Since filled: J14 and J15 below, accepted on 2026-11-02.)

### J14. A club's admin activates, replaces and disables its club's mapping versions — phase 7h (accepted, C126–C131)

`docs/ai/phase7h-club-admin-mappings-contract.md`, proposed on 2026-11-02 on the *Rukovodilac*'s order, merged as PR #333
(`f0578a7`) after both ★★ GOs, and accepted by the owner the same day (turn `95c006f2`, C126). The five layers that refuse A1
and A2 to a club admin today, and what 7h-B changes in each: migration v52 (two T4 CHECKs, four function bodies under md5
preconditions, the T4 table comment, T4 locked with `nowait`), the service (`mayTransitionMappings`, the version-driven ends
with the caller's basis, `rightsStillHold`'s club-admin re-check users first), and the Mappings screen's predicate. Its
section 13 lists what it amends here; each place carries its mark. Not built; the order of the pull requests is 7h-V →
7h-B → 7h-F and the lock-order pull request in either order → 7i-B after the lock-order pull request (C131, J15's
R13, the *Rukovodilac*'s order event `783e3591`).

### J15. A club uses, copies or hides a system variable — phase 7i (accepted, C132–C140)

`docs/ai/phase7i-system-variables-club-contract.md`, proposed on 2026-11-02 on the *Rukovodilac*'s order, merged as PR #334
(`93f3661`) after both narrow ★★ GOs, and accepted by the owner the same day (turn `95c006f2`, C132). Use as is (C106),
copy to own (one atomic act, at most 10 mappings, a typed link per copied version — J18's Q14, option one) and hide per
club, with its own migration after v52 and J18's; the hide lock and its position on every path (section 5), the switch of
a team to the copy without a gap (after 7h-B). Its section 14 lists what it amends here; each place carries its mark. **7i-B1** (migration v53, the backend and the routes; copy, hide, show and the move to the copy as an API only until 7i-B2, the screen) is merged as PR #352 (`26b6c8bc`) and deployed on 2026-11-04; v53 (`202611041000_training_load_v53_system_variables_club.sql`) is directly confirmed on production by the *Rukovodilac*'s read-only post-check (J15 section 17).

---

### J17. The importer through mappings (M4) and the first controlled import (M6) — phase 9 (accepted by the owner on 2026-11-01; merged as PR #311)

`docs/ai/phase9-importer-mappings-contract.md`, proposed on 2026-11-01 on the *Rukovodilac*'s order and merged as PR #311
(`798d355`) after both ★★ GOs, and accepted by the owner on 2026-11-01 (turn `e34ccb50`, relayed by the *Rukovodilac* and checked; O1, O3–O6, O8, O9 and O11–O16 as recommended; O10 in turn `bdb881f2`; J17 section 12.3): the writer path in
the lock order, a value's identity and preview version 3, the codes of section F as built, the characterisation test,
switch conditions 2 and 3 (9-0), and M6's numbered red-zone steps for the owner. It also proposed amendments of this
document, now recorded as 9-B builds them (C57's and D's as-built notes, section F and its audience list, the J M4 row;
J17 section 16; merged as PR #326 and deployed): the wording of C57 and of D's lock order for the approval
(its R5: the candidate and the team lock first, the team and club `FOR SHARE` after it, the binding before the
registry, the Metrics Core connection `FOR UPDATE` where D says `FOR SHARE`, the approver's rights after the registry), the
J M4 row's "the stored candidates turn *changed* exactly once" (its R13, section 7.1), and section F: the code
`no_mapped_values` in place of `nothing_to_import` for a session with no mapped value (its R4), `unexpected_unit` as
`source_shape_mismatch` (its R7) and the audience list
with the platform-admin-only instance codes (its R18, section 6.1). Amended on 2026-11-01 for the owner's decisions C110 (form B in the pilot) and O2 (its section 12.3). 9-0 is merged as
PR #322 (`8fa0ea7`); 9-B is built in its pull request and recorded in J17's section 16, "As built (9-B)".

### J18. Mapping by drag and drop (C112) — accepted (C113), started (C122)

`docs/ai/c112-drag-mapping-contract.md`, proposed on 2026-11-01 on the *Rukovodilac*'s order: status Proposed,
documentation only, code only after phase 9 and after the owner accepts it. One board per team for the team's club
administrators, a stored two-athlete confirmation as the evidence, and the switching-on of system mappings; C112's
questions (a)–(d) answered as recommendations; owner questions Q1–Q14 (decisions C113–C125 once decided; Q12 is
J17's O16) and *Rukovodilac* items R1–R9. Nothing it proposes is recorded in this document as decided until the owner accepts it.
J19 is proposed for C111.

**Answered 2026-11-04:** Q1–Q14 are decided as C113–C125 above; the status line of the contract is amended by its next change.

**Refreshed 2026-11-12 (18-A2, documentation only; nothing built):** the contract's status is Accepted and started, and
its section 15 brings it to `main` at `cc20f632`: what changed since `c930cde1` in the files and migrations it cites
(7h, 7i, 9-B, LO-1 and LO-2 are in; the bodies it replaces are v52's, v48's and v50's; the hide lock; a candidate's
`import_undone_at`; the mapper's team time zone), the *Rukovodilac*'s R1–R9 of 2026-11-12, and the slices as they are
built. J18 has **two** migrations, each the next free number when its pull request is opened: M-A with 18-1 (the three
evidence tables, their guards, T8's column and actions, the removal function) and M-B with 18-3 (the gate on a club
admin's activation of a version without parameters, which accepts a checked row or v53's copy link), so the refusal
never reaches production before the board's backend. 18-P and section 5.7's T2b columns are not built by them: C114
changed that form, and it gets its own amendment and migration later. C121's "change while no value is written" is a
separate slice after 18-4, with its proposal first. The paragraph above describes the proposal as it stood.

**18-1, migration M-A (v65), as built** (J18 section 15.7; verified against `c16f0047`; applied only on the owner's
order): `migrations_v2/202611121800_training_load_v65_source_metric_confirmations.sql` adds
`training_load.source_metric_confirmations` (T9), `source_metric_confirmation_sessions` (T9s) and
`source_metric_confirmation_items` (T9i) with their guards, `remove_expired_confirmation_values(p_limit)`, and on T8
(section D10) the nullable `confirmation_id`, the actions `mapping_confirmation`, `confirmation_values_expired` and
`confirmation_values_erased`, two CHECKs, one index and the four bodies (v52's row shape and actor guard, v48's insert
guard, v50's revision guard) with the new lines marked. D10's "no value-bearing column" holds: `confirmation_id` is a
typed link. No code writes these tables before 18-3, and the gate is M-B.

**18-2, the board's reads, as built** (J18 section 15.8; verified against `308320c7`; backend only, no migration): four `GET` routes of the metrics
router (`/board`, `/board/placement`, `/confirmations`, `/confirmations/:confirmationId`), the pure module
`backend/src/sourceMetricBoard.js` (display registry version 1, the pair rule, the placement hash) and
`backend/src/sourceMetricBoardService.js`. The mapper gains `gpexeLevelValuesKeyed`, the 7e raw read with each
athlete's internal key, called by the board only. The one write is the expiry batch of v65 before a History read.

**18-3, the board's writes and migration M-B (v66), as built** (J18 section 15.9; verified against `60e3a0c0`; v66
applied only on the owner's order, in the joint deploy with 18-4): `POST /confirmations` (the save, one transaction:
`backend/src/sourceMetricBoardSaveService.js`, a writer of T3, T4, T5, T8 and the three confirmation tables),
`POST /confirmations/:confirmationId/erase-values` and `POST /confirmations/expired-values/remove`
(`sourceMetricConfirmationAdminService.js`), the scheduled removal (`sourceMetricConfirmationRemoval.js`), and
`migrations_v2/202611131000_training_load_v66_club_activation_confirmation_gate.sql`: one trigger on T4 that lets a
club admin activate a version of a field without parameters only with a checked confirmation row of the same
transaction or a v53 copy link (`409 confirmation_required` otherwise). The mapper's keyed read is
`gpexeSessionValuesKeyed`, one plan for all columns of a board read.
 The flow of the import itself (the daily screen, the per-team switch, suggested athlete pairs, the guide and the in-app correction) is J19, `docs/ai/gps-import-flow-contract.md`, proposed on 2026-11-04.

### J21. Calculated variables (C141–C150): steps 1–3 as built — v77, v78, the writer and the screen

**Shape.** `metric_definition_versions.calculation` (jsonb, v77): null for an ordinary variable; for a calculated one exactly
`{"kind": "sum", "inputs": [2-10 distinct lower-case definition ids]}` in the admin's order (CHECK
`metric_definition_versions_calculation_shape`). Out of step 1: ratios, weights, per-minute values, OptiMove's own zones,
windows over several sessions, nesting, unit conversion between inputs, estimates as inputs, partial sums, recalculating
history, a switch per team.

**Step 4, ratio and difference (v79): proposed, not built.** The plan and the dashboard contract (period ratio = sum of
numerators / sum of denominators, the counts, the errors) are in `docs/ai/calculated-variables-v79-plan.md`.

**The database (v77; runbook `docs/runbooks/calculated-variables-v77.md`).**
- *Version guard* (BEFORE INSERT on `metric_definition_versions`): a variable is calculated from its version 1 or never; a
  calculated version is numeric with no bounds (a condition is allowed as stated data, not checked against the inputs
  in step 1 - the *Rukovodilac*, 2026-11-18); it is a system or club variable; every input is another
  active variable of the same owner (a system variable takes system inputs; a club variable its own club's or system ones),
  numeric, not calculated, with the calculated version's unit exactly and every level it has (session / component, never
  day); a new version of an input keeps its unit and type while a calculated variable's current version uses it. The inputs
  are locked `FOR SHARE` in id order and the variable's own row `FOR NO KEY UPDATE`, so a unit change of an input and a
  calculation over it wait for each other (an import's `FOR KEY SHARE` never waits).
- *Level guard* (`metric_definition_scope_capabilities`): a calculated variable gets only a level all its inputs have and keeps
  at least one; an input keeps a level a calculated variable using it has. It locks as the version guard does (the
  definition's own row `FOR NO KEY UPDATE`, the inputs `FOR SHARE` in id order), so a level change and a calculation over the
  same variable wait for each other.
- *Mapping guard* (`source_metric_mapping_versions`): a calculated variable is never a mapping target.
- *Value guard* (BEFORE INSERT on `metric_values`): a value of a calculated version is `is_derived`, `derived_rollup`,
  `complete`, `computed_by_ref` exactly `{formulaVersionId: <its own version>, inputValueIds: [...]}` with one non-derived
  value per input on the same occasion (so the same athlete, event and level), and `value_numeric` equal to their sum; any
  other value of a calculated variable is refused, and a formula reference on an ordinary value too. The calculated row comes
  after its inputs (a later statement or a later row of the same one). No writer exists yet (PR 2).

**The API** (`backend/src/canonicalVariableAdminService.js`, the M3-0 routes, no new route):
- `POST /variables` and `POST /variables/:id/versions` take an optional `calculation` (`{kind: "sum", inputs: [ids]}`); with
  one, `minValue` and `maxValue` are `400 invalid_body`; a `condition` (the three shapes) is stored as stated, and the
  Variables screen says beside it that it is the maker's statement, not checked against the inputs yet. It joins the request hash only when sent, so every
  earlier request replays unchanged. The inputs are read and locked `FOR SHARE` before the rights (a new version's order:
  definitions, then the role, user and club rows) and checked: `409 calculation_input_unavailable` (missing, archived, or not
  readable by this owner - another club's reads exactly like a missing one), `calculation_input_calculated`,
  `calculation_unit_mismatch`, `calculation_level_mismatch`. A create writes the levels before the version (the guard reads
  them). A new version keeps the kind (`409 calculation_kind_fixed`); an input's unit change while a calculation uses it is
  `409 variable_used_by_calculation` (the guard's text is the backstop, mapped to the same code).
- Reads: a version's `calculation` is null or `{kind: "sum", inputs: [{id, key, label}]}` in the formula's order; the reduced
  view of a team workspace says only `calculated: true|false`.
- A calculated variable is no mapping target (`notReadyCodeOf` → `canonical_calculated`, on `/targets`, a mapping version and
  the variable's `mappingTarget`; the database refusal maps to the same code), takes no column on the drag board
  (`placeable: false`, `target_not_usable`; 18-3 test C1) and is not copied into a club in step 1
  (`copyUnsupportedReason` → `calculated`). The estimates leave it out in PR 2: their list names only variables with values
  in the session, which a calculated variable first has once PR 2 writes them, so its test goes there.

**Tests:** `backend/tests/calculated-variables-v77.test.mjs` (disposable; the migration's preflight / apply / post-check /
rollback / re-apply and the rollback's refusal; create, replay, every refusal, a club's calculated variable, a coach's view,
new versions, the mapping refusal through the API and the database, the version and level guards with the shape and the owner
rule on raw rows, the value guard with zero as a value, and three races: an input's unit change against a calculation over
it in both orders, and an input's level removal against it) and `source-metric-board-save-18-3.test.mjs` test C1 (the
board). The reduced view's key lists of the R2 and PR-1b suites gain `calculated`. Known limits: a club's calculation over a
system variable blocks a later unit change of that system variable (`variable_used_by_calculation`, without naming the club);
an input archived later stayed in a stored calculation and a manual write naming a calculated variable answered a sanitized
500 - both closed in PR 2a (below). The backend reads the column through `to_jsonb(v.*)` (the suites that pin
an earlier schema run the current code, and a deploy runs the migrator first); a plain column read is the cleanup once every
suite reaches v77.

**PR 2a - a sum adds only amounts (the owner's rule of 2026-11-18), as built in the API** (`canonicalVariableAdminService.js`,
`trainingLoadMetricsMeasurements.js`; tests 7 and 16-18 of the same suite):
- an input's current version must be combined by Sum (`daily_aggregation_method = 'sum'`, the only day rule Metrics Core has:
  v10's CHECK `sum` / `avg` / `max` / `last` / `none`): any other is `409 calculation_input_not_additive` with a sentence that
  names the first such input in the formula's order and why ("Maximal running speed is a highest value, not an amount; it
  cannot be added up.");
- a calculated variable's own day rule is Sum: the body may leave `dailyAggregationMethod` out (stored as `sum`), anything
  else is `409 calculated_day_rule_fixed`; an ordinary variable still states it;
- an input's new version keeps Sum while a calculated variable's current version uses it (`409
  calculation_input_day_rule_in_use`, naming that variable), as its unit already did;
- an input of an active calculated variable is not archived (`409 calculation_input_archive_in_use`, naming it, for every
  basis); once the calculated variable is archived its inputs may be;
- a manual measurement or correction naming a calculated variable is `409 calculated_variable_not_entered` ("OptiMove
  calculates this variable from other variables, so its value cannot be entered by hand."), never a 500.
- a calculated variable is restored only while every input is active (`409 calculation_input_not_active`, naming the
  archived input).
The database twins are migration v78 (`migrations_v2/202611181100_training_load_v78_calculated_variables_additive.sql`, in
PR 2a by the *Rukovodilac*'s decision A; runbook `docs/runbooks/calculated-variables-v78.md`): v77's version guard replaced
(md5 precondition) with the three day-rule checks, and a `BEFORE UPDATE OF state` guard on `metric_definitions` for the
archive and the restore; the API maps their messages to the same codes. Migration numbers after it: v79 ratio and difference,
v80 zone match (the *Rukovodilac*, 2026-11-18). Overlap of two inputs (e.g. zone 3 and "above 25 W/kg") is not checked:
PR 3's screen says so before Save, and zone match refuses overlapping conditioned inputs once ranges are stored.

**PR 2b as built (the import writer, no migration; C142-C146, C148).**
- **Where the values come from:** `backend/src/calculatedValues.js`. `writeCalculatedValues` writes, in one statement per
  occasion, every calculated variable that applies to it: active; owned by OptiMove or by the team's own club; not hidden by
  that club (7i, `metric_definition_club_hides` with `shown_at` null); with the occasion's level (`full` is the scope level
  `session`, `drill` is `component`); and every input with a non-derived value on the occasion in the calculated variable's
  unit. Anything else writes nothing for that variable: a missing input is no value, never a partial sum (C142, C145). The
  arithmetic is the database's (exact numeric), so v77's value guard always agrees. The row is `is_derived`, role
  `derived_rollup`, coverage `complete`, `computed_by_ref` `{formulaVersionId, inputValueIds}` in the formula's input order.
  Each kind is one entry of `KINDS` (today `sum`); v79's ratio and difference are new entries.
- **The importer** (`gpexeImportWriter.js`) reads once per import, under the team lock, the levels at which a calculated
  variable applies to the team (`calculatedLevels`), and calls the writer right after an occasion's T6 rows, in the same
  transaction, for every occasion it writes at such a level: created, corrected, supplemented, needs_review,
  stale_resend_ignored. A team with no calculated variable (today's production) sends one statement more per import, none per
  occasion. A caller that does not pass that set fails closed (`calculation_context_missing`). The current occasion is never
  left with a stale value.
  The re-import compares non-derived rows only (`importResult`'s current values, so `isPureSupplement` is unchanged).
- **The preview** (`gpexeImportPreview.js`) reads the calculated entries inside its savepoint, after the import it rolls back,
  in one statement for the occasions this import writes (`calculatedForOccasions`): such a result gets
  `calculated: [{metricDefinitionId, label, value, unit, missingInputs}]` only when a calculated variable applies, so every
  other preview and its hash are unchanged. An `unchanged` or `*_already_recorded` result carries no entry (its occasion is as
  it was); the current-state comparison reads non-derived rows only. A missing
  input is named per athlete (C142). The labels are of system or own-club variables only, so the audience projection names
  nothing new.
- **The undo** (v57/v76) removes the calculated values with the rest of the session, in its own transaction, and the deletion
  log counts them; the fresh candidate it leaves imports them again (C148).
- **The estimates** never propose, save or compute a calculated variable: the measured values they read are non-derived only.
- **A correction of an imported occasion** (`/occasions/imported-correction`, `trainingLoadMetricsMeasurements.js`) carries
  the inputs only: the complete-set check and the other three source-identity paths compare non-derived rows; the new
  occasion gets its calculated values again from the corrected inputs, in the same transaction (team events only). A body
  naming a calculated variable stays `409 calculated_variable_not_entered`, nothing written.
- **The dashboard** (`trainingLoadDashboardQuery.js`): a calculated variable's own value (derived, `derived_rollup`, of a
  version with a calculation) is that variable's only value, so its series reads it under every aggregation-role policy; any
  other `derived_rollup` value keeps the policy's rule, and no other series changes.
- **The athlete never sees a calculated value** (the *Rukovodilac*'s step-1 decision; the owner's rule that an athlete sees
  only what was really measured; the *Nezavisni revizor*'s MEDIUM-1 on PR #617). Every athlete-self read leaves out a value
  that is derived and of a version with a calculation, on the server, with no name or unit of the variable left in the
  answer: the activity detail (`trainingActivityResults.js`, before `variableNamesById` is built), one occasion and the
  results (`trainingLoadMetricsMeasurements.js`, by `calculatedValueSql`), and her own dashboards
  (`trainingLoadDashboardQuery.js`: the athlete workspace drops the facts, so no role policy can admit them). Checked and
  carrying no metric value, so unchanged: the athlete's activity list, the calendar's counts (`routes/trainingLoad.js`,
  whether a participant has data and duplicates per variable: a calculated value exists only beside its measured inputs,
  so neither count changes), the weekly and today reads, the athlete home, and the roster (staff only).
- **The import check** (`docs/runbooks/gpexe-import-check.sql`): blocks 11-13 count the imported (non-derived) values only,
  and block 11 shows `calculated_values` apart (they have no T6 row). New sha256 `f7c8075d445c461b`.
- **Tests:** `backend/tests/calculated-variables-2b.test.mjs` (writer and preview: first import, corrected and needs-review
  occasions, a missing input, own-club and hidden variables), `calculated-variables-2b-routes.test.mjs` (through the real
  routes: import, undo and re-import, estimates, the correction, the dashboard under every policy and a non-calculated derived
  value; test 5, the athlete's four reads against the coach's; test 6, an input value in another unit is never added and is
  named as missing), `gpexe-import-check-sql.test.mjs` test 6; mutations of the estimates filter, the correction's recalculation and its
  input-only comparison, the dashboard admission (both directions) and the check's two filters, all killed.
- **No backfill (as built; a backfill is a separate decision):** a calculated variable applies to the occasions written
  after it exists (or after its club shows it again). An occasion imported before keeps no calculated value: a re-import of
  the same content is `unchanged` and writes nothing, and its preview carries no entry. The same holds for a new version of a
  calculated variable. A dashboard therefore shows no value of it for sessions imported earlier.
- **Recorded, not built:** an import in flight takes no lock on the calculated definition, so one archived, hidden or
  re-versioned at the same instant may still get one value under the version current in the import's snapshot (immutable
  and valid; v78 already keeps its inputs from being archived): accepted, since `FOR SHARE` on it would lock against v77's
  order (db-reviewer, LOW). The undo's removed-value count includes calculated values (correct; the import check shows them
  apart). Re-pointing an input's `current_version_id` to an older version of another unit is not guarded
  (v78's runbook, LOW-1 of 2a): the writer compares each input value's unit with the calculated variable's, so such a value is
  left out, never added. The older catalog API cannot reach v78's guards (it refuses system and club writes, C98, and inputs
  are system or club only), so its 23514 mapping (LOW-2 of 2a) needs no code. `correctSourceIdentityOccasion` and the resend
  path (no route) compare non-derived rows but do not recalculate; a route that uses them must call the same recalculation.

**PR 3 as built (the screen, no migration; C141, C150).**

- **New variable > What fills it:** *Measured* (as before) or *Calculated by OptiMove* (create only). A calculated variable
  takes a unit and its levels, never a day rule or allowed values (the server's sum; the form says so). *Adds up* lists, by
  name, the variables that can be added (the workspace's own and, in a club, OptiMove's; up to 10 pages each, hidden ones
  included): ticked in order, 2 to 10. The rest sit in a closed *Cannot be added up (N)* list with the reason (itself
  calculated, not a number, a highest value, no unit yet, another unit, not recorded for a chosen level). No formula is ever
  typed. Below the form: the from-now sentence (*Calculated for sessions imported after this variable was made. Sessions
  imported earlier stay without it.*), per team, no overlap check, athletes do not see it. A new version of a calculated
  variable preselects its inputs. v77 / v78 refusals read as the server's sentence plus *Nothing was saved.*
- **Where an empty value shows:** a session's results table names a calculated column (*X is calculated by OptiMove from
  other variables …*), and its empty cell has the label *Not calculated here: the session was imported before this variable
  was made, or one of the variables it adds up has no value or is not switched on for this team.* A dashboard widget of a calculated variable carries *X: Calculated for sessions imported after this
  variable was made.* (`frontend/calculated-text.js` holds the sentences.)
- **Athlete workspace (the Rukovodilac's LOW 2 of 2b):** outside a known staff workspace (platform, private coach, club,
  team; an unresolved one included, fail closed) `GET /api/training-load/metrics/definitions` leaves out every definition
  whose current version has a calculation; `/definitions/:id`, `/definitions/:id/versions` and hide / unhide
  (`/definitions/:id/hide`) answer the 404 of a missing id and write nothing; `/structure-links` leaves out a link to one;
  `isMetricVisibleToDashboard` refuses one on an athlete's board (the same 404); a template cloned into an athlete's
  workspace leaves such a series `unresolved` (its key hints are resolved without it; a legacy series without hints is not
  copied, reported `omitted`). Staff lists carry `calculated`, and the dashboard's picker keeps it.
- **Source fields, the plain row:** a human name first (*Top speed*, *Total distance*, *Duration*, *Brake events*, *Burst
  events*) with GPEXE's own name under it; the unit; one state (*In use for First team …* / *Ready to use* / *Not available
  yet*); one next step. Evidence words only behind *Show technical details*. The five parameterized seeds sit in a closed
  *Zone sets and threshold events: not available yet* group. `GET /fields` carries `inUse {teams, count}`: open activations on
  active teams of active clubs, up to three names, a club admin sees its own club's teams only.
- **Tests:** `metric-variables-calculated.actions.test.mjs` (8: also the unit redrawn once the typing pauses, and a
  drill-only variable's new version), new cases in the calendar, analysis-display and source-fields
  suites; backend `calculated-variables-2b-routes.test.mjs` tests 5, 7 and 8 (the athlete's catalog and board through the real
  routes, `inUse` per audience) and test 9 (hide / unhide, structure links, the clone's batch resolution);
  `source-field-observed-g1b2` test 11 plants 7300.375 (cannot occur in a UUID). Mutations of
  the catalog list and read, the dashboard series, the additive rule, the input order, the version preselect, the two notes,
  the `inUse` club filter, the plain-row state and group, hide without the filter, the structure-link filter, the clone
  batch filter, the fail-closed exclusion, the picker's flag, the version's levels and the unit's pause, all killed. Not
  tested: the clone route itself and its legacy hint-less branch (the route needs v71, outside the suite's migrations).

**Backfill: "Calculate for sessions imported earlier" (proposed, not built; after PR 3, before the ratio / difference
migration).**

- **Who:** the people who may switch a mapping on for that team (S1's audience: an active platform admin; the active admin
  of the team's club, in its workspace). Never a coach or an athlete.
- **Scope:** one request = one calculated variable x one team, optionally a date window (default every imported session of
  the team). First a count (dry run, nothing written): occasions that would get a value, that already have one, that miss an
  input. Then one confirmation naming the variable, the team and the count.
- **What it writes:** exactly what the import writes, through the same `writeCalculatedValues`: for each current imported
  occasion of the team at a level the variable applies to, with every input present and no value of the variable yet, one
  derived value (the variable's current version as `formulaVersionId`, the input value ids, `derived_rollup`, `complete`).
  Under the team's import lock, in batches, each its own bounded transaction; an occasion that already has a value is skipped
  (idempotent). `requestKey` per request; a lost answer is *Result not confirmed* · *Check result* with the same key.
- **Audit and undo:** v77's guard allows only two keys in `computed_by_ref`, so the request is its own append-only record
  (actor, basis, team, variable, version, window, counts) with a link row per written value, under a v35-style actor guard.
  Undo removes exactly the linked values that are still current and logs them in the deletion log; values of an occasion
  re-imported or undone since are left as they are.
- **Re-import:** the import's comparison reads non-derived rows only, so a re-import of the same content stays `unchanged`
  and keeps the backfilled value; changed content corrects the occasion and recalculates it, as in 2b. A session undone (U5)
  takes its backfilled values with it.
- **Needs a migration** (the request record, the link table, the actor guard): ★★, its number the next free one when it is
  written.

**Step 4 as built: a ratio and a difference (v79, PR 1 of the plan `docs/ai/calculated-variables-v79-plan.md`, accepted
with O1-O6; runbook `docs/runbooks/calculated-variables-v79.md`).**

- **Shape:** `{"kind":"ratio","inputs":[numerator, denominator],"scale":1|100}` and `{"kind":"difference","inputs":[a, b]}`
  beside the sum; the role of an input is its place. A variable keeps its kind.
- **Rules (database and API):** the day rule follows the kind (a ratio's is the new `ratio`, never summed or averaged; a sum's
  and a difference's `sum`); one level (a ratio or a difference uses ordinary variables or sums; a sum adds ordinary ones);
  units from the inputs, never typed or converted inside a formula (a difference has its inputs' unit; a ratio
  `<numerator>/<denominator>`, a percentage `%` over one unit); the API names the expected unit in its refusal
  (`calculation_ratio_unit`, `calculation_percentage_unit`, `calculation_input_nested`).
- **Values:** exactly `a - b` (no value below 0) or `round(numerator * scale / denominator, 6)` (no value for a denominator of
  0); the input values in place; a ratio may divide a sum's own value. The writer runs sums first, then ratios and
  differences, in the import's transaction; a team with only sums sends one statement per occasion as before. The preview's
  entry gains `reason` (`denominator_zero`, `denominator_negative`, `numerator_negative`, `below_zero`, from the input values
  the writer used) when every input has a value and still none is written.
- **Dashboards:** until the dashboard stream builds the ratio rule (the plan's section 6), a ratio is refused on save
  (`409 ratio_not_available`), the simple builder leaves it out, a clone leaves a hint naming one unresolved, and the query
  answers a ratio series under `sum`, `avg` or `ratio` as an error; the database refuses `sum`/`avg` on a ratio and `ratio`
  on anything else. A difference is an amount and works as a sum does.
- **Athletes:** never see one (PR 3's rule is by `calculation`, so it covers every kind; route test 10).
- **The definition answer** (staff): `calculation` (`null`, or `{ kind, scale, inputs: [{ definitionId, name, shortName,
  unit }] }`, an input the viewer may not read with every field `null`) and `allowedAggregations` on every row of
  `/api/training-load/metrics/definitions` and `/definitions/:id` (route test 12).
- **Readers of the day rule:** the dashboard query (refuses, above), the estimates (`not_estimable`; calculated variables are
  never estimated anyway), the mapping (a calculated variable is never a mapping target, v77), the results and the Variables
  screen (shown as "Ratio (the day's totals divided)"); the calendar, the athlete's views and the Activities drawer show each
  occasion's own value and do not read the day rule.

**Next:** the screen (Add up / Divide / Subtract), the dashboard stream's ratio rule, then the backfill action (above).

**v80 as built: a column without parameters fills a variable with a condition when the team's GPEXE setting matches (step B
of `docs/ai/v80-condition-match-plan.md`; runbook `docs/runbooks/condition-match-v80.md`).** It lifts C150's refusal for one
case only, per team.

- **Rule (T4):** `source_metric_mapping_versions.condition_rule`, written once. A version of kind `none` on a variable version
  with a condition must carry a rule that fits the condition's shape (`condition_rule_fits`: a zone rule a `between` or `>=`
  zone condition, an acceleration rule a `>=` event condition, a deceleration rule a `<=` one); no other version may. The rule
  comes from the field's key only (`conditionRuleFor`, a code table: `details.players.athletesession{power|speed}zone_{distance|time|events}_N`
  and `details.players.{acceleration|deceleration}_events`); a key without one never fills a variable with a condition.
  `createVersion`, the board save and the club copy write it; A1 and S1 no longer refuse such a version.
- **Match (T5):** `matched_condition` (the target version's `condition_description` as stored; the database checks the
  equality), `matched_source_range` (the column's range in GPEXE's units, the shape of a stored condition with exact decimal
  text), `matched_threshold_set_id`, `matched_at`; written once, all four or none. Every writer of T5 (`insertStarts` for S1,
  A1's listed starts and the switch to a copy; the board save) matches each team against the team threshold set of its
  newest stored session (or, on the board, the session shown) and refuses the whole operation for a team that does not
  match (`team_setting_mismatch`, `team_setting_missing`, `event_setting_not_confirmed`, `conversion_unavailable`, the binding
  named). The comparison is exact (multiplication only, no tolerance; another unit only through one active
  `unit_conversions` row).
- **Event columns:** a `details.players` event count carries no threshold; it matches only after a platform administrator
  confirmed the team's setting GPEXE shows (`source_metric_event_setting_confirmations`, append-only, v35 actor; the route
  checks the two numbers against the team setting of the session the revision was compared in through route O).
- **Importer:** `mappedMetricSpecs` carries the rule and the matched range; `buildGpexeImportPlan` reads each session's range
  from its own `teamThresholds`; any difference is `settingChanged` and `classifyMappedPlan` blocks the whole candidate first
  with `team_setting_changed` (preview version unchanged; the reason code is in `gpexeImportReasons.js` and the audience in
  `gpexeImportAudience.js`). Values imported earlier stay as they are.
- **Database:** new triggers and functions only (`source_metric_mapping_versions_condition_guard`,
  `source_metric_mapping_activations_match_guard`, the confirmations' guard and TRUNCATE guard); `source_metric_check_parameters`
  (v34) and the v48 activation guard are unchanged. v80 refuses to apply while a version of kind `none` already targets a
  conditioned variable version.

## K. Open, but not blocking M1

Decisions that may safely wait, with the PR that takes them:

- the exact UI sentences for the new codes (M3);
- the format of `evidence_ref` — decided for the database in M1 (C40); M2 only adds its API checks;
- `unit_conversions` rows beyond the four seeded (M2 API);
- the fields of the aggregate preview (M2) — OD2, decided (C107, J11 section 3);
- the UI shape of the action over every active binding of a connection (M3);
- names, descriptions, units, domains and `condition_description` values of the first system
  variables, the zones included (M3 / M6);
- which activations are `required` in the pilot (M6);
- the evidence that closes `unit_evidence_ref` and `meaning_evidence_ref` for server3 (M6, gate 2) - its
  standard is decided (C97), what each seeded field still needs is listed in J4, and the owner collects it;
- the revision lifecycle (C91), before the first real production confirmation, and the zone model (C89; v42, J7);
- the throttle of the M2 routes (M2); their read and write bounds are decided (C70, J1);
- the test-runner kind of the M1 suites — `disposable`, through the T1 runner (as built);
- whether a system-owned zone or threshold mapping may show one team's bounds to every club admin,
  or such mappings are club-owned (the M1 schema supports both; the bounds are not personal data)
  (M2 / M3) — OD4, decided: yes, a system mapping may carry bounds, a team's own settings shown only to that team's
  club and a platform admin (C107, J11 section 0.1); the 7e preview shows no bound (J11 section 6);
- the minimum count of athletes below which the aggregate preview returns the count only, without
  min and max (M2) — OD3, decided: 3 (C107, J11 section 4);
- decided (C81, C82): the existing Metrics Core catalog API stays as it is for its current callers (its
  `403` for a foreign club or team, the forwarded `P0001` text, coach-created `team` / `user` definitions,
  A6); the M3 frontend writes canonical variables only through the M3-0 admin API (J3); *superseded in
  part by C98 (2026-10-26):* the older API no longer creates or changes a `system` or `club` definition,
  and a write on an existing row the caller may not manage answers the identical `404` instead of `403`
  (a create for a foreign club or team keeps its `403`);
- the shape of the platform-admin operation that ends a held source instance (D9) (M2) — OD5, decided (C107, J13
  sections 2–4);
- **the mandatory gate of C73 is built in v35 (J2, C74–C79)**, merged and deployed (PR #161) and
  confirmed by the owner's production post-check;
- a v35 / v36 test-hardening task (owner, 2026-10-14): a regression test that one SQL statement - a
  multi-row `VALUES`, `INSERT … SELECT`, data-modifying CTEs, a CTE with a main `INSERT` - never writes
  two audit rows for one operation (a one-off probe refused all four with `23514`; the version and
  status rows were not probed);
- separate migration and runtime database roles, so that the v35 guards also hold against the
  application's own credentials (C74; an infrastructure task, recorded in CURRENT_STATE);
- for M3, from the v35 reviews: the audit row of a transition does not cross-check its `reason` or its
  time with the version's `disable_reason` and `*_at` columns (the M3 route derives one from the other,
  or the M3 guard adds the check); the one-audit-row rule per (version, target status) assumes v34's
  forward-only status machine (a future "back to draft" needs a new rule); and whether a platform
  admin's disable should ignore an archived club (J2) — *decided for 7b (C104, J8):* the database checks the reason
  and the time (G2 of v43); an archived club's versions stay unwritable, and refusing to archive a club that holds a
  version is a separate task before M6. *Built in v43 (J8 "As built"):* G2 checks the reason and the time, G1 the
  label of a replacement;
- the shared session and workspace reads every route runs before M2's own code (`requireAuth`,
  `resolveActiveWorkspace`) use the general pool without a statement bound (the pool checkout is
  bounded): an app-wide matter, outside the M2 routes;
- the access helpers of the M2 service (`resolveMappingAdmin`, `rightsStillHold`) move to their own
  module before T5 reuses them (M2) — *done in phase 7a:* `backend/src/sourceMetricAccess.js` holds the context
  resolver (`resolveMappingAdminWith`, which the M2 service binds to its bounded read as `resolveMappingAdmin`), the
  right check `rightsStillHold` with the team-coach basis, the owner keys, the shared error and its `try_again` text,
  unchanged in behaviour; `backend/tests/source-metric-access-7a.test.mjs` holds the module to one source;
- whether a later conversion that the M1 normal form cannot represent (a factor whose value and
  reciprocal both do not terminate, or a non-terminating offset such as °F → °C) is ever needed;
  widening the representation is then a separate owner decision (not needed by the pilot).

Everything in sections C to G is decided and is not reopened by this list.

**Raised by the internal reviews of M1 (2026-10-12) and decided by the owner the same day (C51–C55,
section C), built in v34:** the ownership freeze of a mapped canonical definition (security F2,
database L-2 → C51); the conversion gate re-checked under a lock at activation (database M-1, security
F5 → C52); the invisible and bidi characters in every free-text column (security F6, database L-1 →
C53); positive scales (database L-5 → C54); the further T6 checks (security F4, database L-4 → C55).
Nothing of this list is open any more.

**Carried into later PRs by the M1 reviews:** the PR that introduces an active mapping version (a
later M2 PR, C59) maps the two `metric_definitions` / scope-capability guard refusals (`23514`, no
constraint name) to a stable `409` in `backend/src/routes/trainingLoadMetrics.js` — *superseded by C98
(PR #219), no longer needed:* a mapping targets only a `system` or `club` definition (D4), and for those the
older API refuses an archive, a new version and a level change with `409 canonical_variable_read_only`
and writes nothing, so neither guard refusal can reach its `respondToWriteError` any more; the
M3-0 API maps the pin guard to `409 variable_pinned` for a new version (J3), and the archive of R2
(phase 2b of `docs/ai/metrics-core-plan.md`) is planned to answer the same; M2 maps every native
error by constraint name and never forwards its DETAIL, and maps `40P01` to `try_again` (done in the
first M2 PR, J1); M2 pre-locks the `unit_conversions` rows it relies on, then T2b → T3 → T4, before a
transition (done for the version create and the submit, J1); indexes on the M1 foreign keys come with
the M2 / M3 readers (the first M2 PR's reads use the existing primary keys and partial indexes; no
index was added); the M4 writer checks the C55 conditions before it writes (its stable codes), the T6
trigger being the backstop, and follows the lock contract C57 (event and identities before the first
T6 row, one importing transaction per team); no existing route changes a definition's owner, and one
that ever does maps the C51 refusal to a stable `409`; M2 maps `canonical_unit_not_a_token` (C56) to a
stable code.

### K2. Review history — points raised by the internal reviews and decided by the owner

The internal reviews of 2026-10-12 (code, database, security) raised the eight points below; the
owner's external review of PR #156 decided each of them on 2026-10-12 (decisions C32–C39, written
into sections D to G). Nothing here is open any more. M1 (ordered on 2026-10-12) builds them as
schema in migration v34, merged as PR #159; the code that uses them is M2–M4.

1. **Parameter fingerprint on T4 / T5** (D6, D7): one source field may feed several canonical zone
   variables, one per distinct bound set, so the "one active canonical target per source metric"
   uniques are scoped by `(field, parameters)`. Without it the three power zones of
   `more.complementary_data.power.distance` could never all be active. Decided: accepted (C32).
2. **Global or per-owner active-target unique** (D6): the review's default was the owner's literal
   rule (global across system and every club). Decided: **per owner** (C33) — one partial unique
   index `(field, fingerprint, owner_key) where status = 'active'` over a checked, non-null owner key
   on T4 (`'system'` for the system scope, the club id for a club; the final re-check showed that a
   copy of the nullable `owner_club_id` would leave system rows unchecked under `MATCH SIMPLE`), the
   T5 per-binding uniques for exclusivity, and an explicit
   platform-admin choice when a system and a club mapping coexist.
3. **`scale_divisor`** (D5, D6, E, C12): the factor is kept as an exact rational (scale, divisor,
   offset) so that 1/60 and 1/3.6 are exact and the bound equivalence needs no division. Decided:
   accepted (C34), with normalized factors and no binary floating point in the writer.
4. **Team-owned connections and club mappings** (D7): refused in M1, because the v27 team-move
   guard protects only club-owned connections. Decided: refused in M1 / M2 (C35); a widening is a
   separate owner decision.
5. **The source-instance unique** (D9): partial (`active` only) plus the writer's
   `session_imported_under_another_instance` refusal, against an unconditional unique that would
   bind a source team to its first OptiMove team forever. Decided: accepted (C36) — partial plus the refusal;
   the platform-admin "end instance" operation belongs to M2 and deletes nothing.
6. **ADR-007 and the ADR policy**: `docs/decisions/README.md` admits only implemented decisions,
   and the first draft of ADR-007 carried two accepted but unimplemented decisions. Decided: no
   exception (C37) — ADR-007 is narrowed to the three decisions the code proves (registry, no
   merge, no reinterpretation), with status `Active`; the mapping decisions stay in this document
   as accepted future design until M1–M4 are merged.
7. **`bound_operator` on the source revision** (D3, E): the operator (`between`, `>=`, `>`, `<=`, `<`) is a
   proven fact of the source contract, NULL until verified with the meaning, and the canonical
   `condition_description.operator` must equal it. Decided: accepted (C38); a changed operator is a
   new revision.
8. **Storage scale S = 9** (D8, J M4): every imported value is stored rounded to 9 decimals (half
   away from zero) and the T6 trigger checks the arithmetic at that scale with multiplications
   only; `rounding_decimals` (C25) stays an unused presentation field. Decided: accepted (C39).

### J21 dashboard ratio integration (review candidate, 2026-11-19)

Built against section 6 of calculated-variables-v79-plan.md, frozen contract head 8b94561194fcd61e762896cceb11fa5f955d02ec. No migration or calculatedValues.js change. The temporary ratio save and Simple-picker refusal is replaced by ratio/max/last/none support and aggregation_not_allowed refusals. Query arithmetic uses the exact stored inputValueIds in PostgreSQL numeric arithmetic; coverage includes omitted buckets independently of rows. Distinct ordered formula inputs or scale produce calculation_changed_in_period; equivalent formula versions remain readable. Athlete access stays closed. The UI names calculations without provenance ids, shows independently supplied coverage, and preserves the existing import-date note.

Known contract limitation: missing-ratio coverage uses CURRENT inputs, so former-formula-only periods can under-count left-out occasions (contract 6.4). Ratio template hints resolve only when their stored aggregation and derived policy are compatible; invalid legacy hints stay unresolved without silently changing settings. No new production activation or backfill is performed by this PR.

### J21 ratio review correction (PR #648 delta; base c605c441)

Resolve the ratio definition and every input definition separately: target identity has no definition id in it. Only non-conflicting ratio occasions may enter arithmetic. Input occasions nominate left-out coverage only; the internal ratioValueAllowed flag never appears in the API. Ratio target conflicts are excluded from both arithmetic and missing-value counts and reported as conflict rows with value null. A conflict masks the affected bucket/unit's partial numeric result, including max/last/none. Coverage still counts independent valid occasions; a conflict row must not be hidden by the zero-included empty state. A single-source filter can resolve the target normally. No migration or change to save-time rules is added.

Chart contract: a ratio is numeric in its own captured unit (m/min or %). The current D1 renderer gives each series/unit its own plot and numeric y-axis. Another metric in m never shares that axis, even when both configured series say primary; the axis metadata does not combine plots or convert units. Athlete lines combine only within one series with the same unit. No stacking, normalization or implicit percent cap is introduced. Tests: frontend/tests/training-load-analysis-echarts.test.mjs, "a ratio in m/min and an amount in m never share a chart axis, even when both request primary" and its % case. This clarifies the existing renderer; combined mixed-axis charts are not added here.

Review regression tests in backend/tests/dashboard-ratio-disposable.test.mjs cover two real sources on the same ratio target, same-unit inputs without false definition conflicts, a single-source resolution, the athlete-workspace refusal, distinct groupBy cache entries and the integer-before-min scale expression. frontend/tests/training-load-analysis-display-view.test.mjs covers a zero-included conflict in both the saved and preview table. LOW-4 remains a note: this correction does not move the service's aggregation rule into a new database guard.
