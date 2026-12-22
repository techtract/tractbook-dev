-- Functions behind accountant access, audit log and statement import (as of 22 Dec 2026)
-- Taken from the live database. Safe to re-run: every function is CREATE OR REPLACE.
-- Policies are at the end of the file.

-- add_set_aside_row
CREATE OR REPLACE FUNCTION public.add_set_aside_row(p_set_aside_id uuid, p_date date, p_amount numeric, p_description text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row public.bank_import_set_aside%rowtype;
  v_batch public.bank_import_batches%rowtype;
  v_acct public.bank_accounts%rowtype;
  v_provider text;
  v_amount numeric(14,2);
  v_desc text;
  v_inserted integer;
begin
  select * into v_row from public.bank_import_set_aside where id = p_set_aside_id for update;
  if not found then raise exception 'Row not found.'; end if;
  select * into v_batch from public.bank_import_batches where id = v_row.batch_id for update;
  if not public.can_work_books(v_batch.business_id) then raise exception 'Not allowed.'; end if;
  if v_batch.status <> 'complete' or v_batch.file_deleted_at is not null then
    raise exception 'This import is not open for changes.';
  end if;
  if not v_row.needs_look then raise exception 'This row was left out on purpose and cannot be added.'; end if;
  if v_row.added_at is not null then raise exception 'This row was already added.'; end if;

  select * into v_acct from public.bank_accounts where id = v_batch.bank_account_id;
  if not found or v_acct.business_id <> v_batch.business_id then
    raise exception 'The bank account for this import no longer exists.';
  end if;
  select provider into v_provider from public.bank_connections where id = v_acct.connection_id;
  if v_provider is distinct from 'manual' then raise exception 'Only manual bank accounts can take statement rows.'; end if;

  v_amount := round(p_amount, 2);
  v_desc := left(trim(coalesce(p_description, '')), 300);
  if p_date is null or p_date < date '1990-01-01' or p_date > current_date + 366 then
    raise exception 'Enter a valid date.';
  end if;
  if v_amount is null or v_amount = 0 or abs(v_amount) > 999999999 then raise exception 'Enter an amount that is not zero.'; end if;
  if v_desc = '' then raise exception 'Enter a description.'; end if;

  insert into public.bank_transactions
    (business_id, bank_account_id, plaid_transaction_id, posted_date, amount, currency,
     name, merchant_name, pending, match_status, raw, import_batch_id, source_row)
  values (v_batch.business_id, v_acct.id,
          'manual-fix-' || v_row.id::text,
          p_date, v_amount, v_acct.currency, v_desc, null, false, 'unmatched',
          jsonb_build_object('source', 'csv-fixed', 'row_text', v_row.row_text), v_batch.id, v_row.source_row)
  on conflict (plaid_transaction_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then raise exception 'This row was already added.'; end if;

  update public.bank_import_set_aside set added_at = now(), added_by = auth.uid() where id = v_row.id;
  update public.bank_import_batches
     set imported_count = imported_count + 1, set_aside_count = greatest(set_aside_count - 1, 0)
   where id = v_batch.id;

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v_batch.business_id, auth.uid(), 'bank_imports.row_added', 'bank_import_batches', v_batch.id,
          jsonb_build_object('file_name', v_batch.file_name, 'source_row', v_row.source_row,
                             'date', p_date, 'amount', v_amount, 'description', v_desc));

  return jsonb_build_object('added', true, 'source_row', v_row.source_row);
end $function$;

-- approve_ar_match
CREATE OR REPLACE FUNCTION public.approve_ar_match(p_match_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_m public.ar_matches%rowtype;
  v_t public.bank_transactions%rowtype;
  v_inv public.invoices%rowtype;
  v_paid numeric;
  v_amount numeric(14,2);
begin
  select * into v_m from public.ar_matches where id = p_match_id for update;
  if not found then raise exception 'Match not found.'; end if;
  if not public.can_work_books(v_m.business_id) then raise exception 'Only the business owner can do this.'; end if;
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
end $function$;

-- approve_suggestion
CREATE OR REPLACE FUNCTION public.approve_suggestion(p_suggestion_id uuid, p_account_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not public.can_work_books(v_s.business_id) then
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
end $function$;

-- auto_link_bank_accounts
CREATE OR REPLACE FUNCTION public.auto_link_bank_accounts(p_business_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
begin
  if not public.can_work_books(p_business_id) then
    raise exception 'Only the business owner can link bank accounts.';
  end if;

  with wanted as (
    select b.id as bank_id,
      case
        when lower(coalesce(b.type, '')) = 'credit' or lower(coalesce(b.subtype, '')) like '%credit%' then '2100'
        when lower(coalesce(b.type, '')) = 'loan' or lower(coalesce(b.subtype, '')) in ('auto','loan','mortgage','student','line of credit','home equity') then '2600'
        when lower(coalesce(b.subtype, '')) in ('savings','cd','money market','hsa') then '1020'
        when lower(coalesce(b.type, '')) = 'depository' or lower(coalesce(b.subtype, '')) in ('checking','cash management','paypal','prepaid') then '1010'
        else null
      end as code
    from public.bank_accounts b
    where b.business_id = p_business_id and b.ledger_account_id is null
  ),
  done as (
    update public.bank_accounts b
       set ledger_account_id = c.id, updated_at = now()
      from wanted w
      join public.chart_of_accounts c on c.business_id = p_business_id and c.code = w.code and c.is_active
     where b.id = w.bank_id and w.code is not null
    returning b.id
  )
  select count(*) into v_count from done;

  return v_count;
end $function$;

-- can_work_books
CREATE OR REPLACE FUNCTION public.can_work_books(p_business_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role::text in ('owner','admin','accountant')
  );
$function$;

-- complete_bank_import
CREATE OR REPLACE FUNCTION public.complete_bank_import(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_batch public.bank_import_batches%rowtype;
  v_in integer;
  v_skip integer;
begin
  select * into v_batch from public.bank_import_batches where id = p_batch_id;
  if not found then raise exception 'Import not found.'; end if;
  if not public.can_work_books(v_batch.business_id) then raise exception 'Not allowed.'; end if;
  if v_batch.status <> 'importing' then raise exception 'This import is already finished.'; end if;

  select count(*) into v_in from public.bank_transactions where import_batch_id = p_batch_id;
  v_skip := greatest(v_batch.expected_count - v_in, 0);

  update public.bank_import_batches
     set status = 'complete', completed_at = now(), imported_count = v_in, skipped_count = v_skip
   where id = p_batch_id;

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v_batch.business_id, auth.uid(), 'bank_imports.completed', 'bank_import_batches', p_batch_id,
          jsonb_build_object('file_name', v_batch.file_name, 'file_sha256', v_batch.file_sha256,
                             'imported', v_in, 'already_there', v_skip, 'set_aside', v_batch.set_aside_count));

  return jsonb_build_object('imported', v_in, 'already_there', v_skip);
end $function$;

-- create_journal_entry
CREATE OR REPLACE FUNCTION public.create_journal_entry(p_business_id uuid, p_entry_date date, p_memo text, p_lines jsonb, p_post boolean DEFAULT false, p_source text DEFAULT 'manual'::text, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not public.can_work_books(p_business_id) then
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
end $function$;

-- create_manual_bank_account
CREATE OR REPLACE FUNCTION public.create_manual_bank_account(p_business_id uuid, p_institution text, p_name text, p_mask text, p_ledger_account_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_conn uuid;
  v_acct uuid;
  v_type text;
begin
  if not public.can_work_books(p_business_id) then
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
end $function$;

-- delete_bank_transactions
CREATE OR REPLACE FUNCTION public.delete_bank_transactions(p_business_id uuid, p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ok uuid[];
  v_asked int;
  v_deleted int := 0;
begin
  if not public.can_work_books(p_business_id) then
    raise exception 'Only the business owner, an admin or an accountant can delete transactions.';
  end if;

  select count(*) into v_asked from public.bank_transactions
   where business_id = p_business_id and id = any(p_ids);

  -- Deletable: no posted journal entry, no approved invoice match, no confirmed payment match.
  select coalesce(array_agg(t.id), '{}') into v_ok
  from public.bank_transactions t
  where t.business_id = p_business_id
    and t.id = any(p_ids)
    and not exists (select 1 from public.journal_entries j
                     where j.source = 'bank' and j.source_id = t.id and j.status = 'posted')
    and not exists (select 1 from public.ar_matches m
                     where m.bank_transaction_id = t.id and m.status = 'approved')
    and not exists (select 1 from public.payment_matches p
                     where p.bank_transaction_id = t.id and p.status = 'confirmed');

  -- Draft entries made from approved suggestions go too (void entries stay as history).
  delete from public.journal_entries
   where business_id = p_business_id and source = 'bank' and status = 'draft' and source_id = any(v_ok);

  delete from public.bank_transactions where id = any(v_ok);
  get diagnostics v_deleted = row_count;

  return jsonb_build_object('asked', v_asked, 'deleted', v_deleted, 'kept', v_asked - v_deleted);
end $function$;

-- delete_draft_journal_entry
CREATE OR REPLACE FUNCTION public.delete_draft_journal_entry(p_entry_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_entry public.journal_entries%rowtype;
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_work_books(v_entry.business_id) then
    raise exception 'Only the business owner, an admin or an accountant can delete journal entries.';
  end if;
  if v_entry.status <> 'draft' then raise exception 'Only a draft can be deleted.'; end if;
  delete from public.journal_entries where id = p_entry_id;
end $function$;

-- import_bank_rows
CREATE OR REPLACE FUNCTION public.import_bank_rows(p_bank_account_id uuid, p_rows jsonb, p_batch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_acct public.bank_accounts%rowtype;
  v_batch public.bank_import_batches%rowtype;
  v_provider text;
  v_total integer;
  v_inserted integer;
begin
  select * into v_acct from public.bank_accounts where id = p_bank_account_id;
  if not found then raise exception 'Bank account not found.'; end if;
  if not public.can_work_books(v_acct.business_id) then
    raise exception 'Only the business owner, an admin or an accountant can import transactions.';
  end if;
  select provider into v_provider from public.bank_connections where id = v_acct.connection_id;
  if v_provider is distinct from 'manual' then
    raise exception 'Statements can only be imported into a manual bank account.';
  end if;
  if p_batch_id is not null then
    select * into v_batch from public.bank_import_batches where id = p_batch_id;
    if not found
       or v_batch.business_id <> v_acct.business_id
       or v_batch.bank_account_id is distinct from v_acct.id
       or v_batch.status <> 'importing'
       or v_batch.file_deleted_at is not null then
      raise exception 'This import is not open.';
    end if;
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
      case when r->>'row' ~ '^[0-9]{1,7}$' then (r->>'row')::integer end as source_row,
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
       name, merchant_name, pending, match_status, raw, import_batch_id, source_row)
    select v_acct.business_id, v_acct.id,
           'manual-' || md5(v_acct.id::text || '|' || posted_date::text || '|' || amount::text || '|' || lower(description) || '|' || occurrence::text),
           posted_date, amount, v_acct.currency, description, null, false, 'unmatched',
           jsonb_build_object('source', 'csv', 'row', raw), p_batch_id, source_row
    from numbered
    on conflict (plaid_transaction_id) do nothing
    returning 1
  )
  select count(*) into v_inserted from ins;

  return jsonb_build_object('received', v_total, 'inserted', v_inserted, 'skipped', v_total - v_inserted);
end $function$;

-- link_bank_account
CREATE OR REPLACE FUNCTION public.link_bank_account(p_bank_account_id uuid, p_account_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_business uuid;
begin
  select business_id into v_business from public.bank_accounts where id = p_bank_account_id;
  if v_business is null then raise exception 'Bank account not found.'; end if;
  if not public.can_work_books(v_business) then
    raise exception 'Only the business owner can link bank accounts.';
  end if;
  if p_account_id is not null and not exists (
    select 1 from public.chart_of_accounts
    where id = p_account_id and business_id = v_business and account_type in ('asset','liability')
  ) then
    raise exception 'Choose an asset or liability account from your chart.';
  end if;
  update public.bank_accounts set ledger_account_id = p_account_id, updated_at = now() where id = p_bank_account_id;
end $function$;

-- list_audit_log
CREATE OR REPLACE FUNCTION public.list_audit_log(p_business_id uuid, p_actions text[] DEFAULT NULL::text[], p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, action text, table_name text, record_id uuid, actor_id uuid, actor_email text, details jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.can_work_books(p_business_id) then
    raise exception 'Only the business owner, an admin or an accountant can read the audit log.';
  end if;
  return query
  select a.id, a.created_at, a.action, a.table_name, a.record_id, a.actor_id, u.email::text, a.details
  from public.audit_logs a
  left join auth.users u on u.id = a.actor_id
  where a.business_id = p_business_id
    and (p_actions is null or a.action = any(p_actions))
    and (p_from is null or a.created_at >= p_from::timestamptz)
    and (p_to is null or a.created_at < (p_to + 1)::timestamptz)
    and (p_search is null or p_search = '' or a.details::text ilike '%' || p_search || '%' or u.email ilike '%' || p_search || '%')
  order by a.created_at desc
  limit least(greatest(p_limit, 1), 500) offset greatest(p_offset, 0);
end $function$;

-- post_journal_entry
CREATE OR REPLACE FUNCTION public.post_journal_entry(p_entry_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_entry public.journal_entries%rowtype;
  v_debit numeric(14,2);
  v_credit numeric(14,2);
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_work_books(v_entry.business_id) then
    raise exception 'Only the business owner can post journal entries.';
  end if;
  if v_entry.status <> 'draft' then raise exception 'Only a draft can be posted.'; end if;

  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_debit, v_credit
    from public.journal_lines where entry_id = p_entry_id;
  if v_debit = 0 or v_debit <> v_credit then
    raise exception 'Debits (%) and credits (%) must be equal before posting.', v_debit, v_credit;
  end if;

  update public.journal_entries set status = 'posted', posted_at = now() where id = p_entry_id;
end $function$;

-- reclassify_entry
CREATE OR REPLACE FUNCTION public.reclassify_entry(p_entry_id uuid, p_from_account uuid, p_to_account uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_entry public.journal_entries%rowtype;
  v_debit numeric(14,2);
  v_credit numeric(14,2);
  v_number integer;
  v_new uuid;
  v_sort integer := 0;
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_work_books(v_entry.business_id) then
    raise exception 'Only the business owner, an admin or an accountant can reclassify.';
  end if;
  if v_entry.status <> 'posted' then raise exception 'Only a posted entry can be reclassified.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason for the change.'; end if;
  if p_from_account = p_to_account then raise exception 'Pick a different account.'; end if;

  if not exists (
    select 1 from public.chart_of_accounts
    where id = p_to_account and business_id = v_entry.business_id and is_active
  ) then
    raise exception 'The new account is missing or inactive.';
  end if;

  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_debit, v_credit
    from public.journal_lines where entry_id = p_entry_id and account_id = p_from_account;
  if v_debit = 0 and v_credit = 0 then
    raise exception 'That entry has no amount in the account you picked.';
  end if;

  insert into public.journal_counters (business_id, last_number, aje_last_number)
  values (v_entry.business_id, 0, 1)
  on conflict (business_id) do update set aje_last_number = public.journal_counters.aje_last_number + 1
  returning aje_last_number into v_number;

  insert into public.journal_entries
    (business_id, entry_number, entry_date, memo, source, status, posted_at, reclassified_from)
  values
    (v_entry.business_id, 'AJE-' || lpad(v_number::text, 4, '0'), current_date,
     'Reclassify ' || v_entry.entry_number || ': ' || trim(p_reason),
     'adjustment', 'posted', now(), p_entry_id)
  returning id into v_new;

  if v_debit > 0 then
    insert into public.journal_lines (entry_id, business_id, account_id, debit, credit, description, sort_order)
    values (v_new, v_entry.business_id, p_to_account, v_debit, 0, 'Moved from ' || v_entry.entry_number, v_sort),
           (v_new, v_entry.business_id, p_from_account, 0, v_debit, 'Moved out, ' || v_entry.entry_number, v_sort + 1);
    v_sort := v_sort + 2;
  end if;
  if v_credit > 0 then
    insert into public.journal_lines (entry_id, business_id, account_id, debit, credit, description, sort_order)
    values (v_new, v_entry.business_id, p_from_account, v_credit, 0, 'Moved out, ' || v_entry.entry_number, v_sort),
           (v_new, v_entry.business_id, p_to_account, 0, v_credit, 'Moved from ' || v_entry.entry_number, v_sort + 1);
  end if;

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v_entry.business_id, auth.uid(), 'journal_entry.reclassified', 'journal_entries', p_entry_id,
          jsonb_build_object('aje_id', v_new, 'from_account', p_from_account, 'to_account', p_to_account,
                             'reason', trim(p_reason)));
  return v_new;
end $function$;

-- record_import_edits
CREATE OR REPLACE FUNCTION public.record_import_edits(p_batch_id uuid, p_edits jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_batch public.bank_import_batches%rowtype;
begin
  select * into v_batch from public.bank_import_batches where id = p_batch_id;
  if not found then raise exception 'Import not found.'; end if;
  if not public.can_work_books(v_batch.business_id) then
    raise exception 'Only the business owner, an admin or an accountant can do this.';
  end if;
  if v_batch.imported_by is distinct from auth.uid() then
    raise exception 'Only the person who ran this import can log its edits.';
  end if;
  if v_batch.created_at < now() - interval '1 hour' then
    raise exception 'Edits can only be logged right after the import.';
  end if;
  if p_edits is null or jsonb_typeof(p_edits) <> 'array' or jsonb_array_length(p_edits) = 0 then return; end if;
  if jsonb_array_length(p_edits) > 5000 then raise exception 'Too many edits.'; end if;
  if exists (select 1 from public.audit_logs where record_id::text = p_batch_id::text and action = 'bank_imports.edited') then
    raise exception 'The edits for this import are already logged.';
  end if;
  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v_batch.business_id, auth.uid(), 'bank_imports.edited', 'bank_import_batches', p_batch_id,
          jsonb_build_object('file_name', v_batch.file_name, 'edited_rows', jsonb_array_length(p_edits), 'edits', p_edits));
end $function$;

-- reject_ar_match
CREATE OR REPLACE FUNCTION public.reject_ar_match(p_match_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_business uuid;
begin
  select business_id into v_business from public.ar_matches where id = p_match_id;
  if v_business is null then raise exception 'Match not found.'; end if;
  if not public.can_work_books(v_business) then raise exception 'Only the business owner can do this.'; end if;
  update public.ar_matches set status = 'rejected', decided_by = auth.uid(), decided_at = now()
   where id = p_match_id and status = 'pending';
end $function$;

-- reject_suggestion
CREATE OR REPLACE FUNCTION public.reject_suggestion(p_suggestion_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_s public.transaction_suggestions%rowtype;
begin
  select * into v_s from public.transaction_suggestions where id = p_suggestion_id for update;
  if not found then raise exception 'Suggestion not found.'; end if;
  if not public.can_work_books(v_s.business_id) then
    raise exception 'Only the business owner can reject suggestions.';
  end if;
  if v_s.status <> 'pending' then raise exception 'This suggestion was already handled.'; end if;
  update public.transaction_suggestions set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = p_suggestion_id;
  update public.bank_transactions set match_status = 'unmatched', updated_at = now() where id = v_s.bank_transaction_id;
end $function$;

-- save_account
CREATE OR REPLACE FUNCTION public.save_account(p_business_id uuid, p_id uuid, p_code text, p_name text, p_description text, p_account_type text, p_tag text, p_is_active boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  if not public.can_work_books(p_business_id) then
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
end $function$;

-- set_agent_enabled
CREATE OR REPLACE FUNCTION public.set_agent_enabled(p_business_id uuid, p_agent text, p_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.can_work_books(p_business_id) then
    raise exception 'Only the business owner can switch agents on or off.';
  end if;
  insert into public.agent_settings (business_id, agent_key, enabled, updated_at)
  values (p_business_id, p_agent, p_enabled, now())
  on conflict (business_id, agent_key) do update set enabled = excluded.enabled, updated_at = now();
end $function$;

-- skip_ar_reminder
CREATE OR REPLACE FUNCTION public.skip_ar_reminder(p_reminder_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_business uuid;
begin
  select business_id into v_business from public.ar_reminders where id = p_reminder_id;
  if v_business is null then raise exception 'Reminder not found.'; end if;
  if not public.can_work_books(v_business) then raise exception 'Only the business owner can do this.'; end if;
  update public.ar_reminders set status = 'skipped', decided_by = auth.uid(), decided_at = now()
   where id = p_reminder_id and status = 'pending';
end $function$;

-- start_bank_import
CREATE OR REPLACE FUNCTION public.start_bank_import(p_bank_account_id uuid, p_file jsonb, p_set_aside jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_acct public.bank_accounts%rowtype;
  v_provider text;
  v_id uuid := gen_random_uuid();
  v_name text := left(coalesce(p_file->>'file_name', ''), 200);
  v_ext text;
  v_path text;
  v_n integer;
begin
  select * into v_acct from public.bank_accounts where id = p_bank_account_id;
  if not found then raise exception 'Bank account not found.'; end if;
  if not public.can_work_books(v_acct.business_id) then
    raise exception 'Only the business owner, an admin or an accountant can import statements.';
  end if;
  select provider into v_provider from public.bank_connections where id = v_acct.connection_id;
  if v_provider is distinct from 'manual' then
    raise exception 'Statements can only be imported into a manual bank account.';
  end if;
  if p_file is null or jsonb_typeof(p_file) <> 'object' then raise exception 'File details are missing.'; end if;
  if v_name = '' then raise exception 'File name is missing.'; end if;
  if coalesce(p_file->>'file_sha256', '') !~ '^[0-9a-f]{64}$' then raise exception 'File fingerprint is missing.'; end if;
  if p_set_aside is null or jsonb_typeof(p_set_aside) <> 'array' then p_set_aside := '[]'::jsonb; end if;
  v_n := jsonb_array_length(p_set_aside);
  if v_n > 20000 then raise exception 'Too many set-aside rows.'; end if;

  v_ext := lower(substring(v_name from '\.([A-Za-z0-9]{1,5})$'));
  if v_ext not in ('xlsx', 'xls', 'csv', 'txt') then v_ext := 'bin'; end if;
  v_path := v_acct.business_id::text || '/' || v_id::text || '/original.' || v_ext;

  insert into public.bank_import_batches (
    id, business_id, bank_account_id, account_name, imported_by, file_name, sheet_name, file_size, file_sha256,
    storage_path, kind, total_rows, expected_count, set_aside_count, proof, layout, reader_source, reader_confidence
  ) values (
    v_id, v_acct.business_id, v_acct.id, v_acct.name, auth.uid(), v_name,
    left(nullif(p_file->>'sheet_name', ''), 120),
    (p_file->>'file_size')::bigint,
    p_file->>'file_sha256',
    v_path,
    p_file->>'kind',
    (p_file->>'total_rows')::integer,
    (p_file->>'expected_count')::integer,
    v_n,
    p_file->'proof',
    p_file->'layout',
    nullif(p_file->>'reader_source', ''),
    nullif(p_file->>'reader_confidence', '')
  );

  insert into public.bank_import_set_aside (batch_id, business_id, source_row, kind, reason, row_text, needs_look)
  select v_id, v_acct.business_id,
         (r->>'row')::integer,
         left(coalesce(r->>'kind', 'info'), 20),
         left(coalesce(r->>'reason', ''), 200),
         left(coalesce(r->>'text', ''), 500),
         coalesce((r->>'needs_look')::boolean, false)
  from jsonb_array_elements(p_set_aside) as t(r);

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v_acct.business_id, auth.uid(), 'bank_imports.started', 'bank_import_batches', v_id,
          jsonb_build_object('file_name', v_name, 'file_sha256', p_file->>'file_sha256',
                             'file_size', (p_file->>'file_size')::bigint, 'account', v_acct.name));

  return jsonb_build_object('batch_id', v_id, 'storage_path', v_path);
end $function$;

-- void_journal_entry
CREATE OR REPLACE FUNCTION public.void_journal_entry(p_entry_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_entry public.journal_entries%rowtype;
begin
  select * into v_entry from public.journal_entries where id = p_entry_id;
  if not found then raise exception 'Journal entry not found.'; end if;
  if not public.can_work_books(v_entry.business_id) then
    raise exception 'Only the business owner, an admin or an accountant can void journal entries.';
  end if;
  if v_entry.status <> 'posted' then raise exception 'Only a posted entry can be voided.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason for voiding.'; end if;

  update public.journal_entries
     set status = 'void', void_reason = trim(p_reason), voided_at = now()
   where id = p_entry_id;
end $function$;

revoke all on function public.record_import_edits(uuid, jsonb) from public, anon;
grant execute on function public.record_import_edits(uuid, jsonb) to authenticated;
grant execute on function public.list_audit_log(uuid, text[], date, date, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------
-- Policies that use can_work_books
-- ---------------------------------------------------------------
drop policy if exists "audit logs select owners admins" on public.audit_logs;
create policy "audit logs select owners admins" on public.audit_logs
  as permissive for select to authenticated
  using (can_work_books(business_id));

drop policy if exists "import batches select" on public.bank_import_batches;
create policy "import batches select" on public.bank_import_batches
  as permissive for select to authenticated
  using (can_work_books(business_id));

drop policy if exists "import mappings insert" on public.bank_import_mappings;
create policy "import mappings insert" on public.bank_import_mappings
  as permissive for insert to authenticated
  with check (can_work_books(business_id) and exists (
    select 1 from public.bank_accounts a
    where a.id = bank_import_mappings.bank_account_id
      and a.business_id = bank_import_mappings.business_id));

drop policy if exists "import mappings select" on public.bank_import_mappings;
create policy "import mappings select" on public.bank_import_mappings
  as permissive for select to authenticated
  using (can_work_books(business_id));

drop policy if exists "import mappings update" on public.bank_import_mappings;
create policy "import mappings update" on public.bank_import_mappings
  as permissive for update to authenticated
  using (can_work_books(business_id))
  with check (can_work_books(business_id) and exists (
    select 1 from public.bank_accounts a
    where a.id = bank_import_mappings.bank_account_id
      and a.business_id = bank_import_mappings.business_id));

drop policy if exists "import set aside select" on public.bank_import_set_aside;
create policy "import set aside select" on public.bank_import_set_aside
  as permissive for select to authenticated
  using (can_work_books(business_id));
