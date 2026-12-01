import { readFile } from "node:fs/promises";
import {
  MIGRATIONS_V2_ROOT, assertNoDuplicateIdentities, listFlatMigrationFiles, migrationIdentity, sha256OfBuffer,
} from "./migrate.js";

// The runtime login only reads migration evidence. Schema changes are run
// separately with a different credential that the web process never receives.
export async function verifyRuntimeSchema(query, migrationsRoot = MIGRATIONS_V2_ROOT) {
  const paths = await listFlatMigrationFiles(migrationsRoot);
  const names = paths.map((file) => migrationIdentity(migrationsRoot, file));
  assertNoDuplicateIdentities(names);
  if (names.length === 0) throw new Error("The runtime build has no migration files.");

  const { rows: [role] } = await query(`
    select current_database() as database_name,
      current_user=session_user and not (r.rolsuper or r.rolcreaterole or r.rolbypassrls)
        and not pg_has_role(session_user,c.relowner,'MEMBER')
        and not pg_has_role(session_user,n.nspowner,'MEMBER')
        and not has_table_privilege(session_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,MAINTAIN')
        and not has_any_column_privilege(session_user,c.oid,'INSERT,UPDATE,REFERENCES')
        and not coalesce(has_function_privilege(session_user,
          to_regprocedure('messages_staff.set_admission(boolean)'),'EXECUTE'),false)
        and not coalesce(has_function_privilege(session_user,
          to_regprocedure('messages_staff.deliver_next()'),'EXECUTE'),false) as isolated
    from pg_catalog.pg_class c
    join pg_catalog.pg_roles r on r.rolname=session_user
    join pg_catalog.pg_namespace n on n.nspname='messages_staff'
    where c.oid=to_regclass('public.schema_migrations')
      and not exists (
        select from pg_catalog.pg_roles reachable
        where reachable.oid <> r.oid
          and pg_has_role(r.oid,reachable.oid,'MEMBER')
          and (reachable.rolsuper or reachable.rolcreaterole or reachable.rolbypassrls
            or has_function_privilege(reachable.oid,
              to_regprocedure('messages_staff.set_admission(boolean)'),'EXECUTE')
            or has_function_privilege(reachable.oid,
              to_regprocedure('messages_staff.deliver_next()'),'EXECUTE')
            or has_table_privilege(reachable.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,MAINTAIN')
            or has_any_column_privilege(reachable.oid,c.oid,'INSERT,UPDATE,REFERENCES'))
      )
  `);
  if (role?.isolated !== true || role.database_name.toLowerCase() === "monitoring2") {
    throw new Error("The runtime requires a separate database login and a prepared migration ledger.");
  }

  const { rows } = await query(
    "select migration_name, checksum from public.schema_migrations where migration_name=any($1::text[])",
    [names],
  );
  const applied = new Map(rows.map(({ migration_name, checksum }) => [migration_name, checksum]));
  for (const [index, file] of paths.entries()) {
    const name = names[index];
    const checksum = applied.get(name);
    if (!checksum) throw new Error("Required runtime migration is missing: " + name);
    if (checksum !== sha256OfBuffer(await readFile(file))) {
      throw new Error("Required runtime migration differs from the build: " + name);
    }
  }
}
