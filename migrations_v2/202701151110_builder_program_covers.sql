alter table plans.plans add column builder_cover_key text;

alter table plans.plans add constraint plans_builder_cover_key_format
  check (builder_cover_key is null or builder_cover_key ~ '^builder-covers/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$');
