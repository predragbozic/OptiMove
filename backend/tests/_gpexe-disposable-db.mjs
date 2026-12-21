// Disposable-database harness for the GPEXE pilot import (tests and
// backend/scripts/gpexe-pilot-disposable-run.mjs). Same convention as
// training-load-dashboard.test.mjs: a uniquely-named database on the
// server behind DATABASE_URL, never OPTIMOVE or monitoring2, with the legacy
// scaffold Strategy B's fingerprint preflight needs and the real
// migrations_v2 files applied through the real runner.
//
// It also writes a marker table that backend/scripts/gpexe-import-pilot.mjs requires
// before --apply: a database without it (OPTIMOVE included) is refused.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as runner from "../src/migrate.js";
import { createDisposableDatabase } from "./support/disposable-db.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DISPOSABLE_MARKER_TABLE = "public.optimove_disposable_test_database";
export const DISPOSABLE_DB_NAME_PATTERN = /^optimove_tests_gpexe_[a-z0-9_]+$/;

export const GPEXE_TEST_MIGRATIONS = [
  "202608310900_training_load_v1_session_feedback.sql",
  "202608320900_training_load_v2_logical_session_identity.sql",
  "202609010900_training_load_v3_rpe_enabled.sql",
  "202609011000_training_load_v4_external_scheduling.sql",
  "202609011100_training_load_v5_unified_result_source.sql",
  "202609040900_training_load_v9_planned_rpe_workspace_toggle.sql",
  "202609041400_training_load_v10_metrics_catalog.sql",
  "202609041500_training_load_v11_metrics_provenance.sql",
  "202609041600_training_load_v12_metrics_events.sql",
  "202609041700_training_load_v13_metrics_measurements.sql",
  "202609071000_training_activity_v1_core_tables.sql",
  "202609071100_training_activity_v2_components_links.sql",
  "202609071200_training_activity_v3_metrics_core_extensions.sql",
  "202609071300_training_activity_v4_canonical_functions.sql",
  "202609080900_training_load_v14_session_tracking_and_rpe_defaults.sql",
  "202701151306_explicit_planned_rpe.sql",
  "202609100900_training_load_v15_dashboard_catalog_and_dashboards.sql",
  "202609101000_training_load_v16_dashboard_widgets_series_selection.sql",
  "202609101100_training_load_v17_dashboard_sanctioned_functions.sql",
  "202609101200_training_load_v18_dashboard_catalog_seed.sql",
  "202609170900_training_load_v19_dashboard_delete.sql",
  "202609171800_training_load_v20_gpexe_source_bindings.sql",
  "202609181000_training_load_v21_import_deletion_log.sql",
  "202609191000_training_load_v22_gpexe_in_app_import.sql",
  "202609201000_training_load_v23_gpexe_import_approval.sql",
  "202609211000_training_load_v24_gpexe_settings_change_guard.sql",
  "202609251000_training_load_v25_activity_roster_foundation.sql",
  "202609252000_training_load_v26_activity_roster_decisions.sql",
  "202609271000_training_load_v27_source_credential_connections.sql",
  "202609291000_training_load_v28_source_host_server3.sql",
  "202610031000_training_load_v29_source_connection_state_facts.sql",
  "202610041000_training_load_v30_gpexe_team_settings_bound_final.sql",
  "202610041200_training_load_v31_gpexe_import_checks_source_path.sql",
  "202610061000_training_load_v32_gpexe_athlete_identities.sql",
  "202610111000_training_load_v33_gpexe_check_finalization.sql",
  "202610121000_training_load_v34_source_metric_mapping.sql",
  "202610131000_training_load_v35_source_metric_actor_guards.sql",
  "202610141000_training_load_v36_metric_variable_requests.sql",
  "202610151000_training_load_v37_source_metric_revision_guards.sql",
  "202610271000_training_load_v38_metric_variable_changes.sql",
  "202610271100_training_load_v39_source_metric_revision_lifecycle.sql",
  "202610271200_training_load_v40_source_metric_text_rules.sql",
  "202610281000_training_load_v41_metric_classification.sql",
  "202610282300_training_load_v42_source_metric_zone_model.sql",
  "202610291430_training_load_v43_source_metric_mapping_transitions.sql",
  "202610301000_training_load_v44_activity_roster_self_report.sql",
  "202610301200_training_load_v45_metric_variable_icon.sql",
  "202610301300_training_load_v46_classification_icons.sql",
  "202610301700_training_load_v47_unit_conversion_guards.sql",
  "202610301900_training_load_v48_mapping_activations.sql",
  "202610311000_calendar_v49_events.sql",
  "202610311200_training_load_v50_source_instance_end.sql",
  "202611011900_calendar_v51_settings.sql",
  "202611022200_training_load_v52_club_mapping_transitions.sql",
  "202611041000_training_load_v53_system_variables_club.sql",
  "202611041100_training_load_v54_rights_locks_users_first.sql",
  "202611041300_training_load_v55_team_dashboards_club_variables.sql",
  "202611041400_training_load_v56_team_import_switch.sql",
  "202611051000_training_load_v57_session_undo.sql",
  "202611091000_app_error_events.sql", // v70 (its device and hash-version columns, which the error writer fills) is not in this list: a suite that reads error rows appends it itself
  "202611091100_training_load_v59_import_approval_subset.sql",
  "202611101000_training_load_v60_undo_roster_work.sql",
  "202611101200_training_load_v61_import_states_approval.sql",
  "202611111200_training_load_v62_team_session_timezone.sql",
  "202611121000_training_load_v63_metric_value_estimates.sql",
  "202611121200_training_load_v64_metric_estimate_requests.sql",
  "202611121800_training_load_v65_source_metric_confirmations.sql",
  "202611131000_training_load_v66_club_activation_confirmation_gate.sql",
  "202611131200_training_load_v67_gpexe_track_choices.sql",
  "202611131300_training_load_v68_track_choice_scale.sql",
  "202611131310_training_load_v69_scale_recording_estimates.sql",
  "202611151200_training_load_v72_source_field_observations.sql",
  "202611161200_training_load_v74_generic_source_fields.sql",
  "202611171000_training_load_v76_undo_by_importer.sql",
  "202611181000_training_load_v77_calculated_variables.sql",
  "202611181100_training_load_v78_calculated_variables_additive.sql",
  "202611191200_training_load_v79_calculated_ratio_difference.sql",
  "202611201100_training_load_v80_condition_match.sql",
  "202611201300_roles_v84_permission_roles.sql",
  // ST-1 (docs/ai/session-type-plan.md): session types and their owner guard.
  "202611201500_training_load_v85_session_types.sql",
  // ST-4 (docs/ai/session-type-plan.md section 7): manual values on the roster and the undo that confirms them.
  "202611221300_training_load_v88_manual_values.sql",
  // ST-3: a session type per athlete, the type change record, the merge and reparent rule.
  "202611221400_training_load_v89_participant_session_types.sql",
  // Roles R4-1 (v92): the layers; the server's role read needs its functions (authz.js ROLE_PERMISSIONS_SQL).
  "202611241000_roles_v92_layers_foundation.sql",
];

