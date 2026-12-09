-- The catalog editor owns drafts. Each publication creates an independent
-- snapshot in the existing distribution table so dashboard pins remain stable.
alter table training_load.dashboard_reference_system_templates
  alter column source_version_id drop not null,
  add column source_system text check(source_system ~ '^[a-z][a-z0-9_]{1,30}$'),
  add column catalog_version integer check(catalog_version > 0),
  add column withdrawn_at timestamptz,
  add constraint reference_system_template_origin check (
    (source_version_id is not null and catalog_version is null)
    or (source_version_id is null and source_system is not null and catalog_version is not null)
  );

create table training_load.system_reference_catalog (
  id uuid primary key,
  name text not null check(length(btrim(name)) between 1 and 80),
  source_system text not null check(source_system ~ '^[a-z][a-z0-9_]{1,30}$'),
  revision integer not null default 1,
  published_revision integer,
  published_version integer not null default 0,
  published_template_id uuid references training_load.dashboard_reference_system_templates(id),
  archived boolean not null default false,
  draft jsonb not null default '{"columns":[],"rows":[],"valueKinds":[],"cells":[],"fixedThresholds":{}}'::jsonb
    check(jsonb_typeof(draft)='object' and octet_length(draft::text)<=60000),
  created_by uuid not null references public.users(id),
  updated_at timestamptz not null default now()
);
create unique index system_reference_catalog_name on training_load.system_reference_catalog(source_system,lower(name)) where not archived;
create table training_load.system_reference_catalog_requests (
  actor_id uuid not null references public.users(id),
  request_id uuid not null,
  request_hash text not null check(length(request_hash)=64),
  receipt jsonb not null,
  primary key(actor_id,request_id)
);
alter table training_load.system_reference_catalog enable row level security;
alter table training_load.system_reference_catalog_requests enable row level security;

create function training_load.system_reference_catalog_guard() returns trigger language plpgsql as $$
begin
  if current_setting('optimove.reference_catalog_writer',true) is distinct from txid_current()::text then
    raise exception using errcode='42501',message='referenceWriterRequired';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger system_reference_catalog_guard before insert or update or delete
  on training_load.system_reference_catalog for each row execute function training_load.system_reference_catalog_guard();
create trigger system_reference_catalog_requests_guard before insert or update or delete
  on training_load.system_reference_catalog_requests for each row execute function training_load.system_reference_catalog_guard();

create function training_load.mutate_system_reference_catalog(
  p_actor uuid, p_request uuid, p_hash text, p_id uuid, p_revision integer, p_action text, p_payload jsonb
) returns jsonb language plpgsql as $$
declare t training_load.system_reference_catalog; prior training_load.system_reference_catalog_requests;
  result jsonb; snap uuid;
