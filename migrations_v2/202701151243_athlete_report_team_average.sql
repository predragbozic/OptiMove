alter table training_load.athlete_report_assignments
  add column include_team_average boolean not null default false,
  add constraint athlete_report_exclusions_no_team_average check (not excluded or not include_team_average);
