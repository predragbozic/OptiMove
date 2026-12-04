import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "../../backend/node_modules/pg/esm/index.mjs";
import { computeCapabilities, loadAuthorizationContext } from "../../backend/src/authz.js";
import { createMediaStorageService } from "../../backend/src/mediaStorage.js";
import { createMediaUploadService } from "../../backend/src/mediaUploads.js";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs, openSettings, openSettingsSection } from "../lib/browser.mjs";

let world, db;
const GB = 1_000_000_000;
const policyPath = "/api/admin/media/storage-accounts";
const draftPath = "/api/media/storage?exerciseDraft=true";
before(async () => {
  Object.assign(process.env, {
    MEDIA_STORAGE_ENABLED: "true",
    R2_ACCOUNT_ID: "0".repeat(32),
    R2_ACCESS_KEY_ID: "fixture",
    R2_SECRET_ACCESS_KEY: "fixture",
    R2_BUCKET: "optimove-exercise-videos",
  });
  world = await startWorld();
  db = new Pool({ connectionString: world.databaseUrl });
});
after(async () => { await db?.end(); await world?.stop(); });

async function call(actor, path, method = "GET", body, key) {
  const account = world.accounts.find(row => row.role === actor);
  const response = await fetch(world.baseUrl + path, {
    method,
    headers: { Cookie: `optimove_session=${account.sessionToken}`, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

test("club ownership and coach allocations are scoped, serialized and enforceable before any external write", async () => {
  const clubAdmin = world.accounts.find(row => row.role === "club_admin");
  const coach = world.accounts.find(row => row.role === "team_coach");
  const outsider = world.accounts.find(row => row.role === "other_club_admin");
  const initial = await call("club_admin", draftPath);
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  const [clubAccount] = initial.data.accounts;
  const clubId = clubAccount.owner.id;
  assert.equal(clubAccount.owner.type, "club");
  assert.equal(clubAccount.availableBytes, "0");
  const other = await call("other_club_admin", draftPath);
  assert.notEqual(other.data.accounts[0].owner.id, clubId);
  const base = `${policyPath}/${clubAccount.storageAccountId}`;
  const cap = await call("platform_admin", base + "/limit", "PATCH", { expectedRevision: clubAccount.revision, limitBytes: String(5 * GB), reason: "Fixture club cap" });
  assert.equal(cap.status, 200, JSON.stringify(cap.data));
  const alloc = await call("platform_admin", base + "/allocations");
  assert.equal(alloc.status, 200, JSON.stringify(alloc.data));
  assert.equal(alloc.data.unallocatedBytes, String(5 * GB));
  const set = (actor, userId, bytes, revision) => call(actor, base + "/allocations/" + userId, "PATCH", { expectedRevision: revision, limitBytes: String(bytes), reason: "Fixture allocation" });
  assert.equal((await set("club_admin", clubAdmin.id, GB, alloc.data.revision)).status, 403);
  assert.equal((await set("platform_admin", outsider.id, GB, alloc.data.revision)).status, 404);
  const zero = await set("platform_admin", clubAdmin.id, 0, alloc.data.revision);
  assert.equal(zero.status, 200, JSON.stringify(zero.data));
  const upload = { context: { type: "exercise_create", clubId: other.data.accounts[0].owner.id }, kind: "video", purpose: "exercise_video",
    file: { name: "fixture.mp4", sizeBytes: "60", mimeType: "video/mp4" } };
  const rejected = await call("club_admin", "/api/media/uploads", "POST", upload, randomUUID());
  assert.equal(rejected.data.code, "storage_quota_exceeded");
  const clubExercise = await call("club_admin", "/api/exercises", "POST", { name: "Club exercise without a file", expectedClubId: clubId });
  assert.equal(clubExercise.status, 201, JSON.stringify(clubExercise.data));
  assert.equal(clubExercise.data.ownerScope, "club");
  assert.equal((await call("other_club_admin", "/api/exercises/" + clubExercise.data.id)).status, 404);
  const listed = await call("club_admin", "/api/exercises?kind=accessible&q=Club");
  assert.equal(listed.status, 200);
  assert.ok(JSON.stringify(listed.data).includes(clubExercise.data.id));
  assert.equal((await call("club_admin", "/api/exercises/" + clubExercise.data.id, "PATCH", { name: "Updated club exercise" })).status, 200);
  const assigned = await set("platform_admin", clubAdmin.id, 3 * GB, zero.data.revision);
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  assert.equal(assigned.data.unallocatedBytes, String(2 * GB));
  const race = await Promise.all([set("platform_admin", coach.id, 2 * GB, assigned.data.revision),set("platform_admin", coach.id, 2 * GB, assigned.data.revision)]);
  assert.deepEqual(race.map(result => result.status).sort(), [200,409]);
  const current = race.find(result => result.status === 200).data;
  assert.equal(current.unallocatedBytes, "0");
  assert.equal((await set("platform_admin", coach.id, 3 * GB, current.revision)).data.code, "club_allocations_exceed_limit");
  const granted = await call("club_admin", "/api/media/uploads", "POST", upload, randomUUID());
  assert.equal(granted.status, 201, JSON.stringify(granted.data));
  const stored = await db.query("select storage_account_id, context from media.uploads where id=$1",[granted.data.uploadId]);
  assert.equal(stored.rows[0].storage_account_id, clubAccount.storageAccountId);
  assert.equal(stored.rows[0].context.clubId, clubId);
  assert.equal((await call("club_admin", draftPath)).data.accounts[0].availableBytes, String(3 * GB - 60));
  assert.equal((await set("platform_admin", clubAdmin.id, 0, current.revision)).data.code, "allocation_has_pending_uploads");
  const image = await call("club_admin", "/api/media/uploads", "POST", {
    ...upload, kind: "image", purpose: "exercise_image",
    file: { name: "fixture.png", sizeBytes: "60", mimeType: "image/png" },
  }, randomUUID());
  assert.equal(image.status, 201, JSON.stringify(image.data));
  const pending = await call("club_admin", "/api/media/uploads", "POST", upload, randomUUID());
  assert.equal(pending.status, 429, "the club account already has two active reservations");

  // Exercise the production completion transaction with the two reserved,
  // immutable objects represented by a local provider fixture.
  const store = {
    assertConfigured() {},
    async head(key) {
      const {rows:[row]} = await db.query("select expected_size_bytes,expected_mime_type from media.uploads where temporary_object_key=$1",[key]);
      return { sizeBytes:row.expected_size_bytes, mimeType:row.expected_mime_type, etag:"fixture" };
    },
  };
  const service = createMediaUploadService({
    pool:db,storage:createMediaStorageService(db),store,
    inspect:async (_store, record)=>record.purpose==="exercise_video" ? {durationSeconds:2,width:16,height:16} : {width:16,height:16},
  });
  const user = (await db.query("select * from public.users where id=$1",[clubAdmin.id])).rows[0];
  const authz = await loadAuthorizationContext(user,db.query.bind(db));
  authz.capabilities=computeCapabilities(authz);
  const req={user,authz,sessionToken:clubAdmin.sessionToken};
  for(const entry of [granted,image]) assert.equal((await service.complete(req,entry.data.uploadId)).httpStatus,200);
  const video={source:"asset",mediaId:granted.data.mediaId};
  const picture={source:"asset",mediaId:image.data.mediaId};
  const attached=await call("club_admin","/api/exercises","POST",{
    name:"Club exercise with media",expectedClubId:clubId,media:{video,image:picture},
  });
  assert.equal(attached.status,201,JSON.stringify(attached.data));
  assert.equal(attached.data.media.video.mediaId,video.mediaId);
  assert.equal(attached.data.media.image.mediaId,picture.mediaId);
  const retry=await call("club_admin","/api/exercises","POST",{
    name:"Cannot claim the same upload again",expectedClubId:clubId,media:{video},
  });
  assert.equal(retry.status,404);
  const switchingUpload=await call("club_admin","/api/media/uploads","POST",upload,randomUUID());
  assert.equal(switchingUpload.status,201);
  await db.query("insert into public.user_global_roles(user_id,role,is_active) values($1,'independent_coach',true)",[clubAdmin.id]);
  const storage = createMediaStorageService(db);
  const switchingService = createMediaUploadService({
    pool: db,
    storage: {
      ...storage,
      async reserveUpload(input) {
        const reserved = await storage.reserveUpload(input);
        const switched = await call("club_admin", "/api/auth/workspace", "PUT", { type: "private_coach", scopeId: null });
        assert.equal(switched.status, 200, JSON.stringify(switched.data));
        return reserved;
      },
    },
    store: { ...store, async signPut() { assert.fail("A switched workspace must never receive a new signed URL"); } },
  });
  await assert.rejects(switchingService.initiate(req, upload, randomUUID()), error => error.status === 403);
  assert.equal((await call("club_admin", "/api/media/uploads/" + switchingUpload.data.uploadId + "/renew", "POST")).status, 403);
  assert.equal((await call("club_admin", "/api/media/uploads/" + switchingUpload.data.uploadId + "/complete", "POST")).status, 403);
  assert.equal((await call("club_admin", "/api/exercises", "POST", { name: "Stale club editor", expectedClubId: clubId })).status, 409);
  assert.equal((await call("club_admin", draftPath)).data.accounts[0].owner.type, "user");
  const personal = await call("club_admin", "/api/exercises", "POST", { name: "Personal exercise", expectedClubId: null });
  assert.equal(personal.status, 201, JSON.stringify(personal.data));
  assert.equal(personal.data.ownerScope, "user");
  assert.equal((await call("club_admin","/api/exercises","POST",{name:"Wrong quota owner",expectedClubId:null,media:{video}})).status,404);
});

test("Platform Media shows the club allocation totals and coach options in Chrome", async () => {
  const browser = await launch();
  try {
    const { page, pageErrors } = await openAs(browser, world, "platform_admin", 1280);
    await openSettings(page);
    await openSettingsSection(page, "storage");
    // Identify the provisioned account by its server-owned club storage ID.
    const usage = await call("platform_admin", policyPath);
    const account = usage.data.accounts.find(row => row.owner.type === "club" && row.limitBytes === String(5 * GB));
    assert.ok(account, "the 5 GB club storage account is provisioned");
    const card = page.locator(`[data-storage-account="${account.storageAccountId}"]`);
    await card.getByRole("button", { name: "Coach allocations" }).click();
    await card.getByText(/Club total 5 GB.*Allocated 5 GB.*Unallocated 0 B/).waitFor();
    await card.getByLabel("Coach", { exact: true }).selectOption({ label: "Club Admin Example · 3 GB" });
    assert.equal(await card.getByLabel(/Allocation \(GB/).inputValue(), "3");
    assert.deepEqual(pageErrors, []);
  } finally { await browser.close(); }
});