// Copied from training-load-dashboard.test.mjs (identical to
// training-load-metrics.test.mjs).
const LEGACY_FIXTURE_SQL = `
  create extension if not exists pgcrypto;

  create table public.clubs (id uuid primary key default gen_random_uuid(), name text, is_active boolean not null default true);
  create table public.teams (id uuid primary key default gen_random_uuid(), club_id uuid references public.clubs(id), name text, is_active boolean not null default true);
  alter table public.teams add constraint teams_id_club_id_unique unique (id, club_id);

  create table public.users (
    id uuid primary key default gen_random_uuid(),
    email text unique,
    password_hash text,
    full_name text,
    display_name text,
    first_name text,
    last_name text,
    role_hint text not null default 'user',
    is_active boolean not null default true
  );
  create table public.auth_sessions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    token_hash text not null unique,
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
  );
  create table public.user_global_roles (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    role text not null,
    is_active boolean not null default true,
    revoked_at timestamptz
  );
  create table public.user_club_roles (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    club_id uuid not null references public.clubs(id) on delete cascade,
    role text not null,
    is_active boolean not null default true,
    updated_at timestamptz not null default now()
  );
  create table public.user_team_roles (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    team_id uuid not null references public.teams(id) on delete cascade,
    role text not null,
    is_active boolean not null default true,
    updated_at timestamptz not null default now()
  );
  create table public.user_workspace_preferences (
    user_id uuid primary key references public.users(id) on delete cascade,
    workspace_type text not null,
    scope_id uuid,
    updated_at timestamptz not null default now()
  );

  create table public.athletes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references public.users(id) on delete set null,
    source_external_id text,
    full_name text,
    display_name text,
    first_name text,
    last_name text,
    athlete_id text,
    image_url text,
    device_timezone text,
    device_timezone_updated_at timestamptz,
    is_active boolean not null default true
  );
  create table public.user_athletes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    athlete_id uuid not null references public.athletes(id) on delete cascade,
    relationship_type text not null default 'coach',
    is_active boolean not null default true
  );
  -- Same shape as the real table (migrations/20260801_athlete_memberships.sql):
  -- v25 records membership periods from starts_at / archived_at / updated_at.
  create table public.athlete_memberships (
    id uuid primary key default gen_random_uuid(),
    athlete_id uuid not null references public.athletes(id) on delete cascade,
    club_id uuid not null references public.clubs(id) on delete cascade,
    team_id uuid references public.teams(id) on delete cascade,
    membership_type varchar(20) not null,
    status varchar(20) not null default 'active',
    starts_at timestamptz not null default now(),
    ends_at timestamptz,
    archived_at timestamptz,
    archived_by_user_id uuid references public.users(id) on delete set null,
    archive_reason text,
    created_by_user_id uuid references public.users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint athlete_memberships_type_check check (membership_type in ('club', 'team')),
    constraint athlete_memberships_status_check check (status in ('active', 'paused', 'archived')),
    constraint athlete_memberships_team_shape_check check (
      (membership_type = 'club' and team_id is null) or (membership_type = 'team' and team_id is not null)
    ),
    constraint athlete_memberships_team_club_fkey foreign key (team_id, club_id) references public.teams(id, club_id)
  );
  create unique index athlete_memberships_one_active_club_idx on public.athlete_memberships (athlete_id, club_id)
    where status = 'active' and membership_type = 'club';
  create unique index athlete_memberships_one_active_team_idx on public.athlete_memberships (athlete_id, team_id)
    where status = 'active' and membership_type = 'team';
  create table public.athlete_invites (id uuid primary key default gen_random_uuid(), context_type text);
  create table public.account_email_change_tokens (id uuid primary key default gen_random_uuid());

  create schema library;
  create table library.exercises (id uuid primary key default gen_random_uuid());

  create schema plans;
  create table plans.plans (id uuid primary key default gen_random_uuid());
  create table plans.plan_days (id uuid primary key default gen_random_uuid());
  create table plans.plan_sessions (id uuid primary key default gen_random_uuid(), session_time time);
  create table plans.plan_items (id uuid primary key default gen_random_uuid());
  create table plans.plan_nodes (id uuid primary key default gen_random_uuid());
  create view plans.v_plan_summary as select id from plans.plans;
  create view plans.v_plan_item_node_ancestry as select id from plans.plan_items;
  create view plans.v_weekly_plan_items as select id from plans.plan_items;
  create view plans.v_program_plan_items as select id from plans.plan_items;

  alter table plans.plans
    add column plan_type text not null default 'weekly',
    add column athlete_id uuid references public.athletes(id),
    add column name text,
    add column status text not null default 'draft',
    add column is_active boolean not null default true,
    add column is_edit_draft boolean not null default false,
    add column edit_source_plan_id uuid references plans.plans(id),
    add column week_start date,
    add column created_by_user_id uuid references public.users(id),
    add column created_at timestamptz not null default now(),
    add column updated_at timestamptz not null default now();
  alter table plans.plan_days
    add column plan_id uuid not null references plans.plans(id) on delete cascade,
    add column date date,
    add column day_order int,
    add column day_note text;
  alter table plans.plan_sessions
    add column plan_day_id uuid not null references plans.plan_days(id) on delete cascade,
    add column am_pm text,
    add column bta text,
    add column session_order int not null default 0,
    add column name text,
    add column logical_session_id uuid,
    add column created_at timestamptz not null default now(),
    add column updated_at timestamptz not null default now();
`;

