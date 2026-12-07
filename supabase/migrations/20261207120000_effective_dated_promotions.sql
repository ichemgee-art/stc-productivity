-- Effective-dated role promotions. No employee or financial rows are changed by this migration.
create table public.person_role_promotions (
 id bigint generated always as identity primary key,
 person_id uuid not null references public.people(id) on delete restrict,
 effective_on date not null,
 old_role public.person_role not null,
 new_role public.person_role not null,
 recorded_by uuid references auth.users(id) on delete set null,
 recorded_at timestamptz not null default now(),
 unique(person_id,effective_on),
 check(old_role <> new_role)
);
alter table public.person_role_promotions enable row level security;
revoke all on public.person_role_promotions from public,anon,authenticated;
grant select on public.person_role_promotions to authenticated;
create policy promotion_read on public.person_role_promotions for select to authenticated
using ((select private.current_app_role()) in ('admin'::public.app_role,'viewer'::public.app_role));

create or replace function public.person_role_on(p_person_id uuid,p_date date)
returns public.person_role language sql stable security invoker set search_path=''
as $$
 select coalesce(
   (select h.new_role from public.person_role_promotions h where h.person_id=p_person_id and h.effective_on<=p_date order by h.effective_on desc limit 1),
   (select h.old_role from public.person_role_promotions h where h.person_id=p_person_id order by h.effective_on limit 1),
   (select p.role from public.people p where p.id=p_person_id)
 );
$$;
revoke all on function public.person_role_on(uuid,date) from public,anon;
grant execute on function public.person_role_on(uuid,date) to authenticated;

create or replace function private.assert_person_role_at(p_ids uuid[],p_role public.person_role,p_date date,p_submission_id uuid default null)
returns void language plpgsql stable security invoker set search_path=''
as $$
begin
 if coalesce(cardinality(p_ids),0) = 0 then return; end if;
 if (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids) then
  raise exception 'لا يمكن اختيار نفس الشخص أكثر من مرة';
 end if;
 if exists (select 1 from unnest(p_ids) u(id) left join public.people p on p.id=u.id
   where p.id is null or public.person_role_on(p.id,p_date) is distinct from p_role
      or (not p.active and not exists (select 1 from public.submission_people sp where sp.submission_id=p_submission_id and sp.person_id=p.id)))
 then raise exception 'يوجد اسم غير متاح بهذا الدور في تاريخ تنفيذ الإنتاجية (%)',p_role;
 end if;
end;
$$;
revoke all on function private.assert_person_role_at(uuid[],public.person_role,date,uuid) from public,anon,authenticated;

-- All financial writes acquire a shared promotion lock before validation.
CREATE OR REPLACE FUNCTION private.create_productivity_submission(p_work_date date, p_project_name text, p_section_name text, p_meters numeric, p_engineer_ids uuid[] DEFAULT '{}'::uuid[], p_technician_ids uuid[] DEFAULT '{}'::uuid[], p_assistant_ids uuid[] DEFAULT '{}'::uuid[], p_worker_ids uuid[] DEFAULT '{}'::uuid[], p_source text DEFAULT 'web'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_project public.projects;
  v_section public.sections;
  v_state public.system_state;
  v_submission public.submissions;
  v_project_name text;
  v_meters numeric(14,2);
  v_total numeric(16,2);
  v_tech_total numeric(16,2):=0;
  v_assistant_total numeric(16,2):=0;
  v_worker_total numeric(16,2):=0;
  v_tech_per numeric(16,2):=0;
  v_assistant_per numeric(16,2):=0;
  v_worker_per numeric(16,2):=0;
  n_tech int:=coalesce(array_length(p_technician_ids,1),0);
  n_assist int:=coalesce(array_length(p_assistant_ids,1),0);
  n_worker int:=coalesce(array_length(p_worker_ids,1),0);
  v_uid uuid:=auth.uid();
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null then raise exception 'يجب تسجيل الدخول'; end if;
  if not exists(select 1 from public.profiles where user_id=v_uid and app_role='admin') then
    raise exception 'غير مسموح لك بتسجيل الإنتاجية';
  end if;

  if p_work_date is null then raise exception 'التاريخ مطلوب'; end if;
  if p_work_date>public.business_today() then raise exception 'لا يمكن تسجيل إنتاجية بتاريخ مستقبلي'; end if;

  v_project_name:=btrim(regexp_replace(coalesce(p_project_name,''),'\s+',' ','g'));
  if v_project_name='' then raise exception 'اسم المشروع مطلوب'; end if;
  if char_length(v_project_name)>200 then raise exception 'اسم المشروع طويل جدًا'; end if;

  if btrim(coalesce(p_section_name,''))='' then raise exception 'القطاع مطلوب'; end if;
  if char_length(btrim(p_section_name))>120 then raise exception 'اسم القطاع طويل جدًا'; end if;

  if p_meters is null then raise exception 'عدد الأمتار مطلوب'; end if;
  if lower(p_meters::text) in ('nan','infinity','-infinity') then raise exception 'عدد الأمتار غير صالح'; end if;
  v_meters:=public.round2(p_meters);
  if v_meters<0 then raise exception 'عدد الأمتار لا يمكن أن يكون سالبًا'; end if;

  perform private.assert_person_role_at(p_engineer_ids,'engineer',p_work_date);
  perform private.assert_person_role_at(p_technician_ids,'technician',p_work_date);
  perform private.assert_person_role_at(p_assistant_ids,'assistant',p_work_date);
  perform private.assert_person_role_at(p_worker_ids,'worker',p_work_date);

  select * into v_state from public.system_state where id=1;
  if not found then raise exception 'إعدادات النظام غير موجودة'; end if;

  select * into v_project
  from public.projects
  where normalized_name=lower(v_project_name)
  limit 1;

  if found then
    if not v_project.active then
      raise exception 'المشروع % معطل. يجب على Admin إعادة تفعيله أولًا',v_project.name;
    end if;
  else
    begin
      insert into public.projects(name,active)
      values(v_project_name,true)
      returning * into v_project;
    exception when unique_violation then
      select * into v_project
      from public.projects
      where normalized_name=lower(v_project_name)
      limit 1;

      if not found then raise; end if;
      if not v_project.active then
        raise exception 'المشروع % معطل. يجب على Admin إعادة تفعيله أولًا',v_project.name;
      end if;
    end;
  end if;

  select * into v_section
  from public.sections
  where name=btrim(p_section_name) and active=true;
  if not found then raise exception 'القطاع % غير موجود أو غير مفعل',p_section_name; end if;

  v_total:=public.round2(v_meters*v_section.price_per_meter);

  if n_tech>0 and n_assist>0 then
    v_tech_total:=public.round2(v_total*v_state.tech_share);
    v_assistant_total:=public.round2(v_total-v_tech_total);
  elsif n_tech>0 then
    v_tech_total:=v_total;
  elsif n_assist>0 then
    v_assistant_total:=v_total;
  end if;

  if n_tech>0 then v_tech_per:=public.round2(v_tech_total/n_tech); end if;
  if n_assist>0 then v_assistant_per:=public.round2(v_assistant_total/n_assist); end if;

  if n_worker>0 then
    v_worker_total:=public.round2(v_meters*v_state.worker_rate_per_meter);
    v_worker_per:=public.round2(v_worker_total/n_worker);
  end if;

  insert into public.submissions(
    work_date,project_id,section_id,project_name_snapshot,section_name_snapshot,
    engineer_names_snapshot,technician_names_snapshot,assistant_names_snapshot,worker_names_snapshot,
    meters,price_per_meter,total,
    tech_share_total,tech_share_per_person,assistant_share_total,assistant_share_per_person,
    worker_share_total,worker_share_per_person,
    technician_count_snapshot,assistant_count_snapshot,worker_count_snapshot,
    review_status,price_missing,created_by,source
  ) values(
    p_work_date,v_project.id,v_section.id,v_project.name,v_section.name,
    public.names_for_ids(p_engineer_ids),public.names_for_ids(p_technician_ids),
    public.names_for_ids(p_assistant_ids),public.names_for_ids(p_worker_ids),
    v_meters,v_section.price_per_meter,v_total,
    v_tech_total,v_tech_per,v_assistant_total,v_assistant_per,v_worker_total,v_worker_per,
    n_tech,n_assist,n_worker,'not_reviewed',false,v_uid,left(coalesce(nullif(p_source,''),'web'),50)
  ) returning * into v_submission;

  perform private.insert_submission_people(v_submission.id,p_engineer_ids,'engineer',0);
  perform private.insert_submission_people(v_submission.id,p_technician_ids,'technician',v_tech_total);
  perform private.insert_submission_people(v_submission.id,p_assistant_ids,'assistant',v_assistant_total);
  perform private.insert_submission_people(v_submission.id,p_worker_ids,'worker',v_worker_total);

  insert into public.audit_log(user_id,action,entity_type,entity_id,details)
  values(
    v_uid,'create','submission',v_submission.id::text,
    jsonb_build_object('work_date',p_work_date,'project',v_project.name,'section',v_section.name,'meters',v_meters)
  );

  return jsonb_build_object(
    'ok',true,'id',v_submission.id,
    'total',v_total,'price_per_meter',v_section.price_per_meter,
    'tech_share_total',v_tech_total,'tech_share_per_person',v_tech_per,
    'assistant_share_total',v_assistant_total,'assistant_share_per_person',v_assistant_per,
    'worker_share_total',v_worker_total,'worker_share_per_person',v_worker_per
  );
end
$function$;

CREATE OR REPLACE FUNCTION private.create_productivity_submission(p_work_date date, p_project_name text, p_section_name text, p_meters numeric, p_engineer_ids uuid[], p_technician_ids uuid[], p_assistant_ids uuid[], p_worker_ids uuid[], p_source text, p_client_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_existing public.submissions;
  v_result jsonb;
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null then raise exception 'يجب تسجيل الدخول'; end if;
  if not exists(select 1 from public.profiles where user_id=v_uid and app_role='admin') then
    raise exception 'غير مسموح لك بتسجيل الإنتاجية';
  end if;
  if p_client_request_id is null then raise exception 'معرف الطلب مطلوب'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text||':'||p_client_request_id::text,0));

  select * into v_existing
  from public.submissions
  where created_by=v_uid and client_request_id=p_client_request_id;

  if found then
    return jsonb_build_object(
      'ok',true,'id',v_existing.id,'duplicate_prevented',true,
      'total',v_existing.total,'price_per_meter',v_existing.price_per_meter,
      'tech_share_total',v_existing.tech_share_total,'tech_share_per_person',v_existing.tech_share_per_person,
      'assistant_share_total',v_existing.assistant_share_total,'assistant_share_per_person',v_existing.assistant_share_per_person,
      'worker_share_total',v_existing.worker_share_total,'worker_share_per_person',v_existing.worker_share_per_person
    );
  end if;

  v_result:=public.create_productivity_submission(
    p_work_date,p_project_name,p_section_name,p_meters,
    p_engineer_ids,p_technician_ids,p_assistant_ids,p_worker_ids,p_source
  );

  update public.submissions
  set client_request_id=p_client_request_id
  where id=(v_result->>'id')::uuid and created_by=v_uid;

  return v_result || jsonb_build_object('client_request_id',p_client_request_id);
