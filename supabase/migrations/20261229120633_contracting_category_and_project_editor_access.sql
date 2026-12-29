-- Add the project-only account to the existing role constraint.
alter table public.profiles drop constraint profiles_active_roles_only;
alter table public.profiles add constraint profiles_active_roles_only check (app_role in ('admin','data_entry','viewer','project_editor'));
alter table public.project_progress_records drop constraint project_progress_category_valid;
alter table public.project_progress_records add constraint project_progress_category_valid check (project_category is null or project_category in ('completed_handed_over','nearing_completion','phased_client_request','active','contracting'));

-- Project editors can save follow-up records; deletion stays reserved for Admin and the existing enabled User.
CREATE OR REPLACE FUNCTION private.can_manage_project_progress()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.profiles p where p.user_id=auth.uid()
    and (p.app_role in ('admin'::public.app_role,'project_editor'::public.app_role)
      or (p.app_role='data_entry'::public.app_role and p.can_manage_project_progress)));
$function$
;
create or replace function private.can_delete_project_progress()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.profiles p where p.user_id=auth.uid() and
    (p.app_role='admin' or (p.app_role='data_entry' and p.can_manage_project_progress)));
$$;
revoke all on function private.can_delete_project_progress() from public, anon;
grant execute on function private.can_delete_project_progress() to authenticated;