begin
  perform 1 from public.users u join public.user_global_roles g on g.user_id=u.id
    where u.id=p_actor and u.is_active and g.role='platform_admin' and g.is_active for share of u,g;
  if not found then raise exception using errcode='42501',message='notFound'; end if;

  perform pg_advisory_xact_lock(hashtextextended('system-reference-catalog:'||p_actor::text||':'||p_request::text,0));
  select * into prior from training_load.system_reference_catalog_requests where actor_id=p_actor and request_id=p_request;
  if found then
    if prior.request_hash <> p_hash then raise exception using errcode='23514',message='requestIdReused'; end if;
    return prior.receipt;
  end if;
  perform set_config('optimove.reference_catalog_writer',txid_current()::text,true);

  if p_action='create' then
    if not exists(select 1 from training_load.source_host_catalog where source_system=p_payload->>'sourceSystem' and state='approved') then
      raise exception using errcode='23514',message='referenceSourceUnavailable';
    end if;
    insert into training_load.system_reference_catalog(id,name,source_system,created_by,draft)
      values(p_request,p_payload->>'name',p_payload->>'sourceSystem',p_actor,
        coalesce(p_payload->'draft','{"columns":[],"rows":[],"valueKinds":[],"cells":[],"fixedThresholds":{}}'::jsonb)) returning * into t;
    result := jsonb_build_object('id',t.id,'revision',t.revision);
  elsif p_action='withdrawEmpty' then
    -- Old provisional snapshots have no editor row. Withdraw only empty,
    -- unreferenced legacy publications. Retain their historical identity.
    select id into snap from training_load.dashboard_reference_system_templates s
      where s.id=p_id and s.id='e2b0b01f-0b09-4c8c-bb8f-7db0d28c2a3c'::uuid
        and s.source_version_id is not null and s.withdrawn_at is null
        and coalesce(s.structure->'cells','[]'::jsonb)='[]'::jsonb
        and coalesce(s.structure->'fixedThresholds','{}'::jsonb)='{}'::jsonb for update;
    if not found or exists(select 1 from training_load.dashboard_widgets w where w.display_config->'systemReferenceOffer'->>'id'=p_id::text) then
      raise exception using errcode='42501',message='notFound';
    end if;
    perform set_config('optimove.reference_assignment_writer',txid_current()::text,true);
    update training_load.dashboard_reference_system_templates set withdrawn_at=now() where id=snap;
    result := jsonb_build_object('id',snap);
  else
    select * into t from training_load.system_reference_catalog where id=p_id for update;
    if not found then raise exception using errcode='42501',message='notFound'; end if;
    if t.revision is distinct from p_revision then raise exception using errcode='23514',message='staleRevision'; end if;
    if t.archived then raise exception using errcode='23514',message='referenceArchived'; end if;
    if p_action='draft' then
      update training_load.system_reference_catalog set draft=p_payload,revision=revision+1,updated_at=now() where id=t.id returning * into t;
    elsif p_action='publish' then
      if t.published_revision is not distinct from t.revision then
        raise exception using errcode='23514',message='referenceDraftNeedsRefresh';
      end if;
      if t.draft is distinct from p_payload then
        raise exception using errcode='23514',message='staleRevision';
      end if;
      perform set_config('optimove.reference_assignment_writer',txid_current()::text,true);
      insert into training_load.dashboard_reference_system_templates(source_version_id,name,structure,source_system,catalog_version)
        values(null,t.name,p_payload,t.source_system,t.published_version+1) returning id into snap;
      update training_load.system_reference_catalog set revision=revision+1,published_revision=revision+1,
        published_version=published_version+1,published_template_id=snap,updated_at=now() where id=t.id returning * into t;
    elsif p_action='archive' then
      update training_load.system_reference_catalog set revision=revision+1,archived=true,updated_at=now() where id=t.id returning * into t;
    else
      raise exception using errcode='23514',message='invalidRequest';
    end if;
    result := jsonb_build_object('id',t.id,'revision',t.revision,'publishedVersionId',t.published_template_id);
  end if;
  insert into training_load.system_reference_catalog_requests values(p_actor,p_request,p_hash,result);
  return result;
end $$;

-- Mirror the private dashboard reference role boundary, including installs
-- where default privileges grant individual API roles access.
do $acl$
declare target record; grant_row record;
begin
  for target in select p.oid::regprocedure::text as signature,p.proowner as owner_id,p.proacl as acl,'f'::"char" kind
    from pg_proc p where p.oid in (
      'training_load.system_reference_catalog_guard()'::regprocedure,
      'training_load.mutate_system_reference_catalog(uuid,uuid,text,uuid,integer,text,jsonb)'::regprocedure)
    union all
    select c.oid::regclass::text,c.relowner,c.relacl,'r'::"char" from pg_class c
      where c.oid in ('training_load.system_reference_catalog'::regclass,'training_load.system_reference_catalog_requests'::regclass)
  loop
    for grant_row in select distinct a.grantee from aclexplode(coalesce(target.acl,acldefault(target.kind,target.owner_id))) a
      where a.grantee<>target.owner_id
    loop
      execute format('revoke all on %s %s from %s',case when target.kind='f' then 'function' else 'table' end,
        target.signature,case when grant_row.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grant_row.grantee)) end);
    end loop;
  end loop;
end
$acl$;