// The runner records a migration as "<folder name>/<file>", so the copies
// live in a folder named migrations_v2 (the name a real deploy records):
// a database created with some of the files can be brought up to date later
// from another temporary copy without re-running what it already has.
async function migrationsFolder() {
  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "optimove-gpexe-migrations-"));
  const migrationsDir = path.join(tempRoot, "migrations_v2");
  await fsp.mkdir(migrationsDir);
  return { tempRoot, migrationsDir };
}

function assertDisposableName(name, url) {
  if (!DISPOSABLE_DB_NAME_PATTERN.test(name) || name.toLowerCase() === "optimove" || /monitoring2/i.test(url)) {
    throw new Error(`SAFETY: refusing a database name that is not a disposable GPEXE test database: ${name}`);
  }
}

// `migrations` applies only the first files of GPEXE_TEST_MIGRATIONS (e.g. to
// write rows as they were before a migration); applyGpexeTestMigrations then
// brings the database up to date through the real runner.
// The migrations before v66 (J18, M-B). From v66 on a club admin activates a mapping version of a field WITHOUT
// parameters only from the drag-and-drop board (or as a copy of OptiMove's mapping); the gate itself and the board's
// save are tested in club-activation-confirmation-gate-v66 and source-metric-board-save-18-3. The suites of phase 7h,
// LO-1 and 9-B's concurrency exercise a club admin's A1, A2 and replacement - code paths that are unchanged and stay
// in force for fields with parameters (zones and thresholds) - on test fields without parameters, so they build
// their database without the gate: every migration but v66. v67 (MT-A) is later than v66 by file name and reaches
// production first, so a database built from this list and then brought up to date gets v67 before v66
// (production's own order), while one built from the whole list in one run gets v66 first (a fresh deploy).
// The list stops at v69 by FILE NAME (the v66 suite's rule, PR #565): v67-v69 reached production before v66, every
// later migration (v72 and on) after it. A later migration is written on v66's bodies (v74 replaces one v66's md5 gate
// checks), so a database holding it without v66 is a state production never had, and v66 refuses it by design.
const LAST_BEFORE_CONFIRMATION_GATE = "202611131310_training_load_v69_scale_recording_estimates.sql";
export const GPEXE_TEST_MIGRATIONS_BEFORE_CONFIRMATION_GATE = GPEXE_TEST_MIGRATIONS.filter(
  (m) => m !== "202611131000_training_load_v66_club_activation_confirmation_gate.sql" && m <= LAST_BEFORE_CONFIRMATION_GATE);

