import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { seedGalleryMeasurements } from "./support/dashboard-gallery-seed.mjs";
import { buildDatabase, fixtures, startServer } from "./support/permission-roles-world.mjs";

const path = "/api/training-load/dashboards";
const selectedDate = "2026-12-06";
const proofMigrations = ["202701151234_training_load_club_metric_confirmation.sql", "202701151235_training_load_review_existing_club_metrics.sql"];
const apiRoles = ["anon", "authenticated", "authenticator", "service_role"];
const copyWriters = [
  "training_load.copy_dashboard_page_contents(uuid,uuid,uuid,uuid,uuid)",
  "training_load.copy_dashboard_page_widget(uuid,uuid,jsonb,uuid,text,uuid,uuid,integer,uuid,integer,timestamptz)",
];
const confirmWriter = "training_load.confirm_existing_club_dashboard_metrics(uuid,uuid,integer,jsonb)";
const proofTable = "training_load.dashboard_club_metric_proofs";

async function installProtectedMetricWriters(sql, databaseUrl, runtimeRole, createdRoles) {
  for (const role of apiRoles) {
    if (await one(sql, "select rolname from pg_roles where rolname=$1", [role])) continue;
    const attribute = role === "service_role" ? "BYPASSRLS" : role === "authenticator" ? "NOINHERIT" : "";
    await sql.query(`create role ${role} ${attribute}`);
    createdRoles.push(role);
  }
  const password = randomBytes(24).toString("hex");
  await sql.query(`create role ${runtimeRole} login nosuperuser password '${password}'`);
  createdRoles.push(runtimeRole);
  await sql.query(`grant usage on schema training_load to ${apiRoles.join(",")}`);
  await sql.query(`grant select, update on training_load.dashboard_widget_series to ${apiRoles.join(",")}`);
  await sql.query(`grant execute on function ${copyWriters.join(",")} to public, ${apiRoles.join(",")}`);
  const schemas = (await sql.query(`select quote_ident(nspname) as schema from pg_namespace
    where nspname<>'information_schema' and nspname not like 'pg\\_%' order by nspname`)).rows.map(row => row.schema).join(",");
  await sql.query(`grant usage on schema ${schemas} to ${runtimeRole}`);
  await sql.query(`grant create on schema training_load to ${runtimeRole}`);
  await sql.query(`grant select, insert, update, delete, references on all tables in schema ${schemas} to ${runtimeRole}`);
  await sql.query(`grant usage, select on all sequences in schema ${schemas} to ${runtimeRole}`);
  await sql.query(`grant execute on all functions in schema ${schemas} to ${runtimeRole}`);
  const rlsTables = await sql.query(`select format('%I.%I',n.nspname,c.relname) as name
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and c.relrowsecurity`);
  for (const table of rlsTables.rows) await sql.query(`alter table ${table.name} owner to ${runtimeRole}`);
  for (const writer of copyWriters) await sql.query(`alter function ${writer} owner to ${runtimeRole}`);
  await sql.query(`set role ${runtimeRole}`);
  try {
    await sql.query(`alter default privileges in schema training_load grant select, insert, update, delete on tables to ${apiRoles.join(",")}`);
    await sql.query(`alter default privileges in schema training_load grant execute on functions to ${apiRoles.join(",")}`);
    for (const filename of proofMigrations) {
      await sql.query(await readFile(new URL(`../../migrations_v2/${filename}`, import.meta.url), "utf8"));
    }
  } finally {
    await sql.query("reset role");
  }
  const runtimeUrl = new URL(databaseUrl);
  runtimeUrl.username = runtimeRole;
  runtimeUrl.password = password;
  return runtimeUrl.href;
}

