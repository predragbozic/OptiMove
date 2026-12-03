alter table plans.builder_pending_batch_exercises
  add column session_ids uuid[] not null default '{}',
  drop constraint builder_pending_batch_exercises_item_ids_check,
  add constraint builder_pending_batch_changes_not_empty
    check (cardinality(item_ids) + cardinality(session_ids) > 0);

create table plans.builder_weekly_session_requests (
  plan_id uuid not null references plans.plans(id) on delete cascade,
  actor_user_id uuid not null references public.users(id) on delete cascade,
  request_id uuid not null,
  payload_hash text not null,
  primary key (plan_id, actor_user_id, request_id)
);
create table plans.builder_weekly_additive_batches (
  batch_id uuid primary key,
  created_at timestamptz not null default now()
);

create table plans.builder_weekly_group_sessions (
  plan_id uuid not null references plans.plans(id) on delete cascade,
  session_id uuid primary key references plans.plan_sessions(id) on delete cascade,
  group_session_id uuid not null,
  unique (plan_id, group_session_id)
);

create table plans.builder_weekly_group_nodes (
  session_id uuid not null references plans.builder_weekly_group_sessions(session_id) on delete cascade,
  node_id uuid primary key references plans.plan_nodes(id) on delete cascade,
  group_node_id uuid not null,
  unique (session_id, group_node_id)
);

create table plans.builder_weekly_group_items (
  session_id uuid not null references plans.builder_weekly_group_sessions(session_id) on delete cascade,
  item_id uuid primary key references plans.plan_items(id) on delete cascade,
  group_item_id uuid not null,
  unique (session_id, group_item_id)
);

create table plans.builder_weekly_calendar_receipts (
  source_plan_id uuid primary key references plans.plans(id) on delete cascade,
  actor_user_id uuid not null references public.users(id) on delete cascade,
  plan_ids uuid[] not null,
  group_session_ids uuid[] not null
);
