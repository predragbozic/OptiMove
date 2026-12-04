create table media.club_storage_allocations (
  storage_account_id uuid not null references media.storage_accounts(id),
  user_id uuid not null references public.users(id),
  limit_bytes bigint not null check (limit_bytes >= 0),
  primary key (storage_account_id, user_id)
);

alter table media.club_storage_allocations enable row level security;
revoke all on media.club_storage_allocations from public;

create index media_assets_account_uploader_idx
  on media.assets (storage_account_id, uploaded_by_user_id)
  where status in ('ready', 'deleting');
