-- Agents: Klara the bookkeeper. Run this whole file once in the Supabase SQL editor.
-- Run AFTER 2026-11-17-accounting-ledger.sql and 2026-11-17-bank-feed.sql.
--
-- Rules:
--   * Klara only SUGGESTS. A suggestion becomes a DRAFT journal entry when a person approves it.
--     Nothing reaches the books until that draft is posted by a person.
--   * People read these tables. Only the functions below (and the klara-classify function) write to them.

-- 1. Which bank account maps to which account in the chart (needed to build a journal entry) ----------
alter table public.bank_accounts
  add column if not exists ledger_account_id uuid references public.chart_of_accounts(id) on delete set null;

-- 2. Agent on/off switches -----------------------------------------------------------------------------
create table if not exists public.agent_settings (
  business_id uuid not null references public.businesses(id) on delete cascade,
  agent_key text not null check (agent_key in ('bookkeeper','ar','ap','voice')),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (business_id, agent_key)
);

-- 3. Klara's suggestions: one per bank transaction ----------------------------------------------------------
create table if not exists public.transaction_suggestions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  bank_transaction_id uuid not null unique references public.bank_transactions(id) on delete cascade,
  account_id uuid references public.chart_of_accounts(id) on delete set null,
  confidence numeric(4,3) not null check (confidence between 0 and 1),
  source text not null default 'ai' check (source in ('history','ai')),
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  journal_entry_id uuid references public.journal_entries(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists transaction_suggestions_business_status_idx
  on public.transaction_suggestions (business_id, status);

-- 4. Row-level security and grants -------------------------------------------------------------------------------
alter table public.agent_settings enable row level security;
alter table public.transaction_suggestions enable row level security;

drop policy if exists "agent settings select members" on public.agent_settings;
create policy "agent settings select members" on public.agent_settings
  for select to authenticated using (
    exists (select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active' and m.business_id = agent_settings.business_id)
  );

drop policy if exists "suggestions select members" on public.transaction_suggestions;
create policy "suggestions select members" on public.transaction_suggestions
  for select to authenticated using (
    exists (select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active' and m.business_id = transaction_suggestions.business_id)
  );

revoke all on public.agent_settings, public.transaction_suggestions from anon, authenticated;
grant select on public.agent_settings, public.transaction_suggestions to authenticated;
grant all on public.agent_settings, public.transaction_suggestions to service_role;
grant select (ledger_account_id) on public.bank_accounts to authenticated;

-- 5. Switch an agent on or off ------------------------------------------------------------------------------------
create or replace function public.set_agent_enabled(p_business_id uuid, p_agent text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can switch agents on or off.';
  end if;
  insert into public.agent_settings (business_id, agent_key, enabled, updated_at)
  values (p_business_id, p_agent, p_enabled, now())
  on conflict (business_id, agent_key) do update set enabled = excluded.enabled, updated_at = now();
end $$;

-- 6. Link a bank account to its account in the chart -------------------------------------------------------------------
create or replace function public.link_bank_account(p_bank_account_id uuid, p_account_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_business uuid;
begin
  select business_id into v_business from public.bank_accounts where id = p_bank_account_id;
  if v_business is null then raise exception 'Bank account not found.'; end if;
  if not public.can_edit_books(v_business) then
    raise exception 'Only the business owner can link bank accounts.';
  end if;
  if p_account_id is not null and not exists (
    select 1 from public.chart_of_accounts
    where id = p_account_id and business_id = v_business and account_type in ('asset','liability')
  ) then
    raise exception 'Choose an asset or liability account from your chart.';
  end if;
  update public.bank_accounts set ledger_account_id = p_account_id, updated_at = now() where id = p_bank_account_id;
end $$;

-- 7. Approve a suggestion: creates a DRAFT journal entry. Optionally override the account. -------------------------------
create or replace function public.approve_suggestion(p_suggestion_id uuid, p_account_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_s public.transaction_suggestions%rowtype;
  v_t public.bank_transactions%rowtype;
  v_bank_ledger uuid;
  v_target uuid;
  v_amount numeric(14,2);
  v_lines jsonb;
  v_entry uuid;
begin
  select * into v_s from public.transaction_suggestions where id = p_suggestion_id for update;
  if not found then raise exception 'Suggestion not found.'; end if;
  if not public.can_edit_books(v_s.business_id) then
    raise exception 'Only the business owner can approve suggestions.';
  end if;
  if v_s.status <> 'pending' then raise exception 'This suggestion was already handled.'; end if;

  select * into v_t from public.bank_transactions where id = v_s.bank_transaction_id;
  select ledger_account_id into v_bank_ledger from public.bank_accounts where id = v_t.bank_account_id;
  if v_bank_ledger is null then
    raise exception 'Link this bank account to an account in your chart first.';
  end if;

  v_target := coalesce(p_account_id, v_s.account_id);
  if v_target is null then raise exception 'Choose an account first.'; end if;
  if v_target = v_bank_ledger then raise exception 'The account cannot be the bank account itself.'; end if;

  v_amount := abs(v_t.amount);
  if v_amount = 0 then raise exception 'This transaction has no amount.'; end if;

  if v_t.amount > 0 then
    -- money in: debit the bank, credit the account
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_bank_ledger, 'debit', v_amount, 'credit', 0, 'description', v_t.name),
      jsonb_build_object('account_id', v_target, 'debit', 0, 'credit', v_amount, 'description', v_t.name));
  else
    -- money out: debit the account, credit the bank
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_target, 'debit', v_amount, 'credit', 0, 'description', v_t.name),
      jsonb_build_object('account_id', v_bank_ledger, 'debit', 0, 'credit', v_amount, 'description', v_t.name));
  end if;

  v_entry := public.create_journal_entry(
    v_s.business_id, v_t.posted_date, coalesce(v_t.merchant_name, v_t.name), v_lines, false, 'bank', v_t.id);

  update public.transaction_suggestions
     set status = 'approved', account_id = v_target, journal_entry_id = v_entry,
         decided_by = auth.uid(), decided_at = now()
   where id = p_suggestion_id;
  update public.bank_transactions set match_status = 'matched', updated_at = now() where id = v_t.id;
  return v_entry;
end $$;

-- 8. Reject a suggestion (the transaction goes back to being unmatched) ----------------------------------------------------
create or replace function public.reject_suggestion(p_suggestion_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_s public.transaction_suggestions%rowtype;
begin
  select * into v_s from public.transaction_suggestions where id = p_suggestion_id for update;
  if not found then raise exception 'Suggestion not found.'; end if;
  if not public.can_edit_books(v_s.business_id) then
    raise exception 'Only the business owner can reject suggestions.';
  end if;
  if v_s.status <> 'pending' then raise exception 'This suggestion was already handled.'; end if;
  update public.transaction_suggestions set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = p_suggestion_id;
  update public.bank_transactions set match_status = 'unmatched', updated_at = now() where id = v_s.bank_transaction_id;
end $$;

-- 9. Who may call the functions -------------------------------------------------------------------------------------------------
revoke all on function public.set_agent_enabled(uuid, text, boolean) from public, anon;
revoke all on function public.link_bank_account(uuid, uuid) from public, anon;
revoke all on function public.approve_suggestion(uuid, uuid) from public, anon;
revoke all on function public.reject_suggestion(uuid) from public, anon;
grant execute on function public.set_agent_enabled(uuid, text, boolean) to authenticated;
grant execute on function public.link_bank_account(uuid, uuid) to authenticated;
grant execute on function public.approve_suggestion(uuid, uuid) to authenticated;
grant execute on function public.reject_suggestion(uuid) to authenticated;
