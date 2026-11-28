import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";
import { reclaimStaleImportCheckFixture, runImportTeamEffectFixture } from "./support/import-check-link-transaction-fixture.mjs";

test("only freshly authorized Imports Check and Link fixture writes may effect a team", async t => {
  const originalUrl = process.env.DATABASE_URL;
  const lab = await createPagesDatabase({ through: "202612241000", label: "imports_check_link" });
  const { client } = lab;
  let server;
  try {
    const f = fixtures(client);
    const club = await f.club("Owning club");
    const secondClub = await f.club("Other club");
    const team = await f.team(club, "Own team");
    const neighbor = await f.team(club, "Neighbor");
    const foreign = await f.team(secondClub, "Foreign team");
    const coach = await f.user("Coach");
    const outsider = await f.user("Outsider");
    const athleteUser = await f.user("Athlete");
    await f.grantTeam(coach, team);
    await f.grantTeam(outsider, foreign);
    await f.makeAthlete(athleteUser);
    const { id: athlete } = await f.one("select id from public.athletes where user_id=$1", [athleteUser]);
    await client.query(
      "insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type) values($1,$2,$3,'team')",
      [athlete, club, team],
    );
    await client.query(
      "insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2),($3,'team',$4)",
      [coach, team, outsider, foreign],
    );
    await client.query(
      "insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id) values($1,'755',$2),($3,'756',$2)",
      [team, coach, neighbor],
    );
    const stale = async teamId => (await f.one(`
      insert into training_load.gpexe_import_checks(owner_team_id,requested_by_user_id,window_from,window_to,heartbeat_at,gpexe_team_id)
      values($1,$2,current_date-1,current_date-1,now()-interval '1 hour',$3) returning id`, [teamId, coach, teamId === team ? "755" : "756"])).id;
    const staleId = await stale(team);
    const neighborStale = await stale(neighbor);
    const status = checkId => f.one("select status,error_code from training_load.gpexe_import_checks where id=$1", [checkId]);

    server = await startServer(lab.url);
    const { CHECK_STALE_AFTER_MINUTES } = await import("../src/gpexeImportService.js");
    const [coachCookie, outsiderCookie] = await Promise.all([coach, outsider].map(server.cookieFor));
    const ctx = { userId: coach, token: coachCookie.slice("optimove_session=".length), clubId: club, teamId: team, scopeType: "team", scopeId: team };
    const write = (word, effect, overrides) => runImportTeamEffectFixture(server.pool,
      { ...ctx, ...overrides }, word, effect);
    const cleanup = k => reclaimStaleImportCheckFixture(k, team, CHECK_STALE_AFTER_MINUTES);

    await t.test("mounted legacy access distinguishes no team and does not expose a foreign team", async () => {
      const url = id => "/api/training-load/gpexe/teams/" + id + "/status";
      const own = await server.api(coachCookie, url(team));
      assert.equal(own.status, 200, own.text);
      const wrong = await server.api(outsiderCookie, url(team));
      const unknown = await server.api(outsiderCookie, url(randomUUID()));
      assert.equal(wrong.status, 404);
      assert.equal(wrong.text, unknown.text);
      const linkRoute = "/api/training-load/gpexe/teams/" + team + "/athlete-links";
      const legacyLink = await server.api(coachCookie, linkRoute,
        { method: "POST", body: { gpexeAthleteId: "103", athleteId: athlete } });
      assert.equal(legacyLink.status, 201, legacyLink.text);
      const unlinkRoute = linkRoute + "/" + legacyLink.body.link.id + "/unlink";
      const legacyUnlink = await server.api(coachCookie, unlinkRoute, { method: "POST", body: {} });
      assert.equal(legacyUnlink.status, 200, legacyUnlink.text);
      assert.deepEqual(legacyUnlink.body, { ok: true });
    });

    await t.test("unstaged and separately removed words refuse before invoking the effect", async () => {
      let effects = 0;
      const effect = async k => { effects++; return cleanup(k); };
      assert.deepEqual(await write("import.check", effect), { status: "missing" });
      assert.equal(effects, 0);
      assert.deepEqual(await status(staleId), { status: "running", error_code: null });
      const { evaluator } = await f.one("select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) as evaluator");
      const stage = evaluator.replace("'variables.view'", "'variables.view', 'import.check', 'import.link'");
      assert.notEqual(stage, evaluator);
      await client.query(stage);
      await editVariablesManageTestRole(client, "import.check", true, ROLE_IDS.club_admin);
      await editVariablesManageTestRole(client, "import.check", true, ROLE_IDS.team_coach);
      assert.deepEqual(await write("import.link", effect), { status: "missing" });
      assert.equal(effects, 0);
      assert.deepEqual(await write("import.check", effect, { clubId: secondClub }), { status: "missing" });
      assert.deepEqual(await status(staleId), { status: "running", error_code: null });
    });

    await t.test("the native role revoker wins before the team lock and prevents stale-check cleanup", async () => {
      const holder = await server.pool.connect();
      let pending;
      try {
        await holder.query("begin");
        const { rows: [{ pid }] } = await holder.query("select pg_backend_pid() as pid");
        await holder.query("update public.user_team_roles set is_active=false where user_id=$1 and team_id=$2", [coach, team]);
        pending = write("import.check", cleanup);
        const deadline = Date.now() + 2_200;
        let waiting = false;
        while (!waiting && Date.now() < deadline) {
          ({ waiting } = await f.one(`
            select exists(select 1 from pg_stat_activity a where a.datname=current_database()
                and $1 = any(pg_blocking_pids(a.pid))) as waiting`, [pid]));
          if (!waiting) await delay(20);
        }
        assert.equal(waiting, true);
        const { acquired } = (await holder.query(
          "select pg_try_advisory_xact_lock(hashtextextended('gpexe-import-team:' || $1::text,21)) as acquired",
          [team],
        )).rows[0];
        assert.equal(acquired, true, "the waiting writer has not taken the team lock before actor scope");
        await holder.query("commit");
        assert.deepEqual(await pending, { status: "missing" });
      } finally {
        await holder.query("rollback");
        holder.release();
        await pending?.catch(() => {});
      }
      assert.deepEqual(await status(staleId), { status: "running", error_code: null });
      await client.query("update public.user_team_roles set is_active=true where user_id=$1 and team_id=$2", [coach, team]);
      assert.deepEqual(await write("import.check", cleanup), { status: "ok", result: [staleId] });
      assert.deepEqual(await status(staleId), { status: "failed", error_code: "abandoned" });
      assert.deepEqual(await status(neighborStale), { status: "running", error_code: null });
    });

    await t.test("Link has its own word and existing database history rules", async () => {
      await editVariablesManageTestRole(client, "import.link", true, ROLE_IDS.club_admin);
      await editVariablesManageTestRole(client, "import.link", true, ROLE_IDS.team_coach);
      const add = k => k.query(`insert into training_load.gpexe_athlete_links
        (owner_team_id,gpexe_athlete_id,athlete_id,linked_by_user_id) values($1,'104',$2,$3) returning id`,
        [team, athlete, coach]).then(({ rows }) => rows[0].id);
      const added = await write("import.link", add);
      assert.equal(added.status, "ok");
      const linkId = added.result;
      const unlink = k => k.query(`update training_load.gpexe_athlete_links set unlinked_at=now(),unlinked_by_user_id=$3
        where id=$1 and owner_team_id=$2 and unlinked_at is null returning id`, [linkId, team, coach]).then(result => result.rowCount);
      const beforeRevocation = await write("import.link", unlink, { token: "invalid-session" });
      assert.deepEqual(beforeRevocation, { status: "missing" });
      assert.deepEqual(await write("import.link", unlink), { status: "ok", result: 1 });
      assert.deepEqual(await write("import.link", unlink), { status: "ok", result: 0 });
      assert.equal((await f.one("select unlinked_by_user_id from training_load.gpexe_athlete_links where id=$1", [linkId])).unlinked_by_user_id, coach);
    });


    await t.test("staged mounted routes keep the independent Check and Link read/write boundaries", async () => {
      await client.query("create table training_load.import_check_link_bridge_use (singleton boolean primary key check (singleton), first_checked_write_at timestamptz)");
      await client.query("insert into training_load.import_check_link_bridge_use(singleton) values (true)");
      const firstUse = async () => (await f.one("select first_checked_write_at from training_load.import_check_link_bridge_use")).first_checked_write_at;
      const base = "/api/training-load/gpexe/teams/" + team;
      const fetch = (tail, method = "GET", body) => server.api(coachCookie, base + tail, { method, body });
      const missing = await server.api(coachCookie, "/api/training-load/gpexe/teams/" + randomUUID() + "/status");
      const sameMissing = async promise => {
        const answer = await promise;
        assert.equal(answer.status, 404, answer.text);
        assert.equal(answer.text, missing.text);
      };
      const put = (word, add) => editVariablesManageTestRole(client, word, add, ROLE_IDS.team_coach);
      await put("import.check", false);
      const shared = ["/status", "/candidates", "/calendar?from=2026-10-10&to=2026-10-10"];
      for (const tail of shared) assert.equal((await fetch(tail)).status, 200, tail);
      assert.equal((await fetch("/athlete-links")).status, 200);
      assert.equal((await fetch("/source-athletes")).status, 200);
      await sameMissing(fetch("/checks/" + staleId));
      await sameMissing(fetch("/checks", "POST", {}));
      const candidate = randomUUID();
      await sameMissing(fetch("/candidates/" + candidate + "/preview", "POST", {}));
      const subset = await fetch("/candidates/" + candidate + "/preview", "POST", { excludedAthleteIds: [] });
      assert.equal(subset.status, 400, subset.text);
      await sameMissing(fetch("/athlete-links/" + randomUUID() + "/unlink", "POST", {}));
      assert.equal(await firstUse(), null, "denied and no-op effects leave the marker unused");
      const mountedLink = await fetch("/athlete-links", "POST", { athleteId: athlete, gpexeAthleteId: "108" });
      assert.equal(mountedLink.status, 201, mountedLink.text);
      const recordedAt = await firstUse();
      assert.ok(recordedAt instanceof Date, "a real checked Link records first use");
      const mountedUnlink = await fetch("/athlete-links/" + mountedLink.body.link.id + "/unlink", "POST", {});
      assert.equal(mountedUnlink.status, 200, mountedUnlink.text);
      assert.deepEqual(mountedUnlink.body, { ok: true });
      assert.deepEqual(await firstUse(), recordedAt, "later checked writes never replace first use");

      await put("import.link", false);
      for (const tail of shared) await sameMissing(fetch(tail));
      await sameMissing(fetch("/athlete-links"));
      const self = await fetch("/athlete-identities");
      const selfForeign = await server.api(coachCookie, "/api/training-load/gpexe/teams/" + foreign + "/athlete-identities");
      assert.equal(self.status, selfForeign.status);
      assert.equal(self.text, selfForeign.text);

      await put("import.check", true);
      assert.equal((await fetch("/checks/" + staleId)).status, 200);
      for (const tail of shared) assert.equal((await fetch(tail)).status, 200, tail);
      await sameMissing(fetch("/athlete-links"));
      await sameMissing(fetch("/source-athletes"));
      await sameMissing(fetch("/athlete-links", "POST", { athleteId: athlete, gpexeAthleteId: "109" }));
      const prior = await previousDashboardServer(lab.url, {}, "dfac51f0a4565ec224b8b82c65409408fd5062d5");
      try {
        const previousLink = await globalThis.fetch(prior.baseUrl + base + "/athlete-links", {
          method: "POST",
          headers: { cookie: coachCookie, "content-type": "application/json" },
          body: JSON.stringify({ athleteId: athlete, gpexeAthleteId: "109" }),
        });
        const previousBody = await previousLink.text();
        assert.equal(previousLink.status, 201, previousBody);
        const linkId = JSON.parse(previousBody).link.id;
        await sameMissing(fetch("/athlete-links/" + linkId + "/unlink", "POST", {}));
        const previousUnlink = await globalThis.fetch(prior.baseUrl + base + "/athlete-links/" + linkId + "/unlink", {
          method: "POST",
          headers: { cookie: coachCookie, "content-type": "application/json" },
          body: "{}",
        });
        assert.equal(previousUnlink.status, 200, await previousUnlink.text());
        assert.equal((await fetch("/checks/" + staleId)).status, 200);
      } finally {
        await prior.stop();
      }
      await put("import.link", true);
    });

    await t.test("opt-in real Check transaction admits provider I/O only after cleanup and insertion commit", async () => {
      const service = await import("../src/gpexeImportService.js");
      const previous = await stale(team);
      const window = { from: "2026-10-10", to: "2026-10-10" };
      // Exact v122 Sources draft checker, with a real persisted lease in a
      // disposable store. Provider reservation protocol is tested separately.
      const { openClaimStoreFixture } = await import("./support/source-provider-v121-lab-admission.mjs");
      await openClaimStoreFixture(client);
      await client.query(`
        create function training_load.source_provider_team_is_fenced(p_team uuid)
        returns boolean language sql volatile security definer set search_path=pg_catalog as $checker$
  select exists (
    select from training_load.source_provider_attempt_teams t
    join training_load.source_provider_attempts a on a.id=t.attempt_id
    where t.team_id=p_team and a.state in ('reserved','dispatching','unknown')
      and a.expires_at>clock_timestamp()
  )
$checker$;
        revoke all on function training_load.source_provider_team_is_fenced(uuid) from public;
      `);
      const { id: source } = await f.one(`
        insert into training_load.source_credential_connections
          (source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
        values('gpexe','club',$1,'server3','Disposable lease','exchanged_token',$2) returning id
      `, [club, coach]);
      const lease = await f.one(`
        insert into training_load.source_provider_attempts
          (id,nonce_digest,actor_id,club_id,connection_id,workspace_type,workspace_club_id,actor_basis,
           admission_epoch,operation,target_team_id,target_source_team,host_key,connection_generation,
           host_generation,binding_generation,reserved_at,expires_at)
        values(gen_random_uuid(),decode(repeat('ab',32),'hex'),$1,$2,$3,'club',$2,'club_admin',
               1,'bind',$4,'755','server3',0,0,0,now(),now()+interval '30 seconds') returning id
      `, [coach, club, source, team]);
      await client.query("insert into training_load.source_provider_attempt_teams values($1,$2,0,0)", [lease.id, team]);
      const checkFence = teamId => f.one("select training_load.source_provider_team_is_fenced($1) as fenced", [teamId]);
      assert.deepEqual(await checkFence(team), { fenced: true });
      assert.deepEqual(await checkFence(neighbor), { fenced: false });
      const run = (staffAccess = ctx) => service.startCheck(team, {
        userId: coach, window, wait: true, staffAccess,
      }, { useDurableSourceFence: true });
      let factoryCalls = 0;
      let providerCalls = 0;
      let observedCheck;
      service.setGpexeClientFactory(() => {
        factoryCalls++;
        return {
          async listTeamSessions() {
            providerCalls++;
            assert.deepEqual(await status(previous), { status: "failed", error_code: "abandoned" });
            observedCheck = await f.one(`select id,requested_by_user_id,status from training_load.gpexe_import_checks
              where owner_team_id=$1 and status='running' and id<>$2`, [team, previous]);
            assert.ok(observedCheck);
            assert.equal(observedCheck.requested_by_user_id, coach);
            return [];
          },
          fetchSessionBundle() { assert.fail("The fake provider returned no sessions"); },
        };
      });
      const rejected = { ...ctx, token: "invalid-session" };
      try {
        await assert.rejects(run(rejected), { status: 404, code: "notFound" });
        const before = await f.one("select count(*)::int as count from training_load.gpexe_import_checks where owner_team_id=$1", [team]);
        await assert.rejects(run(), { status: 409, code: "gpexe_change_busy" });
        assert.deepEqual(await status(previous), { status: "running", error_code: null });
        assert.deepEqual(await f.one("select count(*)::int as count from training_load.gpexe_import_checks where owner_team_id=$1", [team]), before);
        assert.equal(factoryCalls, 0);
        assert.equal(providerCalls, 0);
        await client.query("update training_load.source_provider_attempts set state='not_sent', settled_at=now(), counted=false where id=$1", [lease.id]);
        assert.deepEqual(await checkFence(team), { fenced: false });
        const expiryCookie = await server.cookieFor(coach);
        const expiryToken = expiryCookie.slice("optimove_session=".length);
        const { createHash } = await import("node:crypto");
        const tokenHash = createHash("sha256").update(expiryToken).digest("base64url");
        const blocker = await server.pool.connect();
        let pending;
        try {
          await blocker.query("begin");
          await blocker.query("lock table training_load.gpexe_team_settings in access exclusive mode");
          const { rows: [{ pid }] } = await blocker.query("select pg_backend_pid() as pid");
          await client.query(`
            update public.auth_sessions set expires_at=clock_timestamp()+interval '1.3 seconds'
            where token_hash=$1
          `, [tokenHash]);
          pending = assert.rejects(run({ ...ctx, token: expiryToken }), { status: 404, code: "notFound" });
          const deadline = performance.now() + 700;
          let blockedBySettings = false;
          while (!blockedBySettings && performance.now() < deadline) {
            ({ waiting: blockedBySettings } = await f.one(`
              select exists(select from pg_stat_activity a where a.datname=current_database()
                and $1=any(pg_blocking_pids(a.pid))) as waiting
            `, [pid]));
            if (!blockedBySettings) await delay(10);
          }
          assert.equal(blockedBySettings, true, "Check passed admission and reached the held source relation");
          while (!(await f.one("select expires_at <= clock_timestamp() as expired from public.auth_sessions where token_hash=$1", [tokenHash])).expired) {
            await delay(10);
          }
          await blocker.query("commit");
          await pending;
        } finally {
          await blocker.query("rollback");
          blocker.release();
          await pending?.catch(() => {});
        }
        assert.deepEqual(await status(previous), { status: "running", error_code: null });
        assert.deepEqual(await f.one("select count(*)::int as count from training_load.gpexe_import_checks where owner_team_id=$1", [team]), before);
        assert.equal(providerCalls, 0);

        service.setCheckStartCommitFaultForTests(async () => { throw new Error("Disposable pre-commit failure"); });
        try {
          await assert.rejects(run(), { status: 503, code: "check_outcome_unknown" });
        } finally {
          service.setCheckStartCommitFaultForTests(null);
        }
        assert.deepEqual(await status(previous), { status: "running", error_code: null });
        assert.equal(providerCalls, 0);

        const check = await run();
        assert.equal(check.id, observedCheck.id);
        assert.equal(check.status, "succeeded");
        assert.equal(providerCalls, 1);
      } finally {
        service.setGpexeClientFactory(null);
        service.setCheckStartCommitFaultForTests(null);
      }
    });

    await t.test("opt-in real Link and Unlink service writers require the same current standing", async () => {
      const service = await import("../src/gpexeImportService.js");
      const link = { gpexeAthleteId: "107", athleteId: athlete, userId: coach };
      const rejected = { ...ctx, token: "invalid-session" };
      await assert.rejects(service.linkAthlete(team, { ...link, staffAccess: rejected }), { status: 404, code: "notFound" });
      const route = "/api/training-load/gpexe/teams/" + team + "/athlete-links";
      const unknownRoute = "/api/training-load/gpexe/teams/" + randomUUID() + "/athlete-links";
      const body = { athleteId: athlete, gpexeAthleteId: "177" };
      const missing = await server.api(coachCookie, unknownRoute, { method: "POST", body });
      const expiryCookie = await server.cookieFor(coach);
      const { createHash } = await import("node:crypto");
      const hash = createHash("sha256").update(expiryCookie.slice("optimove_session=".length)).digest("base64url");
      const beforeLink = () => f.one(`select
        (select count(*)::int from training_load.gpexe_athlete_links where owner_team_id=$1) as rows,
        (select first_checked_write_at from training_load.import_check_link_bridge_use) as marker`, [team]);
      const initial = await beforeLink();
      const blocker = await server.pool.connect();
      let pending;
      try {
        await blocker.query("begin");
        await blocker.query("lock table training_load.gpexe_athlete_links in access exclusive mode");
        const { rows: [{ pid }] } = await blocker.query("select pg_backend_pid() as pid");
        await client.query("update public.auth_sessions set expires_at=clock_timestamp()+interval '1.5 seconds' where token_hash=$1", [hash]);
        pending = server.api(expiryCookie, route, { method: "POST", body });
        let waiting = false;
        for (let i = 0; i < 60 && !waiting; i++) {
          ({ waiting } = await f.one("select exists(select from pg_stat_activity where datname=current_database() and $1=any(pg_blocking_pids(pid))) as waiting", [pid]));
          if (!waiting) await delay(10);
        }
        assert.equal(waiting, true, "the admitted Link request reached the write table");
        while (!(await f.one("select expires_at <= clock_timestamp() as expired from public.auth_sessions where token_hash=$1", [hash])).expired) await delay(10);
        await blocker.query("commit");
        const refused = await pending;
        assert.deepEqual([refused.status, refused.text], [missing.status, missing.text]);
      } finally {
        await blocker.query("rollback");
        blocker.release();
        await pending?.catch(() => {});
      }
      assert.deepEqual(await beforeLink(), initial, "the uncommitted Link and marker left no change");
      const stored = await service.linkAthlete(team, { ...link, staffAccess: ctx });
      const request = { linkId: stored.id, userId: coach };
      await assert.rejects(service.unlinkAthlete(team, { ...request, staffAccess: rejected }), { status: 404, code: "notFound" });
      assert.equal((await f.one("select unlinked_at from training_load.gpexe_athlete_links where id=$1", [stored.id])).unlinked_at, null);
      assert.equal(await service.unlinkAthlete(team, { ...request, staffAccess: ctx }), true);
      assert.equal(await service.unlinkAthlete(team, { ...request, staffAccess: ctx }), false);
    });
  } finally {
    try { await server?.stop(); }
    finally { await lab.drop(); process.env.DATABASE_URL = originalUrl; }
  }
});

test("checked Recompute acquires actor scope before candidate and only then the team advisory", async () => {
  const source = await readFile(new URL("../src/gpexeImportService.js", import.meta.url), "utf8");
  const start = source.indexOf("async function recomputeCandidatePreviewOnce");
  const body = source.slice(start);
  const prepare = body.indexOf("await prepareCheckLinkWriter(client, teamId, userId, staffAccess");
  const candidate = body.indexOf("where id = $1 and owner_team_id = $2 for update");
  const team = body.indexOf("await confirmStaffWriter.takeTeam()");
  assert.ok(start >= 0 && prepare >= 0 && prepare < candidate && candidate < team);
});
