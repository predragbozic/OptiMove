// Preloaded into the e2e SERVER process only (node --import): every request to the one approved GPEXE host
// (https://server3.gpexe.com/) is answered by the in-process fake source of the backend tests (marker credentials,
// no network); every other request goes where it would have gone. Nothing here changes the application's code,
// its host allowlist or its catalog.
import { createFakeSource } from "../../backend/tests/support/gpexe-fake-source.mjs";
import { boardBundles, calendarMarkBundles, eventsBundles, importsBundles, inventoryBundles, mixedTimezoneBundles, multiTrackBundles, rtpBundles, seriesBundles } from "./imports-fixture.mjs";

const fake = createFakeSource();
for (const id of (process.env.E2E_FAKE_VISIBLE_TEAMS || "").split(",").filter(Boolean)) fake.show(id);
// The Imports scenario: the sessions of GPEXE team 7001 (E2E_FAKE_SESSIONS=imports).
if (process.env.E2E_FAKE_SESSIONS === "imports") fake.serve("7001", importsBundles(7001));
const match = /^athlete-gps-(\d{4}-\d{2}-\d{2})$/.exec(process.env.E2E_FAKE_SESSIONS);
if (match) fake.serve("7001", importsBundles(7001, match[1]));
// The source fields scenario (G1b-1): the Imports sessions with two names no field covers.
if (process.env.E2E_FAKE_SESSIONS === "inventory") fake.serve("7001", inventoryBundles(7001));
// v80 step C: the source fields sessions with a details acceleration events count.
if (process.env.E2E_FAKE_SESSIONS === "events") fake.serve("7001", eventsBundles(7001));
// The batch series scenario (U6a-3): three Ready sessions of team 7001.
if (process.env.E2E_FAKE_SESSIONS === "series") fake.serve("7001", seriesBundles(7001));
const rtp = /^rtp-(distance|hmld|acc|dec|acc_dec)$/.exec(process.env.E2E_FAKE_SESSIONS);
if (rtp) fake.serve("7001", rtpBundles(7001, rtp[1]));
// The board scenario (J18): one session whose athletes differ.
if (process.env.E2E_FAKE_SESSIONS === "board") fake.serve("7001", boardBundles(7001));
// Fix flow slice 2: one session whose athlete 103 is on two tracks.
if (process.env.E2E_FAKE_SESSIONS === "multitrack") fake.serve("7001", multiTrackBundles(7001));
// PR #587: one session whose GPS units report two time zones.
if (process.env.E2E_FAKE_SESSIONS === "mixedtz") fake.serve("7001", mixedTimezoneBundles(7001));
// K5-4: two sessions waiting on one day and one to import, for the calendar's GPS marks.
if (process.env.E2E_FAKE_SESSIONS === "calendarmarks") fake.serve("7001", calendarMarkBundles(7001));
// A shorter batch time budget for this server process only (E2E_BATCH_BUDGET_MS), so one click's import goes in several rounds.
if (process.env.E2E_BATCH_BUDGET_MS !== undefined) {
  // The same order as server.js: the backend's .env first, then the application's modules.
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  await import(pathToFileURL(createRequire(new URL("../../backend/package.json", import.meta.url)).resolve("dotenv/config")).href);
  const { setBatchTimeBudgetForTests } = await import("../../backend/src/gpexeImportService.js");
  setBatchTimeBudgetForTests(Number(process.env.E2E_BATCH_BUDGET_MS));
}
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => (String(url).startsWith("https://server3.gpexe.com/") ? fake.fetchImpl(url, init) : realFetch(url, init));
