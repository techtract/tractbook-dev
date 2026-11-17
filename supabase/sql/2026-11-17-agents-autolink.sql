-- Links bank accounts to chart accounts automatically. Run once in the Supabase SQL editor.
-- Only touches bank accounts that are not linked yet, and only when the matching chart account exists.
--   checking and similar  -> 1010 Chequing Account
--   savings, CD, money market -> 1020 Savings Account
--   credit cards          -> 2100 Credit Card Payable
--   loans and mortgages   -> 2600 Loans Payable
-- Investment accounts are left for a person to choose.

create or replace function public.auto_link_bank_accounts(p_business_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if not public.can_edit_books(p_business_id) then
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
end $$;

revoke all on function public.auto_link_bank_accounts(uuid) from public, anon;
grant execute on function public.auto_link_bank_accounts(uuid) to authenticated;
