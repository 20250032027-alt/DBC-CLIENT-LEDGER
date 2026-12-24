-- READ-ONLY check: compares the live database with what the app needs.
-- Changes nothing. Supabase -> SQL Editor -> paste -> Run, then read the
-- "result" column. Anything not "ok" is explained in migrations/README.md.

with expected(tbl, cols) as (
  values
    ('accounts', 'id, user_id, code, name, type, description, created_at, updated_at'),
    ('clients', 'id, user_id, name, company, email, phone, address, tin, type, notes, created_at, updated_at'),
    ('vouchers', 'id, user_id, number, type, date, reference, memo, client_id, payee, payee_tin, payee_address, posted, attachments, entries, created_at, updated_at'),
    ('bills', 'id, user_id, number, client_id, client_name, date, due_date, paid_date, lines, notes, apply_tax, subtotal, tax, total, status, receivable_account, revenue_account, cash_account, created_at, updated_at'),
    ('voucher_templates', 'id, user_id, name, type, memo, entries, created_at, updated_at'),
    ('raw_materials', 'id, user_id, name, unit, unit_cost, opening_stock, created_at, updated_at'),
    ('raw_material_entries', 'id, user_id, raw_material_id, quantity, date, batch_notes, entry_type, production_entry_id, created_at, updated_at'),
    ('products', 'id, user_id, name, unit, unit_price, opening_stock, description, created_at, updated_at'),
    ('assembly_items', 'id, user_id, product_id, raw_material_id, quantity_per_unit, created_at, updated_at'),
    ('production_entries', 'id, user_id, product_id, quantity, date, batch_notes, is_adjustment, created_at, updated_at'),
    ('invoices', 'id, user_id, reference, reference_no, client, date, channel, payment_type, notes, created_at, updated_at'),
    ('invoice_items', 'id, user_id, invoice_id, product_id, quantity, amount, created_at, updated_at'),
    ('period_closings', 'id, user_id, period_start, closed_through, retained_earnings_account, net_income, closing_voucher_id, reopened, reopened_at, created_at, updated_at'),
    ('settings', 'user_id, company, address, tin, logo, email, approved, currency, tax_scheme, vat_rate, percentage_tax_rate, delete_password, delete_password_hash, pw_salt, voucher_passwords, team_members, help_assistant_data_enabled, created_at, updated_at'),
    ('reports', 'id, user_id, company, email, page, category, description, selected_text, screenshot_path, screen_info, status, resolved_at, created_at')
),
need as (select tbl, trim(c) as col from expected, unnest(string_to_array(cols, ',')) c),
have as (select table_name::text as tbl, column_name::text as col, is_nullable, column_default
         from information_schema.columns where table_schema = 'public'),
rules as (select tablename::text as tbl, coalesce(qual, '') || coalesce(with_check, '') as body from pg_policies where schemaname = 'public'),
results(sort, item, result) as (
  select 1, 'table ' || e.tbl, 'MISSING' from expected e
    where not exists (select 1 from have h where h.tbl = e.tbl)
  union all
  select 2, 'column ' || n.tbl || '.' || n.col, 'MISSING' from need n
    where exists (select 1 from have h where h.tbl = n.tbl)
      and not exists (select 1 from have h where h.tbl = n.tbl and h.col = n.col)
  union all
  select 3, 'tables and columns', 'ok - all there'
    where not exists (select 1 from need n where not exists (select 1 from have h where h.tbl = n.tbl and h.col = n.col))
  union all
  -- Would make the app fail to save, because it never sends this column.
  select 4, 'column ' || h.tbl || '.' || h.col, 'EXTRA REQUIRED COLUMN - tell Claude' from have h
    where h.tbl in (select tbl from expected) and h.is_nullable = 'NO' and h.column_default is null
      and not exists (select 1 from need n where n.tbl = h.tbl and n.col = h.col)
  union all
  select 5, 'row security on ' || c.relname, 'OFF - accounts can see each other''s data' from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity
      and c.relname in (select tbl from expected)
  union all
  select 5, 'row security on ' || r.tbl, 'OPEN RULE - lets everyone in' from rules r
    where r.tbl in (select tbl from expected) and trim(both '() ' from r.body) in ('true', 'truetrue', 'true)(true')
  union all
  select 5, 'admin access to ' || e.tbl, 'NOT FOUND - no rule mentions the admin' from expected e
    where to_regclass('public.' || e.tbl) is not null
      and not exists (select 1 from rules r where r.tbl = e.tbl and (r.body ilike '%admin%' or r.body ilike '%etaxbir%'))
  union all
  select 6, 'approval', case
    when to_regclass('public.settings') is null then 'MISSING settings table'
    when exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = to_regclass('public.settings') and not t.tgisinternal and p.prosrc ilike '%approved%') then 'ok - protected by a trigger'
    else 'NOT PROTECTED - run 023_protect_approval.sql' end
  union all
  select 7, 'closed-period lock', case
    when exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = to_regclass('public.vouchers') and not t.tgisinternal and p.prosrc ilike '%period_closings%') then 'ok - trigger found' else 'MISSING' end
  union all
  select 8, 'admin database size', case when to_regprocedure('public.admin_database_size()') is null then 'MISSING' else 'ok' end
  union all
  select 9, 'storage bucket ' || b, coalesce((select case when public then 'PUBLIC - should be private' else 'ok' end from storage.buckets where id = b), 'MISSING')
    from unnest(array['voucher-attachments', 'report-screenshots']) b
)
select item, result from results order by sort, item;
