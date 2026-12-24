-- 022: catch-up. Migrations 005 to 021 were run by hand on the live database
-- and never saved in this repo. This one file stands in for all of them.
--
-- Run supabase/check_database.sql first. If it lists nothing as MISSING,
-- you don't need this file.
--
-- Safe on a database with data, and safe to run twice:
--   * only ADDS tables, columns, indexes, buckets that aren't there
--   * never changes or removes an existing column, row or security rule
--   * a table that already has row security on keeps its own rules
-- It runs as one transaction: if anything fails, nothing is changed.

begin;

create or replace function public.is_ledger_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(lower(auth.jwt() ->> 'email') = 'etaxbir@gmail.com', false)
$$;

-- ============================================================
-- Missing tables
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

-- ============================================================
-- Missing columns in tables that already existed
--
-- updated_at first: existing rows get the day they were created, not today.
-- With today's date they'd look newer than an edit still waiting on someone's
-- device, and the app would throw that edit away.
-- ============================================================
do $$
declare t text;
begin
  for t in select c.table_name from information_schema.columns c
           where c.table_schema = 'public' and c.column_name = 'created_at' and c.table_name in ('accounts', 'clients', 'vouchers', 'bills', 'voucher_templates', 'raw_materials', 'raw_material_entries', 'products', 'assembly_items', 'production_entries', 'invoices', 'invoice_items', 'period_closings', 'settings')
             and not exists (select 1 from information_schema.columns u
                             where u.table_schema = 'public' and u.table_name = c.table_name and u.column_name = 'updated_at') loop
    execute format('alter table public.%I add column updated_at timestamptz', t);
    execute format('update public.%I set updated_at = coalesce(created_at, now())', t);
    execute format('alter table public.%I alter column updated_at set default now(), alter column updated_at set not null', t);
  end loop;
end $$;

alter table public.accounts add column if not exists code text;
alter table public.accounts add column if not exists description text;
alter table public.accounts add column if not exists created_at timestamptz not null default now();
alter table public.accounts add column if not exists updated_at timestamptz not null default now();

alter table public.clients add column if not exists company text;
alter table public.clients add column if not exists email text;
alter table public.clients add column if not exists phone text;
alter table public.clients add column if not exists address text;
alter table public.clients add column if not exists tin text;
alter table public.clients add column if not exists type text not null default 'individual';
alter table public.clients add column if not exists notes text;
alter table public.clients add column if not exists created_at timestamptz not null default now();
alter table public.clients add column if not exists updated_at timestamptz not null default now();

alter table public.vouchers add column if not exists type text not null default 'general';
alter table public.vouchers add column if not exists date date;
alter table public.vouchers add column if not exists reference text;
alter table public.vouchers add column if not exists memo text;
alter table public.vouchers add column if not exists client_id uuid references public.clients(id) on delete set null;
alter table public.vouchers add column if not exists payee text;
alter table public.vouchers add column if not exists payee_tin text;
alter table public.vouchers add column if not exists payee_address text;
alter table public.vouchers add column if not exists posted boolean default true;
alter table public.vouchers add column if not exists attachments jsonb default '[]'::jsonb;
alter table public.vouchers add column if not exists entries jsonb not null default '[]'::jsonb;
alter table public.vouchers add column if not exists created_at timestamptz not null default now();
alter table public.vouchers add column if not exists updated_at timestamptz not null default now();

alter table public.bills add column if not exists client_id uuid references public.clients(id) on delete set null;
alter table public.bills add column if not exists client_name text;
alter table public.bills add column if not exists date date;
alter table public.bills add column if not exists due_date date;
alter table public.bills add column if not exists paid_date date;
alter table public.bills add column if not exists lines jsonb not null default '[]'::jsonb;
alter table public.bills add column if not exists notes text;
alter table public.bills add column if not exists apply_tax boolean not null default true;
alter table public.bills add column if not exists subtotal numeric not null default 0;
alter table public.bills add column if not exists tax numeric not null default 0;
alter table public.bills add column if not exists total numeric not null default 0;
alter table public.bills add column if not exists status text not null default 'unpaid';
alter table public.bills add column if not exists receivable_account text;
alter table public.bills add column if not exists revenue_account text;
alter table public.bills add column if not exists cash_account text;
alter table public.bills add column if not exists created_at timestamptz not null default now();
alter table public.bills add column if not exists updated_at timestamptz not null default now();

