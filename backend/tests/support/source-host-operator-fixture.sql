begin;
do $fixture$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$' then raise exception 'disposable database required'; end if;
end
$fixture$;
create role optimove_source_host_operator nologin;
grant usage on schema training_load to optimove_source_host_operator;
create table training_load.source_host_operator_receipts (
  actor name not null, request_id uuid not null, command jsonb not null,
  generation bigint not null, changed_at timestamptz not null default clock_timestamp(),
  primary key(actor,request_id)
);
alter table training_load.source_host_operator_receipts enable row level security;
revoke all on training_load.source_host_operator_receipts from public;
create function training_load.source_host_operator_command(
  intent text, request uuid, source_name text, host_name text, expected text, version bigint, desired text, reason text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set lock_timeout='300ms' as $command$
declare
  record_host training_load.source_host_catalog%rowtype;
  receipt training_load.source_host_operator_receipts%rowtype;
  command_body jsonb := jsonb_build_object('source',source_name,'host',host_name,'previous',expected,
    'previousGeneration',version,'target',desired,'reason',btrim(reason));
begin
  if not pg_has_role(session_user,'optimove_source_host_operator','MEMBER') then
    return jsonb_build_object('status','missing');
  end if;
  if intent is null or intent not in ('inspect','apply') or request is null
    or source_name is null or source_name !~ '^[a-z][a-z0-9_]{0,79}$'
    or host_name is null or host_name !~ '^[a-z][a-z0-9_]{0,79}$'
    or expected is null or expected not in ('approved','retired')
    or desired is null or desired not in ('approved','retired')
    or version is null or version<0 or reason is null or length(btrim(reason)) not between 1 and 500
    or reason ~ '[[:cntrl:]]' then return jsonb_build_object('status','invalid'); end if;
  if intent='apply' and not pg_try_advisory_xact_lock(hashtextextended('source-host-operator:' || session_user || ':' || request::text,21))
    then return jsonb_build_object('status','busy'); end if;
  select * into receipt from training_load.source_host_operator_receipts r
    where r.actor=session_user and r.request_id=request;
  if found then
    if receipt.command is distinct from command_body then return jsonb_build_object('status','request_mismatch'); end if;
    return jsonb_build_object('status','replayed','generation',receipt.generation::text);
  end if;
  if intent='apply' then
    select * into record_host from training_load.source_host_catalog h
      where h.source_system=source_name and h.host_key=host_name for no key update nowait;
  else
    select * into record_host from training_load.source_host_catalog h where h.source_system=source_name and h.host_key=host_name;
  end if;
  if not found then return jsonb_build_object('status','missing'); end if;
  if record_host.state is distinct from expected or record_host.provider_generation is distinct from version then
    return jsonb_build_object('status','stale');
  end if;
  if record_host.state=desired then return jsonb_build_object('status','unchanged','generation',version::text); end if;
  if exists (
    select from training_load.source_provider_attempts a join training_load.source_credential_connections c on c.id=a.connection_id
    where c.source_system=source_name and a.host_key=host_name
      and a.state in ('reserved','dispatching','unknown') and a.expires_at>clock_timestamp()
  ) then return jsonb_build_object('status','busy'); end if;
  if intent='inspect' then return jsonb_build_object('status','ready'); end if;
  update training_load.source_host_catalog h set state=desired where h.source_system=source_name and h.host_key=host_name
    returning h.provider_generation into receipt.generation;
  insert into training_load.source_host_operator_receipts(actor,request_id,command,generation)
    values (session_user,request,command_body,receipt.generation);
  return jsonb_build_object('status','changed','generation',receipt.generation::text);
exception when lock_not_available then
  return jsonb_build_object('status','busy');
end
$command$;
revoke all on function training_load.source_host_operator_command(text,uuid,text,text,text,bigint,text,text) from public;
do $acl$
declare
  relation oid := 'training_load.source_host_operator_receipts'::regclass;
  routine oid := 'training_load.source_host_operator_command(text,uuid,text,text,text,bigint,text,text)'::regprocedure;
  grantee text;
begin
  for grantee in
    select r.rolname from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    join pg_roles r on r.oid=a.grantee and r.oid<>c.relowner where c.oid=relation
  loop
    execute format('revoke all on table %s from %I',relation::regclass,grantee);
  end loop;
  for grantee in
    select r.rolname from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    join pg_roles r on r.oid=a.grantee and r.oid<>p.proowner where p.oid=routine
  loop
    execute format('revoke all on function %s from %I',routine::regprocedure,grantee);
  end loop;
end
$acl$;
grant execute on function training_load.source_host_operator_command(text,uuid,text,text,text,bigint,text,text) to optimove_source_host_operator;
commit;
