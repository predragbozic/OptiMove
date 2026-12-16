-- One active GPS per OptiMove team across accounts, clubs and providers.
-- The v27 per-source and external-team keys still protect all other sources.
-- These reserved source keys do not register hosts, adapters or credentials.
-- Extend the predicate in a new migration alongside TEAM_GPS_SYSTEMS before
-- enabling another GPS provider. Never auto-end a conflicting existing link.
create unique index source_team_bindings_one_active_gps
  on training_load.source_team_bindings (team_id)
  where state = 'active' and source_system in ('gpexe', 'catapult', 'statsports');
