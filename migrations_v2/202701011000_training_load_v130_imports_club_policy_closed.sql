-- Closed Imports Club policy for Approve. No existing route, evaluator or grant is changed.
set local lock_timeout='5s';

do $preflight$
begin
  if (select count(*) from public.schema_migrations
       where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql'
         and checksum='b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e') <> 1
     or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
          and migration_name>'migrations_v2/202612311000_training_load_v129_import_approve_closed.sql')
     or public.permission_word_honoured('import.approve') is distinct from false
     or public.permission_word_honoured('import.undo') is distinct from false
     or exists(
       select from (values
         ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5'),
         ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff'),
         ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','72a23b0529cf45b272363563ee6f25a8'),
         ('public.permission_word_honoured(text)','439322da5e9d1c759f59cfbe90074fc6'),
         ('public.permission_club_module_closed(uuid,text)','1ddbaf5d0eca6e9ec8656cd9fb43067c'),
         ('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)','50d042ff81721bf983da67521ee8f8bb'),
         ('public.lock_club_ceiling(uuid[],text)','ee43ae057289f628c199efabf1160d27')
       ) pinned(signature,body)
       left join pg_proc p on p.oid=to_regprocedure(pinned.signature)
       where md5(p.prosrc) is distinct from pinned.body
     )
     or not has_schema_privilege(current_user,'training_load','CREATE')
     or not has_table_privilege(current_user,'public.user_club_roles','REFERENCES')
     or not has_table_privilege(current_user,'public.users','REFERENCES')
     or exists(select from pg_roles where rolname in ('anon','authenticated','service_role')
                and (rolsuper or pg_has_role(oid,current_user,'MEMBER')))
     or to_regclass('training_load.imports_club_exception') is not null
     or to_regclass('training_load.imports_club_exception_audit') is not null
     or to_regclass('training_load.imports_club_policy_requests') is not null
     or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='training_load'
         and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_')))
  then
    raise exception 'Club Imports v130 refused: v129 frontier, authority catalog, phase or migrator role changed' using errcode='23514';
  end if;
end
$preflight$;

create table training_load.imports_club_exception (
  holding_id uuid primary key references public.user_club_roles(id),
  revision integer not null check (revision > 0),
  approve_denied boolean not null,
  undo_denied boolean not null default false,
  constraint imports_club_exception_undo_closed check (not undo_denied)
);
create table training_load.imports_club_exception_audit (
  holding_id uuid not null references public.user_club_roles(id),
  revision integer not null check (revision > 0),
  platform_actor_id uuid not null references public.users(id),
  previous_allowed boolean not null,
  allowed boolean not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (holding_id, revision),
  check (previous_allowed <> allowed)
);
create table training_load.imports_club_policy_requests (
  actor_id uuid not null references public.users(id),
  request_key uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  holding_id uuid not null references public.user_club_roles(id),
  result jsonb not null check (jsonb_typeof(result)='object' and (result->>'holdingId') is not distinct from holding_id::text),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (actor_id, request_key)
);
alter table training_load.imports_club_exception enable row level security;
alter table training_load.imports_club_exception_audit enable row level security;
alter table training_load.imports_club_policy_requests enable row level security;

create function training_load.imports_club_policy_stage()
returns table(management_ready boolean, approve_active boolean, contract_version integer)
language sql immutable set search_path=pg_catalog as $stage$
  select false, false, 1
$stage$;

create function training_load.imports_club_exception_keep_audit()
returns trigger language plpgsql set search_path=pg_catalog as $audit$
begin
  raise exception 'Imports Club policy evidence is append-only' using errcode='55000';
end
$audit$;
create trigger imports_club_exception_audit_keep
  before update or delete on training_load.imports_club_exception_audit
  for each row execute function training_load.imports_club_exception_keep_audit();
create trigger imports_club_exception_audit_truncate
  before truncate on training_load.imports_club_exception_audit
  for each statement execute function training_load.imports_club_exception_keep_audit();
create trigger imports_club_policy_requests_keep
  before update or delete on training_load.imports_club_policy_requests
  for each row execute function training_load.imports_club_exception_keep_audit();
create trigger imports_club_policy_requests_truncate
  before truncate on training_load.imports_club_policy_requests
  for each statement execute function training_load.imports_club_exception_keep_audit();

