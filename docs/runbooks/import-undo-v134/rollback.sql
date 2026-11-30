begin;
set local search_path=pg_catalog;
set local lock_timeout='5s';
do $lock$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Migrator busy' using errcode='55P03'; end if;
end
$lock$;
lock table training_load.import_deletion_log, training_load.import_undo_cutover_state,
  training_load.imports_club_exception, training_load.imports_club_exception_audit, training_load.imports_club_policy_requests,
  training_load.import_undo_scope_use, training_load.import_undo_scope_witness in access exclusive mode nowait;

do $guard$
begin
  if not exists (select from public.schema_migrations where migration_name='migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql' and checksum='7b4292fb8b2eb8e7ed0fa19e1a001e1e9d23ca56301e6bdf89bcd846cc8c8311')
    or exists (select from public.schema_migrations m where m.migration_name ~ '^migrations_v2/[0-9]{12}_'
      and m.migration_name<>'migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql'
      and (m.migration_name>'migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql' or m.applied_at>=(select applied_at from public.schema_migrations where migration_name='migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql')))
    or exists (
  select from (values
    ('public.permission_club_role_version_items_guard()','32a0db8fa72c81877e5eba6febe28ed0','708db9bcdb011aa90a82c54b0e1c2189'),
    ('public.permission_club_role_versions_complete()','ed5116fb88ee5c14622db5b9acc0b83b','f3cb08b031aa52a1e21fb4538e243be3'),
    ('public.permission_custom_role_items_guard()','83710ff8548f7c6b34223ee949dae46a','317a3a4f7470c4f18a06cb164fcbbf4f'),
    ('public.permission_custom_roles_complete()','8fc62b0b814d417f9e504b62333808b1','9e968bb77244641e83b09f8a56a5bf00'),
    ('public.permission_import_undo_protected_native_custom(uuid)','0edd2847cb37db09ba93df4cc9cb4f48','7ccae4195958da4679de583bd9a320b5'),
    ('public.permission_import_undo_protected_team_role(uuid)','706951ad434b2364f5a660d166c2cb81','803a43f0ae4d7eb28fa6fd8e89b9f19f'),
    ('training_load.import_undo_cutover_keep()','97a48f76a2b64f44866ebd080f95bece','44833ca626dda78c7977b2ff0b3b0d30'),
    ('training_load.import_undo_legacy_journal_fence(text)','03ead18f7d12e4cef223492af00d382d','64c42bc40ed81b870dd43dfe0533b18e'),
    ('training_load.import_undo_scope_audit_right(uuid,uuid,uuid)','96822cff29691d34d975b5eb5748b442','0230c4185b1415a34f8f8ee48bbfeda8'),
    ('training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)','eaae225c1d1a05e02131038f6082407e','5278f98f74752d373e8e8b57b7d4b475'),
    ('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)','c0adf69fde5d8d933e2737d8419617cf','a8a0a7381a2ad4e50cc6366f40d9efa2'),
    ('training_load.imports_club_policy_undo_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)','e3dae3792e812dc62e26916bd2c6cecf','b0cc056f30351d0f4e8eb802126594f1'),
    ('training_load.imports_club_policy_undo_projection(uuid,uuid,text)','667f08d0c6fc560dc4e99cbc40ee5b56','2121a37f0cb7a705a06010160107789d'),
    ('training_load.imports_club_policy_undo_proof(uuid,text,uuid,uuid,uuid,boolean)','a6c21c37cf975b51a2b99cf41764a42f','a6580883814c5a94e0b8963201467dfc'),
    ('training_load.imports_club_policy_undo_read(uuid,text,uuid,uuid,uuid,boolean)','aecd2a82db93a6e39bdac360570c0f4d','101a887341a38a9e66286fa5591f15e4'),
    ('training_load.imports_club_policy_undo_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)','c07c7fb62b48fe1c120504e3209b42c9','362fbe6491804cf9dfa7497bbc6d9a1b'),
    ('training_load.imports_club_policy_undo_stage()','88f7115b0905c6b9cbf075eca5e4588a','369a6d6d585937b1b6c1568cede7b208'),
    ('training_load.imports_club_policy_undo_status(uuid,text,uuid,uuid,text,uuid)','1371277ff43dab92d7a3fd8995eba713','8c7cbbf22f85cd939490239aaed78e1e'),
    ('training_load.imports_club_undo_allowed(uuid,uuid,uuid)','e4790f98b5e2d014e8f1c9d505da564f','e09612c391f450f593ce0e80afb6ecdb'),
    ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','ebf97a8d0fbb1c2eed28c87761820dea','d3044bafe1461456efe2c24cb2178891')
  ) expected(signature,body,ddl)
  left join pg_proc p on p.oid=to_regprocedure(expected.signature)
  where md5(p.prosrc) is distinct from expected.body
    or md5(pg_get_functiondef(p.oid)) is distinct from expected.ddl
    or p.proowner is distinct from current_user::regrole::oid
)
    or (exists (select from training_load.import_undo_cutover_state where singleton and phase='closed' and not retired_legacy)
  and exists (select from training_load.imports_club_policy_undo_stage() where not management_ready and not undo_active and contract_version=1)
  and exists (select from pg_constraint where conrelid='training_load.import_undo_cutover_state'::regclass and conname='import_undo_cutover_closed' and convalidated)
  and exists (select from pg_constraint where conrelid='training_load.imports_club_exception'::regclass and conname='imports_club_exception_undo_closed' and convalidated)
  and public.permission_word_honoured('import.approve')
  and not public.permission_word_honoured('import.undo')) is distinct from true
    or exists (select from training_load.imports_club_exception where undo_denied)
    or exists (select from training_load.imports_club_exception_audit where operation<>'approve')
    or exists (select from training_load.imports_club_policy_requests where operation<>'approve')
    or exists (select from training_load.import_undo_scope_use where first_scoped_write_at is not null)
    or exists (select from training_load.import_undo_scope_witness)
  then raise exception 'Undo v134 rollback refused after use, catalog drift or registry advance' using errcode='55000'; end if;
