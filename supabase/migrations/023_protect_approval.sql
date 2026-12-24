-- 023: only the admin can approve an account.
--
-- "approved" sits in the settings row, which each account may edit. Without
-- this, someone who signs up could approve themselves by calling the
-- database directly.
--
-- Run it only if check_database.sql says "approval: NOT PROTECTED".
-- Changes no existing data. Safe to run twice. Needs 022 or schema.sql, or
-- just this file (it includes the admin check it uses).

begin;

create or replace function public.is_ledger_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(lower(auth.jwt() ->> 'email') = 'etaxbir@gmail.com', false)
$$;

create or replace function public.protect_settings_approval() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- No signed-in user = the Supabase dashboard / SQL Editor: allowed.
  if auth.uid() is null or public.is_ledger_admin() then return new; end if;
  if tg_op = 'INSERT' then new.approved := false;
  else new.approved := old.approved; end if;
  return new;
end $$;

drop trigger if exists protect_settings_approval on public.settings;
create trigger protect_settings_approval before insert or update on public.settings
  for each row execute function public.protect_settings_approval();

commit;
