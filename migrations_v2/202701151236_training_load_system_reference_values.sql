alter table training_load.dashboard_reference_tables
  add column dashboard_template_reference boolean not null default false;

-- Publish numeric cells only on an explicit platform administrator request.
create function training_load.publish_reference_system_values(
  p_actor uuid, p_club uuid, p_table uuid, p_version uuid
) returns uuid language plpgsql as $$
declare template_id uuid; published_cells jsonb; template_structure jsonb; portable_policies jsonb; t record;
begin
  template_id := training_load.publish_reference_system_template(p_actor,p_club,p_table,p_version);
  -- Recheck portability even when a structure-only template already exists.
  select structure into template_structure
    from training_load.dashboard_reference_system_templates where id=template_id for update;
  for t in select d.owner_scope,d.state
    from training_load.dashboard_reference_columns c
    join training_load.metric_definitions d on d.id=c.definition_id
    where c.version_id=p_version for share of d
  loop
    if t.owner_scope<>'system' or t.state<>'active' then
      raise exception using errcode='23514',message='referenceTemplateNotPortable';
    end if;
  end loop;
  for t in select p.owner_scope,p.archived_at
    from training_load.dashboard_reference_rows r
    join public.sport_positions p on p.id=r.position_id
    where r.version_id=p_version for share of p
  loop
    if t.owner_scope<>'system' or t.archived_at is not null then
      raise exception using errcode='23514',message='referenceTemplateNotPortable';
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object(
    'positionId',c.position_id,'definitionId',c.definition_id,'valueKey',c.value_key,'value',c.value
  ) order by c.position_id,c.definition_id,c.value_key),'[]'::jsonb) into published_cells
  from training_load.dashboard_reference_cells c
  join jsonb_array_elements(template_structure->'valueKinds') k on k->>'key'=c.value_key
  where c.version_id=p_version;
  -- Historical rules depend on the source environment. Static rules may
  -- refer only to system positions carried by this reference.
  select coalesce(jsonb_object_agg(policy.key,policy.value),'{}'::jsonb) into portable_policies
  from training_load.dashboard_reference_versions v
  cross join lateral jsonb_each(v.fixed_thresholds) policy
  where v.id=p_version and exists (
    select 1 from training_load.dashboard_reference_columns c
    where c.version_id=v.id and c.definition_id::text=policy.key
  ) and not exists (
    select 1 from jsonb_array_elements(
      case when jsonb_typeof(policy.value)='array' then policy.value
           else coalesce(policy.value->'targets','[]'::jsonb) end
    ) rule
    where (rule ? 'history' and rule->'history'<>'null'::jsonb)
      or rule->'when' ? 'sportId'
      or (rule->'when' ? 'positionId' and not exists (
        select 1 from training_load.dashboard_reference_rows r
        where r.version_id=v.id and r.position_id::text=rule->'when'->>'positionId'
      ))
  );
  template_structure := jsonb_set(
    jsonb_set(template_structure,'{cells}',published_cells),
    '{fixedThresholds}',portable_policies
  );
  if jsonb_array_length(published_cells)>300 or octet_length(template_structure::text)>60000 then
    raise exception using errcode='23514',message='referenceTemplateNotPortable';
  end if;
  perform set_config('optimove.reference_assignment_writer',txid_current()::text,true);
  update training_load.dashboard_reference_system_templates set structure=template_structure
    where id=template_id and structure is distinct from template_structure;
  return template_id;
end $$;

do $acl$
declare grant_row record;
begin
  for grant_row in
    select distinct a.grantee from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid='training_load.publish_reference_system_values(uuid,uuid,uuid,uuid)'::regprocedure
      and a.grantee<>p.proowner
  loop
    execute format('revoke all on function training_load.publish_reference_system_values(uuid,uuid,uuid,uuid) from %s',
      case when grant_row.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grant_row.grantee)) end);
  end loop;
end
$acl$;