// Roles V-1: the server's role read (authz.js ROLE_PERMISSIONS_SQL) needs the objects of v84 and v92. Since V-1 a club
// admin's and a team coach's Data configuration and Tags & Presets paths ask can(), which fails closed (503
// permissions_unavailable) on a database without them. A suite that pins an earlier migration as its last one passes
// `roleRead: true`: the runner applies the role-read prerequisites after the suite's list (the gates require the
// runner's record in the same transaction), and their extra records are then deleted, so every assertion about the database's
// migration record (the last migration, "later migrations are applied", the list of names) sees the suite's own list
// only. A state production never has (role objects without their record); for the server's role read only. When such a
// suite later brings its database up to date (applyGpexeTestMigrations), the migrations between its own list and v84
// apply after v84 and v92, the reverse of production's order.
const FORGOTTEN_TABLE = "public.optimove_disposable_forgotten_migrations";
export const ROLE_READ_MIGRATIONS = Object.freeze([
  "202611201300_roles_v84_permission_roles.sql",
  "202611241000_roles_v92_layers_foundation.sql",
  "202611271000_roles_v95_closed_module_dominance.sql",
  "202611281000_roles_v96_licence_hierarchy.sql",
]);

// Roles V-2: the same role read for a suite that builds its own database outside this helper (the Tests module's
// suites: a legacy scaffold and their own migration list). Applies v84 and v92 to that (already migrated) disposable
// database from a folder named migrations_v2, so their records carry the names v92's guard expects. Their records stay:
// those suites assert nothing about the last migration.
export async function applyRoleReadMigrations(databaseUrl) {
  const { tempRoot, migrationsDir } = await migrationsFolder();
  try {
    for (const file of ROLE_READ_MIGRATIONS) {
      await fsp.copyFile(path.resolve(__dirname, "../../migrations_v2", file), path.join(migrationsDir, file));
    }
    await runner.runMigrations({ databaseUrl, migrationsRoot: migrationsDir });
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

export async function createGpexeDisposableDb({ baseDatabaseUrl, label, migrations = GPEXE_TEST_MIGRATIONS, roleRead = false }) {
  if (!baseDatabaseUrl) throw new Error("baseDatabaseUrl (DATABASE_URL) is required to reach the local Postgres server.");
  const roleExtra = roleRead ? ROLE_READ_MIGRATIONS.filter((m) => !migrations.includes(m)) : [];
  if (roleExtra.length) migrations = [...migrations, ...roleExtra];
  // The database itself - the loopback-only server rule, the admin
  // connection on "postgres", CREATE DATABASE, and a drop that first ends
  // every other session - is the shared test support's (T1,
  // tests/support/disposable-db.mjs). This helper keeps what is GPEXE's own:
  // the optimove_tests_gpexe_* name the pilot CLI demands, the legacy
  // scaffold, the curated migrations and the marker table.
  const db = await createDisposableDatabase({ prefix: "gpexe", label, baseDatabaseUrl });
  const { name, url } = db;
  assertDisposableName(name, url);

  let tempRoot = null;
  let migrationsDir = null;
  const client = new pg.Client({ connectionString: url });
  try {
    ({ tempRoot, migrationsDir } = await migrationsFolder());
    await client.connect();
    const own = await client.query("select current_database() as db");
    assert.equal(own.rows[0].db, name, "SAFETY: connection landed on an unexpected database");
    await client.query(LEGACY_FIXTURE_SQL);
    for (const file of migrations) {
      await fsp.copyFile(path.resolve(__dirname, "../../migrations_v2", file), path.join(migrationsDir, file));
    }
    await runner.runMigrations({ databaseUrl: url, migrationsRoot: migrationsDir });
    if (roleExtra.length) {
      // Kept aside (never read by the application), so applyGpexeTestMigrations puts them back before it brings the
      // database up to date: the runner then sees v84 and v92 as applied, with their real checksums.
      const names = roleExtra.map((m) => `migrations_v2/${m}`);
      await client.query(`create table ${FORGOTTEN_TABLE} as select * from public.schema_migrations where migration_name = any($1::text[])`, [names]);
      const forgotten = await client.query(`delete from public.schema_migrations where migration_name = any($1::text[])`, [names]);
      assert.equal(forgotten.rowCount, roleExtra.length, "the role read's records were written by the runner and are forgotten");
    }
    await client.query(`create table ${DISPOSABLE_MARKER_TABLE} (purpose text not null, created_at timestamptz not null default now())`);
    await client.query(`insert into ${DISPOSABLE_MARKER_TABLE} (purpose) values ('gpexe-pilot')`);
  } catch (error) {
    // A database whose connection, scaffold or migrations failed is dropped
    // here rather than left on the server for the audit to find later; a
    // failed drop is reported but never hides the original error.
    await client.end().catch(() => {});
    try {
      await db.drop();
    } catch (dropError) {
      console.error(`[gpexe-disposable-db] could not drop ${name} after a failed setup: ${dropError.message}`);
    }
    if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  await client.end();
  // A temp-dir removal that fails (EBUSY on Windows) must not turn a
  // successfully built database into a leak.
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});

  return { name, url, drop: db.drop };
}

export async function applyGpexeTestMigrations(databaseUrl, migrations = GPEXE_TEST_MIGRATIONS) {
  const name = new URL(databaseUrl).pathname.slice(1);
  assertDisposableName(name, databaseUrl);
  // A database built with `roleRead` gets the role read's records back first (createGpexeDisposableDb), so the runner
  // treats v84 and v92 as the applied migrations they are.
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if ((await client.query(`select to_regclass($1) as t`, [FORGOTTEN_TABLE])).rows[0].t) {
      await client.query(`insert into public.schema_migrations select * from ${FORGOTTEN_TABLE}`);
      await client.query(`drop table ${FORGOTTEN_TABLE}`);
    }
  } finally {
    await client.end();
  }
  const { tempRoot, migrationsDir } = await migrationsFolder();
  try {
    for (const file of migrations) {
      await fsp.copyFile(path.resolve(__dirname, "../../migrations_v2", file), path.join(migrationsDir, file));
    }
    return await runner.runMigrations({ databaseUrl, migrationsRoot: migrationsDir });
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true });
  }
}

