-- Delete bank transactions and remove a bank connection from the app.
-- Owner/admin only. Posted journal entries and confirmed invoice payments are never deleted.

-- 1. Delete selected bank transactions ------------------------------------------------------------
create or replace function public.delete_bank_transactions(p_business_id uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ok uuid[];
  v_asked int;
  v_deleted int := 0;
begin
  if not public.can_edit_books(p_business_id) then
    raise exception 'Only the business owner can delete transactions.';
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
end $$;

-- 2. Remove a whole bank connection (its accounts, transactions and suggestions) -------------------
create or replace function public.remove_bank_connection(p_connection_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid;
  v_ids uuid[];
  v_blocking int;
  v_txns int;
begin
  select business_id into v_biz from public.bank_connections where id = p_connection_id;
  if v_biz is null then raise exception 'Bank connection not found.'; end if;
  if not public.can_edit_books(v_biz) then
    raise exception 'Only the business owner can remove a bank connection.';
  end if;

  select coalesce(array_agg(t.id), '{}') into v_ids
  from public.bank_transactions t
  join public.bank_accounts a on a.id = t.bank_account_id
  where a.connection_id = p_connection_id;

  select count(*) into v_blocking from public.journal_entries
   where source = 'bank' and status = 'posted' and source_id = any(v_ids);
  if v_blocking > 0 then
    raise exception 'This connection has % posted journal entries. Void them in Journal entries first, then remove it.', v_blocking;
  end if;

  select count(*) into v_blocking from public.ar_matches
   where bank_transaction_id = any(v_ids) and status = 'approved';
  if v_blocking > 0 then
    raise exception 'This connection has % deposits matched to invoices. Remove it after those payments are reversed.', v_blocking;
  end if;

  delete from public.journal_entries
   where business_id = v_biz and source = 'bank' and status = 'draft' and source_id = any(v_ids);

  v_txns := coalesce(array_length(v_ids, 1), 0);
  -- Cascades to bank_accounts, bank_transactions, suggestions, matches and the saved bank secret.
  delete from public.bank_connections where id = p_connection_id;

  return jsonb_build_object('removed_transactions', v_txns);
end $$;

revoke all on function public.delete_bank_transactions(uuid, uuid[]) from public, anon;
revoke all on function public.remove_bank_connection(uuid) from public, anon;
grant execute on function public.delete_bank_transactions(uuid, uuid[]) to authenticated;
grant execute on function public.remove_bank_connection(uuid) to authenticated;
