-- Native roster users may explicitly save Did not participate without a reason.
-- Preserve the reason foreign key, active-reason trigger, and other-kind restrictions.
do $migration$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'training.activity_athlete_decisions'::regclass
      and contype = 'c' and conname = 'activity_athlete_decisions_check'
      and pg_get_expr(conbin, conrelid) = '(((decision_kind)::text = ''did_not_participate''::text) = (reason_key IS NOT NULL))'
  ) then
    raise exception 'Unexpected attendance reason constraint';
  end if;
end
$migration$;

alter table training.activity_athlete_decisions
  drop constraint activity_athlete_decisions_check,
  add constraint activity_athlete_decisions_reason_kind_check
    check (reason_key is null or decision_kind = 'did_not_participate');
