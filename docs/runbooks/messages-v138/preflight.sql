begin read only;
set local search_path=pg_catalog;
set local statement_timeout='5s';

do $before$
begin
  if not exists (select from public.schema_migrations
      where migration_name='migrations_v2/202701071000_messages_v136_delivery_held.sql'
        and checksum='0452867d4808ba985fff98c3912399a9474316266d5f0947e633f95459cad177') then
    raise exception 'Messages admission preparation requires the exact v136 held migration' using errcode='55000';
  end if;
  if not exists (select from public.schema_migrations
      where migration_name='migrations_v2/202701081000_training_load_v137_sources_test_pilot_closed.sql'
        and checksum='ef8138100bfcd2f290e32ba609cd7f4c4fece970e435be5cad4c50f1ff3b360f') then
    raise exception 'Messages admission preparation requires the exact v137 predecessor' using errcode='55000';
  end if;
  if exists(select from (values
    ('messages_staff.refuse_closed_write()','3d2230dd4a67805507fb5da2b9862593'),
    ('messages_staff.refuse_scope_change()','51b4c74bf252000561afe1baf9b17558'),
    ('messages_staff.guard_conversation_marker()','4516d9fa31cf640630a703f424aa8f27'),
    ('messages_staff.assert_scope_agrees()','bf2d6fd57ba8c8a03aba5fad306ee9b0'),
    ('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)','82224959ca3c7d9f2507651644eea099'),
    ('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)','fd7d0d8b900d3867a59fe354ebceb1d7'),
    ('messages_staff.deliver_next()','14de4af5375a64c3f4abe54650893e44'),
    ('messages_staff.reject_delivery_while_held()','c4be69a5669f4f11239a537e45c8e85a')
  ) expected(signature,body) left join pg_proc p on p.oid=to_regprocedure(expected.signature)
  where md5(p.prosrc) is distinct from expected.body or p.prosecdef is distinct from false
    or p.proowner is distinct from current_user::regrole::oid
    or p.proconfig is distinct from array['search_path=pg_catalog']
    or exists (select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)) then
    raise exception 'Messages admission predecessor functions differ' using errcode='55000';
  end if;
end
$before$;

do $state$
begin
  if not exists (select from pg_constraint
      where conrelid='messages_staff.admission'::regclass and conname='messages_staff_admission_closed'
        and convalidated and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
    or exists (
      select from (values
        ('public.message_conversations'::regclass,'messages_staff_marker_guard',23,false,'messages_staff.guard_conversation_marker()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_has_scope',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_has_marker',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_immutable',58,false,'messages_staff.refuse_scope_change()'),
        ('messages_staff.admission'::regclass,'messages_staff_admission_keep_closed',62,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_keep_closed',6,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.send_delivery'::regclass,'messages_staff_delivery_held',23,false,'messages_staff.reject_delivery_while_held()')
      ) e(relation,name,events,deferred,handler) left join pg_trigger t on t.tgrelid=e.relation and t.tgname=e.name
      where t.tgenabled is distinct from 'O' or t.tgtype is distinct from e.events
        or t.tgfoid is distinct from to_regprocedure(e.handler) or t.tgnargs is distinct from 0
        or t.tgdeferrable is distinct from e.deferred or t.tginitdeferred is distinct from e.deferred
        or case when e.name='messages_staff_marker_has_scope'
          then regexp_replace(pg_get_triggerdef(t.oid), '.* WHEN ', '') is distinct from
            '(((new.source_type)::text = ''staff_scoped''::text)) EXECUTE FUNCTION messages_staff.assert_scope_agrees()'
          else t.tgqual is not null end
    )
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from messages_staff.admission) is distinct from true
    or (select count(*)=1 and bool_and(singleton and first_committed_send_at is null)
      from messages_staff.send_state) is distinct from true
    or exists (select from messages_staff.scope)
    or exists (select from messages_staff.send_receipt)
    or exists (select from messages_staff.send_delivery)
    or exists (select from public.message_conversations where source_type='staff_scoped')
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send') then
    raise exception 'Messages admission preparation requires unused closed state without grants' using errcode='55000';
  end if;
end
$state$;

select true as ready;
commit;
