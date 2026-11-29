import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const hash = (algorithm, data) => createHash(algorithm).update(data).digest("hex");
const substitute = (sql, values) => sql.replace(/@@([A-Z0-9_]+)@@/g, (_, key) => {
  assert.ok(values[key], key);
  return values[key];
});

export async function renderImportScopeDraft(client, operation) {
  assert.ok(["approve", "undo"].includes(operation));
  const approve = operation === "approve";
  const prefix = "training_load.import_" + operation + "_scope";
  const read = async name => (await readFile(new URL(`../../../docs/runbooks/import-${operation}-scope-draft/${name}.sql`, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
  const [apply, preflight, postcheck, rollback] = await Promise.all(["apply", "preflight", "postcheck", "rollback"].map(read));
  const info = async signature => (await client.query(
    "select pg_get_functiondef(to_regprocedure($1)) ddl, md5(prosrc) body from pg_proc where oid=to_regprocedure($1)", [signature],
  )).rows[0];
  const right = await info(approve ? "training_load.lock_gpexe_import_approver(uuid,uuid)" : "training_load.lock_gpexe_session_undo_right(uuid,uuid)");
  const auditName = approve ? "validate_gpexe_import_approval" : "validate_import_deletion_log_v60";
  const audit = await info(`training_load.${auditName}()`);
  const old = approve ? "training_load.lock_gpexe_import_approver(new.approved_by_user_id, new.owner_team_id)"
    : "training_load.lock_gpexe_session_undo_right(new.deleted_by_user_id, new.owner_team_id)";
  const next = approve ? `${prefix}_right(new.approved_by_user_id,new.owner_team_id,new.candidate_id,true)`
    : `(select basis from ${prefix}_right(new.deleted_by_user_id,new.owner_team_id,new.event_id,true))`;
  assert.equal(audit.ddl.split(old).length, 2);
  const auditDDL = audit.ddl.replace(old, next);
  const previous = (await client.query("select migration_name,checksum from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' order by migration_name desc limit 1")).rows[0];
  const { rows: [{ catalog }] } = await client.query("select md5(string_agg(pg_get_triggerdef(oid), chr(10) order by tgname)) as catalog from pg_trigger where not tgisinternal and tgrelid=to_regclass($1)",
    [approve ? "training_load.gpexe_import_approvals" : "training_load.import_deletion_log"]);
  const values = {
    PREVIOUS_TRIGGER_CATALOG_MD5: catalog,
    PREVIOUS_NAME: previous.migration_name, PREVIOUS_SHA256: previous.checksum,
    PREVIOUS_AUDIT_MD5: audit.body, PREVIOUS_RIGHT_MD5: right.body,
    PREVIOUS_AUDIT_DDL: audit.ddl + ";", SCOPED_AUDIT_DDL: auditDDL + ";",
    SCOPED_AUDIT_MD5: hash("md5", auditDDL.split("$function$")[1]),
    THIS_NAME: `migrations_v2/20991231000${approve ? "1" : "2"}_imports_${operation}_disposable.sql`,
  };
  if (approve) {
    const track = await info("training_load.validate_gpexe_track_choice()");
    const legacyLookup = "training_load.lock_gpexe_import_approver(v_actor, new.owner_team_id)";
    assert.equal(track.ddl.split(legacyLookup).length, 2);
    const ddl = track.ddl.replace(legacyLookup,
      "training_load.import_approve_scope_track_right(v_actor,new.owner_team_id,new.gpexe_team_session_id,false)");
    const triggers = (await client.query("select md5(string_agg(pg_get_triggerdef(oid) || ':' || tgenabled::text, chr(10) order by tgname)) as catalog"
      + " from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass")).rows[0].catalog;
    Object.assign(values, {
      PREVIOUS_TRACK_DDL: track.ddl + ";", PREVIOUS_TRACK_MD5: track.body,
      PREVIOUS_TRACK_TRIGGER_CATALOG_MD5: triggers,
      SCOPED_TRACK_DDL: ddl + ";", SCOPED_TRACK_MD5: hash("md5", ddl.split("$function$")[1]),
      TRACK_RIGHT_MD5: hash("md5", apply.split("$track_right$")[1]),
      TRACK_INSERTED_MD5: hash("md5", apply.split("$track_inserted$")[1]),
    });
  }
  if (!approve) {
    const { rows: overloads } = await client.query("select p.pronargs as argc,p.pronargdefaults as defaults,oidvectortypes(p.proargtypes) as args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='training_load' and p.proname='undo_imported_session'");
    assert.equal(overloads.length, 1, "only the sanctioned production or historical overload");
    const [{ argc, defaults, args }] = overloads;
    assert.ok((argc === 7 && defaults === 2) || (argc === 8 && defaults === 3), "legacy defaults or actual v88 defaults");
    values.UNDO_ARGS = args.replaceAll(" ", "");
    assert.equal(values.UNDO_ARGS, "uuid,uuid,uuid,uuid,text,uuid,text" + (argc === 8 ? ",text" : ""));
    const definition = await info("training_load.undo_imported_session(" + values.UNDO_ARGS + ")");
    const raw = definition.ddl;
    const original = "v_basis := training_load.lock_gpexe_session_undo_right(p_actor, p_team);";
    assert.equal(raw.split(original).length, 2);
    values.SCOPED_UNDO_DDL = raw.replace("FUNCTION training_load.undo_imported_session(", "FUNCTION " + prefix + "_command(")
      .replace(original, `select basis into v_basis from ${prefix}_right(p_actor,p_team,p_expected_event,false);`) + ";";
    values.PREVIOUS_UNDO_MD5 = definition.body;
  }
  const rendered = substitute(apply, values);
  values.THIS_SHA256 = hash("sha256", rendered);
  return {
    apply: rendered, preflight: substitute(preflight, values), postcheck: substitute(postcheck, values), rollback: substitute(rollback, values),
    name: values.THIS_NAME, checksum: values.THIS_SHA256,
  };
}

export async function checkImportScopeDraft(client, sql) {
  const results = [].concat(await client.query(sql));
  const row = results.find(result => result.command === "SELECT").rows[0];
  assert.ok(Object.values(row).every(value => value === true), JSON.stringify(row));
}

export async function applyImportScopeDraft(client, packet) {
  await checkImportScopeDraft(client, packet.preflight);
  await client.query("begin");
  try {
    await client.query(packet.apply);
    await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,'fixture')",
      [packet.name, packet.checksum]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  await checkImportScopeDraft(client, packet.postcheck);
}
