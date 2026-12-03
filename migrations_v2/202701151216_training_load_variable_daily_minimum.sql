-- Allow measured variables to combine same-day values by minimum.
-- The dashboard daily reducer already implements numeric min.
alter table training_load.metric_definition_versions
  drop constraint metric_definition_versions_daily_aggregation_method_check,
  add constraint metric_definition_versions_daily_aggregation_method_check
    check (
      daily_aggregation_method in ('sum', 'avg', 'max', 'min', 'last', 'none', 'ratio')
      and (daily_aggregation_method <> 'min' or value_type = 'numeric')
    );