async function assertMetricProofAcl(sql) {
  for (const role of apiRoles) {
    await sql.query(`set role ${role}`);
    try {
      assert.equal((await one(sql, "select has_schema_privilege(current_user,'training_load','USAGE') as allowed")).allowed, true);
      await sql.query("select id from training_load.dashboard_widget_series limit 0");
      assert.equal((await one(sql, "select has_table_privilege(current_user,'training_load.dashboard_widget_series','UPDATE') as allowed")).allowed, true);
      for (const writer of [...copyWriters, confirmWriter]) {
        const placeholders = writer.slice(writer.indexOf("(") + 1, -1).split(",").map(type => `null::${type}`);
        assert.equal((await one(sql, "select has_function_privilege(current_user,$1,'EXECUTE') as allowed", [writer])).allowed, false);
        await assert.rejects(sql.query(`select ${writer.split("(")[0]}(${placeholders})`), { code: "42501" });
      }
      for (const statement of [
        `select proof from ${proofTable} limit 0`,
        `insert into ${proofTable}(series_id, proof) values (null, null)`,
        `update ${proofTable} set proof=null where false`,
        `delete from ${proofTable} where false`,
      ]) await assert.rejects(sql.query(statement), { code: "42501" });
    } finally {
      await sql.query("reset role");
    }
  }
}

async function one(sql, statement, args) {
  return (await sql.query(statement, args)).rows[0];
}

async function observeQueries(request) {
  const query = pg.Client.prototype.query;
  const statements = [];
  pg.Client.prototype.query = function (statement, ...args) {
    statements.push(typeof statement === "string" ? statement : statement.text);
    return query.call(this, statement, ...args);
  };
  try {
    const start = performance.now();
    return { response: await request(), duration: performance.now() - start, statements };
  } finally {
    pg.Client.prototype.query = query;
  }
}

async function seedDefinition(sql, actor, clubId = null) {
  const scope = clubId ? "club" : "system";
  const { id } = await one(sql, `
    insert into training_load.metric_definitions(key,label,owner_scope,owner_club_id,state,created_by_user_id)
    values($1,'Match distance',$2,$3,'active',$4) returning id`, [`pilot_${randomUUID()}`, scope, clubId, actor]);
  const { id: versionId } = await one(sql, `
    insert into training_load.metric_definition_versions
      (metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id)
    values($1,1,'m','numeric','sum',$2) returning id`, [id, actor]);
  await sql.query("update training_load.metric_definitions set current_version_id=$2 where id=$1", [id, versionId]);
  await sql.query("insert into training_load.metric_definition_scope_capabilities values($1,'session')", [id]);
  return { id, versionId };
}

