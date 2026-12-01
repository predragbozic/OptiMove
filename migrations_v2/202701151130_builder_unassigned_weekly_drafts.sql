alter table plans.plans drop constraint plans_type_shape_check;

alter table plans.plans add constraint plans_type_shape_check check (
  (
    plan_type = 'weekly' and is_template = false and week_start is not null
    and start_date is null and duration_days is null
    and (
      athlete_id is not null
      or (
        status is not distinct from 'draft'
        and source_type is not distinct from 'builder'
        and visibility is not distinct from 'private'
      )
    )
  )
  or (
    plan_type = 'program' and week_start is null
    and ((is_template = true and athlete_id is null) or (is_template = false and athlete_id is not null))
  )
);
