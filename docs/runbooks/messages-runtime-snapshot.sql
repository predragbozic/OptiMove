\set ON_ERROR_STOP on
-- Pass -v runtime_role=... using the independently verified application DB role.
begin read only;
set local statement_timeout = '3s';
select current_setting('server_version_num')::integer / 10000 as postgres_major,
  clock_timestamp() as observed_at,
  (current_user = :'runtime_role' or pg_has_role(current_user, 'pg_read_all_stats', 'USAGE')) as runtime_tags_visible;
with sessions as (
  select usename = :'runtime_role' as expected_role,
    application_name ~ '^optimove-sources-build:[0-9a-f]{40}$' as build_tagged,
    application_name
  from pg_stat_activity
  where datname=current_database() and backend_type='client backend' and pid<>pg_backend_pid()
)
select case
    when expected_role and build_tagged then substring(application_name from 24)
  end as build_sha,
  expected_role is true as expected_role,
  build_tagged is true as build_tagged,
  count(*) as connections
from sessions
group by 1,2,3
order by 1 nulls first,2,3;
commit;
