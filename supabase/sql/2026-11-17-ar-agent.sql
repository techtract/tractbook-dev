-- AR agent: reminders for unpaid invoices + matching bank deposits to invoices.
-- Run this whole file once in the Supabase SQL editor (after 2026-11-17-agents.sql).
--
-- Rules (same as Klara): the agent only SUGGESTS. A person approves each reminder before it is emailed,
-- and approves each match before a payment is recorded.

create table if not exists public.ar_reminders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  stage text not null check (stage in ('upcoming','gentle','firm','final')),
  subject text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending','sent','skipped')),
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  sent_at timestamptz
);
create unique index if not exists ar_reminders_one_pending on public.ar_reminders(invoice_id) where status = 'pending';
create index if not exists ar_reminders_business on public.ar_reminders(business_id, status);

create table if not exists public.ar_matches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  bank_transaction_id uuid not null unique references public.bank_transactions(id) on delete cascade,
  confidence numeric(4,3) not null,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz
);
create index if not exists ar_matches_business on public.ar_matches(business_id, status);

alter table public.ar_reminders enable row level security;
alter table public.ar_matches enable row level security;

drop policy if exists ar_reminders_select on public.ar_reminders;
create policy ar_reminders_select on public.ar_reminders for select to authenticated using (
  exists (select 1 from public.business_members m
    where m.user_id = auth.uid() and m.status = 'active' and m.business_id = ar_reminders.business_id));
drop policy if exists ar_matches_select on public.ar_matches;
create policy ar_matches_select on public.ar_matches for select to authenticated using (
  exists (select 1 from public.business_members m
    where m.user_id = auth.uid() and m.status = 'active' and m.business_id = ar_matches.business_id));

revoke all on public.ar_reminders, public.ar_matches from anon, authenticated;
grant select on public.ar_reminders, public.ar_matches to authenticated;
grant all on public.ar_reminders, public.ar_matches to service_role;

-- Skip a reminder (nothing is sent).
create or replace function public.skip_ar_reminder(p_reminder_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_business uuid;
begin
  select business_id into v_business from public.ar_reminders where id = p_reminder_id;
  if v_business is null then raise exception 'Reminder not found.'; end if;
  if not public.can_edit_books(v_business) then raise exception 'Only the business owner can do this.'; end if;
  update public.ar_reminders set status = 'skipped', decided_by = auth.uid(), decided_at = now()
   where id = p_reminder_id and status = 'pending';
end $$;

-- Reject a match.
create or replace function public.reject_ar_match(p_match_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_business uuid;
begin
  select business_id into v_business from public.ar_matches where id = p_match_id;
  if v_business is null then raise exception 'Match not found.'; end if;
  if not public.can_edit_books(v_business) then raise exception 'Only the business owner can do this.'; end if;
  update public.ar_matches set status = 'rejected', decided_by = auth.uid(), decided_at = now()
   where id = p_match_id and status = 'pending';
end $$;

-- Approve a match: records the deposit as a payment on the invoice, and marks the invoice paid when nothing is left.
-- The deposit itself stays in the bookkeeper's queue so it still gets a journal entry.
create or replace function public.approve_ar_match(p_match_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_m public.ar_matches%rowtype;
  v_t public.bank_transactions%rowtype;
  v_inv public.invoices%rowtype;
  v_paid numeric;
  v_amount numeric(14,2);
begin
  select * into v_m from public.ar_matches where id = p_match_id for update;
  if not found then raise exception 'Match not found.'; end if;
  if not public.can_edit_books(v_m.business_id) then raise exception 'Only the business owner can do this.'; end if;
  if v_m.status <> 'pending' then raise exception 'This match was already handled.'; end if;

  select * into v_t from public.bank_transactions where id = v_m.bank_transaction_id;
  select * into v_inv from public.invoices where id = v_m.invoice_id for update;
  if v_inv.status = 'void' then raise exception 'This invoice is void.'; end if;
  v_amount := abs(v_t.amount);

  select coalesce(sum(amount), 0) into v_paid from public.payments where invoice_id = v_inv.id;
  if v_paid + v_amount > v_inv.total + 0.005 then
    raise exception 'This deposit is more than what is still owed on the invoice.';
  end if;

  insert into public.payments (invoice_id, amount, method, payment_date, notes, created_by)
  values (v_inv.id, v_amount, 'Bank payment', v_t.posted_date,
          'Matched by AR agent to bank deposit ' || coalesce(v_t.merchant_name, v_t.name, ''), auth.uid());

  if v_paid + v_amount >= v_inv.total - 0.005 then
    update public.invoices set status = 'paid' where id = v_inv.id;
  end if;

  insert into public.invoice_activity (invoice_id, user_name, action, detail)
  values (v_inv.id, 'AR agent', 'Payment recorded',
          'Matched to bank deposit "' || coalesce(v_t.merchant_name, v_t.name, 'deposit') || '" of $' || v_amount::text);

  update public.ar_matches set status = 'approved', decided_by = auth.uid(), decided_at = now() where id = p_match_id;
end $$;