// Minimal org fixture the importer needs: a user, club, team, and athletes
// with an active team membership.
export async function createGpexePilotOrg(client, { athleteNames }) {
  const suffix = crypto.randomBytes(4).toString("hex");
  const user = await client.query(`insert into public.users (email, full_name, display_name) values ($1,'GPEXE Pilot Importer','GPEXE Pilot Importer') returning id`, [`gpexe-pilot-${suffix}@test.local`]);
  const club = await client.query(`insert into public.clubs (name) values ('GPEXE Pilot Club') returning id`);
  const team = await client.query(`insert into public.teams (club_id, name) values ($1,'GPEXE Pilot Team') returning id`, [club.rows[0].id]);
  const athleteIds = [];
  for (const name of athleteNames) {
    const athlete = await client.query(`insert into public.athletes (full_name, display_name, device_timezone) values ($1,$1,'Europe/Sarajevo') returning id`, [name]);
    await client.query(`insert into public.athlete_memberships (athlete_id, club_id, team_id, membership_type, status) values ($1,$2,$3,'team','active')`, [athlete.rows[0].id, club.rows[0].id, team.rows[0].id]);
    athleteIds.push(athlete.rows[0].id);
  }
  return { userId: user.rows[0].id, clubId: club.rows[0].id, teamId: team.rows[0].id, athleteIds };
}
