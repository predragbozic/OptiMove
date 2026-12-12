alter table training_load.athlete_report_system_template
  add column draft_hidden_metric_ids uuid[] not null default '{}',
  add column published_hidden_metric_ids uuid[] not null default '{}';
