-- Restore the entry-only application role without changing any existing accounts.
alter table public.profiles drop constraint profiles_active_roles_only;
alter table public.profiles add constraint profiles_active_roles_only
  check (app_role in ('admin'::public.app_role,'data_entry'::public.app_role,'viewer'::public.app_role));

-- Data entry has the same read access as Viewer; all write policies remain unchanged.
alter policy "absence_read" on public.attendance_absence_log
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "notes_read" on public.attendance_notes
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "people_read" on public.people
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "promotion_read" on public.person_role_promotions
using ((( SELECT private.current_app_role() AS current_app_role) = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "Authenticated read aliases" on public.project_aliases
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "Authenticated can read project progress attachments" on public.project_progress_attachments
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "Authenticated can read project progress" on public.project_progress_records
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "projects_read" on public.projects
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "sections_read" on public.sections
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "submission_notes_read" on public.submission_notes
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "submission_people_read" on public.submission_people
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "submissions_read" on public.submissions
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "system_state_read" on public.system_state
using ((private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role])));
alter policy "Project progress attachments read" on storage.objects
using (((bucket_id = 'project-progress-attachments'::text) AND (private.current_app_role() = ANY (ARRAY['admin'::public.app_role, 'viewer'::public.app_role, 'data_entry'::public.app_role]))));

-- Only the two existing creation implementations gain the data_entry role.
-- Preserve the current integrity, alias resolution and idempotency logic.
do $$
declare
  sig regprocedure;
  ddl text;
begin
  foreach sig in array array[
    'private.create_productivity_submission(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text)'::regprocedure,
    'private.create_productivity_submission(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text,uuid)'::regprocedure
  ] loop
    ddl := pg_get_functiondef(sig);
    if strpos(ddl, 'app_role=''admin''') = 0 then
      raise exception 'Unexpected role guard in %; refusing to modify', sig;
    end if;
    execute replace(ddl, 'app_role=''admin''', 'app_role in (''admin'',''data_entry'')');
  end loop;
end $$;

-- Store the optional initial note with the insertion, not via the Admin-only edit RPC.
-- A replay of a saved request may never change its original note.
create or replace function private.create_productivity_submission_with_note(
  p_work_date date, p_project_name text, p_section_name text, p_meters numeric,
  p_engineer_ids uuid[], p_technician_ids uuid[], p_assistant_ids uuid[], p_worker_ids uuid[],
  p_source text, p_client_request_id uuid, p_note text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
  v_note text := left(btrim(coalesce(p_note,'')),2000);
  v_id uuid;
begin
  if v_uid is null or not exists (
    select 1 from public.profiles where user_id=v_uid and app_role in ('admin','data_entry')
  ) then raise exception 'غير مسموح لك بتسجيل الإنتاجية'; end if;
  v_result := public.create_productivity_submission(
    p_work_date,p_project_name,p_section_name,p_meters,p_engineer_ids,
    p_technician_ids,p_assistant_ids,p_worker_ids,p_source,p_client_request_id
  );
  v_id := (v_result->>'id')::uuid;
  if v_note <> '' and not coalesce((v_result->>'duplicate_prevented')::boolean,false) then
    insert into public.submission_notes(submission_id,note,updated_by) values(v_id,v_note,v_uid);
    insert into public.audit_log(user_id,action,entity_type,entity_id,details)
    values(v_uid,'update_note','submission',v_id::text,jsonb_build_object('before','','after',v_note));
  end if;
  return v_result;
end;
$$;

create or replace function public.create_productivity_submission_with_note(
  p_work_date date, p_project_name text, p_section_name text, p_meters numeric,
  p_engineer_ids uuid[], p_technician_ids uuid[], p_assistant_ids uuid[], p_worker_ids uuid[],
  p_source text, p_client_request_id uuid, p_note text
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.create_productivity_submission_with_note(
    p_work_date,p_project_name,p_section_name,p_meters,p_engineer_ids,
    p_technician_ids,p_assistant_ids,p_worker_ids,p_source,p_client_request_id,p_note
  );
$$;
revoke all on function private.create_productivity_submission_with_note(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text,uuid,text) from public,anon;
revoke all on function public.create_productivity_submission_with_note(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text,uuid,text) from public,anon;
grant execute on function private.create_productivity_submission_with_note(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text,uuid,text) to authenticated;
grant execute on function public.create_productivity_submission_with_note(date,text,text,numeric,uuid[],uuid[],uuid[],uuid[],text,uuid,text) to authenticated;
