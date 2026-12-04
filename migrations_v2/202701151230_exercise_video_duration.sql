alter table media.storage_policy
  add column max_video_seconds integer not null default 30
  check (max_video_seconds between 1 and 180);
