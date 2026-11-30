-- Disposable rehearsal only. The production operator script is separate.
set local search_path = pg_catalog;
set local lock_timeout = '2s';
do $gate$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$'
    or (inet_server_addr() << inet '127.0.0.0/8' or inet_server_addr() = inet '::1') is distinct from true
  then raise exception 'A disposable loopback database is required'; end if;
end
$gate$;

lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in access exclusive mode nowait;

do $gate$
declare
  actor_id uuid := current_setting('optimove.test_sources_pilot_actor')::uuid;
begin
  if not exists (select from public.users u join public.user_global_roles r on r.user_id=u.id
      where u.id=actor_id and u.is_active and r.role='platform_admin' and r.is_active)
    or (select count(*) = 1 and bool_and(singleton and not enabled and epoch=0 and not test_only and pilot_actor is null)
        from training_load.source_provider_admission) is distinct from true
    or exists (select from training_load.source_provider_attempts)
    or exists (select from training_load.source_provider_attempt_teams)
  then raise exception 'An unused, prepared Sources store and an active pilot owner are required' using errcode='55000';
  end if;
end
$gate$;

-- The fixture physically disallows all durable operations except Test.
alter table training_load.source_provider_attempts add constraint source_provider_test_rehearsal_operation
  check (operation = 'test' and admission_epoch = 1);
alter table training_load.source_provider_admission add constraint source_provider_test_rehearsal_epoch
  check ((epoch = 0 and not enabled and not test_only and pilot_actor is null)
     or (epoch = 1 and enabled = test_only and pilot_actor is not null));

create function training_load.guard_source_test_pilot_transition() returns trigger
language plpgsql set search_path = pg_catalog as $transition$
begin
  if tg_op = 'UPDATE' and old.singleton and new.singleton then
    if old.epoch = 0 and new.epoch = 1 and new.enabled and new.test_only then
      return new;
    end if;
    if old.epoch = 1 and old.enabled and old.test_only and new.epoch = 1
      and not new.enabled and not new.test_only and new.pilot_actor = old.pilot_actor then
      if exists (
        select from training_load.source_provider_attempts
        where state in ('reserved', 'dispatching') or (state = 'unknown' and expires_at > clock_timestamp())
      ) then
        raise exception 'Sources Test attempts must settle before exit' using errcode = '55000';
      end if;
      return new;
    end if;
  end if;
  raise exception 'Sources Test pilot transition refused' using errcode = '55000';
end
$transition$;
revoke all on function training_load.guard_source_test_pilot_transition() from public;

alter table training_load.source_provider_admission drop constraint source_provider_admission_closed;
drop trigger source_provider_admission_keep_closed on training_load.source_provider_admission;
create trigger source_provider_test_pilot_transition
  before insert or update or delete on training_load.source_provider_admission
  for each row execute function training_load.guard_source_test_pilot_transition();
create trigger source_provider_test_pilot_no_truncate
  before truncate on training_load.source_provider_admission
  for each statement execute function training_load.guard_source_test_pilot_transition();
alter table training_load.source_provider_attempts disable trigger source_provider_attempts_keep_closed;
alter table training_load.source_provider_attempt_teams disable trigger source_provider_attempt_teams_keep_closed;
update training_load.source_provider_admission set enabled = true, epoch = 1, test_only = true,
  pilot_actor = current_setting('optimove.test_sources_pilot_actor')::uuid where singleton;
