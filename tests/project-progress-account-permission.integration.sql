-- Exercise exceptions, actual audit identity and RLS; roll back all fixture writes.
begin;
do $$
declare
  v_special uuid:=gen_random_uuid();
  v_regular uuid:=gen_random_uuid();
  v_viewer uuid:=gen_random_uuid();
  v_admin uuid:=gen_random_uuid();
  v_request uuid:=gen_random_uuid();
  v_project text:='__progress_access_test_'||gen_random_uuid();
  v_payload jsonb;
  v_result jsonb;
  v_progress uuid;
  v_submission uuid;
  v_section text;
  v_date date;
  v_error text;
begin
  insert into auth.users(id,aud,role,email,created_at,updated_at) values
    (v_special,'authenticated','authenticated','special-'||v_special||'@example.invalid',now(),now()),
    (v_regular,'authenticated','authenticated','regular-'||v_regular||'@example.invalid',now(),now()),
    (v_viewer,'authenticated','authenticated','viewer-'||v_viewer||'@example.invalid',now(),now()),
    (v_admin,'authenticated','authenticated','admin-'||v_admin||'@example.invalid',now(),now());
  insert into public.profiles(user_id,display_name,app_role,can_manage_project_progress) values
    (v_special,'Test progress editor','data_entry',true),(v_regular,'Test regular','data_entry',false),
    (v_viewer,'Test viewer','viewer',false),(v_admin,'Test admin','admin',false);
  select name into v_section from public.sections where active=true order by name limit 1;
  if v_section is null then raise exception 'Need active section fixture'; end if;
  v_date:=public.business_today();
  v_payload:=jsonb_build_object('request_id',v_request,'execution_mode','manual','project_name',v_project,
    'report_date',v_date,'contract_quantity',10,'manual_executed_quantity',1,'notes','initial note');

  perform set_config('request.jwt.claim.sub',v_special::text,true);
  execute 'set local role authenticated';
  if not private.can_manage_project_progress() then raise exception 'Special role missing permission'; end if;
  v_result:=public.save_project_progress(v_payload);
  v_progress:=(v_result->>'id')::uuid;
  if v_progress is null then raise exception 'Progress creation failed'; end if;
  v_result:=public.save_project_progress(v_payload || jsonb_build_object('id',v_progress,'expected_updated_at',v_result->>'updated_at','request_id',gen_random_uuid(),'notes','changed note'));
  if not exists(select 1 from public.project_progress_records where id=v_progress and notes='changed note') then raise exception 'Progress edit failed'; end if;
  v_error:=null;
  begin perform public.save_project_progress(v_payload || jsonb_build_object('request_id',gen_random_uuid(),'save_alias',true,'alias_name','not allowed')); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%Admin%' then raise exception 'Master project alias protection failed: %',v_error; end if;
  perform public.delete_project_progress(v_progress);
  if exists(select 1 from public.project_progress_records where id=v_progress) then raise exception 'Progress delete failed'; end if;
  v_result:=public.create_productivity_submission_with_note(v_date,v_project,v_section,0,'{}','{}','{}','{}','role_test',gen_random_uuid(),'entry note');
  v_submission:=(v_result->>'id')::uuid;
  v_error:=null;
  begin perform public.upsert_submission_note(v_submission,'not allowed'); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%غير مسموح%' then raise exception 'Productivity note edit was allowed'; end if;
  v_error:=null;
  begin perform public.delete_productivity_submission(v_submission); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%Admin%' then raise exception 'Productivity delete was allowed'; end if;
  if exists(select 1 from public.audit_log where user_id=v_special) then raise exception 'Nonadmin can read audit'; end if;
  insert into public.audit_log(user_id,action,entity_type,entity_id,details) values(v_special,'sign_in','auth_session',v_special::text,'{}');

  perform set_config('request.jwt.claim.sub',v_regular::text,true);
  if private.can_manage_project_progress() then raise exception 'Regular User gained project progress permission'; end if;
  v_error:=null;
  begin perform public.save_project_progress(v_payload || jsonb_build_object('request_id',gen_random_uuid())); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%غير مسموح%' then raise exception 'Regular User progress guard failed: %',v_error; end if;
  perform set_config('request.jwt.claim.sub',v_viewer::text,true);
  if private.can_manage_project_progress() then raise exception 'Viewer gained project progress permission'; end if;
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  if not private.can_manage_project_progress() then raise exception 'Admin lost project progress permission'; end if;
  if not exists(select 1 from public.audit_log where user_id=v_special and entity_type='submission' and action='create' and entity_id=v_submission::text and details->'actor_snapshot'->>'user_id'=v_special::text and details->'actor_snapshot'->>'email'='special-'||v_special||'@example.invalid') then raise exception 'Productivity audit actor snapshot missing'; end if;
  if (select count(*) from public.audit_log where entity_type='project_progress' and entity_id=v_progress::text and details->'actor_snapshot'->>'user_id'=v_special::text) <> 3 then raise exception 'Project progress audit snapshots missing'; end if;
  if not exists(select 1 from public.audit_log where action='sign_in' and user_id=v_special and details='{}'::jsonb) then raise exception 'Auth session logging broken'; end if;
  execute 'reset role';
end $$;
rollback;
select 'PASS: project-progress account exception, preserved audit snapshots, Admin-only audit, no productivity privilege escalation' as result;
