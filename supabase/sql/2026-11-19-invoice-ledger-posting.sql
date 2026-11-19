-- Invoice and payment posting to the ledger.
-- Run this whole file once in the Supabase SQL editor. Safe to run again.
--
-- What it does (all automatic, from database triggers, so every code path is covered:
-- Mark as sent, Stripe webhook, public Pay now, Receive Payment, AR agent):
--
--   Invoice becomes Sent or Paid ->  Dr 1100 Accounts Receivable   (invoice total)
--                                    Cr 4010 Service Revenue        (total minus tax)
--                                    Cr 2200 HST Payable            (tax, if any)
--   Stripe payment               ->  Dr 1200 Undeposited Funds      (net paid out)
--                                    Dr 6150 Payment Processing Fees (Stripe fee)
--                                    Cr 1100 Accounts Receivable    (amount paid)
--   Other payment (cash, e-transfer, cheque...) -> Dr 1200 Undeposited Funds, Cr 1100 A/R
--   Invoice voided               ->  the invoice entry is voided (kept on record, not counted)
--   Invoice edited after sent    ->  old entry voided, new one posted with the new amounts
--
-- Rules:
--   * Payments with method 'Bank payment' (matched by the AR agent) are NOT posted here. The bank
--     deposit already gets its own entry when you approve it. When you approve that deposit, pick
--     1100 Accounts Receivable as the account, otherwise A/R is not cleared.
--   * Payments in cash/e-transfer/Stripe land in 1200 Undeposited Funds. When the money shows up in
--     the bank feed, categorise that deposit to 1200 (not to income) so it is not counted twice.
--   * Only CAD invoices are posted for now (the ledger is single-currency). Other currencies are skipped.
--   * If the chart of accounts is not set up (1100, 4010, 2200 missing) nothing is posted and nothing breaks.
--   * A failure inside the posting never blocks sending or paying an invoice; it logs a warning instead.

-- 1. One live entry per invoice or payment (blocks double posting on retries) -----------------------
create unique index if not exists journal_entries_invoice_source_uniq
  on public.journal_entries (business_id, source, source_id)
  where source = 'invoice' and status <> 'void';

-- 2. Internal helpers (not callable by app users) --------------------------------------------------
create or replace function public._ledger_account(p_business uuid, p_code text)
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.chart_of_accounts
   where business_id = p_business and code = p_code and is_active
   limit 1;
$$;

