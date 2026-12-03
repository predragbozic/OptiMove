create table plans.builder_weekly_working_additions (
  id bigint generated always as identity primary key,
  plan_id uuid not null references plans.plans(id) on delete cascade,
  node_id uuid unique references plans.plan_nodes(id) on delete cascade,
  item_id uuid unique references plans.plan_items(id) on delete cascade,
  check (num_nonnulls(node_id, item_id) = 1)
);

create index builder_weekly_working_additions_plan_idx
  on plans.builder_weekly_working_additions (plan_id, id);