end
$function$;

CREATE OR REPLACE FUNCTION private.update_productivity_submission(p_submission_id uuid, p_work_date date, p_project_name text, p_section_name text, p_meters numeric, p_engineer_ids uuid[] DEFAULT '{}'::uuid[], p_technician_ids uuid[] DEFAULT '{}'::uuid[], p_assistant_ids uuid[] DEFAULT '{}'::uuid[], p_worker_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_old public.submissions;
  v_before_people jsonb;
  v_project public.projects;
  v_section public.sections;
  v_state public.system_state;
  v_project_name text;
  v_section_name text;
  v_project_snapshot text;
  v_section_snapshot text;
  v_price_per_meter numeric(16,2);
  v_meters numeric(14,2);
  v_total numeric(16,2);
  v_tech_total numeric(16,2):=0;
  v_assistant_total numeric(16,2):=0;
  v_worker_total numeric(16,2):=0;
  v_tech_per numeric(16,2):=0;
  v_assistant_per numeric(16,2):=0;
  v_worker_per numeric(16,2):=0;
  n_tech int:=coalesce(array_length(p_technician_ids,1),0);
  n_assist int:=coalesce(array_length(p_assistant_ids,1),0);
  n_worker int:=coalesce(array_length(p_worker_ids,1),0);
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null or not exists(select 1 from public.profiles where user_id=v_uid and app_role='admin') then
    raise exception 'صلاحية Admin مطلوبة للتعديل';
  end if;

  select * into v_old from public.submissions where id=p_submission_id;
  if not found then raise exception 'العملية غير موجودة'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id',sp.person_id,
    'role',sp.role,
    'share_amount',sp.share_amount,
    'group_size',sp.group_size
  ) order by sp.role,sp.person_id),'[]'::jsonb)
  into v_before_people
  from public.submission_people sp
  where sp.submission_id=p_submission_id;

  if p_work_date is null then raise exception 'التاريخ مطلوب'; end if;
  if p_work_date>public.business_today() then raise exception 'لا يمكن تسجيل إنتاجية بتاريخ مستقبلي'; end if;

  v_project_name:=btrim(regexp_replace(coalesce(p_project_name,''),'\s+',' ','g'));
  v_section_name:=btrim(coalesce(p_section_name,''));
  if v_project_name='' then raise exception 'اسم المشروع مطلوب'; end if;
  if char_length(v_project_name)>200 then raise exception 'اسم المشروع طويل جدًا'; end if;
  if v_section_name='' then raise exception 'القطاع مطلوب'; end if;
  if char_length(v_section_name)>120 then raise exception 'اسم القطاع طويل جدًا'; end if;

  if p_meters is null then raise exception 'عدد الأمتار مطلوب'; end if;
  if lower(p_meters::text) in ('nan','infinity','-infinity') then raise exception 'عدد الأمتار غير صالح'; end if;
  v_meters:=public.round2(p_meters);
  if v_meters<0 then raise exception 'عدد الأمتار لا يمكن أن يكون سالبًا'; end if;

  perform private.assert_person_role_at(p_engineer_ids,'engineer',p_work_date,p_submission_id);
  perform private.assert_person_role_at(p_technician_ids,'technician',p_work_date,p_submission_id);
  perform private.assert_person_role_at(p_assistant_ids,'assistant',p_work_date,p_submission_id);
  perform private.assert_person_role_at(p_worker_ids,'worker',p_work_date,p_submission_id);

  select * into v_state from public.system_state where id=1;
  if not found then raise exception 'إعدادات النظام غير موجودة'; end if;

  if lower(v_project_name)=lower(v_old.project_name_snapshot) then
    select * into v_project from public.projects where id=v_old.project_id;
    if not found then raise exception 'المشروع التاريخي المرتبط بالعملية غير موجود'; end if;
    v_project_snapshot:=v_old.project_name_snapshot;
  else
    select * into v_project
    from public.projects
    where normalized_name=lower(v_project_name)
    limit 1;

    if found then
      if not v_project.active and v_project.id<>v_old.project_id then
        raise exception 'المشروع % معطل. يجب على Admin إعادة تفعيله أولًا',v_project.name;
      end if;
    else
      begin
        insert into public.projects(name,active)
        values(v_project_name,true)
        returning * into v_project;
      exception when unique_violation then
        select * into v_project
        from public.projects
        where normalized_name=lower(v_project_name)
        limit 1;
        if not found then raise; end if;
        if not v_project.active and v_project.id<>v_old.project_id then
          raise exception 'المشروع % معطل. يجب على Admin إعادة تفعيله أولًا',v_project.name;
        end if;
      end;
    end if;
    v_project_snapshot:=v_project.name;
  end if;

  if v_section_name=v_old.section_name_snapshot then
    select * into v_section from public.sections where id=v_old.section_id;
    if not found then raise exception 'القطاع التاريخي المرتبط بالعملية غير موجود'; end if;
    v_section_snapshot:=v_old.section_name_snapshot;
    v_price_per_meter:=v_old.price_per_meter;
  else
    select * into v_section
    from public.sections
    where name=v_section_name
      and (active=true or id=v_old.section_id)
    limit 1;

    if not found then raise exception 'القطاع % غير موجود أو غير مفعل',v_section_name; end if;

    v_section_snapshot:=v_section.name;
    v_price_per_meter:=case
      when v_section.id=v_old.section_id then v_old.price_per_meter
      else v_section.price_per_meter
    end;
  end if;

  v_total:=public.round2(v_meters*v_price_per_meter);

  if n_tech>0 and n_assist>0 then
    v_tech_total:=public.round2(v_total*v_state.tech_share);
    v_assistant_total:=public.round2(v_total-v_tech_total);
  elsif n_tech>0 then
    v_tech_total:=v_total;
  elsif n_assist>0 then
    v_assistant_total:=v_total;
  end if;

  if n_tech>0 then v_tech_per:=public.round2(v_tech_total/n_tech); end if;
  if n_assist>0 then v_assistant_per:=public.round2(v_assistant_total/n_assist); end if;

  if n_worker>0 then
    v_worker_total:=public.round2(v_meters*v_state.worker_rate_per_meter);
    v_worker_per:=public.round2(v_worker_total/n_worker);
  end if;

  update public.submissions set
    work_date=p_work_date,
    project_id=v_project.id,
    section_id=v_section.id,
    project_name_snapshot=v_project_snapshot,
    section_name_snapshot=v_section_snapshot,
    engineer_names_snapshot=public.names_for_ids(p_engineer_ids),
    technician_names_snapshot=public.names_for_ids(p_technician_ids),
    assistant_names_snapshot=public.names_for_ids(p_assistant_ids),
    worker_names_snapshot=public.names_for_ids(p_worker_ids),
    meters=v_meters,
    price_per_meter=v_price_per_meter,
    total=v_total,
    tech_share_total=v_tech_total,
    tech_share_per_person=v_tech_per,
    assistant_share_total=v_assistant_total,
    assistant_share_per_person=v_assistant_per,
    worker_share_total=v_worker_total,
    worker_share_per_person=v_worker_per,
    technician_count_snapshot=n_tech,
    assistant_count_snapshot=n_assist,
    worker_count_snapshot=n_worker,
    review_status='not_reviewed',
    price_missing=false,
    updated_at=now()
  where id=p_submission_id;

  delete from public.submission_people where submission_id=p_submission_id;

  perform private.insert_submission_people(p_submission_id,p_engineer_ids,'engineer',0);
  perform private.insert_submission_people(p_submission_id,p_technician_ids,'technician',v_tech_total);
  perform private.insert_submission_people(p_submission_id,p_assistant_ids,'assistant',v_assistant_total);
  perform private.insert_submission_people(p_submission_id,p_worker_ids,'worker',v_worker_total);

  insert into public.audit_log(user_id,action,entity_type,entity_id,details)
  values(
    v_uid,'update','submission',p_submission_id::text,
    jsonb_build_object(
      'before',to_jsonb(v_old),
      'before_people',coalesce(v_before_people,'[]'::jsonb),
      'after',jsonb_build_object(
        'work_date',p_work_date,'project',v_project_snapshot,'section',v_section_snapshot,
        'meters',v_meters,'price_per_meter',v_price_per_meter,'review_status','not_reviewed'
      )
    )
  );

  return jsonb_build_object(
    'ok',true,'id',p_submission_id,
    'total',v_total,'price_per_meter',v_price_per_meter,
    'review_status','not_reviewed'
  );
