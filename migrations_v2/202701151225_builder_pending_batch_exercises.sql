create table plans.builder_pending_batch_exercises (
  plan_id uuid primary key references plans.plans(id) on delete cascade,
  batch_id uuid not null unique,
  item_ids uuid[] not null check (cardinality(item_ids) > 0)
);
