-- Keep personal publication lineage separate from template-to-dashboard cloning.
create table training_load.dashboard_club_template_publications (
  source_dashboard_id uuid not null references training_load.dashboards(id) on delete cascade,
  club_template_id uuid primary key references training_load.dashboards(id) on delete cascade,
  check (source_dashboard_id <> club_template_id)
);
create index dashboard_club_template_publications_source_idx
  on training_load.dashboard_club_template_publications(source_dashboard_id);

-- Publication lineage is internal to the dashboard writer.
do $publication_acl$
declare
  grantee oid;
  recipient text;
begin
  for grantee in
    select distinct a.grantee from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    where c.oid='training_load.dashboard_club_template_publications'::regclass and a.grantee<>c.relowner
  loop
    recipient := case when grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grantee)) end;
    execute format('revoke all on table training_load.dashboard_club_template_publications from %s',recipient);
  end loop;
end
$publication_acl$;