CREATE OR REPLACE FUNCTION private.write_project_progress(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_role public.app_role;
  v_id uuid:=nullif(p_payload->>'id','')::uuid;
  v_before public.project_progress_records;
  v_after public.project_progress_records;
  v_project public.projects;
  v_mode text:=coalesce(nullif(p_payload->>'execution_mode',''),'manual');
  v_project_name text:=nullif(btrim(coalesce(p_payload->>'project_name','')),'');
  v_category text:=nullif(btrim(coalesce(p_payload->>'project_category','')),'');
  v_display_number integer;
begin
  if v_uid is null then raise exception 'يجب تسجيل الدخول'; end if;
  select app_role into v_role from public.profiles where user_id=v_uid;
  if not private.can_manage_project_progress() then
    raise exception 'غير مسموح لك بإدارة متابعة المشاريع';
  end if;

  if v_mode not in ('linked','manual') then raise exception 'مصدر الكمية المنفذة غير صالح'; end if;

  if v_category is not null and v_category not in (
    'completed_handed_over',
    'nearing_completion',
    'phased_client_request',
    'active',
    'contracting'
  ) then
    raise exception 'تصنيف المشروع غير صالح';
  end if;

  if nullif(p_payload->>'project_id','') is not null then
    select * into v_project from public.projects where id=(p_payload->>'project_id')::uuid;
    if not found then raise exception 'المشروع المختار غير موجود'; end if;
    v_mode:='linked';
    v_project_name:=coalesce(v_project_name,v_project.name);
  else
    v_mode:='manual';
    if v_project_name is null and not exists(
      select 1 from public.project_progress_records
      where id=v_id and source='excel_import' and legacy_excel_row is not null
    ) then raise exception 'اسم المشروع مطلوب'; end if;
  end if;

  if coalesce(nullif(p_payload->>'contract_quantity','')::numeric,0)<0 then
    raise exception 'كميات التعاقد لا يمكن أن تكون سالبة';
  end if;
  if coalesce(nullif(p_payload->>'original_contract_quantity','')::numeric,0)<0 then
    raise exception 'كمية التعاقد الأصلية لا يمكن أن تكون سالبة';
  end if;
  if coalesce(nullif(p_payload->>'contract_value','')::numeric,0)<0 then
    raise exception 'قيمة العقد لا يمكن أن تكون سالبة';
  end if;
  if coalesce(nullif(p_payload->>'historical_before_system','')::numeric,0)<0 then
    raise exception 'كميات ما قبل النظام لا يمكن أن تكون سالبة';
  end if;
  if coalesce(nullif(p_payload->>'manual_executed_quantity','')::numeric,0)<0 then
    raise exception 'الكميات المنفذة لا يمكن أن تكون سالبة';
  end if;

  if v_id is null then
    select coalesce(max(display_number),0)+1 into v_display_number from public.project_progress_records;
    insert into public.project_progress_records(
      report_date,review_yahya_date,review_marina_date,review_abdelrahman_date,display_number,
      project_id,project_name,location,contract_quantity,original_contract_quantity,contract_value,
      historical_before_system,manual_executed_quantity,execution_mode,financial_status,contract_type,
      responsible_team,notes,source,created_by,updated_by,original_project_name,project_category
    ) values (
      coalesce(nullif(p_payload->>'report_date','')::date,public.business_today()),
      nullif(p_payload->>'review_yahya_date','')::date,
      nullif(p_payload->>'review_marina_date','')::date,
      nullif(p_payload->>'review_abdelrahman_date','')::date,
      v_display_number,nullif(p_payload->>'project_id','')::uuid,v_project_name,
      nullif(btrim(coalesce(p_payload->>'location','')),''),
      nullif(p_payload->>'contract_quantity','')::numeric,
      nullif(p_payload->>'original_contract_quantity','')::numeric,
      nullif(p_payload->>'contract_value','')::numeric,
      case when v_mode='linked' then coalesce(nullif(p_payload->>'historical_before_system','')::numeric,0) else 0 end,
      case when v_mode='manual' then coalesce(nullif(p_payload->>'manual_executed_quantity','')::numeric,0) else null end,
      v_mode,nullif(btrim(coalesce(p_payload->>'financial_status','')),''),
      nullif(btrim(coalesce(p_payload->>'contract_type','')),''),
      nullif(btrim(coalesce(p_payload->>'responsible_team','')),''),
      nullif(btrim(coalesce(p_payload->>'notes','')),''),
      'app',v_uid,v_uid,
      case when exists(
        select 1 from public.project_aliases
        where normalized_name=lower(btrim(regexp_replace(v_project_name,'\\s+',' ','g')))
      ) then v_project_name else null end,
      v_category
    ) returning * into v_after;

    insert into public.audit_log(user_id,action,entity_type,entity_id,details)
    values(v_uid,'create','project_progress',v_after.id::text,jsonb_build_object('after',to_jsonb(v_after)));
    return jsonb_build_object('ok',true,'id',v_after.id,'display_number',v_after.display_number);
  end if;

  select * into v_before from public.project_progress_records where id=v_id for update;
  if not found then raise exception 'سجل المتابعة غير موجود'; end if;

  update public.project_progress_records set
    report_date=coalesce(nullif(p_payload->>'report_date','')::date,report_date),
    review_yahya_date=nullif(p_payload->>'review_yahya_date','')::date,
    review_marina_date=nullif(p_payload->>'review_marina_date','')::date,
    review_abdelrahman_date=nullif(p_payload->>'review_abdelrahman_date','')::date,
    project_id=nullif(p_payload->>'project_id','')::uuid,
    project_name=v_project_name,
    location=nullif(btrim(coalesce(p_payload->>'location','')),''),
    contract_quantity=nullif(p_payload->>'contract_quantity','')::numeric,
    original_contract_quantity=nullif(p_payload->>'original_contract_quantity','')::numeric,
    contract_value=nullif(p_payload->>'contract_value','')::numeric,
    historical_before_system=case when v_mode='linked' then coalesce(nullif(p_payload->>'historical_before_system','')::numeric,0) else 0 end,
    manual_executed_quantity=case when v_mode='manual' then coalesce(nullif(p_payload->>'manual_executed_quantity','')::numeric,0) else null end,
    execution_mode=v_mode,
    financial_status=nullif(btrim(coalesce(p_payload->>'financial_status','')),''),
    contract_type=nullif(btrim(coalesce(p_payload->>'contract_type','')),''),
    responsible_team=nullif(btrim(coalesce(p_payload->>'responsible_team','')),''),
    notes=nullif(btrim(coalesce(p_payload->>'notes','')),''),
    project_category=coalesce(v_category,project_category),
    updated_by=v_uid,updated_at=now()
  where id=v_id returning * into v_after;

  insert into public.audit_log(user_id,action,entity_type,entity_id,details)
  values(v_uid,'update','project_progress',v_after.id::text,
         jsonb_build_object('before',to_jsonb(v_before),'after',to_jsonb(v_after)));

  return jsonb_build_object('ok',true,'id',v_after.id,'display_number',v_after.display_number);
end
$function$
;
CREATE OR REPLACE FUNCTION private.delete_project_progress(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_before public.project_progress_records;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول';
  end if;

  if not private.can_delete_project_progress() then
    raise exception 'غير مسموح لك بحذف متابعة المشروع';
  end if;

  select *
  into v_before
  from public.project_progress_records
  where id=p_id
  for update;

  if not found then
    raise exception 'سجل المتابعة غير موجود';
  end if;

  delete from public.project_progress_records
  where id=p_id;

  insert into public.audit_log(user_id,action,entity_type,entity_id,details)
  values(
    v_uid,
    'delete',
    'project_progress',
    p_id::text,
    jsonb_build_object('before',to_jsonb(v_before),'reversible',false)
  );

  return jsonb_build_object(
    'ok',true,
    'id',p_id,
    'project',coalesce(v_before.project_name,''),
    'display_number',v_before.display_number
  );
end
$function$
;

-- The separate role may read only project follow-up, project names for the linked selector,
-- and its attachments; existing operational read policies deliberately do not include this role.
alter policy "projects_read" on public.projects using (private.current_app_role() in ('admin','viewer','data_entry','project_editor'));
alter policy "Authenticated can read project progress" on public.project_progress_records using (private.current_app_role() in ('admin','viewer','data_entry','project_editor'));
alter policy "Authenticated can read project progress attachments" on public.project_progress_attachments using (private.current_app_role() in ('admin','viewer','data_entry','project_editor'));
alter policy "Project progress attachments read" on storage.objects using (bucket_id='project-progress-attachments' and private.current_app_role() in ('admin','viewer','data_entry','project_editor'));
alter policy "Admin can delete project progress attachments" on public.project_progress_attachments using (private.can_delete_project_progress());
alter policy "Project progress attachments delete" on storage.objects using (bucket_id='project-progress-attachments' and private.can_delete_project_progress());

-- Return only totals per project, never submission IDs, dates, people, rates or financial records.
-- This is needed by the project-only role for accurate linked quantity previews and the invoker view.
create or replace function private.project_progress_meter_totals()
returns table(project_id uuid, meters numeric)
language sql stable security definer set search_path='' as $$
  select s.project_id, public.round2(coalesce(sum(s.meters),0))
    from public.submissions s
    where s.project_id is not null
      and (select private.current_app_role()) in ('admin','viewer','data_entry','project_editor')
    group by s.project_id;
$$;
revoke all on function private.project_progress_meter_totals() from public, anon;
grant execute on function private.project_progress_meter_totals() to authenticated;
create or replace function public.project_progress_meter_totals()
returns table(project_id uuid, meters numeric)
language sql stable security invoker set search_path='' as $$
  select * from private.project_progress_meter_totals();
$$;
revoke all on function public.project_progress_meter_totals() from public, anon;
grant execute on function public.project_progress_meter_totals() to authenticated;
create or replace view public.v_project_progress with (security_invoker=true) as
 WITH prod AS (SELECT project_id, meters AS productivity_meters FROM private.project_progress_meter_totals())
 SELECT r.id,
    r.report_date,
    r.review_yahya_date,
    r.review_marina_date,
    r.review_abdelrahman_date,
    r.display_number,
    r.project_id,
    COALESCE(NULLIF(r.original_project_name, ''::text), NULLIF(r.project_name, ''::text), p.name, ''::text) AS project,
    r.project_name AS project_name_snapshot,
    r.location,
    r.contract_quantity,
    r.historical_before_system,
    r.manual_executed_quantity,
    r.execution_mode,
        CASE
            WHEN r.execution_mode = 'linked'::text THEN round2(r.historical_before_system + COALESCE(prod.productivity_meters, 0::numeric))
            ELSE round2(COALESCE(r.manual_executed_quantity, 0::numeric))
        END AS executed_quantity,
    COALESCE(prod.productivity_meters, 0::numeric) AS productivity_meters,
        CASE
            WHEN r.contract_quantity IS NOT NULL AND r.contract_quantity > 0::numeric THEN round2(
            CASE
                WHEN r.execution_mode = 'linked'::text THEN r.historical_before_system + COALESCE(prod.productivity_meters, 0::numeric)
                ELSE COALESCE(r.manual_executed_quantity, 0::numeric)
            END / r.contract_quantity * 100::numeric)
            ELSE NULL::numeric
        END AS execution_percent,
    r.financial_status,
    r.contract_type,
    r.responsible_team,
    r.notes,
    r.excel_executed_snapshot,
    r.excel_execution_percent_snapshot,
    r.source,
    r.legacy_excel_row,
    r.created_by,
    r.updated_by,
    r.created_at,
    r.updated_at,
    r.original_project_name,
    r.project_category,
    r.original_contract_quantity,
    r.contract_value,
    ( SELECT count(*)::integer AS count
           FROM project_progress_attachments a
          WHERE a.project_progress_id = r.id) AS attachment_count
   FROM project_progress_records r
     LEFT JOIN projects p ON p.id = r.project_id
     LEFT JOIN prod ON prod.project_id = r.project_id;
