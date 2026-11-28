import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { asActor, fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { runImportTeamEffectFixture } from "./support/import-check-link-transaction-fixture.mjs";

const words = ["import.check", "import.link"];
const seedName = "fixtures/imports-check-link-hidden.sql";
const roles = "/api/organization/roles";

async function addNativeLayers(lab, { club, team, coach, platform }) {
  return asActor(lab.url, platform, async k => {
    await k.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
    const { rows: [{ id: version }] } = await k.query(`
      insert into public.permission_club_role_versions(club_id,system_role_id,based_on_revision,answered_revision,created_by_user_id)
      select $1,id,revision,revision,$3 from public.permission_roles where id=$2 returning id`,
    [club, ROLE_IDS.club_admin, platform]);
    await k.query("insert into public.permission_club_role_version_items select $1,permission_word from public.permission_role_items where role_id=$2",
      [version, ROLE_IDS.club_admin]);
    await k.query(`insert into public.permission_club_role_version_changes
      (version_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
      values($1,1,'create',$2,'platform_admin','Disposable version',
        array(select permission_word from public.permission_club_role_version_items where version_id=$1))`, [version, platform]);

    const { rows: [{ id: custom }] } = await k.query(`insert into public.permission_custom_roles
      (user_id,base_role_id,scope_type,scope_id,club_id,holding_row_table,holding_row_id,holding_row_version,
       frozen_from,frozen_from_revision,created_by_user_id)
      select $1,$2,'team',$3,$4,'user_team_roles',h.id,h.updated_at,'default',r.revision,$5
      from public.user_team_roles h join public.permission_roles r on r.id=$2
      where h.user_id=$1 and h.team_id=$3 returning id`, [coach, ROLE_IDS.team_coach, team, club, platform]);
    await k.query("insert into public.permission_custom_role_items select $1,permission_word from public.permission_role_items where role_id=$2",
      [custom, ROLE_IDS.team_coach]);
    await k.query(`insert into public.permission_custom_role_changes
      (custom_role_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
      values($1,1,'create',$2,'platform_admin','Disposable custom',
        array(select permission_word from public.permission_custom_role_items where custom_role_id=$1))`, [custom, platform]);
    return { version, custom };
  });
}

const roleSnapshot = f => f.one(`select
  pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) evaluator,
  (select jsonb_agg(r order by id) from public.permission_roles r) roles,
  (select jsonb_agg(r order by id) from public.permission_club_role_versions r) versions,
  (select jsonb_agg(r order by id) from public.permission_custom_roles r) custom,
  (select jsonb_agg(r order by role_id,permission_word) from public.permission_role_items r) role_items,
  (select jsonb_agg(r order by version_id,permission_word) from public.permission_club_role_version_items r) version_items,
  (select jsonb_agg(r order by custom_role_id,permission_word) from public.permission_custom_role_items r) custom_items,
  (select count(*)::int from public.permission_role_changes) role_audit,
  (select count(*)::int from public.permission_club_role_version_changes) version_audit,
  (select count(*)::int from public.permission_custom_role_changes) custom_audit`);

test("hidden Check and Link seed preserves native scope, rollback and existing Settings", async t => {
  const originalUrl = process.env.DATABASE_URL;
  const lab = await createPagesDatabase({ through: "202612211000", label: "imports_hidden_seed" });
  const { client } = lab;
  let server;
  try {
    const f = fixtures(client);
    const club = await f.club("Owning club");
    const otherClub = await f.club("Other club");
    const team = await f.team(club);
    const adjacent = await f.team(club);
    const foreign = await f.team(otherClub);
    const platform = await f.user("Platform");
    const admin = await f.user("Club admin");
    const coach = await f.user("Native coach");
    const outsider = await f.user("No legacy role");
    await f.grantPlatform(platform);
    await f.grantClub(admin, club);
    await f.grantTeam(coach, team);
    await client.query(`insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
      values($1,'platform',null),($2,'club',$3),($4,'team',$5)`, [platform, admin, club, coach, team]);
    const { version, custom } = await addNativeLayers(lab, { club, team, coach, platform });
    const seed = await readFile(new URL("./support/import-check-link-hidden-seed-fixture.sql", import.meta.url), "utf8");

    await t.test("transactional seed touches only the native layers and rolls back byte-for-byte", async () => {
      const before = await roleSnapshot(f);
      await client.query("begin");
      try {
        await client.query(seed);
        const touched = await client.query(`select layer,id,items_added from (
          select 'role' as layer,role_id id,items_added from public.permission_role_changes where migration_name=$1
          union all select 'version',version_id,items_added from public.permission_club_role_version_changes where migration_name=$1
          union all select 'custom',custom_role_id,items_added from public.permission_custom_role_changes where migration_name=$1
        ) staged order by layer,id`, [seedName]);
        assert.deepEqual(touched.rows, [
          { layer: "custom", id: custom, items_added: words }, { layer: "role", id: ROLE_IDS.club_admin, items_added: words },
          { layer: "role", id: ROLE_IDS.team_coach, items_added: words }, { layer: "version", id: version, items_added: words },
        ]);
      } finally {
        await client.query("rollback");
      }
      assert.deepEqual(await roleSnapshot(f), before);
    });

    await client.query("begin");
    await client.query(seed);
    await client.query("commit");
    server = await startServer(lab.url);
    const [platformCookie, clubCookie, coachCookie] = await Promise.all([platform, admin, coach].map(server.cookieFor));
    const token = cookie => cookie.slice("optimove_session=".length);
    const native = (userId, cookie, scopeType, scopeId, teamId = team) => ({
      userId, token: token(cookie), scopeType, scopeId, clubId: club, teamId,
    });
    const check = (context, word) => runImportTeamEffectFixture(server.pool, context, word, async () => true);

    await t.test("fresh checked standing follows native ownership, current selection and live session", async () => {
      const clubScope = native(admin, clubCookie, "club", club, adjacent);
      const teamScope = native(coach, coachCookie, "team", team);
      for (const word of words) {
        assert.deepEqual(await check(clubScope, word), { status: "ok", result: true });
        assert.deepEqual(await check(teamScope, word), { status: "ok", result: true });
        assert.deepEqual(await check({ ...clubScope, teamId: foreign }, word), { status: "missing" });
        assert.deepEqual(await check({ ...teamScope, scopeId: adjacent, teamId: adjacent }, word), { status: "missing" });
        assert.deepEqual(await check({ ...teamScope, userId: outsider }, word), { status: "missing" });
      }
      assert.equal((await server.api(platformCookie, "/api/training-load/gpexe/teams/" + team + "/status")).status, 200);
      const moved = await client.query("update public.user_workspace_preferences set scope_id=$2 where user_id=$1", [coach, adjacent]);
      assert.equal(moved.rowCount, 1);
      assert.deepEqual(await check(teamScope, "import.check"), { status: "missing" });
      await client.query("update public.user_workspace_preferences set scope_id=$2 where user_id=$1", [coach, team]);
      await client.query("delete from public.auth_sessions where user_id=$1", [coach]);
      assert.deepEqual(await check(teamScope, "import.check"), { status: "missing" });
      const fresh = await server.cookieFor(coach);
      assert.deepEqual(await check(native(coach, fresh, "team", team), "import.link"), { status: "ok", result: true });
      const freshScope = native(coach, fresh, "team", team);
      await asActor(lab.url, platform, async k => {
        await k.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
        await k.query(`insert into public.club_permission_ceiling(club_id,module_word,closed_by_user_id,reason)
          values($1,'imports',$2,'Disposable licence test')`, [club, platform]);
        await k.query(`insert into public.club_permission_ceiling_changes(club_id,module_word,action,performed_by_user_id,reason)
          values($1,'imports','close',$2,'Disposable licence test')`, [club, platform]);
      });
      assert.deepEqual(await check(freshScope, "import.link"), { status: "missing" });
      assert.deepEqual(await check(clubScope, "import.check"), { status: "missing" });
      assert.equal((await server.api(platformCookie, "/api/training-load/gpexe/teams/" + team + "/status")).status, 200);
      await asActor(lab.url, platform, async k => {
        await k.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
        await k.query("delete from public.club_permission_ceiling where club_id=$1 and module_word='imports'", [club]);
        await k.query(`insert into public.club_permission_ceiling_changes(club_id,module_word,action,performed_by_user_id,reason)
          values($1,'imports','open',$2,'Disposable licence test')`, [club, platform]);
      });
      assert.deepEqual(await check(freshScope, "import.link"), { status: "ok", result: true });
      assert.deepEqual(await f.one(`select public.permission_word_honoured('import.approve') approve,
        public.permission_word_honoured('import.undo') undo`), { approve: false, undo: false });
    });

    await t.test("legacy Roles roundtrip retains the hidden words and refuses to remove them", async () => {
      const catalog = await server.api(platformCookie, roles + "/catalog?clubId=" + club);
      assert.equal(catalog.status, 200, catalog.text);
      for (const word of words) {
        const entry = catalog.body.permissions.find(entry => entry.word === word);
        assert.equal(entry.checked, false);
        assert.equal(entry.honoured, false);
      }
      const roleId = ROLE_IDS.club_admin;
      const data = await f.one(`select revision,array(select permission_word from public.permission_role_items where role_id=$1 order by 1) items
        from public.permission_roles where id=$1`, [roleId]);
      const change = body => server.api(platformCookie, roles + "/" + roleId + "/change",
        { method: "POST", body: { expectedRevision: data.revision, requestKey: randomUUID(), reason: "Disposable roundtrip", ...body } });
      const denied = await change({ items: data.items.filter(word => !words.includes(word)) });
      assert.equal(denied.status, 409, denied.text);
      assert.equal(denied.body.error, "permission_not_available_yet");
      const kept = await change({ items: data.items, description: "Existing Settings route keeps staged words" });
      assert.equal(kept.status, 200, kept.text);
      assert.deepEqual((await f.one(`select array_agg(permission_word order by permission_word) items
        from public.permission_role_items where role_id=$1 and permission_word=any($2::text[])`, [roleId, words])).items, words);
    });

    await t.test("the unnumbered operator draft applies, rolls back exactly, reapplies and refuses after evidence", async () => {
      const read = name => readFile(new URL("../../docs/runbooks/import-check-link-bridge-draft/" + name + ".sql", import.meta.url), "utf8");
      const [preflight, apply, postcheck, rollback] = await Promise.all(["preflight", "apply", "postcheck", "rollback"].map(read));
      const operator = await createPagesDatabase({ through: "202612211000", label: "imports_operator_draft" });
      const { client } = operator;
      const f = fixtures(client);
      try {
        const prior = await f.one("select migration_name,checksum from public.schema_migrations order by migration_name desc limit 1");
        const evaluator = await f.one("select prosrc, pg_get_functiondef(oid) ddl from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)')");
        const staged = evaluator.ddl.replace("'sources.connect'", "'sources.connect', 'import.check', 'import.link'");
        assert.notEqual(staged, evaluator.ddl, "the disposable predecessor carries Sources Connect");
        const md5 = text => createHash("md5").update(text).digest("hex");
        const guardBody = apply.split("$import_check_link_use_guard$")[1];
        const draftName = "migrations_v2/209912310000_import_check_link_disposable.sql";
        const tokens = {
          MIGRATION_NAME: draftName, PREVIOUS_MIGRATION_NAME: prior.migration_name, PREVIOUS_MIGRATION_SHA256: prior.checksum,
          PREVIOUS_EVALUATOR_MD5: md5(evaluator.prosrc),
          STAGED_EVALUATOR_MD5: md5(evaluator.prosrc.replace("'sources.connect'", "'sources.connect', 'import.check', 'import.link'")),
          FIRST_USE_GUARD_MD5: md5(guardBody), STAGED_EVALUATOR_DDL: staged + ";", PREVIOUS_EVALUATOR_DDL: evaluator.ddl + ";",
        };
        const fill = sql => sql.replace(/@@([A-Z0-9_]+)@@/g, (_, key) => {
          assert.ok(tokens[key], key);
          return tokens[key];
        });
        tokens.MIGRATION_SHA256 = createHash("sha256").update(fill(apply)).digest("hex");
        const before = await roleSnapshot(f);
        const assertChecks = async sql => {
          const answer = [].concat(await client.query(fill(sql)))[0].rows[0];
          assert.ok(Object.values(answer).every(value => value === true), JSON.stringify(answer));
        };
        await assertChecks(preflight);
        const run = async () => {
          await client.query("begin");
          await client.query(fill(apply));
          await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values ($1,$2,'fixture')", [draftName, tokens.MIGRATION_SHA256]);
          await client.query("commit");
          await assertChecks(postcheck);
        };
        const down = () => client.query(fill(rollback));
        await run();
        await down();
        assert.deepEqual(await roleSnapshot(f), before);
        await assertChecks(preflight);
        await run();
        await client.query("update training_load.import_check_link_bridge_use set first_checked_write_at=clock_timestamp()");
        for (const alteration of ["update training_load.import_check_link_bridge_use set first_checked_write_at=null",
          "delete from training_load.import_check_link_bridge_use", "truncate training_load.import_check_link_bridge_use"]) {
          await assert.rejects(client.query(alteration), /immutable/);
        }
        await assert.rejects(down(), /refuses checked/);
        await client.query("rollback");
      } finally { await operator.drop(); }
    });
  } finally {
    try { await server?.stop(); }
    finally { await lab.drop(); process.env.DATABASE_URL = originalUrl; }
  }
});