end
$function$;

CREATE OR REPLACE FUNCTION private.update_productivity_submission(p_submission_id uuid, p_work_date date, p_project_name text, p_section_name text, p_meters numeric, p_engineer_ids uuid[], p_technician_ids uuid[], p_assistant_ids uuid[], p_worker_ids uuid[], p_expected_updated_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_current_updated_at timestamptz;
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null or not exists (
    select 1 from public.profiles
    where user_id = v_uid and app_role='admin'
  ) then
    raise exception 'صلاحية Admin مطلوبة للتعديل';
  end if;

  select updated_at
  into v_current_updated_at
  from public.submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'العملية غير موجودة';
  end if;

  if p_expected_updated_at is not null
     and v_current_updated_at is distinct from p_expected_updated_at then
    raise exception 'تم تعديل العملية بواسطة مستخدم آخر. أعد فتح العملية ثم جرّب مرة أخرى';
  end if;

  return public.update_productivity_submission(
    p_submission_id,
    p_work_date,
    p_project_name,
    p_section_name,
    p_meters,
    p_engineer_ids,
    p_technician_ids,
    p_assistant_ids,
    p_worker_ids
  );
end
$function$;

CREATE OR REPLACE FUNCTION private.enforce_submission_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_s public.submissions;
  v_tech_count integer := 0;
  v_assistant_count integer := 0;
  v_worker_count integer := 0;
  v_engineer_sum numeric := 0;
  v_tech_sum numeric := 0;
  v_assistant_sum numeric := 0;
  v_worker_sum numeric := 0;
  v_bad_roles integer := 0;
  v_bad_group_sizes integer := 0;
begin
  if tg_table_name = 'submissions' then
    v_id := coalesce(new.id, old.id);
  else
    v_id := coalesce(new.submission_id, old.submission_id);
  end if;

  select * into v_s
  from public.submissions
  where id = v_id;

  if not found then
    return null;
  end if;

  if v_s.total <> public.round2(v_s.meters * v_s.price_per_meter) then
    raise exception 'فشل تحقق سلامة العملية: الإجمالي لا يساوي الأمتار × سعر المتر';
  end if;

  if v_s.total < 0
     or v_s.tech_share_total < 0
     or v_s.tech_share_per_person < 0
     or v_s.assistant_share_total < 0
     or v_s.assistant_share_per_person < 0
     or v_s.worker_share_total < 0
     or v_s.worker_share_per_person < 0 then
    raise exception 'فشل تحقق سلامة العملية: توجد قيمة مالية سالبة';
  end if;

  select
    count(*) filter (where sp.role = 'technician')::int,
    count(*) filter (where sp.role = 'assistant')::int,
    count(*) filter (where sp.role = 'worker')::int,
    coalesce(sum(sp.share_amount) filter (where sp.role = 'engineer'), 0),
    coalesce(sum(sp.share_amount) filter (where sp.role = 'technician'), 0),
    coalesce(sum(sp.share_amount) filter (where sp.role = 'assistant'), 0),
    coalesce(sum(sp.share_amount) filter (where sp.role = 'worker'), 0),
    count(*) filter (where p.id is null or public.person_role_on(p.id,v_s.work_date) is distinct from sp.role)
  into
    v_tech_count,
    v_assistant_count,
    v_worker_count,
    v_engineer_sum,
    v_tech_sum,
    v_assistant_sum,
    v_worker_sum,
    v_bad_roles
  from public.submission_people sp
  left join public.people p on p.id = sp.person_id
  where sp.submission_id = v_id;

  select count(*) into v_bad_group_sizes
  from public.submission_people sp
  where sp.submission_id = v_id
    and sp.group_size <> (
      select count(*)::int
      from public.submission_people same_role
      where same_role.submission_id = v_id
        and same_role.role = sp.role
    );

  if v_bad_roles > 0 then
    raise exception 'فشل تحقق سلامة العملية: يوجد شخص بدور غير مطابق';
  end if;

  if v_bad_group_sizes > 0 then
    raise exception 'فشل تحقق سلامة العملية: حجم المجموعة لا يطابق عدد المشاركين';
  end if;

  if v_engineer_sum <> 0 then
    raise exception 'فشل تحقق سلامة العملية: نصيب المهندس يجب أن يساوي صفر';
  end if;

  if v_s.technician_count_snapshot <> v_tech_count
     or v_s.assistant_count_snapshot <> v_assistant_count
     or v_s.worker_count_snapshot <> v_worker_count then
    raise exception 'فشل تحقق سلامة العملية: عدد أفراد الفريق لا يطابق Snapshot العملية';
  end if;

  if v_s.tech_share_total <> v_tech_sum
     or v_s.assistant_share_total <> v_assistant_sum
     or v_s.worker_share_total <> v_worker_sum then
    raise exception 'فشل تحقق سلامة العملية: مجموع أنصبة الأفراد لا يطابق إجمالي المجموعة';
  end if;

  if (v_tech_count = 0 and (v_s.tech_share_total <> 0 or v_s.tech_share_per_person <> 0))
     or (v_tech_count > 0 and v_s.tech_share_per_person <> public.round2(v_s.tech_share_total / v_tech_count)) then
    raise exception 'فشل تحقق سلامة العملية: نصيب الفني للفرد غير متوافق';
  end if;

  if (v_assistant_count = 0 and (v_s.assistant_share_total <> 0 or v_s.assistant_share_per_person <> 0))
     or (v_assistant_count > 0 and v_s.assistant_share_per_person <> public.round2(v_s.assistant_share_total / v_assistant_count)) then
    raise exception 'فشل تحقق سلامة العملية: نصيب المساعد للفرد غير متوافق';
  end if;

  if (v_worker_count = 0 and (v_s.worker_share_total <> 0 or v_s.worker_share_per_person <> 0))
     or (v_worker_count > 0 and v_s.worker_share_per_person <> public.round2(v_s.worker_share_total / v_worker_count)) then
    raise exception 'فشل تحقق سلامة العملية: نصيب العامل للفرد غير متوافق';
  end if;

  if v_tech_count > 0 and v_assistant_count > 0
     and (v_s.tech_share_total + v_s.assistant_share_total) <> v_s.total then
    raise exception 'فشل تحقق سلامة العملية: توزيع الفنيين والمساعدين لا يساوي إجمالي العملية';
  elsif v_tech_count > 0 and v_assistant_count = 0
     and v_s.tech_share_total <> v_s.total then
    raise exception 'فشل تحقق سلامة العملية: إجمالي نصيب الفنيين غير متوافق';
  elsif v_assistant_count > 0 and v_tech_count = 0
     and v_s.assistant_share_total <> v_s.total then
    raise exception 'فشل تحقق سلامة العملية: إجمالي نصيب المساعدين غير متوافق';
  elsif v_tech_count = 0 and v_assistant_count = 0
     and (v_s.tech_share_total <> 0 or v_s.assistant_share_total <> 0) then
    raise exception 'فشل تحقق سلامة العملية: توجد أنصبة بدون فنيين أو مساعدين';
  end if;

  return null;
end
$function$;
CREATE OR REPLACE FUNCTION private.admin_save_person(p_id uuid, p_name text, p_role person_role, p_active boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_old public.people;
  v_new public.people;
  v_has_history boolean := false;
  v_clean_name text := btrim(coalesce(p_name, ''));
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null or not exists(
    select 1 from public.profiles
    where user_id = v_uid and app_role = 'admin'
  ) then
    raise exception 'صلاحية Admin مطلوبة';
  end if;

  if v_clean_name = '' then
    raise exception 'الاسم مطلوب';
  end if;

  if p_id is null then
    insert into public.people(name, role, active)
    values(v_clean_name, p_role, coalesce(p_active, true))
    returning * into v_new;

    v_id := v_new.id;

    insert into public.audit_log(user_id, action, entity_type, entity_id, details)
    values(v_uid, 'create', 'person', v_id::text,
      jsonb_build_object('after', to_jsonb(v_new), 'reversible', false));
  else
    select * into v_old
    from public.people
    where id = p_id;

    if not found then
      raise exception 'الشخص غير موجود';
    end if;

    if v_old.role is distinct from p_role then
      select
        exists(select 1 from public.submission_people where person_id = p_id)
        or exists(select 1 from public.attendance_absence_log where person_id = p_id)
        or exists(select 1 from public.attendance_notes where person_id = p_id)
      into v_has_history;
    end if;

    if v_old.role is distinct from p_role and (v_has_history or exists(select 1 from public.person_role_promotions where person_id=p_id)) then
      raise exception 'استخدم خيار الترقية بتاريخ سريان للحفاظ على التاريخ المالي';
    end if;

    if v_old.role is distinct from p_role and v_has_history then
      if exists(
        select 1 from public.people
        where id <> p_id and name = v_clean_name and role = p_role
      ) then
        raise exception 'يوجد بالفعل سجل بنفس الاسم والدور الجديد. راجع السجل الموجود قبل تغيير الدور';
      end if;

      update public.people
      set active = false,
          updated_at = now()
      where id = p_id;

      insert into public.people(name, role, active)
      values(v_clean_name, p_role, coalesce(p_active, true))
      returning * into v_new;

      v_id := v_new.id;

      insert into public.audit_log(user_id, action, entity_type, entity_id, details)
      values(
        v_uid,
        'role_transition',
        'person',
        p_id::text,
        jsonb_build_object(
          'before', to_jsonb(v_old),
          'after', to_jsonb(v_new),
          'new_person_id', v_new.id,
          'history_preserved_on_person_id', p_id,
          'reversible', false
        )
      );
    else
      update public.people
      set name = v_clean_name,
          role = p_role,
          active = coalesce(p_active, true),
          updated_at = now()
      where id = p_id
      returning * into v_new;

      v_id := v_new.id;

      insert into public.audit_log(user_id, action, entity_type, entity_id, details)
      values(v_uid, 'update', 'person', v_id::text,
        jsonb_build_object('before', to_jsonb(v_old), 'after', to_jsonb(v_new), 'reversible', false));
    end if;
  end if;

  return v_id;
exception
  when unique_violation then
    raise exception 'الاسم موجود بالفعل في نفس الدور';
end
$function$;
CREATE OR REPLACE FUNCTION private.admin_delete_person(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_person public.people;
  v_usage bigint := 0;
  v_absence bigint := 0;
  v_notes bigint := 0;
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null or not exists (
    select 1 from public.profiles
    where user_id = v_uid and app_role = 'admin'
  ) then
    raise exception 'صلاحية Admin مطلوبة';
  end if;

  select * into v_person from public.people where id = p_id;
  if not found then raise exception 'الشخص غير موجود'; end if;

  select count(*) into v_usage
  from public.submission_people
  where person_id = p_id;

  select count(*) into v_absence
  from public.attendance_absence_log
  where person_id = p_id;

  select count(*) into v_notes
  from public.attendance_notes
  where person_id = p_id;

  if v_usage > 0 or v_absence > 0 or v_notes > 0 or exists(select 1 from public.person_role_promotions where person_id=p_id) then
    return jsonb_build_object(
      'ok', false,
      'blocked', true,
      'reason', 'historical_links',
      'name', v_person.name,
      'submission_links', v_usage,
      'absence_links', v_absence,
      'note_links', v_notes
    );
  end if;

  delete from public.people where id = p_id;

  insert into public.audit_log(user_id, action, entity_type, entity_id, details)
  values (
    v_uid, 'delete', 'person', p_id::text,
    jsonb_build_object('name', v_person.name, 'role', v_person.role)
  );

  return jsonb_build_object('ok', true, 'deleted', true, 'name', v_person.name);
end
$function$;
CREATE OR REPLACE FUNCTION private.delete_productivity_submission(p_submission_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_old public.submissions;
  v_people jsonb;
  v_note text := '';
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null or not exists(
    select 1 from public.profiles where user_id=v_uid and app_role='admin'
  ) then
    raise exception 'صلاحية Admin مطلوبة للحذف';
  end if;

  select * into v_old from public.submissions where id=p_submission_id;
  if not found then raise exception 'العملية غير موجودة'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id',sp.person_id,
    'role',sp.role,
    'share_amount',sp.share_amount,
    'group_size',sp.group_size
  ) order by sp.role,sp.person_id),'[]'::jsonb)
  into v_people
  from public.submission_people sp
  where sp.submission_id=p_submission_id;

  select coalesce(note,'') into v_note
  from public.submission_notes
  where submission_id=p_submission_id;

  delete from public.submissions where id=p_submission_id;

  insert into public.audit_log(user_id,action,entity_type,entity_id,details)
  values(
    v_uid,'delete','submission',p_submission_id::text,
    jsonb_build_object(
      'submission',to_jsonb(v_old),
      'people',coalesce(v_people,'[]'::jsonb),
      'note',coalesce(v_note,'')
    )
  );

  return jsonb_build_object('ok',true,'id',p_submission_id);
end
$function$;
CREATE OR REPLACE FUNCTION private.admin_restore_audit_event(p_audit_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_event public.audit_log;
  v_before jsonb;
  v_sub jsonb;
  v_people jsonb;
  v_item jsonb;
  v_note text;
  v_name text;
  v_person_id uuid;
  v_count int;
  v_inserted int;
  v_role public.person_role;
begin
  perform pg_advisory_xact_lock_shared(20261207, 1);
  if v_uid is null or not exists(
    select 1 from public.profiles where user_id=v_uid and app_role='admin'
  ) then
    raise exception 'صلاحية Admin مطلوبة للاسترجاع';
  end if;

  select * into v_event
  from public.audit_log
  where id=p_audit_id;

  if not found then raise exception 'سجل التعديل غير موجود'; end if;
  if v_event.details ? 'promotion_id' then raise exception 'لا يمكن استرجاع توزيع ترقية منفردًا؛ يجب الحفاظ على تاريخ الدور الوظيفي'; end if;
  if v_event.entity_type <> 'submission' then raise exception 'الاسترجاع متاح لعمليات الإنتاجية فقط'; end if;

  if exists(
    select 1 from public.audit_log
    where action='restore'
      and details->>'original_audit_id'=p_audit_id::text
  ) then
    raise exception 'تم استرجاع هذا التعديل بالفعل';
  end if;

  if v_event.action='update' and exists(
    select 1 from public.audit_log a
    where a.entity_type=v_event.entity_type and a.entity_id=v_event.entity_id
      and a.id>p_audit_id and a.action in ('update','delete','review_status','restore')
  ) then
    raise exception 'يوجد تعديل أحدث على العملية. استرجع الأحدث أولًا';
  end if;

  if v_event.action='review_status' and exists(
    select 1 from public.audit_log a
    where a.entity_type=v_event.entity_type and a.entity_id=v_event.entity_id
      and a.id>p_audit_id and a.action in ('review_status','delete','restore')
  ) then
    raise exception 'يوجد تغيير مراجعة أحدث. استرجع الأحدث أولًا';
  end if;

  if v_event.action='update_note' and exists(
    select 1 from public.audit_log a
    where a.entity_type=v_event.entity_type and a.entity_id=v_event.entity_id
      and a.id>p_audit_id and a.action in ('update_note','delete','restore')
  ) then
    raise exception 'يوجد تعديل ملاحظة أحدث. استرجع الأحدث أولًا';
  end if;

  if v_event.action='update' and v_event.details ? 'before' then
    v_before:=v_event.details->'before';

    if not exists(select 1 from public.submissions where id=v_event.entity_id::uuid) then
      raise exception 'العملية الأصلية غير موجودة حاليًا';
    end if;

    update public.submissions set
      work_date=(v_before->>'work_date')::date,
      project_id=(v_before->>'project_id')::uuid,
      section_id=(v_before->>'section_id')::uuid,
      project_name_snapshot=coalesce(v_before->>'project_name_snapshot',''),
      section_name_snapshot=coalesce(v_before->>'section_name_snapshot',''),
      engineer_names_snapshot=coalesce(v_before->>'engineer_names_snapshot',''),
      technician_names_snapshot=coalesce(v_before->>'technician_names_snapshot',''),
      assistant_names_snapshot=coalesce(v_before->>'assistant_names_snapshot',''),
      worker_names_snapshot=coalesce(v_before->>'worker_names_snapshot',''),
      meters=coalesce((v_before->>'meters')::numeric,0),
      price_per_meter=coalesce((v_before->>'price_per_meter')::numeric,0),
      total=coalesce((v_before->>'total')::numeric,0),
      tech_share_total=coalesce((v_before->>'tech_share_total')::numeric,0),
      tech_share_per_person=coalesce((v_before->>'tech_share_per_person')::numeric,0),
      assistant_share_total=coalesce((v_before->>'assistant_share_total')::numeric,0),
      assistant_share_per_person=coalesce((v_before->>'assistant_share_per_person')::numeric,0),
      worker_share_total=coalesce((v_before->>'worker_share_total')::numeric,0),
      worker_share_per_person=coalesce((v_before->>'worker_share_per_person')::numeric,0),
      technician_count_snapshot=coalesce((v_before->>'technician_count_snapshot')::int,0),
      assistant_count_snapshot=coalesce((v_before->>'assistant_count_snapshot')::int,0),
      worker_count_snapshot=coalesce((v_before->>'worker_count_snapshot')::int,0),
      review_status=coalesce((v_before->>'review_status')::public.review_status,'not_reviewed'::public.review_status),
      price_missing=coalesce((v_before->>'price_missing')::boolean,false),
      updated_at=now()
    where id=v_event.entity_id::uuid;

    delete from public.submission_people where submission_id=v_event.entity_id::uuid;

    if v_event.details ? 'before_people' then
      v_people:=coalesce(v_event.details->'before_people','[]'::jsonb);
      for v_item in select value from jsonb_array_elements(v_people)
      loop
        insert into public.submission_people(submission_id,person_id,role,share_amount,group_size)
        values(
          v_event.entity_id::uuid,
          (v_item->>'person_id')::uuid,
          (v_item->>'role')::public.person_role,
          coalesce((v_item->>'share_amount')::numeric,0),
          greatest(coalesce((v_item->>'group_size')::int,1),1)
        );
      end loop;
    else
      foreach v_role in array array['engineer','technician','assistant','worker']::public.person_role[] loop
      v_count:=0;
      v_inserted:=0;
      for v_name in
        select btrim(x)
        from regexp_split_to_table(
          coalesce(
            case v_role
              when 'engineer' then v_before->>'engineer_names_snapshot'
              when 'technician' then v_before->>'technician_names_snapshot'
              when 'assistant' then v_before->>'assistant_names_snapshot'
              when 'worker' then v_before->>'worker_names_snapshot'
            end,''
          ),
          '\s*،\s*'
        ) x
        where btrim(x)<>''
      loop
        v_count:=v_count+1;
      end loop;

      for v_name in
        select btrim(x)
        from regexp_split_to_table(
          coalesce(
            case v_role
              when 'engineer' then v_before->>'engineer_names_snapshot'
              when 'technician' then v_before->>'technician_names_snapshot'
              when 'assistant' then v_before->>'assistant_names_snapshot'
              when 'worker' then v_before->>'worker_names_snapshot'
            end,''
          ),
          '\s*،\s*'
        ) x
        where btrim(x)<>''
      loop
        select id into v_person_id
        from public.people
        where public.person_role_on(id,(v_before->>'work_date')::date)=v_role and name=v_name
        order by active desc
        limit 1;

        if v_person_id is not null then
          insert into public.submission_people(submission_id,person_id,role,share_amount,group_size)
          values(
            v_event.entity_id::uuid,
            v_person_id,
            v_role,
            case v_role
              when 'technician' then coalesce((v_before->>'tech_share_per_person')::numeric,0)
              when 'assistant' then coalesce((v_before->>'assistant_share_per_person')::numeric,0)
              when 'worker' then coalesce((v_before->>'worker_share_per_person')::numeric,0)
              else 0
            end,
            greatest(v_count,1)
          );
          v_inserted:=v_inserted+1;
        end if;
        v_person_id:=null;
      end loop;
      if v_inserted<>v_count then
        raise exception 'تعذر استرجاع الفريق القديم بالكامل لأن بعض الأسماء تغيرت أو لم تعد موجودة';
      end if;
      end loop;
    end if;

  elsif v_event.action='delete' and v_event.details ? 'submission' then
    if exists(select 1 from public.submissions where id=v_event.entity_id::uuid) then
      raise exception 'العملية موجودة بالفعل';
    end if;

    v_sub:=v_event.details->'submission';

    insert into public.submissions(
      id,submitted_at,work_date,project_id,section_id,
      project_name_snapshot,section_name_snapshot,
      meters,price_per_meter,total,
      tech_share_total,tech_share_per_person,
      assistant_share_total,assistant_share_per_person,
      worker_share_total,worker_share_per_person,
      review_status,price_missing,created_by,source,
      legacy_source,legacy_row_number,raw_legacy,updated_at,
      technician_count_snapshot,assistant_count_snapshot,worker_count_snapshot,
      engineer_names_snapshot,technician_names_snapshot,assistant_names_snapshot,worker_names_snapshot
    ) values(
      v_event.entity_id::uuid,
      coalesce((v_sub->>'submitted_at')::timestamptz,now()),
      (v_sub->>'work_date')::date,
      (v_sub->>'project_id')::uuid,
      (v_sub->>'section_id')::uuid,
      coalesce(v_sub->>'project_name_snapshot',''),
      coalesce(v_sub->>'section_name_snapshot',''),
      coalesce((v_sub->>'meters')::numeric,0),
      coalesce((v_sub->>'price_per_meter')::numeric,0),
      coalesce((v_sub->>'total')::numeric,0),
      coalesce((v_sub->>'tech_share_total')::numeric,0),
      coalesce((v_sub->>'tech_share_per_person')::numeric,0),
      coalesce((v_sub->>'assistant_share_total')::numeric,0),
      coalesce((v_sub->>'assistant_share_per_person')::numeric,0),
      coalesce((v_sub->>'worker_share_total')::numeric,0),
      coalesce((v_sub->>'worker_share_per_person')::numeric,0),
      coalesce((v_sub->>'review_status')::public.review_status,'not_reviewed'::public.review_status),
      coalesce((v_sub->>'price_missing')::boolean,false),
      case
        when nullif(v_sub->>'created_by','') is not null
         and exists(select 1 from auth.users where id=(v_sub->>'created_by')::uuid)
        then (v_sub->>'created_by')::uuid
        else null
      end,
      coalesce(v_sub->>'source','restore'),
      v_sub->>'legacy_source',
      nullif(v_sub->>'legacy_row_number','')::int,
      v_sub->'raw_legacy',
      now(),
      coalesce((v_sub->>'technician_count_snapshot')::int,0),
      coalesce((v_sub->>'assistant_count_snapshot')::int,0),
      coalesce((v_sub->>'worker_count_snapshot')::int,0),
      coalesce(v_sub->>'engineer_names_snapshot',''),
      coalesce(v_sub->>'technician_names_snapshot',''),
      coalesce(v_sub->>'assistant_names_snapshot',''),
      coalesce(v_sub->>'worker_names_snapshot','')
    );

    v_people:=coalesce(v_event.details->'people','[]'::jsonb);
    for v_item in select value from jsonb_array_elements(v_people)
    loop
      insert into public.submission_people(submission_id,person_id,role,share_amount,group_size)
      values(
        v_event.entity_id::uuid,
        (v_item->>'person_id')::uuid,
        (v_item->>'role')::public.person_role,
        coalesce((v_item->>'share_amount')::numeric,0),
        coalesce((v_item->>'group_size')::int,1)
      )
      on conflict do nothing;
    end loop;

    v_note:=coalesce(v_event.details->>'note','');
    if v_note<>'' then
      insert into public.submission_notes(submission_id,note,updated_by)
      values(v_event.entity_id::uuid,v_note,v_uid)
      on conflict(submission_id) do update
        set note=excluded.note,updated_by=excluded.updated_by,updated_at=now();
    end if;

  elsif v_event.action='review_status' and v_event.details ? 'before' then
    update public.submissions
    set review_status=(v_event.details->>'before')::public.review_status,
        updated_at=now()
    where id=v_event.entity_id::uuid;
    if not found then raise exception 'العملية الأصلية غير موجودة'; end if;

  elsif v_event.action='update_note' and v_event.details ? 'before' then
    if not exists(select 1 from public.submissions where id=v_event.entity_id::uuid) then
      raise exception 'العملية الأصلية غير موجودة';
    end if;
    insert into public.submission_notes(submission_id,note,updated_by)
    values(v_event.entity_id::uuid,coalesce(v_event.details->>'before',''),v_uid)
    on conflict(submission_id) do update
      set note=excluded.note,updated_by=excluded.updated_by,updated_at=now();

  else
    raise exception 'هذا السجل قديم أو غير قابل للاسترجاع بأمان';
  end if;

  insert into public.audit_log(user_id,action,entity_type,entity_id,details)
  values(
    v_uid,'restore',v_event.entity_type,v_event.entity_id,
    jsonb_build_object(
      'original_audit_id',p_audit_id,
      'restored_action',v_event.action,
      'reversible',false
    )
  );

  return jsonb_build_object('ok',true,'audit_id',p_audit_id,'entity_id',v_event.entity_id);
end
$function$;
CREATE OR REPLACE FUNCTION private.enrich_audit_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_submission jsonb;
  v_people jsonb;
  v_note text;
begin
  if new.entity_type = 'submission' and new.entity_id is not null then
    if new.action in ('create','update') then
      select to_jsonb(s) into v_submission
      from public.submissions s
      where s.id = new.entity_id::uuid;

      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id',sp.person_id,
        'role',sp.role,
        'share_amount',sp.share_amount,
        'group_size',sp.group_size
      ) order by sp.role,sp.person_id),'[]'::jsonb)
      into v_people
      from public.submission_people sp
      where sp.submission_id = new.entity_id::uuid;

      select coalesce(sn.note,'') into v_note
      from public.submission_notes sn
      where sn.submission_id = new.entity_id::uuid;

      new.details := coalesce(new.details,'{}'::jsonb)
        || jsonb_build_object(
          'after_full',coalesce(v_submission,'{}'::jsonb),
          'after_people',coalesce(v_people,'[]'::jsonb),
          'after_note',coalesce(v_note,''),
          'reversible',new.action='update' and not (coalesce(new.details,'{}'::jsonb) ? 'promotion_id')
        );
    elsif new.action = 'delete' then
      new.details := coalesce(new.details,'{}'::jsonb)
        || jsonb_build_object('reversible',(new.details ? 'submission'));
    elsif new.action in ('review_status','update_note') then
      new.details := coalesce(new.details,'{}'::jsonb)
        || jsonb_build_object(
          'reversible',
          (new.details ? 'before') and (new.details ? 'after')
        );
    end if;
  end if;
  return new;
