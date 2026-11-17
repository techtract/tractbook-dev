-- Accounting ledger: chart of accounts, journal entries, journal lines, balances.
-- Run this whole file once in the Supabase SQL editor.
--
-- Design rules:
--   * Signed-in users can READ their own business's accounting data.
--   * Nobody writes to these tables directly. Every change goes through a function below, so
--     the rules (an entry must balance, a posted entry never changes) cannot be skipped.
--   * Posted entries are permanent. A mistake is fixed by voiding the entry and posting a new one.
--   * Amounts are numeric(14,2). Debit and credit are both zero or positive; a line is one or the other.

-- 1. Chart of accounts -----------------------------------------------------------------------
create table if not exists public.chart_of_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  code text not null,
  name text not null,
  description text,
  account_type text not null
    check (account_type in ('asset','liability','equity','income','cogs','expense')),
  tag text,
  is_system boolean not null default false,
  is_active boolean not null default true,
  ai_confidence numeric(4,3) check (ai_confidence between 0 and 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, code)
);
create index if not exists chart_of_accounts_business_idx on public.chart_of_accounts (business_id, code);

-- 2. Journal entries and lines ---------------------------------------------------------------
create table if not exists public.journal_counters (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  last_number integer not null default 0
);

create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  entry_number text not null,
  entry_date date not null,
  memo text,
  source text not null default 'manual' check (source in ('manual','bank','invoice','expense','system')),
  source_id uuid,
  status text not null default 'draft' check (status in ('draft','posted','void')),
  void_reason text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  posted_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, entry_number)
);
create index if not exists journal_entries_business_date_idx on public.journal_entries (business_id, entry_date desc);

create table if not exists public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.journal_entries(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  account_id uuid not null references public.chart_of_accounts(id) on delete restrict,
  debit numeric(14,2) not null default 0 check (debit >= 0),
  credit numeric(14,2) not null default 0 check (credit >= 0),
  description text,
  sort_order integer not null default 0,
  check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0))
);
create index if not exists journal_lines_entry_idx on public.journal_lines (entry_id);
create index if not exists journal_lines_account_idx on public.journal_lines (account_id);

-- Lines of a posted or void entry can never be changed or removed.
create or replace function public.guard_journal_lines()
returns trigger language plpgsql as $$
declare
  v_status text;
begin
  select status into v_status from public.journal_entries
    where id = coalesce(old.entry_id, new.entry_id);
  if v_status is not null and v_status <> 'draft' then
    raise exception 'A posted journal entry cannot be changed. Void it and post a new one.';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists journal_lines_guard on public.journal_lines;
create trigger journal_lines_guard
  before update or delete on public.journal_lines
  for each row execute function public.guard_journal_lines();

-- 3. Balances (posted entries only) -----------------------------------------------------------
create or replace view public.account_balances
with (security_invoker = true) as
select
  a.id as account_id,
  a.business_id,
  coalesce(sum(l.debit) filter (where e.status = 'posted'), 0)::numeric(14,2) as debit_total,
  coalesce(sum(l.credit) filter (where e.status = 'posted'), 0)::numeric(14,2) as credit_total
from public.chart_of_accounts a
left join public.journal_lines l on l.account_id = a.id
left join public.journal_entries e on e.id = l.entry_id
group by a.id, a.business_id;

-- 4. Row-level security and grants ---------------------------------------------------------------
alter table public.chart_of_accounts enable row level security;
alter table public.journal_counters enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;

