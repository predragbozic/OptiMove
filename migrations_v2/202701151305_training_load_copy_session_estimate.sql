-- Copy a measured earlier session as an estimate. Only extend the v87 method
-- list, provenance shape and allow-list for averages. No rows are rewritten.
do $$
begin
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc
       where oid = 'training_load.estimate_basis_ok(text,jsonb)'::regprocedure) is distinct from 'aa000fd84278770aa9e2f8276bdbd9bb'
     or (select md5(replace(prosrc, chr(13), '')) from pg_proc
       where oid = 'training_load.validate_metric_value_estimate()'::regprocedure) is distinct from '0bad4b78c2b976bfecc73380f2f5cdbd'
     or (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'training_load.metric_value_estimates'::regclass
       and conname = 'metric_value_estimates_method_check')
       is distinct from 'CHECK (((method)::text = ANY ((ARRAY[''proportional''::character varying, ''copy_athlete''::character varying, ''team_average''::character varying, ''scale_recording''::character varying, ''position_average''::character varying])::text[])))' then
    raise exception 'Copy session requires the v87 estimate guards' using errcode = '23514';
  end if;
end $$;

alter table training_load.metric_value_estimates drop constraint metric_value_estimates_method_check;
alter table training_load.metric_value_estimates add constraint metric_value_estimates_method_check
  check (method in ('proportional', 'copy_athlete', 'team_average', 'scale_recording', 'position_average', 'copy_session'));

create or replace function training_load.estimate_basis_ok(p_method text, p_basis jsonb) returns boolean as $$
  select case p_method
    when 'proportional' then
      jsonb_typeof(p_basis) = 'object'
      and (select array_agg(k order by k) from jsonb_object_keys(p_basis) k) = array['minutes', 'ratePerMinute', 'sessions']
      and jsonb_typeof(p_basis -> 'minutes') = 'number' and (p_basis ->> 'minutes')::numeric > 0 and (p_basis ->> 'minutes')::numeric <= 1440
      and jsonb_typeof(p_basis -> 'ratePerMinute') = 'number' and (p_basis ->> 'ratePerMinute')::numeric >= 0
      and jsonb_typeof(p_basis -> 'sessions') = 'number' and (p_basis ->> 'sessions') ~ '^[0-9]{1,3}$' and (p_basis ->> 'sessions')::int between 3 and 5
    when 'copy_athlete' then
      jsonb_typeof(p_basis) = 'object'
      and (select array_agg(k order by k) from jsonb_object_keys(p_basis) k) = array['sourceAthleteId']
      and jsonb_typeof(p_basis -> 'sourceAthleteId') = 'string'
      and (p_basis ->> 'sourceAthleteId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    when 'copy_session' then
      jsonb_typeof(p_basis) = 'object'
      and (select array_agg(k order by k) from jsonb_object_keys(p_basis) k) = array['sourceAthleteId', 'sourceDate', 'sourceEventId']
      and (p_basis ->> 'sourceAthleteId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and (p_basis ->> 'sourceEventId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and jsonb_typeof(p_basis -> 'sourceAthleteId') = 'string'
      and jsonb_typeof(p_basis -> 'sourceEventId') = 'string'
      and jsonb_typeof(p_basis -> 'sourceDate') = 'string'
      and (p_basis ->> 'sourceDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    when 'team_average' then
      jsonb_typeof(p_basis) = 'object'
      and (select array_agg(k order by k) from jsonb_object_keys(p_basis) k) = array['athletes']
      and jsonb_typeof(p_basis -> 'athletes') = 'number' and (p_basis ->> 'athletes') ~ '^[0-9]{1,4}$' and (p_basis ->> 'athletes')::int >= 3
    when 'scale_recording' then
      jsonb_typeof(p_basis) = 'object'
      and (select array_agg(k order by k) from jsonb_object_keys(p_basis) k) = array['measured', 'recordedMinutes', 'targetMinutes']
      and jsonb_typeof(p_basis -> 'measured') = 'number' and (p_basis ->> 'measured')::numeric >= 0
      and jsonb_typeof(p_basis -> 'recordedMinutes') = 'number' and jsonb_typeof(p_basis -> 'targetMinutes') = 'number'
      and (p_basis ->> 'recordedMinutes')::numeric > 0
      and (p_basis ->> 'recordedMinutes')::numeric < (p_basis ->> 'targetMinutes')::numeric
      and (p_basis ->> 'targetMinutes')::numeric <= 600
    when 'position_average' then
      jsonb_typeof(p_basis) = 'object'
      and (select array_agg(k order by k) from jsonb_object_keys(p_basis) k) = array['athletes', 'positionId']
      and jsonb_typeof(p_basis -> 'athletes') = 'number' and (p_basis ->> 'athletes') ~ '^[0-9]{1,4}$' and (p_basis ->> 'athletes')::int >= 3
      and jsonb_typeof(p_basis -> 'positionId') = 'string'
      and (p_basis ->> 'positionId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    else false
  end;
$$ language sql immutable;

create or replace function training_load.validate_metric_value_estimate() returns trigger as $$
declare
  v_val record;
begin
  select v.occasion_id, o.entry_method, o.recorded_by_user_id, dv.daily_aggregation_method
    into v_val
    from training_load.metric_values v
    join training_load.metric_measurement_occasions o on o.id = v.occasion_id
    join training_load.metric_definition_versions dv on dv.id = v.metric_definition_version_id
   where v.id = new.metric_value_id;
  if not found or v_val.entry_method is distinct from 'estimate' or v_val.occasion_id is distinct from new.occasion_id then
    raise exception 'estimate: the provenance row belongs to an estimated value of its occasion' using errcode = '23514';
  end if;
  if new.estimated_by_user_id is distinct from v_val.recorded_by_user_id
     or new.estimated_by_user_id is distinct from training_load.estimate_context_actor() then
    raise exception 'estimate: the author must be the acting user' using errcode = '42501';
  end if;
  if not (v_val.daily_aggregation_method = 'sum'
          or (v_val.daily_aggregation_method = 'avg' and new.method in ('copy_athlete', 'team_average', 'position_average', 'copy_session'))) then
    raise exception 'estimate: this method is not allowed for this variable' using errcode = '23514';
  end if;
  -- v64: one request key names one request. The (author, key) lock serialises two saves of one key (two teams' sessions
  -- at once, where the team lock does not serialise them); the check below then reads in a new snapshot.
  perform pg_advisory_xact_lock(hashtextextended('estimate-request:' || new.estimated_by_user_id::text || ':' || new.request_key::text, 64));
  if exists (select 1 from training_load.metric_value_estimates e
              where e.estimated_by_user_id = new.estimated_by_user_id and e.request_key = new.request_key
                and e.request_hash is distinct from new.request_hash) then
    raise exception 'estimate: a request key names one request' using errcode = '23514';
  end if;
  return new;
end;
$$ language plpgsql;