end
$function$;
CREATE OR REPLACE FUNCTION public.attendance_for_cycle(p_month_key text DEFAULT NULL::text)
 RETURNS TABLE(person_id uuid, person_name text, role person_role, attendance_date date, status text, is_friday boolean, absence_type absence_type, note text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with bounds as(
  select * from public.cycle_bounds(coalesce(p_month_key,public.active_cycle_month_key()))
),
days as(
  select gs::date d from bounds b,generate_series(b.cycle_start,b.cycle_end,interval '1 day')gs
),
people_in_scope as(
  select p.id,p.name,p.role
  from public.people p,bounds b
  where p.active=true
     or exists(
       select 1 from public.submission_people sp
       join public.submissions s on s.id=sp.submission_id
       where sp.person_id=p.id and s.work_date between b.cycle_start and b.cycle_end
     )
     or exists(
       select 1 from public.attendance_absence_log a
       where a.person_id=p.id and a.attendance_date between b.cycle_start and b.cycle_end
     )
     or exists(
       select 1 from public.attendance_notes n
       where n.person_id=p.id and n.attendance_date between b.cycle_start and b.cycle_end
     )
),
worked as(
  select distinct sp.person_id,s.work_date
  from public.submission_people sp
  join public.submissions s on s.id=sp.submission_id
  join bounds b on s.work_date between b.cycle_start and b.cycle_end
)
select p.id,p.name,public.person_role_on(p.id,d.d),d.d,
 case when d.d>public.business_today() then 'upcoming'
      when extract(dow from d.d)=5 then 'present'
      when w.person_id is not null then 'present'
      else 'absent' end,
 extract(dow from d.d)=5,
 case
   when d.d<=public.business_today() and extract(dow from d.d)<>5 and w.person_id is null then a.absence_type
   else null
 end,
 n.note
from people_in_scope p
cross join days d
left join worked w on w.person_id=p.id and w.work_date=d.d
left join public.attendance_absence_log a on a.person_id=p.id and a.attendance_date=d.d
left join public.attendance_notes n on n.person_id=p.id and n.attendance_date=d.d
order by 3,p.name,d.d
$function$;

create or replace view public.v_person_operations with (security_invoker=true) as
select p.id person_id,p.name person_name,sp.role,s.id submission_id,s.work_date,
 s.project_name_snapshot project,s.section_name_snapshot section,s.meters,sp.share_amount,sp.group_size,
 coalesce((select string_agg(p2.name,'، ' order by p2.name) from public.submission_people sp2 join public.people p2 on p2.id=sp2.person_id where sp2.submission_id=s.id and sp2.role=sp.role and sp2.person_id<>sp.person_id),'') partners,
 coalesce(sn.note,'') note
from public.submission_people sp join public.people p on p.id=sp.person_id join public.submissions s on s.id=sp.submission_id
left join public.submission_notes sn on sn.submission_id=s.id;

create or replace function public.person_cycle_stats(p_month_key text default null,p_role public.person_role default null)
returns table(person_id uuid,person_name text,role public.person_role,tasks bigint,meters numeric,earnings numeric,present_days bigint,absent_days bigint,upcoming_days bigint,pool_percent numeric)
language sql stable security invoker set search_path=''
as $$
with b as (select * from public.cycle_bounds(coalesce(p_month_key,public.active_cycle_month_key()))),
prod as (
 select sp.person_id,sp.role,count(*) tasks,coalesce(sum(s.meters),0) meters,coalesce(sum(sp.share_amount),0) earnings
 from public.submission_people sp join public.submissions s on s.id=sp.submission_id,b
 where s.work_date between b.cycle_start and b.cycle_end and (p_role is null or sp.role=p_role)
 group by sp.person_id,sp.role
), att as (
 select a.person_id,a.role,count(*) filter(where a.status='present') present_days,
 count(*) filter(where a.status='absent') absent_days,count(*) filter(where a.status='upcoming') upcoming_days
 from public.attendance_for_cycle(coalesce(p_month_key,public.active_cycle_month_key())) a
 where p_role is null or a.role=p_role group by a.person_id,a.role
), scope as (select prod.person_id,prod.role from prod union select att.person_id,att.role from att),
x as (
 select scope.person_id,p.name person_name,scope.role,coalesce(prod.tasks,0) tasks,coalesce(prod.meters,0) meters,
 coalesce(prod.earnings,0) earnings,coalesce(att.present_days,0) present_days,coalesce(att.absent_days,0) absent_days,
 coalesce(att.upcoming_days,0) upcoming_days
 from scope join public.people p on p.id=scope.person_id
 left join prod on prod.person_id=scope.person_id and prod.role=scope.role
 left join att on att.person_id=scope.person_id and att.role=scope.role
), y as (select x.*,sum(x.earnings) over(partition by x.role) pool from x)
select y.person_id,y.person_name,y.role,y.tasks,public.round2(y.meters),public.round2(y.earnings),
 y.present_days,y.absent_days,y.upcoming_days,
 case when pool>0 then public.round2(y.earnings/pool*100) else 0 end
from y order by y.role,y.earnings desc,y.person_name;
$$;

-- Build an exact deterministic, read-only preview. Current rate rules apply to affected
-- operations only. The original total, price, meters, notes and unrelated groups remain intact.
create or replace function private.person_promotion_preview(p_person_id uuid,p_new_role public.person_role,p_effective_on date)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
 v_uid uuid:=auth.uid();
 v_person public.people;
 v_latest date;
 v_rate numeric;
 v_operations jsonb;
 v_plan jsonb;
begin
 if v_uid is null or not exists(select 1 from public.profiles where user_id=v_uid and app_role='admin') then
   raise exception 'صلاحية Admin مطلوبة للترقية';
 end if;
 select * into v_person from public.people where id=p_person_id;
 if not found or not v_person.active then raise exception 'الشخص غير موجود أو غير نشط'; end if;
 if p_effective_on is null or p_effective_on>public.business_today() then raise exception 'حدد تاريخ ترقية صحيحًا حتى اليوم'; end if;
 if p_new_role is null or array_position(array['worker','assistant','technician','engineer']::public.person_role[],p_new_role)
 <= array_position(array['worker','assistant','technician','engineer']::public.person_role[],v_person.role)
 then raise exception 'اختر دورًا أعلى من الدور الحالي'; end if;
 select max(effective_on) into v_latest from public.person_role_promotions where person_id=p_person_id;
 if v_latest is not null and p_effective_on<=v_latest then raise exception 'تاريخ الترقية يجب أن يكون بعد آخر ترقية'; end if;
 if exists(select 1 from public.people where id<>p_person_id and name=v_person.name and role=p_new_role) then
   raise exception 'يوجد شخص بنفس الاسم في الدور الجديد؛ راجع الاسم قبل الترقية';
 end if;
 select tech_share into v_rate from public.system_state where id=1;
 if v_rate is null or v_rate<0 or v_rate>1 then raise exception 'تعذر تحديد نسب توزيع صحيحة'; end if;
 if exists(select 1 from public.submission_people sp join public.submissions s on s.id=sp.submission_id
    where sp.person_id=p_person_id and s.work_date>=p_effective_on and sp.role<>v_person.role)
 then raise exception 'توجد عمليات بأدوار غير متوافقة مع الدور الحالي؛ راجعها قبل الترقية'; end if;

 with ops as (
   select s.* from public.submissions s join public.submission_people sp on sp.submission_id=s.id
   where sp.person_id=p_person_id and s.work_date>=p_effective_on
 ), base as (
   select o.id,o.total,o.tech_share_total,o.assistant_share_total,o.worker_share_total,
     sp.person_id,p.name,sp.role old_role,case when sp.person_id=p_person_id then p_new_role else sp.role end new_role,
     sp.share_amount old_share,sp.group_size old_size
   from ops o join public.submission_people sp on sp.submission_id=o.id join public.people p on p.id=sp.person_id
 ), counts as (
   select id,count(*) filter(where new_role='technician') nt,count(*) filter(where new_role='assistant') na
   from base group by id
 ), amounts as (
   select b.*,count(*) over(partition by b.id,b.new_role) new_size,
     row_number() over(partition by b.id,b.new_role order by b.person_id) pos,
     case b.new_role
       when 'technician' then case when c.na=0 then b.total else public.round2(b.total*v_rate) end
       when 'assistant' then case when c.nt=0 then b.total else b.total-public.round2(b.total*v_rate) end
       when 'worker' then b.worker_share_total
       else 0 end new_total,
     case b.new_role when 'technician' then b.tech_share_total when 'assistant' then b.assistant_share_total
       when 'worker' then b.worker_share_total else 0 end old_total
   from base b join counts c on c.id=b.id
 ), allocated as (
   select a.*,case when old_role=new_role and old_size=new_size and old_total=new_total then old_share
      else ((round(new_total*100)::bigint/new_size + case when pos<=mod(round(new_total*100)::bigint,new_size) then 1 else 0 end)::numeric/100)::numeric(16,2) end new_share
   from amounts a
 ), teams as (
   select id,
     jsonb_agg(jsonb_build_object('person_id',person_id,'name',name,'role',old_role,'share_amount',old_share,'group_size',old_size) order by person_id) before_people,
     jsonb_agg(jsonb_build_object('person_id',person_id,'name',name,'role',new_role,'share_amount',new_share,'group_size',new_size) order by person_id) after_people
   from allocated group by id
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'work_date',o.work_date,'project',o.project_name_snapshot,
     'section',o.section_name_snapshot,'updated_at',o.updated_at,'total',o.total,
     'before_people',t.before_people,'after_people',t.after_people) order by o.work_date,o.id),'[]'::jsonb)
 into v_operations from ops o join teams t on t.id=o.id;
 v_plan:=jsonb_build_object('person_id',p_person_id,'person_name',v_person.name,'old_role',v_person.role,
   'new_role',p_new_role,'effective_on',p_effective_on,'tech_share',v_rate,'operations',v_operations);
 return v_plan || jsonb_build_object('token',md5(v_plan::text));
