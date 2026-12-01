create table plans.builder_cover_objects (
  object_key text primary key,
  delete_after timestamptz not null default now() + interval '24 hours'
);

insert into plans.builder_cover_objects (object_key)
select distinct builder_cover_key from plans.plans where builder_cover_key is not null;

alter table plans.plans add constraint plans_builder_cover_object_fk
  foreign key (builder_cover_key) references plans.builder_cover_objects (object_key);

create index plans_builder_cover_key_idx on plans.plans (builder_cover_key)
  where builder_cover_key is not null;

create index builder_cover_objects_cleanup_idx on plans.builder_cover_objects (delete_after, object_key);

create table plans.builder_cover_delete_queue (
  object_key text primary key,
  retry_after timestamptz not null default now()
);

create function plans.defer_builder_cover_cleanup() returns trigger
language plpgsql
as $$
begin
  if old.builder_cover_key is not null then
    if TG_OP = 'DELETE' or old.builder_cover_key is distinct from new.builder_cover_key then
      update plans.builder_cover_objects
      set delete_after = greatest(delete_after, now() + interval '24 hours')
      where object_key = old.builder_cover_key;
    end if;
  end if;
  return null;
end;
$$;

create trigger plans_defer_builder_cover_cleanup
after update of builder_cover_key or delete on plans.plans
for each row execute function plans.defer_builder_cover_cleanup();
