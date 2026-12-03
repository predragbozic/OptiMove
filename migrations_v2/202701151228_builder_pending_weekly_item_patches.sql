create table plans.builder_pending_weekly_item_patches (
  item_id uuid primary key references plans.plan_items(id) on delete cascade,
  fields jsonb not null check (jsonb_typeof(fields) = 'object' and fields <> '{}'::jsonb)
);
