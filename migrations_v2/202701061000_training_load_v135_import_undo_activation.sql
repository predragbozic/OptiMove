-- Activate native Imports Undo rights in one audited v134 cutover.
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
set local statement_timeout='45s';

select pg_advisory_xact_lock(822026);
select public.lock_club_ceiling(array(select id from public.clubs order by id),'exclusive');
lock table public.permission_roles, public.permission_role_items, public.permission_role_changes,
  public.permission_club_role_versions, public.permission_club_role_version_items, public.permission_club_role_version_changes,
  public.permission_custom_roles, public.permission_custom_role_items, public.permission_custom_role_changes
  in share row exclusive mode nowait;
lock table training_load.import_deletion_log, training_load.import_undo_cutover_state in access exclusive mode nowait;
lock table training_load.imports_club_exception in access exclusive mode nowait;

do $gate$
begin
  if not exists(select from public.schema_migrations
      where migration_name='migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql'
      and checksum='7b4292fb8b2eb8e7ed0fa19e1a001e1e9d23ca56301e6bdf89bcd846cc8c8311')
    or exists(select from (values
      ('public.permission_word_honoured(text)','dd73c78bc6389b008300f540d8c95cb2'),
      ('training_load.import_undo_scope_phase()','7e53b593127669ce6dfe2e70f5c754f7'),
      ('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)','c0adf69fde5d8d933e2737d8419617cf'),
      ('training_load.imports_club_policy_undo_proof(uuid,text,uuid,uuid,uuid,boolean)','a6c21c37cf975b51a2b99cf41764a42f'),
      ('training_load.imports_club_policy_undo_stage()','88f7115b0905c6b9cbf075eca5e4588a')
    ) expected(signature,body) left join pg_proc p on p.oid=to_regprocedure(expected.signature)
      where md5(p.prosrc) is distinct from expected.body or p.proowner is distinct from current_user::regrole::oid)
    or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql')
    or public.permission_word_honoured('import.approve') is distinct from true
    or public.permission_word_honoured('import.undo') is distinct from false
  then raise exception 'Undo activation requires exact closed v134' using errcode='23514'; end if;
end
$gate$;

do $install$
declare definition text;
begin
  if not exists(select from training_load.import_undo_cutover_state where singleton and phase='closed' and not retired_legacy)
    or not exists(select from training_load.import_undo_scope_use where singleton and first_scoped_write_at is null)
    or exists(select from training_load.import_undo_scope_witness)
  then raise exception 'Undo activation observed unexpected phase use' using errcode='23514'; end if;

  select pg_get_functiondef('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)'::regprocedure)
  into strict definition;
  if cardinality(string_to_array(definition,'lock table training_load.import_deletion_log in row exclusive mode;'))<>2
  then raise exception 'Undo journal seam differs' using errcode='23514'; end if;
  execute replace(definition,'lock table training_load.import_deletion_log in row exclusive mode;',$scope$
  lock table training_load.import_deletion_log in row exclusive mode;
  perform 1 from training_load.import_undo_cutover_state where singleton and phase='active' for share;
  if not found then raise exception 'Scoped Undo unavailable' using errcode='42501'; end if;$scope$);

  select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) into strict definition;
  if cardinality(string_to_array(definition,$old$'import.approve')$old$))<>2
  then raise exception 'Undo permission registry seam differs' using errcode='23514'; end if;
  execute replace(definition,$old$'import.approve')$old$,$new$'import.approve','import.undo')$new$);
end
$install$;

create or replace function training_load.import_undo_scope_phase()
returns table(contract_version integer,active boolean) language sql stable set search_path=pg_catalog as $command$
  select 1,phase='active' from training_load.import_undo_cutover_state where singleton
$command$;
create or replace function training_load.imports_club_policy_undo_stage()
returns table(management_ready boolean,undo_active boolean,contract_version integer)
language sql stable set search_path=pg_catalog as $policy$
  select phase='active',phase='active',1 from training_load.import_undo_cutover_state where singleton
$policy$;

create or replace function training_load.imports_club_policy_undo_proof(
  p_actor uuid, p_session_hash text, p_club uuid, p_target uuid, p_holding uuid, p_for_write boolean
) returns table(holding_version text, session_id uuid)
language plpgsql set search_path=pg_catalog as $proof$
begin
  if (select management_ready from training_load.imports_club_policy_undo_stage()) is distinct from true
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
  perform 1 from training_load.import_undo_cutover_state where singleton and phase='active' for share;
  if not found then raise exception 'Imports Club policy unavailable' using errcode='42501'; end if;
  return next;
end
$proof$;

alter table training_load.imports_club_exception drop constraint imports_club_exception_undo_closed;
alter table training_load.import_undo_cutover_state drop constraint import_undo_cutover_closed;
update training_load.import_undo_cutover_state set phase='active',retired_legacy=true where singleton;

create table training_load.import_undo_activation_seed (
  layer text not null check (layer in ('role','version','custom')),
  id uuid not null,
  revision_before integer not null,
  based_before integer,
  answered_before integer,
  updated_before timestamptz,
  words text[] not null,
  check (words = array['import.undo']),
  primary key (layer,id)
);
alter table training_load.import_undo_activation_seed enable row level security;
revoke all on training_load.import_undo_activation_seed from public;

insert into training_load.import_undo_activation_seed (layer,id,revision_before,updated_before,words)
select 'role',id,revision,updated_at,array['import.undo']
from public.permission_roles r where owner_scope='system' and basic_key='team_coach' and archived_at is null;

insert into training_load.import_undo_activation_seed (layer,id,revision_before,based_before,answered_before,words)
select 'version',v.id,v.revision,v.based_on_revision,v.answered_revision,s.words
from public.permission_club_role_versions v
join training_load.import_undo_activation_seed s on s.layer='role' and s.id=v.system_role_id
join public.clubs club on club.id=v.club_id
where v.ended_at is null;

