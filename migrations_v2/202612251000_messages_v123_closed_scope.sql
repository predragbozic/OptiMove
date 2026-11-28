-- Reserve immutable Messages scope identity while admission stays hard closed.
set local lock_timeout='2s';
set local statement_timeout='3s';
set local transaction_timeout='5s';
lock table public.message_conversations in share row exclusive mode nowait;
lock table public.schema_migrations in share mode nowait;
do $registry$
begin
  if not exists (select from public.schema_migrations where
    migration_name='migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql'
    and checksum='5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name > 'migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql')
  then raise exception 'Closed Messages scope requires the exact v122 registry'; end if;
end
$registry$;
do $preflight$
begin
  if (select count(*) from pg_trigger where not tgisinternal
    and tgrelid='public.message_conversations'::regclass) <> 0 then
    raise exception 'Existing Messages conversation triggers differ from the audited baseline';
  end if;
  if to_regnamespace('messages_staff') is not null
    or exists (select from public.message_conversations where source_type='staff_scoped') then
    raise exception 'Reserved Messages marker or schema already used';
  end if;
end
$preflight$;
create schema messages_staff;
create table messages_staff.admission (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  epoch bigint not null default 0,
  constraint messages_staff_admission_closed check(not enabled and epoch=0)
);
insert into messages_staff.admission default values;

create table messages_staff.scope (
  conversation_id uuid primary key references public.message_conversations(id),
  scope_type text not null check(scope_type in ('club','team')),
  club_id uuid not null references public.clubs(id),
  team_id uuid references public.teams(id),
  scope_id uuid generated always as (coalesce(team_id,club_id)) stored,
  user_low uuid not null references public.users(id),
  user_high uuid not null references public.users(id),
  check ((scope_type='team')=(team_id is not null)),
  check (user_low<user_high),
  unique(scope_type,scope_id,user_low,user_high)
);

create function messages_staff.refuse_closed_write() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $closed$
begin
  raise exception 'Scoped Messages admission is closed' using errcode='55000';
end
$closed$;
create trigger messages_staff_admission_keep_closed
before insert or update or delete or truncate on messages_staff.admission
for each statement execute function messages_staff.refuse_closed_write();
create trigger messages_staff_scope_keep_closed before insert on messages_staff.scope
for each statement execute function messages_staff.refuse_closed_write();

create function messages_staff.refuse_scope_change() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $immutable$
begin
  raise exception 'Scoped Messages identity is immutable' using errcode='23514';
end
$immutable$;
create trigger messages_staff_scope_immutable before update or delete or truncate on messages_staff.scope
for each statement execute function messages_staff.refuse_scope_change();

create function messages_staff.guard_conversation_marker() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $marker$
begin
  if tg_op='UPDATE' then
    if (old.source_type='staff_scoped' or new.source_type='staff_scoped')
      and row(new.source_type,new.source_id,new.conversation_type,new.id)
       is distinct from row(old.source_type,old.source_id,old.conversation_type,old.id) then
      raise exception 'Scoped Messages marker is immutable' using errcode='23514';
    end if;
  elsif new.source_type='staff_scoped' then
    raise exception 'Scoped Messages admission is closed' using errcode='55000';
  end if;
  return new;
end
$marker$;
create trigger messages_staff_marker_guard
before insert or update on public.message_conversations
for each row execute function messages_staff.guard_conversation_marker();

create function messages_staff.assert_scope_agrees() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $agreement$
declare target uuid;
begin
  if tg_table_name='scope' then target := new.conversation_id;
  else target := new.id; end if;
  if not exists (
    select from messages_staff.scope s join public.message_conversations c on c.id=s.conversation_id
    where c.id=target and c.conversation_type='direct' and c.source_type='staff_scoped' and c.source_id=s.scope_id
      and (select count(*)=2 and bool_and(p.user_id in (s.user_low,s.user_high))
        from public.message_participants p where p.conversation_id=c.id)
      and (s.scope_type='club' or exists(select from public.teams t where t.id=s.team_id and t.club_id=s.club_id))
  ) then raise exception 'Scoped Messages marker and scope do not agree' using errcode='23514'; end if;
  return null;
end
$agreement$;
create constraint trigger messages_staff_marker_has_scope
after insert on public.message_conversations deferrable initially deferred
for each row when (new.source_type='staff_scoped') execute function messages_staff.assert_scope_agrees();
create constraint trigger messages_staff_scope_has_marker
after insert on messages_staff.scope deferrable initially deferred
for each row execute function messages_staff.assert_scope_agrees();

alter table messages_staff.admission enable row level security;
alter table messages_staff.scope enable row level security;
revoke all on schema messages_staff from public;
revoke all on all tables in schema messages_staff from public;
revoke all on all functions in schema messages_staff from public;
do $acl$
declare grantee_name text;
begin
  for grantee_name in
    select distinct r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role')
      or exists (select from pg_namespace n cross join lateral aclexplode(n.nspacl) a
        where n.oid='messages_staff'::regnamespace and a.grantee=r.oid and a.grantee<>n.nspowner)
      or exists (select from pg_class c cross join lateral aclexplode(c.relacl) a
        where c.relnamespace='messages_staff'::regnamespace and a.grantee=r.oid and a.grantee<>c.relowner)
      or exists (select from pg_proc p cross join lateral aclexplode(p.proacl) a
        where p.pronamespace='messages_staff'::regnamespace and a.grantee=r.oid and a.grantee<>p.proowner)
  loop
    execute format('revoke all on schema messages_staff from %I',grantee_name);
    execute format('revoke all on all tables in schema messages_staff from %I',grantee_name);
    execute format('revoke all on all functions in schema messages_staff from %I',grantee_name);
  end loop;
end
$acl$;
