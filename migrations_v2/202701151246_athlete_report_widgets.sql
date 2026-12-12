-- Existing templates retain their original layout until an administrator saves a widget draft.
alter table training_load.athlete_report_system_template
  add column draft_widgets jsonb check (jsonb_typeof(draft_widgets) = 'array'),
  add column published_widgets jsonb check (jsonb_typeof(published_widgets) = 'array');