-- Posts a balanced entry straight away. Zero lines are dropped.
create or replace function public._post_system_entry(
  p_business uuid, p_date date, p_memo text, p_lines jsonb, p_source_id uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_line jsonb;
  v_debit numeric(14,2) := 0;
  v_credit numeric(14,2) := 0;
  v_d numeric(14,2);
  v_c numeric(14,2);
  v_number integer;
  v_entry uuid;
  v_i integer := 0;
begin
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_debit := v_debit + round(coalesce((v_line->>'debit')::numeric, 0), 2);
    v_credit := v_credit + round(coalesce((v_line->>'credit')::numeric, 0), 2);
  end loop;
  if v_debit <> v_credit or v_debit = 0 then
    raise exception 'System entry does not balance (debit %, credit %).', v_debit, v_credit;
  end if;

  insert into public.journal_counters (business_id, last_number) values (p_business, 1)
  on conflict (business_id) do update set last_number = public.journal_counters.last_number + 1
  returning last_number into v_number;

  insert into public.journal_entries (business_id, entry_number, entry_date, memo, source, source_id, status, posted_at)
  values (p_business, 'JE-' || lpad(v_number::text, 4, '0'), p_date, p_memo, 'invoice', p_source_id, 'posted', now())
  returning id into v_entry;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_d := round(coalesce((v_line->>'debit')::numeric, 0), 2);
    v_c := round(coalesce((v_line->>'credit')::numeric, 0), 2);
    if v_d > 0 or v_c > 0 then
      insert into public.journal_lines (entry_id, business_id, account_id, debit, credit, description, sort_order)
      values (v_entry, p_business, (v_line->>'account_id')::uuid, v_d, v_c, nullif(v_line->>'description', ''), v_i);
      v_i := v_i + 1;
    end if;
  end loop;
  return v_entry;
end $$;

-- 3. The invoice entry (Dr A/R, Cr revenue and tax) -----------------------------------------------
create or replace function public._ensure_invoice_entry(p_invoice_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv public.invoices%rowtype;
  v_ar uuid; v_rev uuid; v_tax uuid;
  v_existing uuid;
  v_old_total numeric(14,2);
  v_old_tax numeric(14,2);
  v_total numeric(14,2);
  v_taxamt numeric(14,2);
  v_lines jsonb;
begin
  select * into v_inv from public.invoices where id = p_invoice_id;
  if not found or v_inv.status = 'void' then return null; end if;
  if upper(coalesce(v_inv.currency, 'CAD')) <> 'CAD' then return null; end if;

  v_total := round(coalesce(v_inv.total, 0), 2);
  v_taxamt := round(coalesce(v_inv.tax_total, 0), 2);
  if v_total <= 0 then return null; end if;

  v_ar := public._ledger_account(v_inv.business_id, '1100');
  v_rev := public._ledger_account(v_inv.business_id, '4010');
  v_tax := public._ledger_account(v_inv.business_id, '2200');
  if v_ar is null or v_rev is null or (v_taxamt > 0 and v_tax is null) then return null; end if;

  select id into v_existing from public.journal_entries
   where business_id = v_inv.business_id and source = 'invoice' and source_id = v_inv.id and status = 'posted';

  if v_existing is not null then
    select coalesce(sum(debit), 0) into v_old_total from public.journal_lines
     where entry_id = v_existing and account_id = v_ar;
    select coalesce(sum(credit), 0) into v_old_tax from public.journal_lines
     where entry_id = v_existing and account_id = coalesce(v_tax, v_ar);
    if v_old_total = v_total and (v_tax is null or v_old_tax = v_taxamt) then
      return v_existing; -- nothing changed
    end if;
    update public.journal_entries
       set status = 'void', void_reason = 'Invoice was edited; replaced by a new entry', voided_at = now()
     where id = v_existing;
  end if;

  v_lines := jsonb_build_array(
    jsonb_build_object('account_id', v_ar,  'debit', v_total, 'credit', 0, 'description', 'Invoice ' || coalesce(v_inv.invoice_number, '')),
    jsonb_build_object('account_id', v_rev, 'debit', 0, 'credit', v_total - v_taxamt, 'description', 'Invoice ' || coalesce(v_inv.invoice_number, '')));
  if v_taxamt > 0 then
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account_id', v_tax, 'debit', 0, 'credit', v_taxamt, 'description', 'Tax on invoice ' || coalesce(v_inv.invoice_number, '')));
  end if;

  return public._post_system_entry(v_inv.business_id, coalesce(v_inv.invoice_date, current_date),
    'Invoice ' || coalesce(v_inv.invoice_number, ''), v_lines, v_inv.id);
end $$;

-- 4. The payment entry (Dr Undeposited Funds [+ fees], Cr A/R) -------------------------------------
create or replace function public._ensure_payment_entry(p_payment_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments%rowtype;
  v_inv public.invoices%rowtype;
  v_ar uuid; v_und uuid; v_fee_acct uuid; v_fx uuid;
  v_amount numeric(14,2);
  v_fee numeric(14,2);
  v_net numeric(14,2);
  v_diff numeric(14,2);
  v_lines jsonb;
  v_label text;
begin
  select * into v_pay from public.payments where id = p_payment_id;
  if not found or v_pay.invoice_id is null then return null; end if;
  -- AR-agent bank matches get their entry from the approved bank deposit instead.
  if v_pay.method = 'Bank payment' then return null; end if;

  select * into v_inv from public.invoices where id = v_pay.invoice_id;
  if not found or v_inv.status = 'void' then return null; end if;
  if upper(coalesce(v_inv.currency, 'CAD')) <> 'CAD' then return null; end if;

  -- The invoice must be on the books before money is applied to it.
  if public._ensure_invoice_entry(v_inv.id) is null then return null; end if;

  if exists (select 1 from public.journal_entries
              where business_id = v_inv.business_id and source = 'invoice'
                and source_id = v_pay.id and status = 'posted') then
    return null; -- already posted
  end if;

  v_ar := public._ledger_account(v_inv.business_id, '1100');
  v_und := public._ledger_account(v_inv.business_id, '1200');
  v_fee_acct := public._ledger_account(v_inv.business_id, '6150');
  v_fx := public._ledger_account(v_inv.business_id, '4300');
  if v_ar is null or v_und is null then return null; end if;

  v_amount := round(coalesce(v_pay.amount, 0), 2);
  if v_amount <= 0 then return null; end if;
  v_label := 'Payment on invoice ' || coalesce(v_inv.invoice_number, '');
  v_fee := round(coalesce(v_pay.stripe_fee, 0), 2);

  if v_pay.stripe_payment_intent_id is not null and v_pay.net_amount is not null
     and v_fee_acct is not null and v_fx is not null then
    v_net := round(v_pay.net_amount, 2);
    v_diff := (v_net + v_fee) - v_amount; -- non-zero only if Stripe converted currency
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_und, 'debit', v_net, 'credit', 0, 'description', v_label || ' (Stripe, net)'),
      jsonb_build_object('account_id', v_fee_acct, 'debit', v_fee, 'credit', 0, 'description', 'Stripe fee'),
      jsonb_build_object('account_id', v_ar, 'debit', 0, 'credit', v_amount, 'description', v_label),
      jsonb_build_object('account_id', v_fx,
        'debit', case when v_diff < 0 then -v_diff else 0 end,
        'credit', case when v_diff > 0 then v_diff else 0 end,
        'description', 'Currency difference'));
  else
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_und, 'debit', v_amount, 'credit', 0, 'description', v_label),
      jsonb_build_object('account_id', v_ar, 'debit', 0, 'credit', v_amount, 'description', v_label));
  end if;

  return public._post_system_entry(v_inv.business_id, coalesce(v_pay.payment_date, current_date),
    v_label, v_lines, v_pay.id);
