import { createReferenceBindingRouter } from "./dashboardReferences/bindingRouter.js";
import { createReferenceRouter } from "./dashboardReferences/router.js";
import { pagesEnabled } from './dashboardPages/config.js';
import { createPagesRouter } from './dashboardPages/router.js';
import { captureSimplePreviewRequestBytes } from './dashboardSimple/previewRouter.js';
import { mediaRetentionDatabaseError } from './mediaReferences.js';
import "dotenv/config";
import express from "express";
// Before any router is used: an async route handler's rejection reaches the
// error handler below instead of ending the process (expressAsyncErrors.js).
import "./expressAsyncErrors.js";
import cors from "cors";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import athletesRouter from "./routes/athletes.js";
import athleteFitnessRouter from "./routes/athleteFitness.js";
import { weatherClubLocation } from "./weatherClubLocation.js";
import { createWeatherRouter } from "./routes/weather.js";
import athleteHomeRouter from "./routes/athleteHome.js";
import athleteProfileRouter from "./routes/athleteProfile.js";
import authRouter from "./routes/auth.js";
import plansRouter from "./routes/plans.js";
import templatesRouter from "./routes/templates.js";
import exercisesRouter, { exercisesCoachGate, exercisesViewGate } from "./routes/exercises.js";
import { canViewProgramsAt } from "./access.js";
import exerciseCollectionsRouter from "./routes/exerciseCollections.js";
import { readProgramCover } from "./routes/programCovers.js";
import { startProgramCoverCleanup } from "./programCoverCleanup.js";
import builderRouter, { canReadBuilderDraftCover } from "./routes/builder.js";
import organizationRouter from "./routes/organization.js";
import permissionRolesRouter from "./routes/permissionRoles.js";
import coachesRouter from "./routes/coaches.js";
import notificationsRouter from "./routes/notifications.js";
import { startProgramPush } from "./programPush.js";
import messagesRouter from "./routes/messages.js";
import taxonomyRouter, { taxonomyViewGate } from "./routes/taxonomy.js";
import testsRouter from "./routes/tests.js";
import testsCheckInRouter from "./routes/testsCheckIn.js";
import trainingLoadRouter from "./routes/trainingLoad.js";
import trainingLoadMetricsRouter from "./routes/trainingLoadMetrics.js";
import trainingActivityRouter from "./routes/trainingActivity.js";
import sessionTypesRouter from "./routes/sessionTypes.js";
import positionsRouter from "./routes/positions.js";
import calendarRouter from "./routes/calendar.js";
import calendarEventsRouter from "./routes/calendarEvents.js";
import calendarSettingsRouter from "./routes/calendarSettings.js";
import calendarQuestionsRouter from "./routes/calendarQuestions.js";
import trainingLoadDashboardRouter, { dashboardsViewGate } from "./routes/trainingLoadDashboard.js";
import athleteTrainingReportRouter from "./routes/athleteTrainingReport.js";
import gpexeImportRouter from "./routes/gpexeImport.js";
import sourceConnectionsRouter from "./routes/sourceConnections.js";
import sourceMetricsRouter from "./routes/sourceMetrics.js";
import { startGpexeRetentionSchedule } from "./gpexeImportService.js";
import { startConfirmationRemovalSchedule } from "./sourceMetricConfirmationRemoval.js";
import { appErrorsRouter } from "./routes/appErrors.js";
import { startScopedMessageDeliverySchedule } from "./scopedMessageDeliveryWorker.js";
import { localInbox } from "./scopedInboxLocal.js";
import { collectRouteWords, recordServerError, setRouteWords, startAppErrorRetentionSchedule } from "./appErrorTracking.js";
import { attachAuthorizationContext, authMiddleware, requireAuth, requireCoach } from "./auth.js";
import { organizationEntryGate } from "./organizationEntry.js";
import { coachModuleGate, viewEntryGate } from "./moduleView.js";
import { isPoolCheckoutTimeout, pool, POOL_CHECKOUT_TIMEOUT, POOL_MAX } from "./db.js";
import { canUseSimplePlatformPilot } from './dashboardSimple/platformPilot.js';
import { resolveActiveDataWorkspace } from './trainingLoadDashboardAccess.js';
import { createSimpleRuntime, SIMPLE_RUNTIME_PATH } from './dashboardSimple/runtime.js';
import { queryDashboard } from './trainingLoadDashboardQuery.js';
import { realtimeRouter } from "./realtime.js";
import { assertEmailConfigValid } from "./email.js";