insert into training_load.import_undo_activation_seed (layer,id,revision_before,words)
select 'custom',c.id,c.revision,s.words
from public.permission_custom_roles c
join training_load.import_undo_activation_seed s on s.layer='role' and s.id=c.base_role_id
join public.teams team on team.id=c.scope_id and team.club_id=c.club_id and coalesce(team.is_active,true)
where c.ended_at is null and c.scope_type='team' and c.holding_assignment_id is null
  and c.holding_row_table='user_team_roles'
  and exists (select from public.user_team_roles holding
    where holding.id=c.holding_row_id and holding.updated_at=c.holding_row_version
      and holding.user_id=c.user_id and holding.team_id=team.id
      and holding.role='team_coach' and holding.is_active)
  and exists (select from public.permission_user_holdings(c.user_id) native
    where native.assignment_id is null and native.custom_role_id=c.id
      and native.role_id=c.base_role_id and native.scope_type='team'
      and native.scope_id=team.id and native.club_id=c.club_id);

update public.permission_roles r set revision=r.revision+1,updated_at=now()
from training_load.import_undo_activation_seed s where s.layer='role' and s.id=r.id;
insert into public.permission_role_changes (role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202701061000_training_load_v135_import_undo_activation.sql',words
from training_load.import_undo_activation_seed where layer='role';
insert into public.permission_role_items (role_id,permission_word)
select id,unnest(words) from training_load.import_undo_activation_seed where layer='role';

update public.permission_club_role_versions v set revision=v.revision+1,
  based_on_revision=case when s.based_before=r.revision-1 then r.revision else s.based_before end,
  answered_revision=case when s.answered_before=r.revision-1 then r.revision else s.answered_before end
from training_load.import_undo_activation_seed s,public.permission_roles r
where s.layer='version' and s.id=v.id and r.id=v.system_role_id;
insert into public.permission_club_role_version_changes (version_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202701061000_training_load_v135_import_undo_activation.sql',words
from training_load.import_undo_activation_seed where layer='version';
insert into public.permission_club_role_version_items (version_id,permission_word)
select id,unnest(words) from training_load.import_undo_activation_seed where layer='version';

update public.permission_custom_roles c set revision=c.revision+1
from training_load.import_undo_activation_seed s where s.layer='custom' and s.id=c.id;
insert into public.permission_custom_role_changes (custom_role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202701061000_training_load_v135_import_undo_activation.sql',words
from training_load.import_undo_activation_seed where layer='custom';
insert into public.permission_custom_role_items (custom_role_id,permission_word)
select id,unnest(words) from training_load.import_undo_activation_seed where layer='custom';

do $seed_privacy$
declare recipient name;
begin
  for recipient in
    select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    union
    select r.rolname from pg_class c cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid=a.grantee
      where c.oid='training_load.import_undo_activation_seed'::regclass and r.oid<>c.relowner
  loop
    execute format('revoke all on training_load.import_undo_activation_seed from %I',recipient);
  end loop;
  if exists(select from pg_class c cross join lateral aclexplode(c.relacl) a
      where c.oid='training_load.import_undo_activation_seed'::regclass and a.grantee<>c.relowner)
  then raise exception 'Imports Undo activation seed is not private' using errcode='23514'; end if;
end
$seed_privacy$;

create table training_load.import_undo_activation_receipt (
  singleton boolean primary key default true check(singleton),
  previous_live_build text not null check(previous_live_build ~ '^[0-9a-f]{40}$'),
  evidence_sha256 text not null check(evidence_sha256 ~ '^[0-9a-f]{64}$'),
  operator_login name not null default session_user,
  activated_at timestamptz not null default clock_timestamp()
);
alter table training_load.import_undo_activation_receipt enable row level security;
create function training_load.reject_import_undo_activation_receipt_change()
returns trigger language plpgsql set search_path=pg_catalog as $receipt$
begin
  raise exception 'Undo activation receipt is immutable' using errcode='55000';
end
$receipt$;
create trigger import_undo_activation_receipt_immutable
  before update or delete on training_load.import_undo_activation_receipt
  for each row execute function training_load.reject_import_undo_activation_receipt_change();
create trigger import_undo_activation_receipt_no_truncate
  before truncate on training_load.import_undo_activation_receipt
  for each statement execute function training_load.reject_import_undo_activation_receipt_change();

do $receipt_acl$
declare recipient name;
begin
  revoke all on training_load.import_undo_activation_receipt from public;
  revoke all on function training_load.reject_import_undo_activation_receipt_change() from public;
  for recipient in
    select r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role')
    union
    select r.rolname from pg_class c cross join lateral aclexplode(c.relacl) a
    join pg_roles r on r.oid=a.grantee where c.oid='training_load.import_undo_activation_receipt'::regclass and a.grantee<>c.relowner
    union
    select r.rolname from pg_proc p cross join lateral aclexplode(p.proacl) a
    join pg_roles r on r.oid=a.grantee where p.oid='training_load.reject_import_undo_activation_receipt_change()'::regprocedure
      and a.grantee<>p.proowner
  loop
    execute format('revoke all on training_load.import_undo_activation_receipt from %I',recipient);
    execute format('revoke all on function training_load.reject_import_undo_activation_receipt_change() from %I',recipient);
  end loop;
end
$receipt_acl$;

insert into training_load.import_undo_activation_receipt(previous_live_build,evidence_sha256)
values ('330575fdba3036c913c6041c2f87c46d60be2125','81796a6a7368a422f394c20a1767f0ee5fceade26b73576f20e072fdfb0b2945');