end $$;

-- 5. Triggers ------------------------------------------------------------------------------------------
create or replace function public.trg_invoice_ledger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.status in ('sent', 'paid') then
      perform public._ensure_invoice_entry(new.id);
    elsif new.status = 'void' then
      update public.journal_entries
         set status = 'void', void_reason = 'Invoice voided', voided_at = now()
       where business_id = new.business_id and source = 'invoice' and source_id = new.id and status = 'posted';
    end if;
  exception when others then
    raise warning 'Ledger posting skipped for invoice %: %', new.id, sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists invoices_ledger on public.invoices;
create trigger invoices_ledger
  after insert or update of status, total, tax_total, subtotal on public.invoices
  for each row execute function public.trg_invoice_ledger();

create or replace function public.trg_payment_ledger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public._ensure_payment_entry(new.id);
  exception when others then
    raise warning 'Ledger posting skipped for payment %: %', new.id, sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists payments_ledger on public.payments;
create trigger payments_ledger
  after insert on public.payments
  for each row execute function public.trg_payment_ledger();

-- 6. One-time catch-up for invoices and payments that already exist -----------------------------------
create or replace function public.backfill_invoice_postings(p_business_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_before integer;
  v_after_inv integer;
  v_after integer;
  v_skipped integer;
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can do this.';
  end if;

  select count(*) into v_before from public.journal_entries
   where business_id = p_business_id and source = 'invoice' and status = 'posted';

  for v_id in select id from public.invoices
               where business_id = p_business_id and status in ('sent', 'paid')
               order by invoice_date loop
    perform public._ensure_invoice_entry(v_id);
  end loop;
  select count(*) into v_after_inv from public.journal_entries
   where business_id = p_business_id and source = 'invoice' and status = 'posted';

  for v_id in select p.id from public.payments p
               join public.invoices i on i.id = p.invoice_id
               where i.business_id = p_business_id
               order by p.payment_date loop
    perform public._ensure_payment_entry(v_id);
  end loop;
  select count(*) into v_after from public.journal_entries
   where business_id = p_business_id and source = 'invoice' and status = 'posted';

  select count(*) into v_skipped from public.invoices
   where business_id = p_business_id and status in ('sent', 'paid') and upper(coalesce(currency, 'CAD')) <> 'CAD';

  return jsonb_build_object(
    'invoice_entries_added', v_after_inv - v_before,
    'payment_entries_added', v_after - v_after_inv,
    'invoices_skipped_not_cad', v_skipped);
end $$;

-- 7. Permissions --------------------------------------------------------------------------------------------
revoke all on function public._ledger_account(uuid, text) from public, anon, authenticated;
revoke all on function public._post_system_entry(uuid, date, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public._ensure_invoice_entry(uuid) from public, anon, authenticated;
revoke all on function public._ensure_payment_entry(uuid) from public, anon, authenticated;
revoke all on function public.trg_invoice_ledger() from public, anon, authenticated;
revoke all on function public.trg_payment_ledger() from public, anon, authenticated;
revoke all on function public.backfill_invoice_postings(uuid) from public, anon;
grant execute on function public.backfill_invoice_postings(uuid) to authenticated;
grant execute on function public._ledger_account(uuid, text),
                          public._post_system_entry(uuid, date, text, jsonb, uuid),
                          public._ensure_invoice_entry(uuid),
                          public._ensure_payment_entry(uuid) to service_role;
