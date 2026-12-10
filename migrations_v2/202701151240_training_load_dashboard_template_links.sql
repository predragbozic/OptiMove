-- Explicit opt-in lineage is separate from cloned_from_dashboard_id, which
-- records snapshot provenance and is also used for assignment removal.
create table training_load.dashboard_template_links (
  dashboard_id uuid primary key references training_load.dashboards(id) on delete cascade,
  source_dashboard_id uuid not null references training_load.dashboards(id) on delete restrict,
  check (dashboard_id <> source_dashboard_id)
);
create index dashboard_template_links_source_idx
  on training_load.dashboard_template_links(source_dashboard_id);

-- Destination-local identifiers are retained when source layout changes.
create table training_load.dashboard_template_link_objects (
  dashboard_id uuid not null references training_load.dashboard_template_links(dashboard_id) on delete cascade,
  object_type text not null check (object_type in ('page', 'widget', 'series')),
  source_object_id uuid not null,
  local_object_id uuid not null,
  source_series_signature jsonb,
  metric_binding jsonb,
  primary key (dashboard_id, object_type, source_object_id),
  unique (dashboard_id, object_type, local_object_id),
  check (object_type = 'series' or (source_series_signature is null and metric_binding is null))
);

alter table training_load.dashboard_template_links enable row level security;
alter table training_load.dashboard_template_link_objects enable row level security;

-- The server already authorizes the destination layout and data workspace.
-- Keep lineage unavailable to database client roles, including default grants.
do $lineage_acl$
declare
  target regclass;
  grantee oid;
begin
  foreach target in array array[
    'training_load.dashboard_template_links'::regclass,
    'training_load.dashboard_template_link_objects'::regclass
  ] loop
    for grantee in
      select distinct a.grantee from pg_class c
      cross join lateral aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) a
      where c.oid = target and a.grantee <> c.relowner
    loop
      execute format('revoke all on table %s from %s', target,
        case when grantee = 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grantee)) end);
    end loop;
  end loop;
end
$lineage_acl$;