async function seedMappedCatalog(sql, actor, source, definitions) {
  const field = await one(sql, `
    select d.id,v.id as "versionId" from training_load.source_metric_definitions d
    join training_load.source_metric_definition_versions v on v.source_metric_definition_id=d.id
    where d.source_system='gpexe' and d.api_family='rest_v1'
      and d.source_metric_key='athlete_session.total_distance'
    order by v.revision_number desc limit 1`);
  // Seed an already configured provider catalog on the disposable connection.
  // The target test uses the normal authorization and review writers over HTTP.
  await sql.query("begin");
  try {
    await sql.query("set local session_replication_role=replica");
    for (const { definition, clubId, teamId } of [{ definition: source }, ...definitions]) {
      const { id: mappingId } = await one(sql, `
        insert into training_load.source_metric_mappings
          (source_metric_definition_id,source_system,api_family,metric_definition_id,owner_scope,owner_club_id,created_by_user_id)
        values($1,'gpexe','rest_v1',$2,$3,$4,$5) returning id`,
      [field.id, definition.id, clubId ? "club" : "system", clubId ?? null, actor]);
      const { id: mappingVersionId } = await one(sql, `
        insert into training_load.source_metric_mapping_versions
          (mapping_id,source_metric_definition_id,metric_definition_id,owner_key,source_metric_version_id,
           version_number,metric_definition_version_id,conversion_kind,scale,scale_divisor,"offset",
           source_unit,target_unit,parameter_kind,source_parameters,canonical_parameters,parameter_fingerprint,
           parameter_scale,parameter_scale_divisor,parameter_offset,applies_to_session,applies_to_drill,
           status,submitted_by_user_id,submitted_at,submitted_basis,activated_by_user_id,activated_at,activated_basis,created_by_user_id)
        values($1,$2,$3,$4,$5,1,$6,'numeric_linear',1,1,0,'m','m','none','{}','{}','',1,1,0,true,false,
          'active',$7,now(),'platform_admin',$7,now(),'platform_admin',$7) returning id`,
      [mappingId, field.id, definition.id, clubId ?? "system", field.versionId, definition.versionId, actor]);
      if (!clubId) continue;
      const providerTeamId = String(882000 + definitions.findIndex(row => row.clubId === clubId));
      const { id: connectionId } = await one(sql, `
        insert into training_load.source_credential_connections
          (source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id,state,
           credential_ciphertext,credential_nonce,credential_auth_tag,credential_key_version,last_verified_at)
        values('gpexe','club',$1,'server3','test fixture','exchanged_token',$2,'verified',$3,$4,$5,1,now()) returning id`,
      [clubId, actor, randomBytes(24), randomBytes(12), randomBytes(16)]);
      const { id: bindingId } = await one(sql, `
        insert into training_load.source_team_bindings(team_id,connection_id,source_system,source_team_id,bound_by_user_id)
        values($1,$2,'gpexe',$3,$4) returning id`, [teamId, connectionId, providerTeamId, actor]);
      await sql.query(`
        insert into training_load.source_metric_mapping_activations
          (mapping_version_id,mapping_id,source_metric_definition_id,metric_definition_id,parameter_fingerprint,
           source_team_binding_id,team_id,applies_to_session,applies_to_drill,requirement,
           activated_by_user_id,activated_basis,reason)
        values($1,$2,$3,$4,'',$5,$6,true,false,'required',$7,'platform_admin','Synthetic pilot catalog')`,
      [mappingVersionId, mappingId, field.id, definition.id, bindingId, teamId, actor]);
    }
    await sql.query("commit");
  } catch (error) {
    await sql.query("rollback");
    throw error;
  }
}