end
$guard$;

CREATE OR REPLACE FUNCTION training_load.undo_imported_session(p_actor uuid, p_team uuid, p_candidate uuid, p_request_key uuid, p_reason text, p_expected_event uuid DEFAULT NULL::uuid, p_later_roster_fingerprint text DEFAULT NULL::text, p_manual_values_fingerprint text DEFAULT NULL::text)
 RETURNS TABLE(replayed boolean, event_id uuid, deletion_log_id uuid, removed_counts jsonb, removed_total integer, new_candidate_id uuid, undone_candidate_ids uuid[], roster_work_removed jsonb, manual_values_removed jsonb)
 LANGUAGE plpgsql
AS $function$
declare
  v_basis text; -- v76: the right this undo is made on
  v_reason text := btrim(coalesce(p_reason, ''));
  v_hash text;
  v_req record;
  v_cand record;
  v_offer record;
  v_ids uuid[];
  v_event_id uuid;
  v_event record;
  v_scope jsonb;
  v_act uuid[];
  v_part uuid[];
  v_occ uuid[];
  v_seg uuid[];
  v_ident uuid[];
  v_batch uuid[];
  v_obs uuid[];
  v_work jsonb;
  v_removed jsonb := '{}'::jsonb;
  v_total integer;
  v_n integer;
  v_log uuid;
  v_req_id uuid := gen_random_uuid();
  v_new uuid;
  v_last_status text;
  v_constraint text;
  v_status text;
  v_pass integer := 0;
  v_act_before uuid[];
  v_confirm boolean := p_later_roster_fingerprint is not null;
  v_alias uuid[];
  v_later_total integer;
  v_roster_removed jsonb;
  v_roster_n integer;
  v_manual jsonb; -- v88
  v_manual_removed jsonb; -- v88
