-- Disposable proof only. The actual request identity comes from the authenticated application.
create table training_load.imports_club_exception (
  holding_id uuid primary key references public.user_club_roles(id),
  revision integer not null check (revision > 0),
  approve_denied boolean not null,
  undo_denied boolean not null
);
create table training_load.imports_club_exception_audit (
  holding_id uuid not null references public.user_club_roles(id),
  revision integer not null,
  platform_actor_id uuid not null references public.users(id),
  operation text not null check (operation in ('approve','undo')),
  denied boolean not null,
  reason text not null check (btrim(reason) <> ''),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (holding_id, revision)
);
alter table training_load.imports_club_exception enable row level security;
alter table training_load.imports_club_exception_audit enable row level security;
revoke all on training_load.imports_club_exception, training_load.imports_club_exception_audit from public;

create function training_load.imports_club_exception_allowed(
  p_user uuid, p_club uuid, p_team uuid, p_operation text
) returns boolean language plpgsql set search_path=pg_catalog as $policy$
begin
  if public.permission_club_lock_held(p_club,'shared') is distinct from true then
    raise exception 'Imports club ceiling must be locked' using errcode='55000';
  end if;
  if (p_operation in ('approve','undo')) is distinct from true then return false; end if;
  return not public.permission_club_module_closed(p_club,'imports')
    and exists (
      select from public.user_club_roles h
      join public.users u on u.id=h.user_id and u.is_active
      join public.clubs c on c.id=h.club_id and coalesce(c.is_active,true)
      join public.teams t on t.club_id=c.id and t.id=p_team and coalesce(t.is_active,true)
      left join training_load.imports_club_exception policy on policy.holding_id=h.id
      where h.user_id=p_user and h.club_id=p_club and h.role='club_admin' and h.is_active
        and not coalesce(case p_operation when 'approve' then policy.approve_denied else policy.undo_denied end,false)
    );
end
$policy$;
revoke all on function training_load.imports_club_exception_allowed(uuid,uuid,uuid,text) from public;

create function training_load.imports_club_exception_change(
  p_platform uuid, p_club uuid, p_user uuid, p_holding uuid, p_expected integer,
  p_operation text, p_denied boolean, p_reason text
) returns integer language plpgsql set search_path=pg_catalog as $change$
declare current_policy training_load.imports_club_exception%rowtype;
begin
  if (p_operation in ('approve','undo')) is distinct from true
     or p_denied is null or nullif(btrim(p_reason),'') is null then
    raise exception 'Invalid Imports policy change' using errcode='22023';
  end if;
  perform public.lock_club_ceiling(array[p_club],'exclusive');
  if public.lock_permission_actor(p_platform,'club',p_club) is distinct from 'platform_admin' then
    raise exception 'Imports holding unavailable' using errcode='42501';
  end if;
  perform 1 from public.user_club_roles h
    join public.users u on u.id=h.user_id and u.is_active
    join public.clubs c on c.id=h.club_id and coalesce(c.is_active,true)
    where h.id=p_holding and h.user_id=p_user and h.club_id=p_club and h.role='club_admin' and h.is_active
    for share of h,u,c;
  if not found then raise exception 'Imports holding unavailable' using errcode='42501'; end if;

  select * into current_policy from training_load.imports_club_exception where holding_id=p_holding;
  if coalesce(current_policy.revision,0) is distinct from p_expected then
    raise exception 'Imports policy revision changed' using errcode='40001';
  end if;
  if coalesce(case p_operation when 'approve' then current_policy.approve_denied else current_policy.undo_denied end,false)=p_denied then
    return p_expected;
  end if;
  insert into training_load.imports_club_exception values (
    p_holding,p_expected+1,
    case when p_operation='approve' then p_denied else coalesce(current_policy.approve_denied,false) end,
    case when p_operation='undo' then p_denied else coalesce(current_policy.undo_denied,false) end
  ) on conflict (holding_id) do update set
    revision=excluded.revision,approve_denied=excluded.approve_denied,undo_denied=excluded.undo_denied;
  insert into training_load.imports_club_exception_audit(holding_id,revision,platform_actor_id,operation,denied,reason)
    values(p_holding,p_expected+1,p_platform,p_operation,p_denied,btrim(p_reason));
  return p_expected+1;
end
$change$;
revoke all on function training_load.imports_club_exception_change(uuid,uuid,uuid,uuid,integer,text,boolean,text) from public;

create function training_load.imports_club_exception_keep_audit()
returns trigger language plpgsql set search_path=pg_catalog as $audit$
begin
  raise exception 'Imports policy audit is append only' using errcode='55000';
end
$audit$;
revoke all on function training_load.imports_club_exception_keep_audit() from public;
create trigger imports_club_exception_keep_audit
  before update or delete on training_load.imports_club_exception_audit
  for each row execute function training_load.imports_club_exception_keep_audit();
create trigger imports_club_exception_keep_audit_truncate
  before truncate on training_load.imports_club_exception_audit
  for each statement execute function training_load.imports_club_exception_keep_audit();