alter table public.voucher_templates add column if not exists type text not null default 'general';
alter table public.voucher_templates add column if not exists memo text;
alter table public.voucher_templates add column if not exists entries jsonb not null default '[]'::jsonb;
alter table public.voucher_templates add column if not exists created_at timestamptz not null default now();
alter table public.voucher_templates add column if not exists updated_at timestamptz not null default now();

alter table public.raw_materials add column if not exists unit text not null default 'kg';
alter table public.raw_materials add column if not exists unit_cost numeric;
alter table public.raw_materials add column if not exists opening_stock numeric not null default 0;
alter table public.raw_materials add column if not exists created_at timestamptz not null default now();
alter table public.raw_materials add column if not exists updated_at timestamptz not null default now();

alter table public.raw_material_entries add column if not exists raw_material_id uuid;
alter table public.raw_material_entries add column if not exists quantity numeric not null default 0;
alter table public.raw_material_entries add column if not exists date date;
alter table public.raw_material_entries add column if not exists batch_notes text;
alter table public.raw_material_entries add column if not exists entry_type text not null default 'intake';
alter table public.raw_material_entries add column if not exists production_entry_id uuid;
alter table public.raw_material_entries add column if not exists created_at timestamptz not null default now();
alter table public.raw_material_entries add column if not exists updated_at timestamptz not null default now();

alter table public.products add column if not exists unit text not null default 'pc';
alter table public.products add column if not exists unit_price numeric;
alter table public.products add column if not exists opening_stock numeric not null default 0;
alter table public.products add column if not exists description text;
alter table public.products add column if not exists created_at timestamptz not null default now();
alter table public.products add column if not exists updated_at timestamptz not null default now();

alter table public.assembly_items add column if not exists product_id uuid;
alter table public.assembly_items add column if not exists raw_material_id uuid;
alter table public.assembly_items add column if not exists quantity_per_unit numeric not null default 0;
alter table public.assembly_items add column if not exists created_at timestamptz not null default now();
alter table public.assembly_items add column if not exists updated_at timestamptz not null default now();

alter table public.production_entries add column if not exists product_id uuid;
alter table public.production_entries add column if not exists quantity numeric not null default 0;
alter table public.production_entries add column if not exists date date;
alter table public.production_entries add column if not exists batch_notes text;
alter table public.production_entries add column if not exists is_adjustment boolean not null default false;
alter table public.production_entries add column if not exists created_at timestamptz not null default now();
alter table public.production_entries add column if not exists updated_at timestamptz not null default now();

alter table public.invoices add column if not exists reference text;
alter table public.invoices add column if not exists reference_no text;
alter table public.invoices add column if not exists client text;
alter table public.invoices add column if not exists date date;
alter table public.invoices add column if not exists channel text;
alter table public.invoices add column if not exists payment_type text not null default 'Cash';
alter table public.invoices add column if not exists notes text;
alter table public.invoices add column if not exists created_at timestamptz not null default now();
alter table public.invoices add column if not exists updated_at timestamptz not null default now();

alter table public.invoice_items add column if not exists invoice_id uuid references public.invoices(id) on delete cascade;
alter table public.invoice_items add column if not exists product_id uuid;
alter table public.invoice_items add column if not exists quantity numeric not null default 0;
alter table public.invoice_items add column if not exists amount numeric;
alter table public.invoice_items add column if not exists created_at timestamptz not null default now();
alter table public.invoice_items add column if not exists updated_at timestamptz not null default now();

alter table public.period_closings add column if not exists period_start date;
alter table public.period_closings add column if not exists retained_earnings_account text;
alter table public.period_closings add column if not exists net_income numeric not null default 0;
alter table public.period_closings add column if not exists closing_voucher_id uuid;
alter table public.period_closings add column if not exists reopened boolean not null default false;
alter table public.period_closings add column if not exists reopened_at timestamptz;
alter table public.period_closings add column if not exists created_at timestamptz not null default now();
alter table public.period_closings add column if not exists updated_at timestamptz not null default now();

alter table public.settings add column if not exists company text not null default 'My Company';
alter table public.settings add column if not exists address text;
alter table public.settings add column if not exists tin text;
alter table public.settings add column if not exists logo text;
alter table public.settings add column if not exists email text;
alter table public.settings add column if not exists approved boolean not null default false;
alter table public.settings add column if not exists currency text not null default 'PHP';
alter table public.settings add column if not exists tax_scheme text not null default 'vat' check (tax_scheme in ('vat', 'percentage'));
alter table public.settings add column if not exists vat_rate numeric not null default 12;
alter table public.settings add column if not exists percentage_tax_rate numeric not null default 3;
alter table public.settings add column if not exists delete_password text;
alter table public.settings add column if not exists delete_password_hash text;
alter table public.settings add column if not exists pw_salt text;
alter table public.settings add column if not exists voucher_passwords jsonb;
alter table public.settings add column if not exists team_members jsonb default '[]'::jsonb;
alter table public.settings add column if not exists help_assistant_data_enabled boolean default true;
alter table public.settings add column if not exists created_at timestamptz not null default now();
alter table public.settings add column if not exists updated_at timestamptz not null default now();