begin
  if p_actor is null or p_team is null or p_candidate is null or p_request_key is null then
    raise exception 'undo_imported_session: actor, team, candidate and request key are required' using errcode = '22023';
  end if;
  if length(v_reason) not between 1 and 500 or v_reason ~ '[[:cntrl:]]' then
    perform training_load.session_undo_refuse('invalid_reason');
  end if;
  if v_confirm and p_later_roster_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'undo_imported_session: the later roster work fingerprint is 64 lowercase hex characters' using errcode = '22023';
  end if;
  -- v88 begin
  if p_manual_values_fingerprint is not null and p_manual_values_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'undo_imported_session: the manual values fingerprint is 64 lowercase hex characters' using errcode = '22023';
  end if;
  -- v88 end
  -- v57's hash when nothing is confirmed (a v57 request replays unchanged); a confirmation is part of the request.
  v_hash := encode(sha256(convert_to(p_candidate::text || '|' || v_reason || '|' || coalesce(p_expected_event::text, '')
                                     || case when v_confirm then '|confirm|' || p_later_roster_fingerprint else '' end
                                     -- v88: a confirmation of manual values is part of the request too.
                                     || case when p_manual_values_fingerprint is not null then '|manual|' || p_manual_values_fingerprint else '' end, 'UTF8')), 'hex');

  -- 1. The right: -- v76 begin whoever may approve an import of this team (the owner's decision of 2026-11-17), derived by
  --    lock_gpexe_session_undo_right: the acting user, then the role rows, then the team's switch row, each FOR SHARE (the
  --    revocations' order, and the order of the approval's own lock_gpexe_import_approver). The switch being off is no
  --    refusal here: a wrong import stays deletable. -- v76 end
  v_basis := training_load.lock_gpexe_session_undo_right(p_actor, p_team);

  -- 1b. An unlocked look at the candidate BEFORE the team lock. The approval locks a candidate row and only then waits for
  --     the team lock, the undo the other way round; an undo aimed at a candidate that is not imported (an approval may hold
  --     it) is therefore refused here, before it can wait for that row while holding the team lock. An imported row can be
  --     locked by an approval that refuses it before waiting for the team lock, and by a check's finalization, which then
  --     only TRY-locks the team (never waits), so the later FOR UPDATE cannot close a cycle. An undone row passes on
  --     purpose: its replay is answered below.
  select c.status into v_status from training_load.gpexe_import_candidates c where c.id = p_candidate and c.owner_team_id = p_team;
  if not found then
    perform training_load.session_undo_refuse('candidate_not_found');
  end if;
  if v_status <> 'imported' then
    perform training_load.session_undo_refuse('candidate_not_imported');
  end if;

  -- 2. The team's import lock: the importer's own key, so an import and an undo of the same team wait for each other.
  perform pg_advisory_xact_lock(hashtextextended('gpexe-import-team:' || lower(p_team::text), 21));

  -- 3. A replay answers the saved outcome before any further lock.
  select * into v_req from training_load.gpexe_session_undo_requests q
   where q.requested_by_user_id = p_actor and q.request_key = p_request_key and q.owner_team_id = p_team;
  if found then
    if v_req.request_hash <> v_hash then
      perform training_load.session_undo_refuse('request_key_reused');
    end if;
    return query select true, v_req.event_id, v_req.deletion_log_id, v_req.removed_counts, v_req.removed_total, v_req.new_candidate_id, v_req.undone_candidate_ids,
                        (select l.roster_work_removed from training_load.import_deletion_log l where l.id = v_req.deletion_log_id),
                        (select l.manual_values_removed from training_load.import_deletion_log l where l.id = v_req.deletion_log_id);
    return;
  end if;

  if not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') then
    if training_load.source_provider_team_is_fenced(p_team) then
      raise exception 'source_provider:undo_team_fenced' using errcode='55P03';
    end if;
  end if;

  -- 4. The event the requested candidate's approval wrote, and every approved version of the session that wrote into it. A
  --    session changed in GPEXE and approved again (acceptChanges) goes into the SAME event (one event per session, v20), so
  --    removing the event undoes all of them: they are locked by id, and the undo marks every one of them.
  select a.metric_event_id into v_event_id from training_load.gpexe_import_approvals a where a.candidate_id = p_candidate;
  if not found then
    perform training_load.session_undo_refuse('approval_missing');
  end if;
  perform 1 from training_load.gpexe_import_candidates c
   where c.owner_team_id = p_team
     and c.id in (select a.candidate_id from training_load.gpexe_import_approvals a where a.metric_event_id = v_event_id)
   order by c.id for update;
  select * into v_cand from training_load.gpexe_import_candidates c where c.id = p_candidate and c.owner_team_id = p_team;
  if not found then
    perform training_load.session_undo_refuse('candidate_not_found');
  end if;
  if v_cand.status <> 'imported' then
    perform training_load.session_undo_refuse('candidate_not_imported');
  end if;
  if v_cand.import_undone_at is not null then
    perform training_load.session_undo_refuse('already_undone');
  end if;
  v_ids := coalesce(array(
    select c.id from training_load.gpexe_import_candidates c
      join training_load.gpexe_import_approvals a on a.candidate_id = c.id
     where a.metric_event_id = v_event_id and c.owner_team_id = p_team and c.status = 'imported' and c.import_undone_at is null
     order by c.id), '{}');

  -- 5. The event, locked, and the identity of what is about to be removed.
  if p_expected_event is not null and p_expected_event <> v_event_id then
    perform training_load.session_undo_refuse('event_mismatch');
  end if;
  select e.id, e.owner_team_id, e.source_external_id into v_event
    from training_load.metric_events e where e.id = v_event_id for update;
  if not found then
    perform training_load.session_undo_refuse('event_missing');
  end if;
  if v_event.owner_team_id is distinct from p_team then
    perform training_load.session_undo_refuse('event_team_mismatch');
  end if;
  if v_event.source_external_id is distinct from 'team_session:' || v_cand.gpexe_team_session_id then
    perform training_load.session_undo_refuse('event_session_mismatch');
  end if;
  if (select count(*) from training_load.metric_events e2
       join training_load.metric_source_connections c2 on c2.id = e2.source_connection_id
      where c2.source_system = 'gpexe' and e2.owner_team_id = p_team and e2.source_external_id = v_event.source_external_id) > 1 then
    perform training_load.session_undo_refuse('two_events_for_session');
  end if;

  -- 6. The scope, collected again after the activities are locked (a link added meanwhile is seen here or waits).
  v_scope := training_load.session_undo_scope(v_event_id);
  v_act := coalesce(array(select jsonb_array_elements_text(v_scope -> 'activityIds')::uuid), '{}');
  -- Lock the activities, look again, and repeat until the set no longer grows (a link added while a lock was waited for is
  -- seen by the next look; three rounds are far more than the importer's own creation under the team lock can need).
  loop
    exit when cardinality(v_act) = 0;
    perform 1 from training.activities a where a.id = any(v_act) order by a.id for update;
    v_act_before := v_act;
    v_scope := training_load.session_undo_scope(v_event_id);
    v_act := coalesce(array(select jsonb_array_elements_text(v_scope -> 'activityIds')::uuid), '{}');
    exit when v_act <@ v_act_before;
    v_pass := v_pass + 1;
    if v_pass >= 3 then
      raise exception 'undo_imported_session: the activities of the event keep changing' using errcode = '55P03';
    end if;
  end loop;
  -- v88 begin: manual values never block for good (the owner's answer Q3 of 2026-11-20): they are removed only with a
  -- confirmation of exactly the list computed below, under the team's import lock (every manual write takes it too). A
  -- manual entry of another path that left a write request refuses for good, checked here first.
  if (v_scope ->> 'manualWriteRequestCount')::int > 0 then
    perform training_load.session_undo_refuse('manual_write_request_exists');
  end if;
  -- v88 end
  if (v_scope ->> 'sharedActivityCount')::int > 0 then
    perform training_load.session_undo_refuse('shared_activity');
  end if;
  if (v_scope ->> 'otherEventLinkCount')::int > 0 then
    perform training_load.session_undo_refuse('other_event_link');
  end if;
  if (v_scope ->> 'entangledActivityCount')::int > 0 then
    perform training_load.session_undo_refuse('entangled_activity');
  end if;
  if (v_scope ->> 'calendarLinkCount')::int > 0 then
    perform training_load.session_undo_refuse('calendar_link_exists', v_scope ->> 'calendarLinkCount');
  end if;
  -- v88 begin: the manual values' confirmation, after every refusal that is final (as v60's below), so a person is never
  -- asked to confirm a list that is then refused anyway.
  v_manual := v_scope -> 'manualValues';
  if (v_scope ->> 'manualOccasionCount')::int > 0 then
    if p_manual_values_fingerprint is null then
      perform training_load.session_undo_refuse('manual_values_need_confirmation', v_manual::text);
    end if;
    if p_manual_values_fingerprint is distinct from v_manual ->> 'fingerprint' then
      perform training_load.session_undo_refuse('manual_values_changed', v_manual::text);
    end if;
  elsif p_manual_values_fingerprint is not null then
    -- A fingerprint confirms a list; with no manual value at all that list is gone.
    perform training_load.session_undo_refuse('manual_values_changed', '{"count":0,"list":[],"fingerprint":null}');
  end if;
  -- v88 end
  -- v60 (O1): the roster work never blocks what the import wrote; LATER work is removed only with a confirmation of
  -- exactly the list computed here, under the team's import lock (every roster command takes it too).
  v_work := v_scope -> 'rosterWork';
  v_later_total := (v_work -> 'laterWork' ->> 'decisions')::int + (v_work -> 'laterWork' ->> 'requests')::int
                 + (v_work -> 'laterWork' ->> 'completions')::int + (v_work -> 'laterWork' ->> 'completionLog')::int;
  if v_later_total > 0 then
    if not v_confirm then
      perform training_load.session_undo_refuse('roster_work_needs_confirmation', v_work::text);
    end if;
    if p_later_roster_fingerprint is distinct from v_work -> 'laterWork' ->> 'fingerprint' then
      perform training_load.session_undo_refuse('roster_work_changed', v_work::text);
    end if;
  elsif v_confirm then
    -- A fingerprint confirms a list; with no later work at all that list is gone.
    perform training_load.session_undo_refuse('roster_work_changed', v_work::text);
  end if;
  v_alias := coalesce(array(select jsonb_array_elements_text(v_scope -> 'aliasActivityIds')::uuid), '{}');
  v_part := coalesce(array(select jsonb_array_elements_text(v_scope -> 'participantIds')::uuid), '{}');
  v_occ := coalesce(array(select jsonb_array_elements_text(v_scope -> 'occasionIds')::uuid), '{}');
  v_seg := coalesce(array(select jsonb_array_elements_text(v_scope -> 'segmentIds')::uuid), '{}');
  v_ident := coalesce(array(select jsonb_array_elements_text(v_scope -> 'identityIds')::uuid), '{}');
  v_batch := coalesce(array(select jsonb_array_elements_text(v_scope -> 'batchIds')::uuid), '{}');
  v_obs := coalesce(array(select jsonb_array_elements_text(v_scope -> 'observationIds')::uuid), '{}');

  -- 7. The removal, in the CLI's order, under the marker.
  perform set_config('optimove.session_undo_tx', txid_current()::text, true);
  begin
    -- v60: the roster work of the alias set first (decisions -> completion log -> completions -> requests); each count must
    -- be the one the scope counted, or the work changed under the call.
    delete from training.activity_athlete_decisions where activity_id = any(v_alias);
    get diagnostics v_n = row_count;
    v_roster_n := v_n;
    if v_n <> (v_work ->> 'decisions')::int then
      perform training_load.session_undo_refuse('roster_work_changed', v_work::text);
    end if;
    v_removed := training_load.session_undo_add(v_removed, 'activity_athlete_decisions', v_n);
    delete from training.activity_completion_log where activity_id = any(v_alias);
    get diagnostics v_n = row_count;
    v_roster_n := v_roster_n + v_n;
    if v_n <> (v_work ->> 'completionLog')::int then
      perform training_load.session_undo_refuse('roster_work_changed', v_work::text);
    end if;
    v_removed := training_load.session_undo_add(v_removed, 'activity_completion_log', v_n);
    delete from training.activity_completions where activity_id = any(v_alias);
    get diagnostics v_n = row_count;
    v_roster_n := v_roster_n + v_n;
    if v_n <> (v_work ->> 'completions')::int then
      perform training_load.session_undo_refuse('roster_work_changed', v_work::text);
    end if;
    v_removed := training_load.session_undo_add(v_removed, 'activity_completions', v_n);
    delete from training.activity_roster_requests where activity_id = any(v_alias);
    get diagnostics v_n = row_count;
    v_roster_n := v_roster_n + v_n;
    if v_n <> (v_work ->> 'requests')::int then
      perform training_load.session_undo_refuse('roster_work_changed', v_work::text);
    end if;
    v_removed := training_load.session_undo_add(v_removed, 'activity_roster_requests', v_n);
    if cardinality(v_obs) > 0 then
      delete from training.activity_source_observations where id = any(v_obs);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activity_source_observations', v_n);
    end if;
    if cardinality(v_act) > 0 then
      delete from training.activity_component_metric_segment_links l using training.activity_components c
       where c.id = l.activity_component_id and c.activity_id = any(v_act);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activity_component_metric_segment_links', v_n);
      delete from training.activity_components where activity_id = any(v_act);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activity_components', v_n);
      -- Only this event's links: a foreign one left behind makes the activity delete fail and the whole call roll back.
      delete from training.activity_participant_metric_participant_links l using training_load.metric_event_participants p
       where p.id = l.metric_event_participant_id and p.event_id = v_event_id;
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activity_participant_metric_participant_links', v_n);
      delete from training.activity_participants where activity_id = any(v_act);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activity_participants', v_n);
      delete from training.activity_metric_event_links where metric_event_id = v_event_id;
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activity_metric_event_links', v_n);
      delete from training.activities where id = any(v_act);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'activities', v_n);
    end if;
    if cardinality(v_occ) > 0 then
      delete from training_load.metric_value_source_provenance p using training_load.metric_values v
       where v.id = p.metric_value_id and v.occasion_id = any(v_occ);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_value_source_provenance', v_n);
      -- v63: an estimate's provenance row goes before its value (it references it).
      delete from training_load.metric_value_estimates where occasion_id = any(v_occ);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'estimates_removed', v_n);
      -- v88 begin: a manual value's provenance row goes before its occasion (it references it).
      delete from training_load.metric_manual_values where occasion_id = any(v_occ);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_manual_values', v_n);
      -- v88 end
      delete from training_load.metric_values where occasion_id = any(v_occ);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_values', v_n);
      update training_load.metric_source_identities set current_occasion_id = null where current_occasion_id = any(v_occ);
      -- One statement for the whole chain: occasions point at each other and the checks run at the end of the statement.
      delete from training_load.metric_measurement_occasions where id = any(v_occ);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_measurement_occasions', v_n);
    end if;
    if cardinality(v_ident) > 0 then
      delete from training_load.metric_source_identities where id = any(v_ident);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_source_identities', v_n);
    end if;
    if cardinality(v_part) > 0 then
      delete from training_load.metric_event_participants where id = any(v_part);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_event_participants', v_n);
    end if;
    if cardinality(v_seg) > 0 then
      delete from training_load.metric_event_segments where id = any(v_seg);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_event_segments', v_n);
    end if;
    if (v_scope ->> 'hasBinding')::boolean then
      delete from training_load.metric_event_source_bindings b where b.event_id = v_event_id;
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_event_source_bindings', v_n);
    end if;
    delete from training_load.metric_events where id = v_event_id;
    get diagnostics v_n = row_count;
    v_removed := training_load.session_undo_add(v_removed, 'metric_events', v_n);
    if cardinality(v_batch) > 0 then
      delete from training_load.metric_import_batches b
       where b.id = any(v_batch)
         and not exists (select 1 from training_load.metric_measurement_occasions o where o.import_batch_id = b.id);
      get diagnostics v_n = row_count;
      v_removed := training_load.session_undo_add(v_removed, 'metric_import_batches', v_n);
    end if;
  exception when foreign_key_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform training_load.session_undo_refuse('referenced_elsewhere', v_constraint);
  end;
  select coalesce(sum(value::int), 0)::int into v_total from jsonb_each_text(v_removed);
  if v_roster_n > 0 then
    v_roster_removed := jsonb_build_object(
      'import_written', jsonb_build_object('decisions', (v_work -> 'importWritten' ->> 'decisions')::int,
                                           'requests', (v_work -> 'importWritten' ->> 'requests')::int,
                                           'completions', (v_work -> 'importWritten' ->> 'completions')::int,
                                           'completion_log', (v_work -> 'importWritten' ->> 'completionLog')::int),
      'later', jsonb_build_object('decisions', (v_work -> 'laterWork' ->> 'decisions')::int,
                                  'requests', (v_work -> 'laterWork' ->> 'requests')::int,
                                  'completions', (v_work -> 'laterWork' ->> 'completions')::int,
                                  'completion_log', (v_work -> 'laterWork' ->> 'completionLog')::int),
      'later_list', v_work -> 'laterWork' -> 'list',
      'later_fingerprint', v_work -> 'laterWork' -> 'fingerprint',
      'confirmed_by', case when v_later_total > 0 then to_jsonb(p_actor) else 'null'::jsonb end);
  end if;
  -- v88 begin: what was confirmed and removed.
  if (v_scope ->> 'manualOccasionCount')::int > 0 then
    v_manual_removed := jsonb_build_object('count', (v_manual ->> 'count')::int, 'list', v_manual -> 'list',
                                           'fingerprint', v_manual -> 'fingerprint', 'confirmed_by', to_jsonb(p_actor));
  end if;
  -- v88 end

  -- 8. The deletion log (v21): one row, in this transaction, after the event is gone.
  insert into training_load.import_deletion_log
    (deleted_by_user_id, authorized_via, reason, event_id, source_system, source_connection_id, source_external_id,
     owner_team_id, occurred_date, reference_set_external_id, removed_counts, removed_total, roster_work_removed,
     manual_values_removed /* v88 */)
  values (p_actor, v_basis /* v76: derived above */, v_reason, v_event_id, v_scope ->> 'sourceSystem', (v_scope ->> 'connectionId')::uuid,
          v_scope ->> 'externalId', (v_scope ->> 'ownerTeamId')::uuid, (v_scope ->> 'occurredDate')::date,
          v_scope ->> 'referenceSetExternalId', v_removed, v_total, v_roster_removed, v_manual_removed)
  returning id into v_log;

  -- 9. Every candidate of the event is marked undone (their request is checked at the end of this call). Then, for the NEWEST
  --    approved content among them, when its raw snapshot is still available, the check that last saw it succeeded and the
  --    team has no live candidate of the session with other content, a fresh pending candidate of that content is written.
  update training_load.gpexe_import_candidates
     set import_undone_at = clock_timestamp(), import_undone_request_id = v_req_id
   where id = any(v_ids);
  select c.* into v_offer
    from training_load.gpexe_import_candidates c
    join training_load.gpexe_import_approvals a on a.candidate_id = c.id
   where c.id = any(v_ids)
   order by a.approved_at desc, c.id desc limit 1;
  select k.status into v_last_status from training_load.gpexe_import_checks k
   where k.id = v_offer.last_seen_check_id and k.owner_team_id = p_team;
  if v_offer.raw_bundle is not null and v_offer.raw_purged_at is null and v_offer.raw_expires_at > now()
     and v_last_status = 'succeeded'
     -- Never offer content older than what the team already has: a live candidate of the same session with other content
     -- (newer data a search published) means the old snapshot would be approvable over it.
     and not exists (select 1 from training_load.gpexe_import_candidates o
                      where o.owner_team_id = p_team and o.gpexe_team_session_id = v_offer.gpexe_team_session_id
                        and o.import_undone_at is null and o.bundle_hash <> v_offer.bundle_hash
                        and o.status in ('pending', 'blocked', 'imported')) then
    v_new := gen_random_uuid();
    insert into training_load.gpexe_import_candidates
      (id, owner_team_id, gpexe_team_session_id, session_started_at, session_label, bundle_hash, raw_bundle, raw_expires_at,
       status, first_seen_check_id, last_seen_check_id, first_seen_at, last_seen_at, drill_parameter_effect)
    values (v_new, p_team, v_offer.gpexe_team_session_id, v_offer.session_started_at, v_offer.session_label, v_offer.bundle_hash,
            v_offer.raw_bundle, least(v_offer.raw_expires_at, now() + interval '30 days'), 'pending',
            v_offer.first_seen_check_id, v_offer.last_seen_check_id, v_offer.first_seen_at, now(), v_offer.drill_parameter_effect);
  end if;

  -- 10. The request record, then the deferred link is checked here, not at the COMMIT.
  insert into training_load.gpexe_session_undo_requests
    (id, requested_by_user_id, request_key, request_hash, owner_team_id, candidate_id, undone_candidate_ids, event_id,
     deletion_log_id, reason, removed_counts, removed_total, new_candidate_id)
  values (v_req_id, p_actor, p_request_key, v_hash, p_team, p_candidate, v_ids, v_event_id, v_log, v_reason, v_removed, v_total, v_new);
  set constraints training_load.gpexe_import_candidates_import_undone_request_fkey immediate;
  -- The marker covers this call only.
  perform set_config('optimove.session_undo_tx', '', true);
  return query select false, v_event_id, v_log, v_removed, v_total, v_new, v_ids, v_roster_removed, v_manual_removed;