import { MediaStorageError, createMediaStorageService } from './mediaStorage.js';
import { createMediaAccessService } from './exerciseMedia.js';
import { createMediaUploadService } from './mediaUploads.js';
import { createDriveCopyService } from './driveCopies.js';
import { createR2UploadStore } from './r2UploadStore.js';
import { createMediaStorageRouter } from './routes/mediaStorage.js';

const isMainModule = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule && process.argv.includes("--verify-runtime-schema")) {
  try {
    const { verifyRuntimeSchema } = await import("./verifyRuntimeSchema.js");
    await verifyRuntimeSchema(pool.query.bind(pool));
  } catch (error) {
    await pool.end();
    const reason = /^(Required runtime migration |The runtime )/.test(error.message)
      ? error.message : "Database migration evidence could not be read.";
    throw new Error(reason);
  }
}

const app = express();
const port = Number(process.env.PORT || 3001);
const isProduction = process.env.NODE_ENV === "production";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
// perf/frontend-production-build: in production, serve the built,
// hashed-and-minified frontend/dist (see frontend/vite.config.js) instead
// of the raw source directory. Dev/test keep serving frontendDir directly,
// unbuilt - the existing practical dev flow (`npm run dev` / `node --watch`)
// and the existing frontend test suite (which imports frontend/*.js source
// modules directly - see frontend/tests/*.test.mjs) are both untouched.
const distDir = path.join(frontendDir, "dist");
const staticRoot = isProduction ? distDir : frontendDir;
const corsOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(corsOrigins.length ? cors({ origin: corsOrigins }) : cors());
// An error report is tiny: this route parses at most 4 KB (a larger body is 413 body_too_large from the error handler); the global parser then skips an already parsed body.
app.use("/api/app-errors", express.json({ limit: "4kb" }));
function missingRoute(req, res) {
  const target = req.originalUrl;
  let pathname = target.split("?", 1)[0];
  if (!target.startsWith("/")) {
    try { pathname = new URL(target).pathname; } catch { pathname = req.path; }
  }
  res.status(404).json({ error: "Not found", path: pathname });
}

const simpleRuntime = await createSimpleRuntime({ pool, poolMax: POOL_MAX, queryDashboard });
app.locals.dashboardSimpleMode = simpleRuntime.mode;
app.locals.dashboardPagesEnabled = pagesEnabled();
// Parse first with the normal API rules, even for denied and anonymous requests.
// Simple's routers still enforce their smaller limits using the captured length.
app.use(express.json({ verify: captureSimplePreviewRequestBytes }));
app.use(authMiddleware);
app.use(attachAuthorizationContext);
if (simpleRuntime.router) {
  // Roles V-6: the dashboards gate with no read - a view workspace answers this runtime's 404 without the writing
  // workspace resolve below (the Simple runtime is a platform pilot only).
  app.use(SIMPLE_RUNTIME_PATH, requireAuth, viewEntryGate("dashboards", [], { refuse: (req, res) => missingRoute(req, res) }), async (req, res, next) => {
    const workspace = await resolveActiveDataWorkspace(req);
    if (!canUseSimplePlatformPilot(req, workspace)) return missingRoute(req, res);
    req.simplePlatformPilot = true;
    next();
  }, simpleRuntime.router);
}


app.get("/api/health", async (_req, res, next) => {
  try {
    const result = await pool.query("select now() as now");
    res.json({
      ok: true,
      dbTime: result.rows[0].now,
      commit: process.env.RENDER_GIT_COMMIT || null,
      deployedAt: process.env.RENDER_DEPLOY_CREATED_AT || null,
    });
  } catch (error) {
    next(error);
  }
});

