-- Manual bank statement import (CSV). Run this whole file once in the Supabase SQL editor. Safe to run again.
--
-- What it adds:
--   * bank_connections can now be 'manual' (a statement you upload) as well as 'plaid'.
--   * create_manual_bank_account(...)  makes a manual connection + one bank account linked to a ledger account.
--   * import_bank_rows(...)            loads statement rows into bank_transactions as UNMATCHED, ready for Klara.
--
-- Rules:
--   * Amounts are signed: positive = money IN, negative = money OUT (same as Plaid rows).
--   * Importing the same file twice never duplicates: every row gets a stable id from its account, date,
--     amount, description and its position among identical rows.
--   * Only the owner and admins can do this (same rule as the rest of the books).

-- 1. Allow provider = 'manual' ------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.bank_connections'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%provider%'
  loop
    execute format('alter table public.bank_connections drop constraint %I', c.conname);
  end loop;
  alter table public.bank_connections
    add constraint bank_connections_provider_check check (provider in ('plaid', 'manual'));
end $$;

-- 2. Create a manual bank account ----------------------------------------------------------------
create or replace function public.create_manual_bank_account(
  p_business_id uuid,
  p_institution text,
  p_name text,
  p_mask text,
  p_ledger_account_id uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_conn uuid;
  v_acct uuid;
  v_type text;
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can add a bank account.';
  end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Give the account a name.'; end if;

  select account_type into v_type from public.chart_of_accounts
   where id = p_ledger_account_id and business_id = p_business_id and is_active;
  if v_type is null then raise exception 'Choose an account from your chart for this bank account.'; end if;
  if v_type not in ('asset', 'liability') then
    raise exception 'A bank account links to an asset (like Chequing) or a liability (like a credit card).';
  end if;

  insert into public.bank_connections (business_id, provider, plaid_item_id, institution_name, status)
  values (p_business_id, 'manual', 'manual-' || gen_random_uuid()::text,
          coalesce(nullif(trim(p_institution), ''), 'Manual import'), 'active')
  returning id into v_conn;

  insert into public.bank_accounts (business_id, connection_id, plaid_account_id, name, mask, type, subtype, currency, ledger_account_id)
  values (p_business_id, v_conn, 'manual-' || gen_random_uuid()::text, trim(p_name),
          nullif(trim(p_mask), ''),
          case when v_type = 'liability' then 'credit' else 'depository' end,
          case when v_type = 'liability' then 'credit card' else 'checking' end,
          'CAD', p_ledger_account_id)
  returning id into v_acct;

  return v_acct;
end $$;

-- 3. Import statement rows --------------------------------------------------------------------------
-- p_rows: [{ "date": "2026-11-05", "description": "E-TRANSFER ...", "amount": -125.50 }, ...]
create or replace function public.import_bank_rows(p_bank_account_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_acct public.bank_accounts%rowtype;
  v_provider text;
  v_total integer;
  v_inserted integer;
begin
  select * into v_acct from public.bank_accounts where id = p_bank_account_id;
  if not found then raise exception 'Bank account not found.'; end if;
  if not public.can_edit_books(v_acct.business_id) then
    raise exception 'Only the business owner can import transactions.';
  end if;
  select provider into v_provider from public.bank_connections where id = v_acct.connection_id;
  if v_provider is distinct from 'manual' then
    raise exception 'Statements can only be imported into a manual bank account.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'No rows to import.'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total = 0 then raise exception 'No rows to import.'; end if;
  if v_total > 2000 then raise exception 'Import at most 2,000 rows at a time.'; end if;

  with parsed as (
    select
      ord,
      (r->>'date')::date as posted_date,
      round((r->>'amount')::numeric, 2) as amount,
      left(trim(r->>'description'), 300) as description,
      r as raw
    from jsonb_array_elements(p_rows) with ordinality as t(r, ord)
  ),
  checked as (
    select * from parsed
    where posted_date is not null and amount is not null and amount <> 0
      and coalesce(description, '') <> ''
  ),
  numbered as (
    select *,
      row_number() over (partition by posted_date, amount, lower(description) order by ord) as occurrence
    from checked
  ),
  ins as (
    insert into public.bank_transactions
      (business_id, bank_account_id, plaid_transaction_id, posted_date, amount, currency,
       name, merchant_name, pending, match_status, raw)
    select v_acct.business_id, v_acct.id,
           'manual-' || md5(v_acct.id::text || '|' || posted_date::text || '|' || amount::text || '|' || lower(description) || '|' || occurrence::text),
           posted_date, amount, v_acct.currency, description, null, false, 'unmatched',
           jsonb_build_object('source', 'csv', 'row', raw)
    from numbered
    on conflict (plaid_transaction_id) do nothing
    returning 1
  )
  select count(*) into v_inserted from ins;

  return jsonb_build_object('received', v_total, 'inserted', v_inserted, 'skipped', v_total - v_inserted);
end $$;

-- 4. Permissions -----------------------------------------------------------------------------------------
revoke all on function public.create_manual_bank_account(uuid, text, text, text, uuid) from public, anon;
revoke all on function public.import_bank_rows(uuid, jsonb) from public, anon;
grant execute on function public.create_manual_bank_account(uuid, text, text, text, uuid) to authenticated;
grant execute on function public.import_bank_rows(uuid, jsonb) to authenticated;
