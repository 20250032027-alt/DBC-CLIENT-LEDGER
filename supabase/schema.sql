-- DBC Client Ledger: full database setup for a NEW Supabase project.
--
-- Supabase -> SQL Editor -> New query -> paste all of this -> Run.
-- It makes every table, column, security rule and storage bucket the app
-- uses. Nothing else needs to be run afterwards.
--
-- DON'T run this on the live database. It would replace security rules that
-- were set up there by hand. For the live database see migrations/README.md.
--
-- Adding a field to the app? Add its column here AND in a new numbered file
-- in migrations/. The app sends every field it has, so a missing column
-- makes that record fail to sync (PGRST204).

-- ============================================================
-- Who the admin is. Same email as ADMIN_EMAIL in src/App.jsx: change both.
-- ============================================================
create or replace function public.is_ledger_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(lower(auth.jwt() ->> 'email') = 'etaxbir@gmail.com', false)
$$;

-- ============================================================
-- Tables. Each row belongs to one account (user_id).
-- Inventory tables point at each other without foreign keys on purpose: the
-- app lets a material or product be deleted while old entries still name it.
-- ============================================================
-- Chart of Accounts
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text,
  name text not null,
  type text not null check (type in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Customers and suppliers
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  company text,
  email text,
  phone text,
  address text,
  tin text,
  type text not null default 'individual',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Journal entries. posted = false is a draft; anything else counts in reports
create table if not exists public.vouchers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  number text not null,
  type text not null default 'general',
  date date,
  reference text,
  memo text,
  client_id uuid references public.clients(id) on delete set null,
  payee text,
  payee_tin text,
  payee_address text,
  posted boolean default true,
  attachments jsonb default '[]'::jsonb,
  entries jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Billing page invoices
create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  number text not null,
  client_id uuid references public.clients(id) on delete set null,
  client_name text,
  date date,
  due_date date,
  paid_date date,
  lines jsonb not null default '[]'::jsonb,
  notes text,
  apply_tax boolean not null default true,
  subtotal numeric not null default 0,
  tax numeric not null default 0,
  total numeric not null default 0,
  status text not null default 'unpaid',
  receivable_account text,
  revenue_account text,
  cash_account text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Saved voucher presets
create table if not exists public.voucher_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  type text not null default 'general',
  memo text,
  entries jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Raw Materials page
create table if not exists public.raw_materials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  unit text not null default 'kg',
  unit_cost numeric,
  opening_stock numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Stock in, adjustments, and what production used
create table if not exists public.raw_material_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  raw_material_id uuid,
  quantity numeric not null default 0,
  date date,
  batch_notes text,
  entry_type text not null default 'intake',
  production_entry_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Finished goods
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  unit text not null default 'pc',
  unit_price numeric,
  opening_stock numeric not null default 0,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Recipes: how much raw material one product uses
create table if not exists public.assembly_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id uuid,
  raw_material_id uuid,
  quantity_per_unit numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Production batches
create table if not exists public.production_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id uuid,
  quantity numeric not null default 0,
  date date,
  batch_notes text,
  is_adjustment boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Sales page invoices (Billing uses "bills")
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reference text,
  reference_no text,
  client text,
  date date,
  channel text,
  payment_type text not null default 'Cash',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Lines of a Sales invoice
create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete cascade,
  product_id uuid,
  quantity numeric not null default 0,
  amount numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Closing Books: each closed period
create table if not exists public.period_closings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  period_start date,
  closed_through date not null,
  retained_earnings_account text,
  net_income numeric not null default 0,
  closing_voucher_id uuid,
  reopened boolean not null default false,
  reopened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per account: company details, tax scheme, passwords (hashed), approval
create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  company text not null default 'My Company',
  address text,
  tin text,
  logo text,
  email text,
  approved boolean not null default false,
  currency text not null default 'PHP',
  tax_scheme text not null default 'vat' check (tax_scheme in ('vat', 'percentage')),
  vat_rate numeric not null default 12,
  percentage_tax_rate numeric not null default 3,
  delete_password text,
  delete_password_hash text,
  pw_salt text,
  voucher_passwords jsonb,
  team_members jsonb default '[]'::jsonb,
  help_assistant_data_enabled boolean default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- "Report a problem" messages sent to the admin
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company text,
  email text,
  page text,
  category text not null default 'bug',
  description text not null,
  selected_text text,
  screenshot_path text,
  screen_info text,
  status text not null default 'new',
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists accounts_user_id_idx on public.accounts(user_id);
create index if not exists clients_user_id_idx on public.clients(user_id);
create index if not exists vouchers_user_id_idx on public.vouchers(user_id);
create index if not exists bills_user_id_idx on public.bills(user_id);
create index if not exists voucher_templates_user_id_idx on public.voucher_templates(user_id);
create index if not exists raw_materials_user_id_idx on public.raw_materials(user_id);
create index if not exists raw_material_entries_user_id_idx on public.raw_material_entries(user_id);
create index if not exists products_user_id_idx on public.products(user_id);
create index if not exists assembly_items_user_id_idx on public.assembly_items(user_id);
create index if not exists production_entries_user_id_idx on public.production_entries(user_id);
create index if not exists invoices_user_id_idx on public.invoices(user_id);
create index if not exists invoice_items_user_id_idx on public.invoice_items(user_id);
create index if not exists period_closings_user_id_idx on public.period_closings(user_id);
create index if not exists reports_user_id_idx on public.reports(user_id);

-- ============================================================
-- Security: each account sees only its own rows; the admin sees all
-- ============================================================
do $$
declare t text; cmd text;
begin
  foreach t in array array['accounts', 'clients', 'vouchers', 'bills', 'voucher_templates', 'raw_materials', 'raw_material_entries', 'products', 'assembly_items', 'production_entries', 'invoices', 'invoice_items', 'period_closings', 'settings'] loop
    execute format('alter table public.%I enable row level security', t);
    foreach cmd in array array['select', 'insert', 'update', 'delete'] loop
      execute format('drop policy if exists %I on public.%I', t || '_' || cmd || '_own', t);
      execute format('create policy %I on public.%I for %s to authenticated %s',
        t || '_' || cmd || '_own', t, cmd,
        case cmd when 'insert' then 'with check (auth.uid() = user_id)'
                 when 'update' then 'using (auth.uid() = user_id) with check (auth.uid() = user_id)'
                 else 'using (auth.uid() = user_id)' end);
    end loop;
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_ledger_admin()) with check (public.is_ledger_admin())',
      t || '_admin_all', t);
  end loop;
