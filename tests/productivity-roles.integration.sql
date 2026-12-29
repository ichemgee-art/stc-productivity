-- Run from a privileged test connection; all fixture rows and writes are rolled back.
begin;
do $$
declare
  v_entry uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_project text := '__roles_test_' || gen_random_uuid();
  v_section text;
  v_date date;
  v_result jsonb;
  v_id uuid;
  v_updated timestamptz;
  v_error text;
begin
  insert into auth.users(id,aud,role,email,created_at,updated_at)
    values (v_entry,'authenticated','authenticated','roles-entry-'||v_entry||'@example.invalid',now(),now()),
           (v_viewer,'authenticated','authenticated','roles-viewer-'||v_viewer||'@example.invalid',now(),now()),
           (v_admin,'authenticated','authenticated','roles-admin-'||v_admin||'@example.invalid',now(),now());
  insert into public.profiles(user_id,display_name,app_role)
    values (v_entry,'Role test user','data_entry'),(v_viewer,'Role test viewer','viewer'),(v_admin,'Role test admin','admin');
  select name into v_section from public.sections where active=true order by name limit 1;
  if v_section is null then raise exception 'Role test needs an active section fixture'; end if;
  v_date := public.business_today();
  perform set_config('request.jwt.claim.sub',v_entry::text,true);
  execute 'set local role authenticated';
  if private.current_app_role() is distinct from 'data_entry'::public.app_role then raise exception 'Entry role not loaded'; end if;
  v_result := public.create_productivity_submission_with_note(v_date,v_project,v_section,0,'{}','{}','{}','{}','role_test',v_request,'original note');
  v_id := (v_result->>'id')::uuid;
  select updated_at into v_updated from public.submissions where id=v_id and created_by=v_entry;
  if v_updated is null then raise exception 'User could not create/read own submission'; end if;
  if not exists(select 1 from public.projects where name=v_project) then raise exception 'User could not enter a new project name'; end if;
  if not exists(select 1 from public.submission_notes where submission_id=v_id and note='original note') then raise exception 'Initial note not saved'; end if;
  v_result := public.create_productivity_submission_with_note(v_date,v_project,v_section,0,'{}','{}','{}','{}','role_test',v_request,'attempted edit');
  if not coalesce((v_result->>'duplicate_prevented')::boolean,false) or not exists(select 1 from public.submission_notes where submission_id=v_id and note='original note') then raise exception 'Replay modified the original note'; end if;

  v_error := null;
  begin perform public.update_productivity_submission(v_id,v_date,v_project,v_section,0,'{}','{}','{}','{}',v_updated); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%Admin%' then raise exception 'User update guard failed: %',v_error; end if;
  v_error := null;
  begin perform public.delete_productivity_submission(v_id); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%Admin%' then raise exception 'User delete guard failed: %',v_error; end if;
  v_error := null;
  begin perform public.upsert_submission_note(v_id,'changed'); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%غير مسموح%' then raise exception 'User note edit guard failed: %',v_error; end if;
  v_error := null;
  begin perform public.set_review_status(v_id,true); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%Admin%' then raise exception 'User review guard failed: %',v_error; end if;
  v_error := null;
  begin perform public.save_project_progress('{}'::jsonb); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%غير مسموح%' then raise exception 'User project progress guard failed: %',v_error; end if;

  perform set_config('request.jwt.claim.sub',v_viewer::text,true);
  if private.current_app_role() is distinct from 'viewer'::public.app_role or not exists(select 1 from public.submissions where id=v_id) then raise exception 'Viewer read failed'; end if;
  v_error := null;
  begin perform public.create_productivity_submission_with_note(v_date,v_project,v_section,0,'{}','{}','{}','{}','role_test',gen_random_uuid(),''); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%غير مسموح%' then raise exception 'Viewer create guard failed: %',v_error; end if;
  v_error := null;
  begin perform public.create_productivity_submission(v_date,v_project,v_section,0,'{}','{}','{}','{}','role_test',gen_random_uuid()); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%غير مسموح%' then raise exception 'Viewer legacy create guard failed: %',v_error; end if;
  v_error := null;
  begin perform public.delete_productivity_submission(v_id); exception when others then v_error:=sqlerrm; end;
  if v_error is null or v_error not like '%Admin%' then raise exception 'Viewer delete guard failed: %',v_error; end if;

  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  if private.current_app_role() is distinct from 'admin'::public.app_role then raise exception 'Admin role not loaded'; end if;
  perform public.upsert_submission_note(v_id,'admin edit');
  if not exists(select 1 from public.submission_notes where submission_id=v_id and note='admin edit') then raise exception 'Admin edit note failed'; end if;
  perform public.set_review_status(v_id,true);
  perform public.delete_productivity_submission(v_id);
  if exists(select 1 from public.submissions where id=v_id) then raise exception 'Admin delete failed'; end if;
  execute 'reset role';
  if has_function_privilege('anon','public.create_productivity_submission_with_note(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text,uuid,text)','EXECUTE') then raise exception 'Anonymous RPC exposure'; end if;
end $$;
rollback;
select 'PASS: Admin/User/Viewer roles; entry, notes, read access and write guards; all fixtures rolled back' as result;
