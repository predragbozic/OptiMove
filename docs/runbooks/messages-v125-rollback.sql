-- v125 rollback is allowed only before scoped Messages use.
begin;
do $migrator$ begin if not pg_try_advisory_xact_lock(822026) then raise exception 'Scoped Messages command: migrator active'; end if; end $migrator$;
set local lock_timeout='2s';
set local statement_timeout='3s';
set local transaction_timeout='5s';
lock table public.message_conversations in access share mode nowait;
lock table messages_staff.admission,messages_staff.scope,public.schema_migrations in share mode nowait;
lock table public.permission_role_items,public.permission_club_role_version_items,public.permission_custom_role_items in share mode nowait;
do $registry$
declare installed timestamptz;
begin
  select applied_at into installed from public.schema_migrations where migration_name='migrations_v2/202612271000_messages_v125_closed_send.sql' and checksum='a22ef283b943f39820beb8df43d512125c3723fc18fc25a26da4f8434c93c509';
  if installed is null or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
    and migration_name<>'migrations_v2/202612271000_messages_v125_closed_send.sql' and (migration_name>'migrations_v2/202612271000_messages_v125_closed_send.sql' or applied_at>=installed)) then
    raise exception 'Messages v125 requires its exact latest registry entry';
  end if;
end
$registry$;
do $gate$
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202612251000_messages_v123_closed_scope.sql'
      and checksum='02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')
    or not exists (select from public.schema_migrations where migration_name='migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql'
      and checksum='661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql' and migration_name<>'migrations_v2/202612271000_messages_v125_closed_send.sql')
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from messages_staff.admission) is distinct from true
    or exists (select from messages_staff.scope)
    or exists (select from public.message_conversations where source_type='staff_scoped') then
    raise exception 'Scoped Messages command requires untouched v123';
  end if;
end
$gate$;
do $closed_catalogue$
begin
  if (select count(*) from pg_trigger
    where not tgisinternal and tgrelid in
      ('messages_staff.admission'::regclass,'messages_staff.scope'::regclass,'public.message_conversations'::regclass)) <> 6
    or exists (
      select from (values
        ('messages_staff.admission'::regclass,'messages_staff_admission_keep_closed',62,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_keep_closed',6,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_immutable',58,false,'messages_staff.refuse_scope_change()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_guard',23,false,'messages_staff.guard_conversation_marker()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_has_scope',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_has_marker',5,true,'messages_staff.assert_scope_agrees()')
      ) e(rel,name,type,deferred,handler)
      left join pg_trigger t on t.tgrelid=e.rel and t.tgname=e.name
      where t.tgenabled is distinct from 'O' or t.tgtype is distinct from e.type
        or t.tgdeferrable is distinct from e.deferred or t.tginitdeferred is distinct from e.deferred
        or t.tgfoid is distinct from to_regprocedure(e.handler) or t.tgnargs is distinct from 0
    )
    or not exists (
      select from pg_constraint where conrelid='messages_staff.admission'::regclass
        and conname='messages_staff_admission_closed' and convalidated
        and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))'
    )
    or exists (
      select from (values
        ('messages_staff.refuse_closed_write()', '3d2230dd4a67805507fb5da2b9862593'),
        ('messages_staff.refuse_scope_change()', '51b4c74bf252000561afe1baf9b17558'),
        ('messages_staff.guard_conversation_marker()', '4516d9fa31cf640630a703f424aa8f27'),
        ('messages_staff.assert_scope_agrees()', 'bf2d6fd57ba8c8a03aba5fad306ee9b0')
      ) e(handler,body)
      left join pg_proc p on p.oid=to_regprocedure(e.handler)
      where md5(p.prosrc) is distinct from e.body
        or p.prosecdef is distinct from false or p.proconfig is distinct from array['search_path=pg_catalog']
    )
    or exists (select from pg_namespace n cross join lateral aclexplode(n.nspacl) a
      where n.oid='messages_staff'::regnamespace and a.grantee<>n.nspowner)
    or exists (select from pg_class c cross join lateral aclexplode(c.relacl) a
      where c.relnamespace='messages_staff'::regnamespace and a.grantee<>c.relowner)
    or exists (select from pg_attribute c join pg_class t on t.oid=c.attrelid cross join lateral aclexplode(c.attacl) a
      where t.relnamespace='messages_staff'::regnamespace and a.grantee<>t.relowner)
    or exists (select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.pronamespace='messages_staff'::regnamespace and a.grantee<>p.proowner) then
    raise exception 'Messages closed catalogue or ACL changed';
  end if;
end
$closed_catalogue$;

lock table messages_staff.send_delivery,messages_staff.send_receipt,messages_staff.send_state in share row exclusive mode nowait;
do $untouched$
begin
  if (select count(*)=1 and bool_and(singleton and first_committed_send_at is null) from messages_staff.send_state) is distinct from true
    or exists (select from messages_staff.send_receipt) or exists (select from messages_staff.send_delivery) then
    raise exception 'Scoped Messages first-use evidence found';
  end if;
