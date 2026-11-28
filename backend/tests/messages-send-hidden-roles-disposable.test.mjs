import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { buildDatabase, fixtures, key, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";

const predecessor = "b8d845bf6cf10ff67e156a46513f9cb8d0ea7739";
const word = "messages.send";

test("a hidden native Messages Send stage remains compatible with current and previous Settings replacements", async () => {
  const originalUrl = process.env.DATABASE_URL;
  const db = await buildDatabase({ label: "messages_roles", upTo: "202612251000_messages_v123_closed_scope.sql" });
  const k = new pg.Client({ connectionString: db.url });
  const servers = [];
  try {
    await k.connect();
    const f = fixtures(k);
    const club = await f.club("Scoped Messages club");
    const team = await f.team(club, "Scoped Messages team");
    const platform = await f.user("Platform staff");
    const admin = await f.user("Native club admin");
    const coach = await f.user("Native team coach");
    await f.grantPlatform(platform);
    await f.grantClub(admin, club);
    await f.grantTeam(coach, team);
    await k.query(`insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
      values($1,'platform',null),($2,'club',$3),($4,'team',$5)`, [platform, admin, club, coach, team]);
    for (const file of ["messages-scoped-send-apply.draft.sql"]) {
      await k.query(await readFile(new URL("../../docs/runbooks/" + file, import.meta.url), "utf8"));
    }
    assert.deepEqual(await f.one(`select public.permission_word_honoured('messages.send') as installed,
      exists(select from public.permission_role_items where permission_word='messages.send') as seeded`),
    { installed: true, seeded: false }, "internal vocabulary alone grants no access");
    await editVariablesManageTestRole(k, word, true, ROLE_IDS.club_admin);
    await editVariablesManageTestRole(k, word, true, ROLE_IDS.team_coach);
    assert.deepEqual(await f.one(`select public.user_has_permission($1,$2,'club',$3) as admin,
      public.user_has_permission($4,$2,'team',$5) as coach,
      public.user_has_permission($4,$2,'club',$3) as coach_club`, [admin, word, club, coach, team]),
    { admin: true, coach: true, coach_club: false });

    servers.push(await startServer(db.url));
    if (process.env.OPTIMOVE_MESSAGES_SCOPED_PREVIOUS_SERVER) {
      const previous = path.resolve(process.env.OPTIMOVE_MESSAGES_SCOPED_PREVIOUS_SERVER);
      const git = (...args) => execFileSync("git", ["-C", previous, ...args], { encoding: "utf8" }).trim();
      assert.equal(git("rev-parse", "HEAD"), predecessor);
      assert.equal(git("status", "--porcelain"), "");
      const archived = await import(pathToFileURL(path.join(previous, "backend/tests/support/permission-roles-world.mjs")));
      servers.push(await archived.startServer(db.url));
    }
    for (const server of servers) {
      const platformCookie = await server.cookieFor(platform);
      for (const native of [admin, coach]) {
        const me = await server.api(await server.cookieFor(native), "/api/auth/me");
        assert.equal(me.status, 200, me.text);
        assert.ok(!me.body.user.permissions.includes(word));
      }
      const root = "/api/organization/roles";
      const catalogue = await server.api(platformCookie, root + "/catalog?clubId=" + club);
      assert.equal(catalogue.status, 200, catalogue.text);
      assert.equal(catalogue.body.permissions.find(entry => entry.word === word)?.checked, false);
      for (const roleId of [ROLE_IDS.club_admin, ROLE_IDS.team_coach]) {
        const role = await f.one(`select revision,array(
          select permission_word from public.permission_role_items where role_id=$1 order by 1
        ) as items from public.permission_roles where id=$1`, [roleId]);
        const change = (body) => server.api(platformCookie, root + "/" + roleId + "/change", {
          method: "POST",
          body: { requestKey: key(), reason: "Staged Messages replacement", expectedRevision: role.revision, ...body },
        });
        const missing = await change({ items: role.items.filter(item => item !== word) });
        assert.equal(missing.status, 409, missing.text);
        assert.equal(missing.body.error, "permission_not_available_yet");
        const retained = await change({ items: role.items, description: "Staged Messages metadata " + key() });
        assert.equal(retained.status, 200, retained.text);
        const stored = await f.one("select count(*)::int as n from public.permission_role_items where role_id=$1 and permission_word=$2", [roleId, word]);
        assert.equal(stored.n, 1);
      }
    }
    const rollback = await readFile(new URL("../../docs/runbooks/messages-scoped-send-rollback.draft.sql", import.meta.url), "utf8");
    await assert.rejects(k.query(rollback), /hidden role evaluator or grants differ/);
    await k.query("rollback");
    assert.equal((await f.one("select public.permission_word_honoured('messages.send') as staged")).staged, true);
    assert.deepEqual(await f.one(`select (select first_committed_send_at from messages_staff.send_state) as first_use,
      (select count(*)::int from messages_staff.send_receipt) as receipts,
      (select enabled from messages_staff.admission) as enabled`),
    { first_use: null, receipts: 0, enabled: false });
  } finally {
    try {
      for (const server of servers.reverse()) await server.stop();
    } finally {
      await k.end();
      await db.drop();
      process.env.DATABASE_URL = originalUrl;
    }
  }
});