const mediaStorage = createMediaStorageService(pool);
const driveCopies = createDriveCopyService({pool});
const mediaUploads = createMediaUploadService({pool,storage:mediaStorage,store:createR2UploadStore(),driveCopies});
app.use('/api/media', createMediaStorageRouter({ service: mediaStorage, uploads: mediaUploads, access: createMediaAccessService({pool,store:createR2UploadStore()}) }));
app.use('/api/admin/media', createMediaStorageRouter({ service: mediaStorage, admin: true, uploads: mediaUploads, driveCopies }));

app.use("/api/app-errors", requireAuth, appErrorsRouter);
app.use("/api/auth", authRouter);
app.use("/api/athletes", requireAuth, athletesRouter);
app.use("/api/athlete-fitness", requireAuth, athleteFitnessRouter);
app.use("/api/athlete-home", requireAuth, athleteHomeRouter);
app.use("/api/weather", requireAuth, createWeatherRouter({ clubLocation: weatherClubLocation }));
app.use("/api/athlete-profile", requireAuth, athleteProfileRouter);
app.use("/api/admin/athletes", requireAuth, athletesRouter);
app.use("/api/plans", requireAuth, plansRouter);
app.use("/api/templates", requireAuth, templatesRouter);
// Roles V-7 (docs/ai/roles-v-steps-plan.md, "V-7 design"): the exercise library's read-only way in for a view workspace
// (exercises.js exercisesViewGate: the system library's three reads with exercises.use; every other request 403, as
// requireCoach answers). Exercise collections and the Builder have no read for a view workspace (a gate with no route:
// 403, so a mixed account never writes from one). On the coach path, a club or team workspace needs the module's word
// there (coachModuleGate, R4 section 6); every other account goes on exactly as before.
app.use("/api/exercises", requireAuth, exercisesViewGate, (req, res, next) => (req.moduleView ? next() : requireCoach(req, res, next)),
  exercisesCoachGate, exercisesRouter);
