const attempts = "training_load.source_provider_attempts";
const teams = "training_load.source_provider_attempt_teams";
const admission = "training_load.source_provider_admission";

// Only the disposable rehearsal opens the existing table constraints for
// protocol testing. Deployed migration guards and actual routes stay closed.
export async function openClaimStoreFixture(client) {
  await client.query(`
    do $fixture$
    begin
      if current_database() !~ '^optimove_tests_[a-z0-9_]+$'
        or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0) from ${admission}) is distinct from true
        or exists (select from ${attempts}) or exists (select from ${teams}) then
        raise exception 'a fresh closed disposable Sources store is required';
      end if;
    end $fixture$;
    alter table ${admission} disable trigger source_provider_admission_keep_closed;
    alter table ${attempts} disable trigger source_provider_attempts_keep_closed;
    alter table ${teams} disable trigger source_provider_attempt_teams_keep_closed;
    alter table ${admission} drop constraint source_provider_admission_closed;
    update ${admission} set enabled=true, epoch=1 where singleton;
  `);
}
