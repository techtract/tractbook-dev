-- Add a left-over row to Klara. Run AFTER 2026-12-07-import-history.sql. Safe to run twice.
-- Only rows flagged "needs a look" can be added, each once, by the owner or an admin.

alter table public.bank_import_set_aside
  add column if not exists added_at timestamptz,
  add column if not exists added_by uuid references auth.users(id) on delete set null;

create or replace function public.add_set_aside_row(p_set_aside_id uuid, p_date date, p_amount numeric, p_description text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  if not public.can_edit_books(v_batch.business_id) then raise exception 'Not allowed.'; end if;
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
end $$;

revoke all on function public.add_set_aside_row(uuid, date, numeric, text) from public, anon;
grant execute on function public.add_set_aside_row(uuid, date, numeric, text) to authenticated;