app.use("/api/exercise-collections", requireAuth, viewEntryGate("exercises", []), requireCoach, exercisesCoachGate, exerciseCollectionsRouter);
app.get("/api/program-covers/:planId", requireAuth, (req, res, next) => readProgramCover(req, res, next, canReadBuilderDraftCover));
app.use("/api/builder", requireAuth, viewEntryGate("programs", []), requireCoach, coachModuleGate("programs", { allowed: canViewProgramsAt }), builderRouter);
// The Roles API (roles R2) before the organization router, behind requireAuth
// only: its service answers the identical 404 for every caller it does not
// serve, so it never answers 403 (contract section 5).
app.use("/api/organization/roles", requireAuth, permissionRolesRouter);
// Roles R4-2: requireCoach, plus the read-only way in for a view workspace
// (organizationEntry.js: GET / only, every other method and path 403 as before).
app.use("/api/organization", requireAuth, organizationEntryGate, organizationRouter);
// Roles V-1: the read-only way in for a view workspace (taxonomy.js taxonomyViewGate: the three reads with presets.use,
// every other method and path 403 as requireCoach answers); every other account goes through requireCoach as before.
app.use("/api/taxonomy", requireAuth, taxonomyViewGate, (req, res, next) => (req.moduleView ? next() : requireCoach(req, res, next)), taxonomyRouter);
app.use("/api/coaches", requireAuth, coachesRouter);
app.use("/api/notifications", requireAuth, notificationsRouter);
app.use("/api/messages", requireAuth, messagesRouter);
// Public check-in link (feature/tests-wellness-phase2) - mounted BEFORE the
// requireAuth-gated /api/tests below so /api/tests/check-in/:token is
// reachable with no session at all (it requires login inline, only once it
// actually needs to resolve an athlete's own assignment - see
// backend/src/routes/testsCheckIn.js).
app.use("/api/tests/check-in", testsCheckInRouter);
app.use("/api/tests", requireAuth, testsRouter);
app.use("/api/training-load", requireAuth, trainingLoadRouter);
// requireAuth only (no requireCoach) — athletes read their own results
// (GET /results, GET /occasions/:id) the same way they already do on
// /api/training-load itself; coach-only routes check via
// requireMetricsScope/resolveReadContext inside the router.
app.use("/api/training-load/metrics", requireAuth, trainingLoadMetricsRouter);
// requireAuth only (no requireCoach) — same reasoning as
// /api/training-load/metrics above: an athlete reads their own canonical
// activity results the same way; coach-only routes check via
// requireActivityWorkspace inside the router.
// Session types (ST-1, v85): mounted before the training-activity router, whose /:activityId would take the path.
app.use("/api/training-activity/session-types", requireAuth, sessionTypesRouter);
app.use("/api/training-activity", requireAuth, trainingActivityRouter);
// Athlete positions (v87): the list (Tags & Presets) and an athlete's position (Settings -> Athletes).
app.use("/api/positions", requireAuth, positionsRouter);
// requireAuth only (no requireCoach) — the central calendar's events (K2a):
// the active workspace decides inside the router (calendarEventAccess.js) —
// the athlete and platform workspaces create nothing, a club admin writes its
// club's and its teams' events, a team coach its team's, a private coach its
// own. Mounted before /api/calendar so the read-only router below never sees
// these paths.
app.use("/api/calendar/events", requireAuth, calendarEventsRouter);
// requireAuth only — Settings -> Calendar (K2b-1a): the club's event types,
// details, places and team settings; the active CLUB workspace and its
// admin only, decided inside (calendarSettingsService.js). Mounted before
// /api/calendar as the events router.
app.use("/api/calendar/settings", requireAuth, calendarSettingsRouter);
// K2b-2a-1: the athlete's questions and *Later*; mounted before /api/calendar.
app.use("/api/calendar/questions", requireAuth, calendarQuestionsRouter);
// requireAuth only (no requireCoach) — the central calendar (K1a) reads an
// athlete's own rows in the athlete workspace, like /api/training-load's
// own calendar; coach workspaces are scoped inside the router
// (calendarAccess.js). Read-only: nothing under it writes.
app.use("/api/calendar", requireAuth, calendarRouter);
// requireAuth only (no requireCoach) — an athlete's own 'athlete' data
// workspace is a real, supported data workspace for this feature
// (self-view); coach-only lifecycle/write routes are gated by
// canManageDashboardRow inside the router itself, same pattern as every
// other training_load router above.
// Roles V-6: the dashboards module's entry gate, once, in front of both routers (routes/trainingLoadDashboard.js).
app.use("/api/training-load/dashboards", requireAuth, dashboardsViewGate);
if (app.locals.dashboardPagesEnabled) app.use("/api/training-load/dashboards", requireAuth, createPagesRouter({ pool }));
app.use("/api/training-load/dashboards", requireAuth, trainingLoadDashboardRouter);
app.use("/api/training-load/athlete-reports",requireAuth,athleteTrainingReportRouter);
app.use("/api/training-load/gpexe", requireAuth, gpexeImportRouter);
// Source metric mapping administration (M2): a platform admin, or a club's
// own admin in that club's workspace; everyone else the same 404. Mounted
// before the source connections so this prefix never reaches that router.
app.use("/api/training-load/dashboard-references", requireAuth, createReferenceBindingRouter());
app.use("/api/training-load/reference-tables", requireAuth, createReferenceRouter());
app.use("/api/training-load/sources/metrics", requireAuth, sourceMetricsRouter);
// Source credential connections (F3c2d): platform admin only inside the
// router; every other caller gets the same 404 as a missing connection.
app.use("/api/training-load/sources", requireAuth, sourceConnectionsRouter);
app.get("/api/realtime", requireAuth, realtimeRouter);

