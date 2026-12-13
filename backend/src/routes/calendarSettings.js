// Central calendar K2b-1a — Settings -> Calendar: /api/calendar/settings
// (docs/ai/central-calendar-k2b-plan.md, section 5.1). Mounted with
// requireAuth only, before /api/calendar (server.js); the active CLUB
// workspace and its admin decide inside (calendarSettingsService.js): 403 on
// a collection route for everyone else (workspace_required from the platform
// workspace), the one 404 on a route that names an id (ADR-006). Every write
// takes a requestKey. Stable codes only — a database message is logged,
// never sent.
import { Router } from "express";
import { queryCalendarMap } from "../calendarGeoapify.js";
import {
  archiveField, archiveLocation, archiveType, createField, createLocation, createType, getSettings, orderTypes, restoreField,
  restoreLocation, restoreType, setQuestionsSwitch, settingsClub, updateField, updateLocation, updateTeam, updateType,
} from "../calendarSettingsService.js";
import { readEventDefaults, saveEventDefaults } from "../calendarEventDefaults.js";
import { isPlatformAdministrator } from "../authz.js";
import { calendarCommand, calendarContextOf, respondCalendarError } from "./calendarRouteErrors.js";
import { calendarViewRefused } from "../calendarModuleContext.js";
import { viewEntryGate } from "../moduleView.js";

const router = Router();

// Roles V-3 (docs/ai/roles-v-steps-plan.md section 2.4): Settings -> Calendar is MANAGE and stays closed to a view
// workspace: every route keeps the answer it had (no context, calendarModuleContext.js), without resolving the workspace again.
router.use(viewEntryGate("calendar", [], { refuse: calendarViewRefused }));
const ERRORS = { log: "calendar-settings" };

router.get("/", async (req, res) => {
  try {
    const ctx = await calendarContextOf(req);
    res.json(await getSettings(ctx));
  } catch (error) {
    respondCalendarError(req, res, error, { ...ERRORS, read: true, readMessage: "The calendar settings could not be read." });
  }
});

const command = (run) => calendarCommand(run, ERRORS);

function defaultsClub(ctx) {
  if (ctx.type === "coach" && ctx.workspace?.type === "platform" && isPlatformAdministrator(ctx.authz)) return null;
  return settingsClub(ctx, { withId: true }).clubId;
}

router.get("/event-defaults", calendarCommand(async ctx => ({
  status: 200, body: await readEventDefaults(defaultsClub(ctx)),
}), { ...ERRORS, read: true }));
router.put("/event-defaults", command(async (ctx, req) => {
  await saveEventDefaults(ctx.userId, defaultsClub(ctx), req.body);
  return { status: 200, body: { saved: true } };
}));

router.post("/types", command((ctx, req) => createType(ctx, req.body)));
router.post("/types/order", command((ctx, req) => orderTypes(ctx, req.body)));
router.patch("/types/:typeId", command((ctx, req) => updateType(ctx, req.params.typeId, req.body)));
router.post("/types/:typeId/archive", command((ctx, req) => archiveType(ctx, req.params.typeId, req.body)));
router.post("/types/:typeId/restore", command((ctx, req) => restoreType(ctx, req.params.typeId, req.body)));

router.post("/fields", command((ctx, req) => createField(ctx, req.body)));
router.patch("/fields/:fieldId", command((ctx, req) => updateField(ctx, req.params.fieldId, req.body)));
router.post("/fields/:fieldId/archive", command((ctx, req) => archiveField(ctx, req.params.fieldId, req.body)));
router.post("/fields/:fieldId/restore", command((ctx, req) => restoreField(ctx, req.params.fieldId, req.body)));

router.get("/locations/geocode", calendarCommand(async (ctx, req) => {
  settingsClub(ctx);
  return { status: 200, body: { places: await queryCalendarMap({ search: req.query.text ?? "" }) } };
}, { ...ERRORS, read: true }));
router.get("/locations/map", async (req, res) => {
  try {
    const ctx = await calendarContextOf(req);
    settingsClub(ctx);
    const buffer = await queryCalendarMap({ latitude: req.query.lat, longitude: req.query.lon });
    res.set("Cache-Control", "private, max-age=300").type("png").send(buffer);
  } catch (error) { respondCalendarError(req, res, error, { ...ERRORS, read: true }); }
});

router.post("/locations", command((ctx, req) => createLocation(ctx, req.body)));
router.patch("/locations/:locationId", command((ctx, req) => updateLocation(ctx, req.params.locationId, req.body)));
router.post("/locations/:locationId/archive", command((ctx, req) => archiveLocation(ctx, req.params.locationId, req.body)));
router.post("/locations/:locationId/restore", command((ctx, req) => restoreLocation(ctx, req.params.locationId, req.body)));

router.put("/teams/:teamId", command((ctx, req) => updateTeam(ctx, req.params.teamId, req.body)));
// K2b-2a-1: the club's switch for Ask athletes (a platform admin; the 404 for
// everyone else).
router.put("/questions", command((ctx, req) => setQuestionsSwitch(ctx, req.body)));

export default router;