-- v129 ABI consumed only with its exact transaction witness and shared owning Club proof.
-- This migration never turns on either independent gate.
create function training_load.imports_club_exception_allowed(
  p_actor uuid, p_club uuid, p_team uuid, p_operation text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $allowed$
begin
  if p_operation is distinct from 'approve'
     or not (select approve_active from training_load.imports_club_policy_stage())
     or not public.permission_word_honoured('import.approve') then return false; end if;
  if public.permission_club_lock_held(p_club,'shared') is distinct from true then
    raise exception 'Imports Club ceiling must be locked' using errcode='55000';
  end if;
  if not exists (select from training_load.import_approve_scope_witness w
    join public.auth_sessions s on s.user_id=w.actor_user_id and s.token_hash=w.session_hash and s.expires_at>clock_timestamp()
    where w.transaction_id=pg_current_xact_id_if_assigned() and w.actor_user_id=p_actor
      and w.team_id=p_team and w.club_id=p_club and w.scope_type='club' and w.scope_id=p_club) then return false; end if;
  return not public.permission_club_module_closed(p_club,'imports') and exists (
    select from public.user_club_roles h
    join public.users u on u.id=h.user_id and u.is_active
    join public.clubs c on c.id=h.club_id and coalesce(c.is_active,true)
    join public.teams t on t.club_id=c.id and t.id=p_team and coalesce(t.is_active,true)
    left join training_load.imports_club_exception policy on policy.holding_id=h.id
    where h.user_id=p_actor and h.club_id=p_club and h.role='club_admin' and h.is_active
      and not coalesce(policy.approve_denied,false)
  );
end
$allowed$;

create function training_load.imports_club_policy_proof(
  p_actor uuid, p_session_hash text, p_club uuid, p_target uuid, p_holding uuid, p_for_write boolean
) returns table(holding_version text, session_id uuid)
language plpgsql set search_path=pg_catalog as $proof$
begin
  if (select management_ready from training_load.imports_club_policy_stage()) is distinct from true
     or p_actor is null or p_club is null or p_target is null or p_holding is null or p_actor=p_target
     or p_for_write is null or (p_session_hash ~ '^[A-Za-z0-9_-]{43}$') is distinct from true then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  perform public.lock_club_ceiling(array[p_club],case when p_for_write then 'exclusive' else 'shared' end);
  perform 1 from public.users where id in (p_actor,p_target) and is_active order by id for share;
  select h.updated_at::text into holding_version
    from public.user_club_roles h join public.users u on u.id=h.user_id and u.is_active
   where h.id=p_holding and h.user_id=p_target and h.club_id=p_club and h.role='club_admin' and h.is_active
   for share of h;
  if not found or public.lock_permission_actor(p_actor,'club',p_club) is distinct from 'platform_admin' then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  perform 1 from public.clubs where id=p_club and coalesce(is_active,true) for share;
  if not found then raise exception 'Imports Club policy unavailable' using errcode='42501'; end if;
  select s.id into session_id from public.auth_sessions s join public.users u on u.id=s.user_id and u.is_active
    where s.user_id=p_actor and s.token_hash=p_session_hash and s.expires_at>clock_timestamp() for share of s;
  if not found then raise exception 'Imports Club policy unavailable' using errcode='42501'; end if;
  return next;
end
$proof$;

create function training_load.imports_club_policy_live_session(p_session uuid)
returns void language plpgsql set search_path=pg_catalog as $session$
begin
  if not exists(select from public.auth_sessions where id=p_session and expires_at>clock_timestamp()) then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
end
$session$;

create function training_load.imports_club_policy_projection(p_club uuid,p_holding uuid,p_version text)
returns jsonb language sql set search_path=pg_catalog as $projection$
  select jsonb_build_object('holdingId',p_holding,'holdingVersion',p_version,'revision',coalesce(policy.revision,0),
    'approveAllowed',not coalesce(policy.approve_denied,false),
    'effectiveImportsClosed',public.permission_club_module_closed(p_club,'imports'))
  from (select true) base left join training_load.imports_club_exception policy on policy.holding_id=p_holding
$projection$;

create function training_load.imports_club_policy_read(
  p_actor uuid,p_session_hash text,p_club uuid,p_target uuid,p_holding uuid,p_for_write boolean default false
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $read$
declare scoped record; projection jsonb;
begin
  select * into strict scoped from training_load.imports_club_policy_proof(p_actor,p_session_hash,p_club,p_target,p_holding,p_for_write);
  projection := training_load.imports_club_policy_projection(p_club,p_holding,scoped.holding_version);
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  return projection;
end
$read$;

create function training_load.imports_club_policy_change(
  p_actor uuid,p_session_hash text,p_club uuid,p_target uuid,p_holding uuid,p_request_key uuid,p_request_hash text,
  p_expected_holding_version text,p_expected_revision integer,p_allowed boolean,p_reason text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $change$
declare scoped record;
        prior training_load.imports_club_policy_requests%rowtype;
        policy training_load.imports_club_exception%rowtype;
        before_allowed boolean; next_revision integer; projection jsonb;
begin
  if (select management_ready from training_load.imports_club_policy_stage()) is distinct from true then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  if p_actor is not null and p_request_key is not null then
    perform pg_advisory_xact_lock(hashtextextended('imports_club_policy:'||p_actor::text||':'||p_request_key::text,0));
  end if;
  select * into strict scoped from training_load.imports_club_policy_proof(p_actor,p_session_hash,p_club,p_target,p_holding,true);
  if p_request_key is null or (p_request_hash ~ '^[0-9a-f]{64}$') is distinct from true
     or coalesce(p_expected_revision,-1)<0 or p_allowed is null
     or char_length(coalesce(btrim(p_reason),'')) not between 1 and 1000
     or p_expected_holding_version is null or char_length(p_expected_holding_version) not between 1 and 100 then
    raise exception 'Imports Club policy invalid request' using errcode='22023';
  end if;
  select * into prior from training_load.imports_club_policy_requests
    where actor_id=p_actor and request_key=p_request_key;
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  if prior.actor_id is not null and (prior.holding_id<>p_holding or prior.request_hash<>p_request_hash) then
    raise exception 'imports_club_policy:request_key_reused' using errcode='22000';
  end if;
  if scoped.holding_version is distinct from p_expected_holding_version then
    raise exception 'imports_club_policy:stale_holding' using errcode='22000';
  end if;
  if prior.actor_id is not null then return prior.result||jsonb_build_object('replayed',true); end if;
  select * into policy from training_load.imports_club_exception where holding_id=p_holding;
  if coalesce(policy.revision,0) is distinct from p_expected_revision then
    raise exception 'Imports Club policy revision changed' using errcode='40001';
  end if;
  before_allowed := not coalesce(policy.approve_denied,false);
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  if before_allowed is distinct from p_allowed then
    next_revision := p_expected_revision+1;
    insert into training_load.imports_club_exception(holding_id,revision,approve_denied)
      values(p_holding,next_revision,not p_allowed)
      on conflict(holding_id) do update set revision=excluded.revision,approve_denied=excluded.approve_denied;
    insert into training_load.imports_club_exception_audit(holding_id,revision,platform_actor_id,previous_allowed,allowed,reason)
      values(p_holding,next_revision,p_actor,before_allowed,p_allowed,btrim(p_reason));
  end if;
  projection := training_load.imports_club_policy_projection(p_club,p_holding,scoped.holding_version);
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  insert into training_load.imports_club_policy_requests(actor_id,request_key,request_hash,holding_id,result)
    values(p_actor,p_request_key,p_request_hash,p_holding,projection);
  return projection||jsonb_build_object('replayed',false);
end
$change$;

create function training_load.imports_club_policy_receipt(
  p_actor uuid,p_session_hash text,p_club uuid,p_target uuid,p_holding uuid,p_request_key uuid,p_request_hash text,
  p_expected_holding_version text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $receipt$
declare scoped record; projection jsonb;
begin
  select * into strict scoped from training_load.imports_club_policy_proof(p_actor,p_session_hash,p_club,p_target,p_holding,false);
  if scoped.holding_version is distinct from p_expected_holding_version then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  select result into projection from training_load.imports_club_policy_requests
    where actor_id=p_actor and request_key=p_request_key and request_hash=p_request_hash and holding_id=p_holding;
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  return projection;
end
$receipt$;

-- Named defaults may grant more than PUBLIC. Remove those grants from newly
-- created objects only, and refuse any other effective public/API path.
do $acl$
declare r record; grantee text; signature text;
begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
            union all select 'PUBLIC'
  loop
    grantee := case when r.rolname='PUBLIC' then 'PUBLIC' else quote_ident(r.rolname) end;
    execute format('revoke all on training_load.imports_club_exception,training_load.imports_club_exception_audit,training_load.imports_club_policy_requests from %s',grantee);
    for signature in
      select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='training_load'
         and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_'))
    loop
      execute format('revoke all on function %s from %s',signature,grantee);
    end loop;
  end loop;
  if exists(select from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
             where c.oid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,
               'training_load.imports_club_policy_requests'::regclass) and a.grantee<>c.relowner)
     or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                 cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                where n.nspname='training_load' and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_'))
                  and a.grantee<>p.proowner) then
    raise exception 'Club Imports v130 refused: scoped object grants differ' using errcode='23514';
  end if;
end
$acl$;
