-- Extend existing checks without changing historic operational data.
alter table public.sections add constraint section_price_finite
  check (price_per_meter::text not in ('NaN','Infinity','-Infinity'));

alter table public.project_progress_attachments add constraint project_progress_attachment_size_limit
  check (file_size > 0 and file_size <= 15728640);

alter table public.project_progress_records add constraint project_progress_input_lengths
  check ((project_name is null or char_length(project_name) <= 200)
    and (location is null or char_length(location) <= 300));

create function private.validate_project_review_dates()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  today date := public.business_today();
begin
  if tg_op = 'INSERT' then
    if new.review_yahya_date > today or new.review_marina_date > today or new.review_abdelrahman_date > today then
      raise exception using errcode = '23514', message = 'لا يمكن تسجيل تاريخ مراجعة في المستقبل';
    end if;
  else
    if (new.review_yahya_date is distinct from old.review_yahya_date and new.review_yahya_date > today)
       or (new.review_marina_date is distinct from old.review_marina_date and new.review_marina_date > today)
       or (new.review_abdelrahman_date is distinct from old.review_abdelrahman_date and new.review_abdelrahman_date > today) then
      raise exception using errcode = '23514', message = 'لا يمكن تسجيل تاريخ مراجعة في المستقبل';
    end if;
  end if;
  return new;
end
$$;
revoke execute on function private.validate_project_review_dates() from public, anon, authenticated;

create trigger validate_project_review_dates
before insert or update of review_yahya_date, review_marina_date, review_abdelrahman_date
on public.project_progress_records
for each row execute function private.validate_project_review_dates();
