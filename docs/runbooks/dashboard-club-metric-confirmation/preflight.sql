do $gate$
begin
  if exists (
    select from (values
      ('training_load.copy_dashboard_page_contents(uuid,uuid,uuid,uuid,uuid)', 'dc35259ba1bcb357cd70383829f27307'),
      ('training_load.copy_dashboard_page_widget(uuid,uuid,jsonb,uuid,text,uuid,uuid,integer,uuid,integer,timestamptz)', '7bc62841d5aa09e227538c83ced8ae7a')
    ) expected(signature, body)
    left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
    where pg_catalog.md5(p.prosrc) is distinct from expected.body
       or p.proowner is distinct from current_user::regrole::oid
       or p.prosecdef is distinct from false
  ) then
    raise exception 'Dashboard copy predecessor differs from the reviewed catalog' using errcode = '55000';
  end if;
end
$gate$;
