-- The existing private.guard_project_progress already validates all review dates,
-- including the historical report date. Keep that single authoritative guard.
drop trigger validate_project_review_dates on public.project_progress_records;
drop function private.validate_project_review_dates();
