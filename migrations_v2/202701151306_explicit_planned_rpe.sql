-- A coach's request on one scheduled session is distinct from inherited
-- defaults. Existing plans have no evidence of this intent. Never backfill.
alter table plans.plan_sessions
  add column rpe_explicit boolean not null default false,
  add constraint explicit_rpe_requires_tracking
    check (not rpe_explicit or (training_load_enabled and rpe_enabled));

-- Also covers calendar alignment, bulk edits and clients predating this flag.
-- Switching tracking back on must not resurrect a cancelled invitation.
create function plans.clear_disabled_rpe_request() returns trigger language plpgsql as $$
begin
  if not new.rpe_enabled or not new.training_load_enabled then
    new.rpe_explicit := false;
  end if;
  return new;
end
$$;
create trigger clear_disabled_rpe_request before update of rpe_enabled, training_load_enabled
  on plans.plan_sessions for each row when (new.rpe_explicit)
  execute function plans.clear_disabled_rpe_request();

-- Keep the four-argument automatic policy intact, including its start date.
-- An individual request never supplies a missing workspace or athlete.
create function training_load.planned_rpe_actionable(
  p_plan_id uuid, p_date date, p_tracking boolean, p_enabled boolean, p_explicit boolean
) returns boolean language sql stable as $$
  select case when p_explicit is true then
    coalesce(p_tracking and p_enabled, false) and p_date is not null and exists (
      select 1 from training_load.plan_workspace_ownership o
      join plans.plans p on p.id = o.plan_id
      where o.plan_id = p_plan_id and o.owner_scope <> 'unresolved'
        and p.plan_type = 'weekly' and p.athlete_id is not null
    )
    else training_load.planned_rpe_actionable(p_plan_id, p_date, p_tracking, p_enabled) end
$$;
