create table plans.builder_custom_exercise_requests (
  plan_id uuid not null references plans.plans(id) on delete cascade,
  actor_user_id uuid not null references public.users(id) on delete cascade,
  request_id uuid not null,
  payload_hash text not null,
  primary key (plan_id, actor_user_id, request_id)
);