end;
$function$;

CREATE OR REPLACE FUNCTION training_load.import_undo_scope_begin(p_actor uuid, p_team uuid, p_candidate uuid, p_club uuid, p_scope text, p_scope_id uuid, p_session_hash text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_candidate is null then raise exception 'Scoped Undo unavailable' using errcode='42501'; end if;
  perform training_load.import_undo_scope_authority(p_actor,p_team,p_club,p_scope,p_scope_id,p_session_hash);
  insert into training_load.import_undo_scope_witness
    (transaction_id,actor_user_id,team_id,candidate_id,club_id,scope_type,scope_id,session_hash)
  values (pg_current_xact_id(),p_actor,p_team,p_candidate,p_club,p_scope,p_scope_id,p_session_hash);
end
$function$;

CREATE OR REPLACE FUNCTION training_load.import_undo_scope_audit_right(p_actor uuid, p_team uuid, p_event uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare proof training_load.import_undo_scope_witness%rowtype; basis text;
begin
  select * into proof from training_load.import_undo_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
  if not found then return training_load.lock_gpexe_session_undo_right(p_actor,p_team); end if;
  if proof.event_id is null or proof.event_id is distinct from p_event
    or exists(select from training_load.metric_events where id=p_event) then
    raise exception 'Scoped Undo audit target differs' using errcode='42501';
  end if;
  basis:=training_load.import_undo_scope_right(p_actor,p_team,proof.candidate_id);
  update training_load.import_undo_scope_use set first_scoped_write_at=clock_timestamp()
    where singleton and first_scoped_write_at is null;
  if not exists(select from training_load.import_undo_scope_use where singleton and first_scoped_write_at is not null) then
    raise exception 'Scoped Undo evidence missing' using errcode='55000';
  end if;
  return basis;
end
$function$;

CREATE OR REPLACE FUNCTION training_load.import_undo_scope_authority(p_actor uuid, p_team uuid, p_club uuid, p_scope text, p_scope_id uuid, p_session_hash text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  basis text;
  mode text;
begin
  if not exists (select from training_load.import_undo_scope_phase() where contract_version=1 and active)
    or public.permission_word_honoured('import.undo') is distinct from true
    or p_actor is null or p_team is null or p_club is null
    or (p_session_hash ~ '^[A-Za-z0-9_-]{43}$') is distinct from true
    or ((p_scope='club' and p_scope_id=p_club) or (p_scope='team' and p_scope_id=p_team)) is distinct from true then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;
  perform public.lock_club_ceiling(array[p_club],'shared');
  if public.lock_permission_actor(p_actor,p_scope,p_scope_id) = 'platform_admin'
    or not exists (select from public.users u where u.id=p_actor and u.is_active for share)
    or not exists (select from public.auth_sessions s where s.user_id=p_actor and s.token_hash=p_session_hash
      and s.expires_at>clock_timestamp() for share)
    or not exists (select from public.user_workspace_preferences w where w.user_id=p_actor
      and w.workspace_type=p_scope and w.scope_id=p_scope_id for share)
    or public.permission_club_module_closed(p_club,'imports')
    or (p_scope='team' and public.user_has_permission(p_actor,'import.undo',p_scope,p_scope_id) is distinct from true) then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;

  if p_scope='club' then
    perform 1 from public.user_club_roles r where r.user_id=p_actor and r.club_id=p_club
      and r.role='club_admin' and r.is_active for share;
    if found then basis:='club_admin'; end if;
  else
    perform 1 from public.user_team_roles r where r.user_id=p_actor and r.team_id=p_team
      and r.role='team_coach' and r.is_active for share;
    if found then
      perform 1 from training_load.gpexe_import_approvers a where a.user_id=p_actor
        and a.owner_team_id=p_team and a.revoked_at is null for share;
      basis:=case when found then 'team_grant' else 'team_coach' end;
    end if;
  end if;

  select s.mode into mode from training_load.gpexe_team_import_switch s where s.owner_team_id=p_team for share;
  if basis is null or (basis in ('club_admin','team_coach') and mode is distinct from 'team')
    or not exists (select from public.teams t where t.id=p_team and t.club_id=p_club and coalesce(t.is_active,true) for share)
    or not exists (select from public.clubs c where c.id=p_club and coalesce(c.is_active,true) for share)
    or not exists (select from public.auth_sessions s where s.user_id=p_actor and s.token_hash=p_session_hash
      and s.expires_at>clock_timestamp()) then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;
  return basis;
end
$function$;

CREATE OR REPLACE FUNCTION public.permission_club_role_version_items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v public.permission_club_role_versions;
  r public.permission_roles;
  w public.permissions;
  actor uuid;
  rec record := case when tg_op = 'DELETE' then old else new end;
begin
  select * into v from public.permission_club_role_versions where id = rec.version_id;
  if not found or v.xmin::text::bigint <> public.permission_current_xmin() or v.ended_at is not null then
    raise exception 'permission club version item: the acting user may not write this version' using errcode = '42501';
  end if;
  if not public.permission_club_lock_held(v.club_id, 'exclusive') then
    raise exception 'permissions: the club lock must be taken before the first row lock' using errcode = '55000';
  end if;
  if public.permission_actor_absent() then
    if not exists (select 1 from public.permission_club_role_version_changes c
                    where c.version_id = v.id and c.revision_after = v.revision and c.kind = 'migration'
                      and c.xmin::text::bigint = public.permission_current_xmin()) then
      raise exception 'permission club version item: the acting user may not write this version' using errcode = '42501';
    end if;
    actor := null;
  else
    actor := public.permission_context_actor();
    if not public.permission_version_actor_may(actor, v.club_id, v.system_role_id) then
      raise exception 'permission club version item: the acting user may not write this version' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' and actor is not null and rec.permission_word='import.approve'
     and public.permission_word_honoured('import.approve') and not public.permission_is_platform_admin(actor) then
    raise exception 'permission club version item: Approve is protected' using errcode='42501';
  end if;
  if tg_op = 'INSERT' then
    select * into r from public.permission_roles where id = v.system_role_id;
    select * into w from public.permissions where word = new.permission_word;
    if w.platform_only then
      raise exception 'permission club version item: a platform-only permission belongs to no role' using errcode = '23514';
    end if;
    if w.system_role_only and r.basic_key is distinct from 'club_admin' then
      raise exception 'permission club version item: this permission exists only in the Club admin role' using errcode = '23514';
    end if;
    if not public.permission_word_honoured(new.permission_word) then
      raise exception 'permission club version item: no route checks this permission yet' using errcode = '23514';
    end if;
    if (r.assignable_club and not exists (select 1 from public.permission_scope_types s where s.permission_word = new.permission_word and s.scope_type = 'club'))
       or (r.assignable_team and not exists (select 1 from public.permission_scope_types s where s.permission_word = new.permission_word and s.scope_type = 'team')) then
      raise exception 'permission club version item: the permission does not cover the role''s scope types' using errcode = '23514';
    end if;
    if actor is not null and not public.permission_is_platform_admin(actor)
       and (case when new.permission_word='import.approve' then not (public.permission_import_approve_protected_team_role(v.system_role_id) and v.revision=1
           and exists(select from public.permission_role_items base where base.role_id=v.system_role_id and base.permission_word='import.approve'))
            else not public.permission_actor_holds_in_club(actor, new.permission_word, v.club_id) end) then
      raise exception 'permission club version item: the acting user does not hold this permission' using errcode = '42501';
    end if;
  end if;
  return rec;
end;
$function$;

CREATE OR REPLACE FUNCTION public.permission_club_role_versions_complete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v public.permission_club_role_versions;
  actor uuid;
begin
  select * into v from public.permission_club_role_versions where id = new.id;
  if not exists (select 1 from public.permission_club_role_version_changes c
                  where c.version_id = v.id and c.revision_after = v.revision
                    and c.xmin::text::bigint = public.permission_current_xmin()) then
    raise exception 'permission club version: the change has no change record' using errcode = '23514';
  end if;
  if v.ended_at is null and (select basic_key from public.permission_roles where id = v.system_role_id) = 'club_admin'
     and (not exists (select 1 from public.permission_club_role_version_items i where i.version_id = v.id and i.permission_word = 'staff.assign')
          or not exists (select 1 from public.permission_club_role_version_items i where i.version_id = v.id and i.permission_word = 'roles.manage')) then
    raise exception 'permission club version: the Club admin role must hold this permission' using errcode = '23514';
  end if;
  if not public.permission_actor_absent() then
    actor := public.permission_context_actor();
    if not public.permission_is_platform_admin(actor) then
      if public.permission_import_approve_protected_team_role(v.system_role_id)
        and (tg_op='INSERT' or v.ended_at is not null)
        and exists(select from public.permission_club_role_version_items where version_id=v.id and permission_word='import.approve')
          is distinct from exists(select from public.permission_role_items where role_id=v.system_role_id and permission_word='import.approve') then
        raise exception 'permission club version: Approve is protected' using errcode='42501';
      end if;
      if exists(select from public.permission_club_role_version_items i
          where i.version_id=v.id and not public.permission_actor_holds_in_club(actor,i.permission_word,v.club_id)
            and not (i.permission_word='import.approve' and public.permission_import_approve_protected_team_role(v.system_role_id))) then
        raise exception 'permission club version: the acting user does not hold every permission of this version' using errcode='42501';
      end if;
    end if;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.permission_custom_role_items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  c public.permission_custom_roles;
  r public.permission_roles;
  w public.permissions;
  actor uuid;
  rec record := case when tg_op = 'DELETE' then old else new end;
begin
  select * into c from public.permission_custom_roles where id = rec.custom_role_id;
  if not found or c.xmin::text::bigint <> public.permission_current_xmin() or c.ended_at is not null then
    raise exception 'permission custom role item: the acting user may not write this custom role' using errcode = '42501';
  end if;
  if not public.permission_club_lock_held(c.club_id, 'shared') then
    raise exception 'permissions: the club lock must be taken before the first row lock' using errcode = '55000';
  end if;
  if public.permission_actor_absent() then
    if not exists (select 1 from public.permission_custom_role_changes x
                    where x.custom_role_id = c.id and x.revision_after = c.revision and x.kind = 'migration'
                      and x.xmin::text::bigint = public.permission_current_xmin()) then
      raise exception 'permission custom role item: the acting user may not write this custom role' using errcode = '42501';
    end if;
    actor := null;
  else
    actor := public.permission_context_actor();
    if not public.permission_custom_actor_may(actor, c.club_id, c.base_role_id) then
      raise exception 'permission custom role item: the acting user may not write this custom role' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' and actor is not null and rec.permission_word='import.approve'
     and public.permission_word_honoured('import.approve') and not public.permission_is_platform_admin(actor) then
    raise exception 'permission custom role item: Approve is protected' using errcode='42501';
  end if;
  if tg_op = 'INSERT' then
    select * into r from public.permission_roles where id = c.base_role_id;
    select * into w from public.permissions where word = new.permission_word;
    if w.platform_only then
      raise exception 'permission custom role item: a platform-only permission belongs to no role' using errcode = '23514';
    end if;
    if w.system_role_only and r.basic_key is distinct from 'club_admin' then
      raise exception 'permission custom role item: this permission exists only in the Club admin role' using errcode = '23514';
    end if;
    if not public.permission_word_honoured(new.permission_word) then
      raise exception 'permission custom role item: no route checks this permission yet' using errcode = '23514';
    end if;
    if not exists (select 1 from public.permission_scope_types s where s.permission_word = new.permission_word and s.scope_type = c.scope_type) then
      raise exception 'permission custom role item: the permission does not cover the role''s scope types' using errcode = '23514';
    end if;
    if actor is not null and not public.permission_is_platform_admin(actor)
       and (case when new.permission_word='import.approve' then not (public.permission_import_approve_protected_native_custom(c.id) and c.revision=1
           and 'import.approve'=any(public.permission_role_club_items(c.base_role_id,c.club_id)))
            else not public.permission_actor_holds_in_club(actor, new.permission_word, c.club_id) end) then
      raise exception 'permission custom role item: the acting user does not hold this permission' using errcode = '42501';
    end if;
  end if;
  return rec;
end;
$function$;

CREATE OR REPLACE FUNCTION public.permission_custom_roles_complete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  c public.permission_custom_roles;
  actor uuid;
begin
  select * into c from public.permission_custom_roles where id = new.id;
  if not exists (select 1 from public.permission_custom_role_changes x
                  where x.custom_role_id = c.id and x.revision_after = c.revision
                    and x.xmin::text::bigint = public.permission_current_xmin()) then
    raise exception 'permission custom role: the change has no change record' using errcode = '23514';
  end if;
  if c.ended_at is null and (select basic_key from public.permission_roles where id = c.base_role_id) = 'club_admin'
     and (not exists (select 1 from public.permission_custom_role_items i where i.custom_role_id = c.id and i.permission_word = 'staff.assign')
          or not exists (select 1 from public.permission_custom_role_items i where i.custom_role_id = c.id and i.permission_word = 'roles.manage')) then
    raise exception 'permission custom role: the Club admin role must hold this permission' using errcode = '23514';
  end if;
  if not public.permission_actor_absent() then
    actor := public.permission_context_actor();
    if not public.permission_is_platform_admin(actor) then
      if public.permission_import_approve_protected_native_custom(c.id)
        and (tg_op='INSERT' or c.ended_at is not null)
        and exists(select from public.permission_custom_role_items where custom_role_id=c.id and permission_word='import.approve')
          is distinct from ('import.approve'=any(public.permission_role_club_items(c.base_role_id,c.club_id))) then
        raise exception 'permission custom role: Approve is protected' using errcode='42501';
      end if;
      if c.ended_at is null and exists(select from public.permission_custom_role_items i
          where i.custom_role_id=c.id and not public.permission_actor_holds_in_club(actor,i.permission_word,c.club_id)
            and not (i.permission_word='import.approve' and public.permission_import_approve_protected_native_custom(c.id))) then
        raise exception 'permission custom role: the acting user does not hold every permission of this custom role' using errcode='42501';
      end if;
    end if;
  end if;
  return null;
end;
$function$;

drop table training_load.import_undo_cutover_state;
drop function public.permission_import_undo_protected_native_custom(uuid),
  public.permission_import_undo_protected_team_role(uuid),
  training_load.import_undo_cutover_keep(),
  training_load.import_undo_legacy_journal_fence(text),
  training_load.imports_club_policy_undo_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text),
  training_load.imports_club_policy_undo_projection(uuid,uuid,text),
  training_load.imports_club_policy_undo_proof(uuid,text,uuid,uuid,uuid,boolean),
  training_load.imports_club_policy_undo_read(uuid,text,uuid,uuid,uuid,boolean),
  training_load.imports_club_policy_undo_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text),
  training_load.imports_club_policy_undo_stage(),
  training_load.imports_club_policy_undo_status(uuid,text,uuid,uuid,text,uuid),
  training_load.imports_club_undo_allowed(uuid,uuid,uuid);
alter table training_load.imports_club_policy_requests drop column operation;
alter table training_load.imports_club_exception_audit drop column operation;
delete from public.schema_migrations where migration_name='migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql' and checksum='7b4292fb8b2eb8e7ed0fa19e1a001e1e9d23ca56301e6bdf89bcd846cc8c8311';
commit;