// Dev/test: this is a plain ES-modules frontend with no build step - script
// imports (e.g. "./builder-view.js") carry no cache-busting hash, and
// browsers cache compiled ES modules more aggressively than typical HTTP
// caching, so a stale module can keep getting reused across reloads (even
// hard reloads) independent of the HTML page. Force revalidation on every
// request so a local reload is never masked by a cached JS/CSS file.
//
// Production: staticRoot is frontend/dist (see above). Its hashed
// assets/* files (e.g. app-CB0IK9wT.js) are safe to cache forever - a new
// deploy always emits new hashed filenames, never reuses an old one - but
// index.html/athlete.html themselves must stay revalidate-on-every-request
// (same as dev), since THEY are what point at the current deploy's hashed
// filenames; caching them long-lived would keep serving a stale deploy's
// asset references after a new one ships.
const distAssetsDir = path.join(distDir, "assets") + path.sep;
app.use(express.static(staticRoot, {
  setHeaders: (res, filePath) => {
    if (isProduction && filePath.startsWith(distAssetsDir)) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      res.setHeader("Cache-Control", "no-cache");
    }
  },
}));
// Dev/test only: the production build copies frontend/public/ (the web app
// manifest and its icons, Vite's publicDir) to the root of frontend/dist, so
// serve that folder at the root here too and keep the URLs identical.
if (!isProduction) {
  app.use(express.static(path.join(frontendDir, "public"), {
    setHeaders: (res) => res.setHeader("Cache-Control", "no-cache"),
  }));
}
// res.sendFile() applies its own default Cache-Control (from the `send`
// package) and does NOT run through express.static's setHeaders above, so
// these routes must set the header themselves - otherwise these five paths
// would silently diverge from the "/" request (served by express.static's
// own directory-index handling, which DOES go through setHeaders) even
// though both must behave identically: revalidate on every request, never
// long-lived, so a new deploy's hashed asset references are picked up
// immediately.
function sendHtmlEntry(res, fileName) {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(staticRoot, fileName));
}
app.get(["/", "/app", "/invite", "/join", "/verify-email", "/forgot-password", "/reset-password", "/confirm-email-change"], (_req, res) => {
  sendHtmlEntry(res, "index.html");
});
app.get("/athlete", (_req, res) => {
  sendHtmlEntry(res, "athlete.html");
});
// Public schedule check-in link (feature/tests-wellness-phase2) - a coach
// pastes this into a WhatsApp/Viber group chat, so it must resolve to a real
// page for someone who isn't logged in (or isn't even on this device) yet.
// Served from the athlete shell (see frontend/app.js's pathname bypass in
// init()) since resolving a check-in always ends at one athlete's own
// assignment, never a coach view.
app.get("/tests/check-in/:token", (_req, res) => {
  sendHtmlEntry(res, "athlete.html");
});

app.use(missingRoute);