end;
$$;
revoke all on function private.person_promotion_preview(uuid,public.person_role,date) from public,anon;
grant execute on function private.person_promotion_preview(uuid,public.person_role,date) to authenticated;
create or replace function public.person_promotion_preview(p_person_id uuid,p_new_role public.person_role,p_effective_on date)
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.person_promotion_preview(p_person_id,p_new_role,p_effective_on); $$;
revoke all on function public.person_promotion_preview(uuid,public.person_role,date) from public,anon;
grant execute on function public.person_promotion_preview(uuid,public.person_role,date) to authenticated;

create or replace function private.apply_person_promotion(p_person_id uuid,p_new_role public.person_role,p_effective_on date,p_preview_token text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 v_plan jsonb;
 v_id bigint;
 v_op jsonb;
 v_before public.submissions;
 v_person public.people;
 v_uid uuid:=auth.uid();
 v_nt integer;
 v_na integer;
 v_nw integer;
 v_tt numeric;
 v_at numeric;
 v_wt numeric;
 v_en text;
 v_tn text;
 v_an text;
 v_wn text;
begin
 if v_uid is null or not exists(select 1 from public.profiles where user_id=v_uid and app_role='admin') then
  raise exception 'صلاحية Admin مطلوبة للترقية';
 end if;
 perform pg_advisory_xact_lock(20261207,1);
 select * into v_person from public.people where id=p_person_id for update;
 if not found then raise exception 'الشخص غير موجود'; end if;
 perform 1 from public.system_state where id=1 for share;
 perform s.id from public.submissions s join public.submission_people sp on sp.submission_id=s.id
 where sp.person_id=p_person_id and s.work_date>=p_effective_on order by s.id for update of s;
 v_plan:=private.person_promotion_preview(p_person_id,p_new_role,p_effective_on);
 if p_preview_token is null or p_preview_token is distinct from v_plan->>'token' then
  raise exception 'تغيرت البيانات منذ المعاينة. أعد المعاينة قبل اعتماد الترقية';
 end if;
 insert into public.person_role_promotions(person_id,effective_on,old_role,new_role,recorded_by)
 values(p_person_id,p_effective_on,v_person.role,p_new_role,v_uid) returning id into v_id;
 update public.people set role=p_new_role where id=p_person_id;

 for v_op in select value from jsonb_array_elements(v_plan->'operations') loop
   select * into strict v_before from public.submissions where id=(v_op->>'id')::uuid;
   update public.submission_people sp
   set role=a.role,share_amount=a.share_amount,group_size=a.group_size
   from jsonb_to_recordset(v_op->'after_people') as a(person_id uuid,role public.person_role,share_amount numeric,group_size int)
   where sp.submission_id=v_before.id and sp.person_id=a.person_id;
   select count(*) filter(where a.role='technician'),count(*) filter(where a.role='assistant'),count(*) filter(where a.role='worker'),
      coalesce(sum(a.share_amount) filter(where a.role='technician'),0),
      coalesce(sum(a.share_amount) filter(where a.role='assistant'),0),
      coalesce(sum(a.share_amount) filter(where a.role='worker'),0),
      coalesce(string_agg(a.name,'، ' order by a.person_id) filter(where a.role='engineer'),''),
      coalesce(string_agg(a.name,'، ' order by a.person_id) filter(where a.role='technician'),''),
      coalesce(string_agg(a.name,'، ' order by a.person_id) filter(where a.role='assistant'),''),
      coalesce(string_agg(a.name,'، ' order by a.person_id) filter(where a.role='worker'),'')
    into v_nt,v_na,v_nw,v_tt,v_at,v_wt,v_en,v_tn,v_an,v_wn
    from jsonb_to_recordset(v_op->'after_people') as a(person_id uuid,name text,role public.person_role,share_amount numeric);
   update public.submissions set
    engineer_names_snapshot=case when 'engineer' in (v_person.role,p_new_role) then v_en else v_before.engineer_names_snapshot end,
    technician_names_snapshot=case when 'technician' in (v_person.role,p_new_role) then v_tn else v_before.technician_names_snapshot end,
    assistant_names_snapshot=case when 'assistant' in (v_person.role,p_new_role) then v_an else v_before.assistant_names_snapshot end,
    worker_names_snapshot=case when 'worker' in (v_person.role,p_new_role) then v_wn else v_before.worker_names_snapshot end,
    technician_count_snapshot=v_nt,assistant_count_snapshot=v_na,worker_count_snapshot=v_nw,
    tech_share_total=v_tt,tech_share_per_person=case when v_nt>0 then public.round2(v_tt/v_nt) else 0 end,
    assistant_share_total=v_at,assistant_share_per_person=case when v_na>0 then public.round2(v_at/v_na) else 0 end,
    worker_share_total=v_wt,worker_share_per_person=case when v_nw>0 then public.round2(v_wt/v_nw) else 0 end,
    review_status='not_reviewed',updated_at=now()
   where id=v_before.id;
   insert into public.audit_log(user_id,action,entity_type,entity_id,details)
   values(v_uid,'update','submission',v_before.id::text,jsonb_build_object('before',to_jsonb(v_before),
     'before_people',v_op->'before_people','promotion_id',v_id,'reason','person_promotion','effective_on',p_effective_on));
 end loop;

 insert into public.audit_log(user_id,action,entity_type,entity_id,details)
 values(v_uid,'promotion','person',p_person_id::text,jsonb_build_object('before',to_jsonb(v_person),
  'after',(select to_jsonb(p) from public.people p where p.id=p_person_id),'promotion_id',v_id,'effective_on',p_effective_on,
  'affected_operations',jsonb_array_length(v_plan->'operations'),'reversible',false));
 return jsonb_build_object('ok',true,'promotion_id',v_id,'affected_operations',jsonb_array_length(v_plan->'operations'));
end;
$$;
revoke all on function private.apply_person_promotion(uuid,public.person_role,date,text) from public,anon;
grant execute on function private.apply_person_promotion(uuid,public.person_role,date,text) to authenticated;
create or replace function public.apply_person_promotion(p_person_id uuid,p_new_role public.person_role,p_effective_on date,p_preview_token text)
returns jsonb language sql security invoker set search_path=''
as $$ select private.apply_person_promotion(p_person_id,p_new_role,p_effective_on,p_preview_token); $$;
revoke all on function public.apply_person_promotion(uuid,public.person_role,date,text) from public,anon;
grant execute on function public.apply_person_promotion(uuid,public.person_role,date,text) to authenticated;