drop policy if exists "coa select members" on public.chart_of_accounts;
create policy "coa select members" on public.chart_of_accounts
  for select to authenticated using (
    exists (select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active' and m.business_id = chart_of_accounts.business_id)
  );

drop policy if exists "journal entries select members" on public.journal_entries;
create policy "journal entries select members" on public.journal_entries
  for select to authenticated using (
    exists (select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active' and m.business_id = journal_entries.business_id)
  );

drop policy if exists "journal lines select members" on public.journal_lines;
create policy "journal lines select members" on public.journal_lines
  for select to authenticated using (
    exists (select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active' and m.business_id = journal_lines.business_id)
  );

-- journal_counters has no policies on purpose: only the functions below touch it.

revoke all on public.chart_of_accounts, public.journal_counters, public.journal_entries, public.journal_lines
  from anon, authenticated;
revoke all on public.account_balances from anon, authenticated;
grant select on public.chart_of_accounts, public.journal_entries, public.journal_lines, public.account_balances
  to authenticated;
grant all on public.chart_of_accounts, public.journal_counters, public.journal_entries, public.journal_lines,
  public.account_balances to service_role;

-- 5. Who may change the books: the owner and admins ------------------------------------------------
create or replace function public.can_edit_books(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id and m.user_id = auth.uid() and m.status = 'active'
      and m.role::text in ('owner','admin')
  );
$$;

-- 6. Standard Canadian small-business chart (43 accounts). Safe to run again. -----------------------
create or replace function public.seed_default_chart(p_business_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can set up the chart of accounts.';
  end if;

  insert into public.chart_of_accounts (business_id, code, name, description, account_type, tag, is_system)
  select p_business_id, d.code, d.name, d.description, d.account_type, d.tag, true
  from (values
    ('1010','Chequing Account','Main business bank account','asset','Bank'),
    ('1020','Savings Account','Business savings','asset','Bank'),
    ('1030','Petty Cash','Cash on hand for small purchases','asset','Cash'),
    ('1100','Accounts Receivable','Expected payments from customers','asset','A/R'),
    ('1200','Undeposited Funds','Payments received, not yet deposited','asset','Other Asset'),
    ('1300','Prepaid Expenses','Paid in advance, used over time','asset','Other Asset'),
    ('1400','HST Receivable','Input tax credits you can claim back','asset','Tax'),
    ('1500','Equipment','Computers and equipment you own','asset','Fixed Asset'),
    ('1590','Accumulated Amortization','Total amortization taken on equipment','asset','Fixed Asset'),
    ('2010','Accounts Payable','Outstanding vendor bills','liability','A/P'),
    ('2100','Credit Card Payable','Business credit card balances','liability','Credit Card'),
    ('2200','HST Payable','Sales tax collected, owed to CRA','liability','Tax'),
    ('2300','Payroll Liabilities','CPP and EI employer contributions owing','liability','Payroll'),
    ('2400','Income Tax Payable','Corporate income tax owing','liability','Tax'),
    ('2500','Due to Shareholder','Owner loan outstanding','liability','Shareholder'),
    ('2600','Loans Payable','Bank and other loans','liability','Loan'),
    ('3010','Owner''s Capital','Initial and ongoing owner contributions','equity','Equity'),
    ('3500','Owner Draws and Dividends','Money taken out by the owner','equity','Equity'),
    ('3900','Retained Earnings','Accumulated profit not yet distributed','equity','Equity'),
    ('4010','Service Revenue','Consulting, retainers, project income','income','Income'),
    ('4020','Product Sales','Physical or digital product revenue','income','Income'),
    ('4100','Interest Income','Interest earned on bank balances','income','Income'),
    ('4200','Other Income','Income that does not fit elsewhere','income','Income'),
    ('4300','Foreign Exchange Gain','Gains from currency conversion','income','Income'),
    ('4990','Uncategorized Income','Deposits waiting to be sorted','income','Uncategorized'),
    ('5010','Cost of Goods Sold','Direct cost of products or services delivered','cogs','COGS'),
    ('5020','Contractor Payments','Freelancers and subcontractors','cogs','COGS'),
    ('5030','Materials and Supplies','Materials used to deliver work','cogs','COGS'),
    ('6010','Advertising and Marketing','Google Ads, Meta, social media promotion','expense','Expense'),
    ('6020','Software and Subscriptions','Zoho, Notion, Figma, Adobe, Slack','expense','Expense'),
    ('6040','Web Hosting and Domains','Hostinger, Vercel, GoDaddy','expense','Expense'),
    ('6060','Rent and Workspace','Office lease or co-working space','expense','Expense'),
    ('6090','Meals and Entertainment','Client meetings, team lunches','expense','Expense'),
    ('6110','Professional Fees','Legal, CA / CPA, consulting','expense','Expense'),
    ('6120','Insurance','Business insurance premiums','expense','Expense'),
    ('6130','Office Supplies','Stationery and small office items','expense','Expense'),
    ('6140','Bank Charges and Fees','Monthly bank fees, wire transfer charges','expense','Expense'),
    ('6150','Payment Processing Fees','Stripe, Razorpay, PayPal charges','expense','Expense'),
    ('6160','Travel','Flights, hotels, ground transport','expense','Expense'),
    ('6170','Telephone and Internet','Phone and internet plans','expense','Expense'),
    ('6180','Salaries and Wages','Full-time employee payroll','expense','Expense'),
    ('6190','Payroll Tax - CPP/EI (Employer)','Employer Canada Pension Plan and Employment Insurance','expense','Expense'),
    ('6990','Uncategorized Expense','Spending waiting to be sorted','expense','Uncategorized')
  ) as d(code, name, description, account_type, tag)
  on conflict (business_id, code) do nothing;

  select count(*) into v_count from public.chart_of_accounts where business_id = p_business_id;
  return v_count;
end $$;

-- 7. Add or edit one account ----------------------------------------------------------------------------
create or replace function public.save_account(
  p_business_id uuid,
  p_id uuid,
  p_code text,
  p_name text,
  p_description text,
  p_account_type text,
  p_tag text,
  p_is_active boolean
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can change the chart of accounts.';
  end if;
  if coalesce(trim(p_code), '') = '' or coalesce(trim(p_name), '') = '' then
    raise exception 'An account needs a code and a name.';
  end if;

  if p_id is null then
    insert into public.chart_of_accounts (business_id, code, name, description, account_type, tag, is_active)
    values (p_business_id, trim(p_code), trim(p_name), nullif(trim(p_description), ''), p_account_type, nullif(trim(p_tag), ''), coalesce(p_is_active, true))
    returning id into v_id;
  else
    -- The type of an account that already has entries cannot change: it would rewrite history.
    if exists (select 1 from public.journal_lines where account_id = p_id)
       and exists (select 1 from public.chart_of_accounts where id = p_id and account_type <> p_account_type) then
      raise exception 'This account already has entries, so its type cannot change.';
    end if;
    update public.chart_of_accounts
       set code = trim(p_code), name = trim(p_name), description = nullif(trim(p_description), ''),
           account_type = p_account_type, tag = nullif(trim(p_tag), ''), is_active = coalesce(p_is_active, true),
           updated_at = now()
     where id = p_id and business_id = p_business_id
     returning id into v_id;
    if v_id is null then raise exception 'Account not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Another account already uses the code %.', p_code;
end $$;

-- 8. Create a journal entry. p_lines is a JSON list of {account_id, debit, credit, description}. ----------
create or replace function public.create_journal_entry(
  p_business_id uuid,
  p_entry_date date,
  p_memo text,
  p_lines jsonb,
  p_post boolean default false,
  p_source text default 'manual',
  p_source_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_entry uuid;
  v_number integer;
  v_line jsonb;
  v_debit numeric(14,2);
  v_credit numeric(14,2);
  v_total_debit numeric(14,2) := 0;
  v_total_credit numeric(14,2) := 0;
  v_i integer := 0;
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can write journal entries.';
  end if;
  if p_entry_date is null then raise exception 'A journal entry needs a date.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal entry needs at least two lines.';
  end if;

  -- Check every line before writing anything.
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_debit := round(coalesce((v_line->>'debit')::numeric, 0), 2);
    v_credit := round(coalesce((v_line->>'credit')::numeric, 0), 2);
    if v_debit < 0 or v_credit < 0 or (v_debit > 0 and v_credit > 0) or (v_debit = 0 and v_credit = 0) then
      raise exception 'Each line needs either a debit or a credit amount.';
    end if;
    if not exists (
      select 1 from public.chart_of_accounts
      where id = (v_line->>'account_id')::uuid and business_id = p_business_id and is_active
    ) then
      raise exception 'A line uses an account that is missing or inactive.';
    end if;
    v_total_debit := v_total_debit + v_debit;
    v_total_credit := v_total_credit + v_credit;
  end loop;

  if p_post and v_total_debit <> v_total_credit then
    raise exception 'Debits (%) and credits (%) must be equal before posting.', v_total_debit, v_total_credit;
  end if;

  insert into public.journal_counters (business_id, last_number) values (p_business_id, 1)
  on conflict (business_id) do update set last_number = public.journal_counters.last_number + 1
  returning last_number into v_number;

  insert into public.journal_entries (business_id, entry_number, entry_date, memo, source, source_id, status, posted_at)
  values (p_business_id, 'JE-' || lpad(v_number::text, 4, '0'), p_entry_date, nullif(trim(p_memo), ''),
          coalesce(p_source, 'manual'), p_source_id,
          case when p_post then 'posted' else 'draft' end,
          case when p_post then now() else null end)
  returning id into v_entry;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    insert into public.journal_lines (entry_id, business_id, account_id, debit, credit, description, sort_order)
    values (v_entry, p_business_id, (v_line->>'account_id')::uuid,
            round(coalesce((v_line->>'debit')::numeric, 0), 2),
            round(coalesce((v_line->>'credit')::numeric, 0), 2),
            nullif(trim(v_line->>'description'), ''), v_i);
    v_i := v_i + 1;
  end loop;

  return v_entry;
end $$;

-- 9. Post a draft ---------------------------------------------------------------------------------------
create or replace function public.post_journal_entry(p_entry_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_entry public.journal_entries%rowtype;
  v_debit numeric(14,2);
  v_credit numeric(14,2);
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_edit_books(v_entry.business_id) then
    raise exception 'Only the business owner can post journal entries.';
  end if;
  if v_entry.status <> 'draft' then raise exception 'Only a draft can be posted.'; end if;

  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_debit, v_credit
    from public.journal_lines where entry_id = p_entry_id;
  if v_debit = 0 or v_debit <> v_credit then
    raise exception 'Debits (%) and credits (%) must be equal before posting.', v_debit, v_credit;
  end if;

  update public.journal_entries set status = 'posted', posted_at = now() where id = p_entry_id;
end $$;

-- 10. Void a posted entry (kept on record, no longer counted) ----------------------------------------------
create or replace function public.void_journal_entry(p_entry_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_entry public.journal_entries%rowtype;
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_edit_books(v_entry.business_id) then
    raise exception 'Only the business owner can void journal entries.';
  end if;
  if v_entry.status <> 'posted' then raise exception 'Only a posted entry can be voided.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason for voiding.'; end if;

  update public.journal_entries
     set status = 'void', void_reason = trim(p_reason), voided_at = now()
   where id = p_entry_id;
end $$;

-- 11. Delete a draft ------------------------------------------------------------------------------------------
create or replace function public.delete_draft_journal_entry(p_entry_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_entry public.journal_entries%rowtype;
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_edit_books(v_entry.business_id) then
    raise exception 'Only the business owner can delete journal entries.';
  end if;
  if v_entry.status <> 'draft' then raise exception 'Only a draft can be deleted.'; end if;
  delete from public.journal_entries where id = p_entry_id;
end $$;

-- 12. Who may call the functions ---------------------------------------------------------------------------------
revoke all on function public.can_edit_books(uuid) from public, anon;
revoke all on function public.seed_default_chart(uuid) from public, anon;
revoke all on function public.save_account(uuid, uuid, text, text, text, text, text, boolean) from public, anon;
revoke all on function public.create_journal_entry(uuid, date, text, jsonb, boolean, text, uuid) from public, anon;
revoke all on function public.post_journal_entry(uuid) from public, anon;
revoke all on function public.void_journal_entry(uuid, text) from public, anon;
revoke all on function public.delete_draft_journal_entry(uuid) from public, anon;

grant execute on function public.can_edit_books(uuid) to authenticated;
grant execute on function public.seed_default_chart(uuid) to authenticated;
grant execute on function public.save_account(uuid, uuid, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.create_journal_entry(uuid, date, text, jsonb, boolean, text, uuid) to authenticated;
grant execute on function public.post_journal_entry(uuid) to authenticated;
grant execute on function public.void_journal_entry(uuid, text) to authenticated;
grant execute on function public.delete_draft_journal_entry(uuid) to authenticated;
