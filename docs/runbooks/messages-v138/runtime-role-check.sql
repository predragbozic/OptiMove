-- Execute via the web application's connection. All *_ready booleans must be true.
select current_user as effective_role, session_user as login_role,
  current_user=session_user and not (r.rolsuper or r.rolcreaterole or r.rolbypassrls)
    and not pg_has_role(session_user,n.nspowner,'MEMBER') as isolated_login_ready,
  has_schema_privilege(current_user,n.oid,'USAGE')
    and has_function_privilege(current_user,
      to_regprocedure('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)'),'EXECUTE')
    and has_table_privilege(current_user,'messages_staff.admission','SELECT')
    and has_table_privilege(current_user,'messages_staff.scope','SELECT') as inbox_acl_ready,
  (select bool_and(not has_function_privilege(candidate.oid,to_regprocedure('messages_staff.set_admission(boolean)'),'EXECUTE')
    and not has_function_privilege(candidate.oid,to_regprocedure('messages_staff.deliver_next()'),'EXECUTE')
    and not has_table_privilege(candidate.oid,'messages_staff.send_receipt','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege(candidate.oid,'messages_staff.send_delivery','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_any_column_privilege(candidate.oid,'messages_staff.send_receipt','SELECT,INSERT,UPDATE,REFERENCES')
    and not has_any_column_privilege(candidate.oid,'messages_staff.send_delivery','SELECT,INSERT,UPDATE,REFERENCES')
    and not has_table_privilege(candidate.oid,'messages_staff.admission','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_any_column_privilege(candidate.oid,'messages_staff.admission','INSERT,UPDATE')
    and not has_table_privilege(candidate.oid,'messages_staff.scope','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_any_column_privilege(candidate.oid,'messages_staff.scope','INSERT,UPDATE')
    and not has_table_privilege(candidate.oid,'messages_staff.admission_audit','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_any_column_privilege(candidate.oid,'messages_staff.admission_audit','SELECT,INSERT,UPDATE,REFERENCES')
    and not has_table_privilege(candidate.oid,'messages_staff.admission_permit','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_any_column_privilege(candidate.oid,'messages_staff.admission_permit','SELECT,INSERT,UPDATE,REFERENCES'))
   from pg_catalog.pg_roles candidate
   where candidate.oid=r.oid or pg_has_role(r.oid,candidate.oid,'MEMBER'))
    as operator_isolation_ready
from pg_namespace n cross join pg_roles r
where n.nspname='messages_staff' and r.rolname=session_user;