app.use((error, req, res, next) => {
  // An answer already started cannot be replaced: Express's own handler
  // closes the connection.
  if (res.headersSent) return next(error);
  // The database pool had no free connection within its checkout bound
  // (db.js): a stable 503, never a stack. Only the code and the route are
  // logged; nothing of the request.
  if (isPoolCheckoutTimeout(error)) {
    console.error(`[db] ${POOL_CHECKOUT_TIMEOUT}: ${req.method} ${String(req.baseUrl || "")}${String(req.route?.path || "")}`);
    res.setHeader("Retry-After", "5");
    return res.status(503).json({ error: "database_busy", message: "The server is busy right now. Try again in a moment." });
  }
  // A body the JSON parser could not read: body-parser attaches the RAW
  // request text to the error (`body`) and its message can quote the input.
  // Such a body may carry a credential (the source-connection routes take a
  // username and a password), so neither the error object nor its message
  // is logged or echoed - only the parser's error type and the status.
  if (error && (typeof error.type === "string" && error.type.startsWith("entity.") || Object.prototype.hasOwnProperty.call(error, "body"))) {
    const status = Number(error.status || error.statusCode || 400);
    console.error(`[http] request body refused: ${String(error.type || "entity.parse.failed").replace(/[^a-z._-]/gi, "")} (${status})`);
    const tooLarge = error.type === "entity.too.large";
    return res.status(status).json({ error: tooLarge ? "body_too_large" : "invalid_json", message: tooLarge ? "The request body is larger than this server accepts." : "The request body could not be read as JSON." });
  }
  // The role tables could not be read for this request (roles R2, can() fails
  // closed): a stable 503, never a fallback and never a wrong 404.
  if (error && error.code === "permissions_unavailable" && error.status === 503) {
    console.error(`[authz] permissions_unavailable: ${req.method} ${String(req.baseUrl || "")}${String(req.route?.path || "")}`);
    return res.status(503).json({ error: "permissions_unavailable", message: "Permissions could not be checked right now. Try again in a moment." });
  }
  error = mediaRetentionDatabaseError(error) || error;
  if (error instanceof MediaStorageError) return res.status(error.status).json({error:error.code,code:error.code,retryable:Boolean(error.retryable),details:error.details});
  console.error(error);
  const status = Number(error.status || error.statusCode || 500);
  // A sanitized record of a 5xx (route pattern, code, status, function@file names; never the message or the request).
  if (!error.skipAppErrorRecord) recordServerError(req, error, status);
  res.status(status).json({
    error: status >= 500 ? "Internal server error" : error.message,
    message: status >= 500 && isProduction ? "Something went wrong." : error.message,
  });
});

// App health (v73): the words a path of this server can contain, from its own routes, now that all are mounted. A
// browser's report of a failed request keeps only these words of the path it names (appErrorTracking.js).
const routeWords = collectRouteWords(app);
setRouteWords(routeWords);
// Without them every failed request would be stored as "/:x/:x": closed, and useless - say so once.
if (routeWords.size === 0) console.warn("[app-errors] no route words were collected; the request of a browser report is stored without its words");

if (isMainModule) {
  // Refuses to start at all in production if the configured email provider
  // is missing what it needs (see backend/src/email.js) - a no-op outside
  // production, so local dev/tests are never affected.
  assertEmailConfigValid();
  // Refuses to start at all in production if frontend/dist wasn't built -
  // silently falling back to serving nothing (or, worse, stale raw source)
  // would look like a healthy deploy while actually serving a broken or
  // missing frontend. A no-op outside production, so local dev/tests
  // (which serve frontendDir directly, unbuilt) are never affected.
  if (isProduction && (!existsSync(path.join(distDir, "index.html")) || !existsSync(path.join(distDir, "athlete.html")))) {
    throw new Error(
      `Production frontend build is missing: ${distDir} has no index.html/athlete.html. ` +
        "Run `npm run build` in frontend/ (wired into the root build step - see package.json) before starting the server in production.",
    );
  }
  localInbox.start();
  const server = app.listen(port, () => {
    console.log(`Optimove backend listening on http://localhost:${port}`);
  });
  // Purges expired raw GPEXE snapshots on start and every few hours. Not the
  // only trigger: every check purges too, the CLI (npm run gpexe:retention)
  // is for an external scheduler, and an expired snapshot is treated as gone
  // even before it is purged.
  startGpexeRetentionSchedule();
  // Removes the two athletes' values of a board confirmation past their 90 days (J18, C118).
  startConfirmationRemovalSchedule();
  startAppErrorRetentionSchedule();
  server.once("close", startProgramCoverCleanup());
  const messageDelivery = startScopedMessageDeliverySchedule({ pool });
  server.once("close", startProgramPush(pool));
  server.once("close", () => {
    localInbox.stop();
    void messageDelivery.stop();
  });
  if (messageDelivery.started && process.platform !== "win32") {
    // An open SSE response can delay server.close(). Stop delivery immediately, then
    // restore the normal host termination after the bounded transaction finishes.
    process.once("SIGTERM", () => {
      void messageDelivery.stop().finally(() => process.kill(process.pid, "SIGTERM"));
    });
  }
}

export { app };