alter table public.reports add column if not exists company text;
alter table public.reports add column if not exists email text;
alter table public.reports add column if not exists page text;
alter table public.reports add column if not exists category text not null default 'bug';
alter table public.reports add column if not exists selected_text text;
alter table public.reports add column if not exists screenshot_path text;
alter table public.reports add column if not exists screen_info text;
alter table public.reports add column if not exists status text not null default 'new';
alter table public.reports add column if not exists resolved_at timestamptz;
alter table public.reports add column if not exists created_at timestamptz not null default now();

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
-- Security, only for tables that have none (i.e. the ones just made)
-- ============================================================
do $$
declare t text; cmd text;
begin
  foreach t in array array['accounts', 'clients', 'vouchers', 'bills', 'voucher_templates', 'raw_materials', 'raw_material_entries', 'products', 'assembly_items', 'production_entries', 'invoices', 'invoice_items', 'period_closings', 'settings'] loop
    continue when (select relrowsecurity from pg_class where oid = format('public.%I', t)::regclass);
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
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

  if not (select relrowsecurity from pg_class where oid = 'public.reports'::regclass) then
    alter table public.reports enable row level security;
    grant select, insert, update, delete on public.reports to authenticated;
    drop policy if exists "reports_select_own" on public.reports;
    create policy "reports_select_own" on public.reports for select to authenticated using (auth.uid() = user_id);
    drop policy if exists "reports_insert_own" on public.reports;
    create policy "reports_insert_own" on public.reports for insert to authenticated with check (auth.uid() = user_id);
    drop policy if exists "reports_admin_all" on public.reports;
    create policy "reports_admin_all" on public.reports for all to authenticated using (public.is_ledger_admin()) with check (public.is_ledger_admin());
  end if;
end $$;

-- ============================================================
-- Closed-period lock, only if vouchers doesn't have one yet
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

do $$
begin
  if not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = 'public.vouchers'::regclass and not t.tgisinternal and p.prosrc ilike '%period_closings%') then
    create trigger block_closed_period_vouchers before insert or update or delete on public.vouchers
      for each row execute function public.block_closed_period_vouchers();
  end if;
end $$;

-- ============================================================
-- Admin database-size function, only if missing
-- ============================================================
do $do$
begin
  if to_regprocedure('public.admin_database_size()') is null then
    create or replace function public.admin_database_size() returns bigint
    language plpgsql security definer set search_path = '' as $$
    begin
      if not public.is_ledger_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
      return pg_catalog.pg_database_size(pg_catalog.current_database());
    end $$;
    revoke all on function public.admin_database_size() from public, anon;
    grant execute on function public.admin_database_size() to authenticated;
  end if;
end $do$;

-- ============================================================
-- Storage buckets, and rules for a bucket no rule mentions yet
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit) values
  ('voucher-attachments', 'voucher-attachments', false, 10485760),
  ('report-screenshots', 'report-screenshots', false, 10485760)
on conflict (id) do nothing;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                 and coalesce(qual, '') || coalesce(with_check, '') like '%voucher-attachments%') then
    drop policy if exists "voucher_attachments_own" on storage.objects;
    create policy "voucher_attachments_own" on storage.objects for all to authenticated
      using (bucket_id = 'voucher-attachments' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_ledger_admin()))
      with check (bucket_id = 'voucher-attachments' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_ledger_admin()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                 and coalesce(qual, '') || coalesce(with_check, '') like '%report-screenshots%') then
    drop policy if exists "report_screenshots_insert_own" on storage.objects;
    create policy "report_screenshots_insert_own" on storage.objects for insert to authenticated
      with check (bucket_id = 'report-screenshots' and (storage.foldername(name))[1] = auth.uid()::text);
    drop policy if exists "report_screenshots_admin" on storage.objects;
    create policy "report_screenshots_admin" on storage.objects for all to authenticated
      using (bucket_id = 'report-screenshots' and public.is_ledger_admin())
      with check (bucket_id = 'report-screenshots' and public.is_ledger_admin());
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