test("existing dashboard review keeps same-label GPS mappings local to each club", async () => {
  const database = await buildDatabase({ label: "existing_metric_review", upTo: "all", skip: proofMigrations });
  const createdRoles = [];
  const runtimeRole = "dashboard_review_runtime_" + randomBytes(6).toString("hex");
  const sql = new pg.Client({ connectionString: database.url });
  const priorDatabase = process.env.DATABASE_URL;
  const priorFlag = process.env.DASHBOARD_PAGES_ENABLED;
  let server;
  try {
    await sql.connect();
    const runtimeUrl = await installProtectedMetricWriters(sql, database.url, runtimeRole, createdRoles);
    await assertMetricProofAcl(sql);
    const f = fixtures(sql);
    const actor = await f.user("Fixture platform admin");
    await f.grantPlatform(actor);
    const source = await seedDefinition(sql, actor);
    const clubs = [];
    for (const name of ["Pilot club A", "Pilot club B"]) {
      const clubId = await f.club(name);
      const teamId = await f.team(clubId, name + " team");
      const admin = await f.user(name + " admin");
      await f.grantClub(admin, clubId);
      await sql.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)", [admin, clubId]);
      const definition = await seedDefinition(sql, actor, clubId);
      clubs.push({ clubId, teamId, admin, definition });
    }
    await seedMappedCatalog(sql, actor, source, clubs);

    process.env.DASHBOARD_PAGES_ENABLED = "true";
    await sql.query("update training_load.dashboard_pages_activation set enabled=true where singleton");
    server = await startServer(runtimeUrl);
    const runtime = await one(server.pool, "select current_user as role, rolsuper from pg_roles where rolname=current_user");
    assert.deepEqual(runtime, { role: runtimeRole, rolsuper: false });
    for (const [index, club] of clubs.entries()) {
      club.cookie = await server.cookieFor(club.admin);
      // Created before the review. Seed stable widget and series IDs as if an old report had been edited.
      const dashboard = await one(sql, `
        select * from training_load.create_dashboard($1,null,'club',null,$2,null,'club',$2,false,$3,null)`,
      [`Existing report ${index + 1}`, club.clubId, club.admin]);
      club.url = `${path}/${dashboard.id}`;
      const widget = await one(sql, `
        insert into training_load.dashboard_widgets(dashboard_id,widget_type,title,widget_order,x,y,width,height,mobile_order,group_by)
        values($1,'table','Match report',0,0,0,6,4,0,'athlete') returning id,revision`, [dashboard.id]);
      const { series_id } = await one(sql, `
        select * from training_load.add_series($1,$2,0,$3,null,null,'primary',null,null,'all_with_conflicts',null,'session','sum')`,
      [widget.id, widget.revision, source.id]);
      club.seriesId = series_id;

      const athleteUser = await f.user("Test match athlete");
      await f.makeAthlete(athleteUser);
      const { id: athlete } = await one(sql, "select id from public.athletes where user_id=$1", [athleteUser]);
      const definitions = [source, club.definition];
      if (index === 1) definitions.reverse();
      await seedGalleryMeasurements(sql, {
        actorId: club.admin, clubId: club.clubId, athleteIds: [athlete],
        dates: [selectedDate], existingDefinitions: definitions, entryMethod: "csv_import",
      });
      club.expected = index === 0 ? 20 : 10;
    }

    const [a, b] = clubs;
    const review = (club, body, cookie = club.cookie) =>
      server.api(cookie, `${club.url}/metric-review`, { method: "POST", body });
    const at = (club) => one(sql, `
      select s.id,s.metric_definition_id,p.proof from training_load.dashboard_widget_series s
      left join training_load.dashboard_club_metric_proofs p on p.series_id=s.id where s.id=$1`, [club.seriesId]);
    const p = { previewMetrics: true };
    for (const [club, other] of [[a, b], [b, a]]) {
      assert.equal((await review(club, p, other.cookie)).status, 404);
      const before = await at(club);
      const response = await review(club, p);
      assert.equal(response.status, 200, response.text);
      club.preview = response.body.metricReview;
      assert.equal(club.preview.columns.length, 1);
      const col = club.preview.columns[0];
      assert.equal(col.seriesId, club.seriesId);
      assert.equal(col.suggestedId, source.id);
      assert.ok(col.options.some(option => option.id === club.definition.id));
      assert.ok(col.options.some(option => option.id === source.id));
      assert.ok(!col.options.some(option => option.id === other.definition.id));
      assert.deepEqual(await at(club), before, "review does not write");
    }
    const confirm = (club, chosen = club.definition.id, revision = club.preview.revision) => ({ metricConfirmation: {
      revision, selections: [{ seriesId: club.seriesId, metricDefinitionId: chosen }],
    } });
    assert.equal((await review(a, confirm(a, b.definition.id))).status, 409, "cannot bind a foreign metric");
    assert.equal((await review(a, confirm(a, a.definition.id, b.preview.revision))).status, 409, "cannot replay other club's review");
    const concurrent = await Promise.all([review(a, confirm(a)), review(a, confirm(a, source.id))]);
    assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409], JSON.stringify(concurrent));
    const winningId = concurrent[0].status === 200 ? a.definition.id : source.id;
    assert.equal((await at(a)).metric_definition_id, winningId);
    if (winningId !== a.definition.id) {
      const newPreview = await review(a, p);
      assert.equal(newPreview.status, 200, newPreview.text);
      const adopted = await review(a, confirm(a, a.definition.id, newPreview.body.metricReview.revision));
      assert.equal(adopted.status, 200, adopted.text);
    }
    const success = await review(b, confirm(b));
    assert.equal(success.status, 200, success.text);
    assert.equal((await at(b)).id, b.seriesId);
    assert.equal((await at(b)).metric_definition_id, b.definition.id);

    const read = (club, cookie = club.cookie) => server.api(cookie, `${club.url}/query`, {
      method: "POST", body: { dateFrom: selectedDate, dateTo: selectedDate },
    });
    const firstClub = await read(a);
    assert.equal(firstClub.status, 200, firstClub.text);
    assert.equal((await at(a)).metric_definition_id, a.definition.id);
    assert.deepEqual(firstClub.body.widgets[0].series[0].data.current.map(row => row.value), [a.expected]);
    const measured = await observeQueries(() => read(b));
    const result = measured.response;
    assert.equal(result.status, 200, result.text);
    const [series] = result.body.widgets[0].series;
    assert.equal(series.seriesId, b.seriesId);
    assert.deepEqual(series.data.current.map(row => row.value), [b.expected]);
    assert.equal(measured.statements.filter(statement => /as sources,/.test(statement)).length, 1,
      "the compatibility catalog is read in one set query");
    console.log(`[synthetic club] report: ${measured.statements.length} SQL statements, ${measured.duration.toFixed(1)} ms`);
    assert.equal((await read(b, a.cookie)).status, 404);

    const pages = await server.api(b.cookie, `${b.url}/pages`);
    assert.equal(pages.status, 200, pages.text);
    const sourcePageId = pages.body.pages.find(page => page.is_home).id;
    const sourcePage = (await server.api(b.cookie, `${b.url}/pages/${sourcePageId}`)).body;
    const sourceWidget = sourcePage.widgets[0];
    const request = () => ({ requestId: randomUUID(), requestIssuedAt: new Date().toISOString() });
    const copiedPage = await server.api(b.cookie, `${b.url}/pages/${sourcePageId}/copy`, {
      method: "POST", body: {
        ...request(), expectedPagesRevision: sourcePage.pagesRevision,
        input: { name: "Proof test copy", sourceRevision: sourcePage.page.revision, widgetRevisions: { [sourceWidget.id]: sourceWidget.revision } },
      },
    });
    assert.equal(copiedPage.status, 200, copiedPage.text);
    const destinationPageId = copiedPage.body.receipt.pageId;
    const destinationPage = (await server.api(b.cookie, `${b.url}/pages/${destinationPageId}`)).body;
    const copiedWidget = await server.api(b.cookie, `${b.url}/pages/${sourcePageId}/widgets/${sourceWidget.id}/copy`, {
      method: "POST", body: {
        ...request(), destinationPageId,
        expectedWidgetRevision: sourceWidget.revision, expectedPageRevision: destinationPage.page.revision,
      },
    });
    assert.equal(copiedWidget.status, 200, copiedWidget.text);
    const copies = (await sql.query(`
      select p.proof from training_load.dashboard_club_metric_proofs p
      join training_load.dashboard_widget_series s on s.id=p.series_id
      join training_load.dashboard_widgets w on w.id=s.widget_id where w.page_id=$1
    `, [destinationPageId])).rows;
    const confirmation = (await at(b)).proof;
    assert.ok(confirmation);
    assert.deepEqual(copies, [{ proof: confirmation }, { proof: confirmation }]);

    const fresh = await review(b, p);
    assert.equal(fresh.status, 200, fresh.text);
    await sql.query("update public.user_club_roles set is_active=false where user_id=$1 and club_id=$2", [b.admin, b.clubId]);
    assert.equal((await review(b, confirm(b, source.id, fresh.body.metricReview.revision))).status, 403);
    const revokedRead = await read(b);
    assert.ok([403, 404].includes(revokedRead.status), revokedRead.text);
    assert.equal(revokedRead.body.widgets, undefined);
    assert.equal((await at(b)).metric_definition_id, b.definition.id);
  } finally {
    await server?.stop();
    await sql.end();
    await database.drop();
    if (createdRoles.length) {
      const admin = new pg.Client({ connectionString: database.adminUrl });
      await admin.connect();
      try { await admin.query(`drop role ${createdRoles.reverse().join(",")}`); }
      finally { await admin.end(); }
    }
    if (priorDatabase === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = priorDatabase;
    if (priorFlag === undefined) delete process.env.DASHBOARD_PAGES_ENABLED; else process.env.DASHBOARD_PAGES_ENABLED = priorFlag;
  }
});
