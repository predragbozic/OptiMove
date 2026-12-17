-- Raise the shared account limit only where the previous value is still in use.
-- Preserve custom limits and invalidate any open administrator policy forms.
alter table media.storage_policy alter column max_parallel_uploads set default 5;
update media.storage_policy
set max_parallel_uploads = 5, revision = revision + 1, updated_at = now()
where id = true and max_parallel_uploads = 2;