end
$untouched$;
do $send_catalogue$
begin
  if not exists (
    select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.oid=to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)')
      and p.proowner=n.nspowner and not p.prosecdef and p.provolatile='v'
      and p.proconfig=array['search_path=pg_catalog'] and md5(p.prosrc)='fd7d0d8b900d3867a59fe354ebceb1d7'
  ) or (select count(*) from pg_class where oid in (to_regclass('messages_staff.send_receipt'),
      to_regclass('messages_staff.send_state'),to_regclass('messages_staff.send_delivery')) and relrowsecurity) <> 3
  or exists (
    select from (values
      ('messages_staff.guard_send_state()','0e56ab33556b29920879a4591fe8427f'),
      ('messages_staff.deliver_next()','92536011676630267423ff6c0168822a'),
      ('messages_staff.guard_send_delivery()','e1e90bfe614e8a06615cc7cc03a8a036')
    ) e(handler,body)
    left join pg_proc p on p.oid=to_regprocedure(e.handler)
    where md5(p.prosrc) is distinct from e.body or p.prosecdef is distinct from false
      or p.proconfig is distinct from array['search_path=pg_catalog']
      or p.proowner is distinct from (select nspowner from pg_namespace where oid='messages_staff'::regnamespace)
  )
  or (select count(*) from pg_trigger where
      (tgrelid,tgname,tgtype,tgfoid) in (
        (to_regclass('messages_staff.send_state'),'messages_staff_send_state_update',19,to_regprocedure('messages_staff.guard_send_state()')),
        (to_regclass('messages_staff.send_state'),'messages_staff_send_state_keep',46,to_regprocedure('messages_staff.refuse_scope_change()')),
        (to_regclass('messages_staff.send_delivery'),'messages_staff_send_delivery_immutable',42,to_regprocedure('messages_staff.refuse_scope_change()')),
        (to_regclass('messages_staff.send_delivery'),'messages_staff_send_delivery_decide',19,to_regprocedure('messages_staff.guard_send_delivery()'))
      ) and tgenabled='O' and not tgisinternal) <> 4
  or not exists (select from pg_trigger where tgrelid=to_regclass('messages_staff.send_receipt')
    and tgname='messages_staff_send_receipt_immutable' and tgenabled='O' and tgtype=58
    and tgfoid=to_regprocedure('messages_staff.refuse_scope_change()'))
  or exists (
    select from pg_roles r where r.rolname in ('anon','authenticated','service_role')
      and (has_schema_privilege(r.oid,'messages_staff','USAGE,CREATE')
        or exists(select from pg_proc p where p.pronamespace='messages_staff'::regnamespace and has_function_privilege(r.oid,p.oid,'EXECUTE'))
        or exists(select from pg_class c where c.oid in ('messages_staff.send_receipt'::regclass,'messages_staff.send_state'::regclass,'messages_staff.send_delivery'::regclass)
          and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))))
  ) then raise exception 'Scoped Messages command catalogue or privilege changed'; end if;
end
$send_catalogue$;
do $role_postcheck$
begin
  if not exists (select from pg_proc p where p.oid='public.permission_word_honoured(text)'::regprocedure
    and md5(p.prosrc)='31bede557dcc8efa2f27c04764083cc3' and not p.prosecdef and p.provolatile='i'
    and p.proconfig=array['search_path=pg_catalog, public'])
    or not public.permission_word_honoured('messages.send')
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send') then
    raise exception 'Messages Send hidden role evaluator or grants differ';
  end if;
end
$role_postcheck$;
do $restore_role$
declare staged text;
declare previous text;
begin
  staged := pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure);
  previous := replace(staged, '''sources.connect'', ''messages.send'')', '''sources.connect'')');
  if previous=staged then raise exception 'Messages Send rollback could not find its evaluator insertion point'; end if;
  execute previous;
  if (select md5(prosrc) from pg_proc where oid='public.permission_word_honoured(text)'::regprocedure)
    is distinct from '6a30d1efc10f2e065c5a53ab570c82c9' then
    raise exception 'Messages Send rollback could not restore its prior evaluator';
  end if;
end
$restore_role$;
drop function messages_staff.deliver_next();
drop function messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid);
drop table messages_staff.send_delivery,messages_staff.send_receipt,messages_staff.send_state;
drop function messages_staff.guard_send_state(),messages_staff.guard_send_delivery();
delete from public.schema_migrations where migration_name='migrations_v2/202612271000_messages_v125_closed_send.sql' and checksum='a22ef283b943f39820beb8df43d512125c3723fc18fc25a26da4f8434c93c509';
commit;