end $$;

-- Problem reports: people can send and see their own, only the admin manages them.
alter table public.reports enable row level security;
drop policy if exists "reports_select_own" on public.reports;
create policy "reports_select_own" on public.reports for select to authenticated using (auth.uid() = user_id);
drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own" on public.reports for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "reports_admin_all" on public.reports;
create policy "reports_admin_all" on public.reports for all to authenticated using (public.is_ledger_admin()) with check (public.is_ledger_admin());

grant select, insert, update, delete on all tables in schema public to authenticated;

-- ============================================================
-- Approval: only the admin can approve an account. Without this, a signed-up
-- user could set approved = true on their own settings row.
-- ============================================================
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

-- ============================================================
-- Closing Books: vouchers in a closed period can't be added, changed or deleted
-- ============================================================
create or replace function public.block_closed_period_vouchers() returns trigger
language plpgsql set search_path = '' as $$
declare
  -- Same rule as voucherPeriodDate() in useStore.jsx: the voucher's date,
  -- or the day it was created if it has none.
  old_day date; new_day date; owner uuid;
begin
  -- No signed-in user = the dashboard / SQL Editor (e.g. removing an account).
  if auth.uid() is null then return coalesce(new, old); end if;
  -- Deleting a client only blanks client_id on its vouchers; the accounting
  -- doesn't change, so a closed period shouldn't stop it.
  if tg_op = 'UPDATE' and new.client_id is null
     and to_jsonb(new) - 'client_id' = to_jsonb(old) - 'client_id' then return new; end if;
  if tg_op <> 'INSERT' then old_day := coalesce(old.date, (old.created_at at time zone 'UTC')::date); owner := old.user_id; end if;
  if tg_op <> 'DELETE' then new_day := coalesce(new.date, (new.created_at at time zone 'UTC')::date); owner := new.user_id; end if;
  if exists (
    select 1 from public.period_closings p
    where p.user_id = owner and not p.reopened
      and ((old_day <= p.closed_through and (p.period_start is null or old_day >= p.period_start))
        or (new_day <= p.closed_through and (p.period_start is null or new_day >= p.period_start)))
  ) then
    -- check_violation (23514): the app's sync treats it as final and moves
    -- on. Any other code would be retried forever and block the queue.
    raise exception 'This date is in a closed accounting period. Reopen it in Closing Books first.'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists block_closed_period_vouchers on public.vouchers;
create trigger block_closed_period_vouchers before insert or update or delete on public.vouchers
  for each row execute function public.block_closed_period_vouchers();

-- ============================================================
-- Admin page: database size
-- ============================================================
create or replace function public.admin_database_size() returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ledger_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return pg_catalog.pg_database_size(pg_catalog.current_database());
end $$;
revoke all on function public.admin_database_size() from public, anon;
grant execute on function public.admin_database_size() to authenticated;

-- ============================================================
-- File storage. Private; files are kept under <user id>/...
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit) values
  ('voucher-attachments', 'voucher-attachments', false, 10485760),
  ('report-screenshots', 'report-screenshots', false, 10485760)
on conflict (id) do nothing;

drop policy if exists "voucher_attachments_own" on storage.objects;
create policy "voucher_attachments_own" on storage.objects for all to authenticated
  using (bucket_id = 'voucher-attachments' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_ledger_admin()))
  with check (bucket_id = 'voucher-attachments' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_ledger_admin()));

drop policy if exists "report_screenshots_insert_own" on storage.objects;
create policy "report_screenshots_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'report-screenshots' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "report_screenshots_admin" on storage.objects;
create policy "report_screenshots_admin" on storage.objects for all to authenticated
  using (bucket_id = 'report-screenshots' and public.is_ledger_admin())
  with check (bucket_id = 'report-screenshots' and public.is_ledger_admin());

notify pgrst, 'reload schema';
