-- Accountants can look, but cannot add, change or delete.
-- Adds "restrictive" rules on top of the existing ones. Owners are not affected.
-- Safe to run more than once. Run this whole file in the Supabase SQL editor.
begin;

create or replace function public.is_accountant_on(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id and m.user_id = auth.uid()
      and m.status = 'active' and m.role::text = 'accountant'
  );
$$;

-- Same question for uploaded files, which are stored in a folder named after the business
create or replace function public.is_accountant_on_folder(p_folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id::text = p_folder and m.user_id = auth.uid()
      and m.status = 'active' and m.role::text = 'accountant'
  );
$$;

revoke all on function public.is_accountant_on(uuid), public.is_accountant_on_folder(text) from public, anon;
grant execute on function public.is_accountant_on(uuid), public.is_accountant_on_folder(text) to authenticated;


-- customers
drop policy if exists "accountant read only insert" on public.customers;
create policy "accountant read only insert" on public.customers
  as restrictive for insert to authenticated with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only update" on public.customers;
create policy "accountant read only update" on public.customers
  as restrictive for update to authenticated using (not public.is_accountant_on(business_id)) with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only delete" on public.customers;
create policy "accountant read only delete" on public.customers
  as restrictive for delete to authenticated using (not public.is_accountant_on(business_id));

-- estimates
drop policy if exists "accountant read only insert" on public.estimates;
create policy "accountant read only insert" on public.estimates
  as restrictive for insert to authenticated with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only update" on public.estimates;
create policy "accountant read only update" on public.estimates
  as restrictive for update to authenticated using (not public.is_accountant_on(business_id)) with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only delete" on public.estimates;
create policy "accountant read only delete" on public.estimates
  as restrictive for delete to authenticated using (not public.is_accountant_on(business_id));

-- invoices
drop policy if exists "accountant read only insert" on public.invoices;
create policy "accountant read only insert" on public.invoices
  as restrictive for insert to authenticated with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only update" on public.invoices;
create policy "accountant read only update" on public.invoices
  as restrictive for update to authenticated using (not public.is_accountant_on(business_id)) with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only delete" on public.invoices;
create policy "accountant read only delete" on public.invoices
  as restrictive for delete to authenticated using (not public.is_accountant_on(business_id));

-- expenses
drop policy if exists "accountant read only insert" on public.expenses;
create policy "accountant read only insert" on public.expenses
  as restrictive for insert to authenticated with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only update" on public.expenses;
create policy "accountant read only update" on public.expenses
  as restrictive for update to authenticated using (not public.is_accountant_on(business_id)) with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only delete" on public.expenses;
create policy "accountant read only delete" on public.expenses
  as restrictive for delete to authenticated using (not public.is_accountant_on(business_id));

-- expense_categories
drop policy if exists "accountant read only insert" on public.expense_categories;
create policy "accountant read only insert" on public.expense_categories
  as restrictive for insert to authenticated with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only update" on public.expense_categories;
create policy "accountant read only update" on public.expense_categories
  as restrictive for update to authenticated using (not public.is_accountant_on(business_id)) with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only delete" on public.expense_categories;
create policy "accountant read only delete" on public.expense_categories
  as restrictive for delete to authenticated using (not public.is_accountant_on(business_id));

-- vendors
drop policy if exists "accountant read only insert" on public.vendors;
create policy "accountant read only insert" on public.vendors
  as restrictive for insert to authenticated with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only update" on public.vendors;
create policy "accountant read only update" on public.vendors
  as restrictive for update to authenticated using (not public.is_accountant_on(business_id)) with check (not public.is_accountant_on(business_id));
drop policy if exists "accountant read only delete" on public.vendors;
create policy "accountant read only delete" on public.vendors
  as restrictive for delete to authenticated using (not public.is_accountant_on(business_id));

-- estimate_line_items
drop policy if exists "accountant read only insert" on public.estimate_line_items;
create policy "accountant read only insert" on public.estimate_line_items
  as restrictive for insert to authenticated with check (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id)));
drop policy if exists "accountant read only update" on public.estimate_line_items;
create policy "accountant read only update" on public.estimate_line_items
  as restrictive for update to authenticated using (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id))) with check (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id)));
drop policy if exists "accountant read only delete" on public.estimate_line_items;
create policy "accountant read only delete" on public.estimate_line_items
  as restrictive for delete to authenticated using (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id)));

-- estimate_activity
drop policy if exists "accountant read only insert" on public.estimate_activity;
create policy "accountant read only insert" on public.estimate_activity
  as restrictive for insert to authenticated with check (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id)));
drop policy if exists "accountant read only update" on public.estimate_activity;
create policy "accountant read only update" on public.estimate_activity
  as restrictive for update to authenticated using (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id))) with check (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id)));
drop policy if exists "accountant read only delete" on public.estimate_activity;
create policy "accountant read only delete" on public.estimate_activity
  as restrictive for delete to authenticated using (not public.is_accountant_on((select p.business_id from public.estimates p where p.id = estimate_id)));

-- invoice_line_items
drop policy if exists "accountant read only insert" on public.invoice_line_items;
create policy "accountant read only insert" on public.invoice_line_items
  as restrictive for insert to authenticated with check (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id)));
drop policy if exists "accountant read only update" on public.invoice_line_items;
create policy "accountant read only update" on public.invoice_line_items
  as restrictive for update to authenticated using (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id))) with check (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id)));
drop policy if exists "accountant read only delete" on public.invoice_line_items;
create policy "accountant read only delete" on public.invoice_line_items
  as restrictive for delete to authenticated using (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id)));

-- invoice_activity
drop policy if exists "accountant read only insert" on public.invoice_activity;
create policy "accountant read only insert" on public.invoice_activity
  as restrictive for insert to authenticated with check (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id)));
drop policy if exists "accountant read only update" on public.invoice_activity;
create policy "accountant read only update" on public.invoice_activity
  as restrictive for update to authenticated using (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id))) with check (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id)));
drop policy if exists "accountant read only delete" on public.invoice_activity;
create policy "accountant read only delete" on public.invoice_activity
  as restrictive for delete to authenticated using (not public.is_accountant_on((select p.business_id from public.invoices p where p.id = invoice_id)));

-- expense_line_items
drop policy if exists "accountant read only insert" on public.expense_line_items;
create policy "accountant read only insert" on public.expense_line_items
  as restrictive for insert to authenticated with check (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id)));
drop policy if exists "accountant read only update" on public.expense_line_items;
create policy "accountant read only update" on public.expense_line_items
  as restrictive for update to authenticated using (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id))) with check (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id)));
drop policy if exists "accountant read only delete" on public.expense_line_items;
create policy "accountant read only delete" on public.expense_line_items
  as restrictive for delete to authenticated using (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id)));

-- expense_activity
drop policy if exists "accountant read only insert" on public.expense_activity;
create policy "accountant read only insert" on public.expense_activity
  as restrictive for insert to authenticated with check (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id)));
drop policy if exists "accountant read only update" on public.expense_activity;
create policy "accountant read only update" on public.expense_activity
  as restrictive for update to authenticated using (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id))) with check (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id)));
drop policy if exists "accountant read only delete" on public.expense_activity;
create policy "accountant read only delete" on public.expense_activity
  as restrictive for delete to authenticated using (not public.is_accountant_on((select p.business_id from public.expenses p where p.id = expense_id)));

-- payments
drop policy if exists "accountant read only insert" on public.payments;
create policy "accountant read only insert" on public.payments
  as restrictive for insert to authenticated with check (not public.is_accountant_on(coalesce((select p.business_id from public.invoices p where p.id = invoice_id), (select p.business_id from public.estimates p where p.id = estimate_id))));
drop policy if exists "accountant read only update" on public.payments;
create policy "accountant read only update" on public.payments
  as restrictive for update to authenticated using (not public.is_accountant_on(coalesce((select p.business_id from public.invoices p where p.id = invoice_id), (select p.business_id from public.estimates p where p.id = estimate_id)))) with check (not public.is_accountant_on(coalesce((select p.business_id from public.invoices p where p.id = invoice_id), (select p.business_id from public.estimates p where p.id = estimate_id))));
drop policy if exists "accountant read only delete" on public.payments;
create policy "accountant read only delete" on public.payments
  as restrictive for delete to authenticated using (not public.is_accountant_on(coalesce((select p.business_id from public.invoices p where p.id = invoice_id), (select p.business_id from public.estimates p where p.id = estimate_id))));

-- receipts and logo files
drop policy if exists "accountant read only insert" on storage.objects;
create policy "accountant read only insert" on storage.objects
  as restrictive for insert to authenticated with check (bucket_id not in ('receipts', 'business-logos') or not public.is_accountant_on_folder((storage.foldername(name))[1]));
drop policy if exists "accountant read only update" on storage.objects;
create policy "accountant read only update" on storage.objects
  as restrictive for update to authenticated using (bucket_id not in ('receipts', 'business-logos') or not public.is_accountant_on_folder((storage.foldername(name))[1])) with check (bucket_id not in ('receipts', 'business-logos') or not public.is_accountant_on_folder((storage.foldername(name))[1]));
drop policy if exists "accountant read only delete" on storage.objects;
create policy "accountant read only delete" on storage.objects
  as restrictive for delete to authenticated using (bucket_id not in ('receipts', 'business-logos') or not public.is_accountant_on_folder((storage.foldername(name))[1]));

commit;

-- Result: how many rules are in place, and any table with no protection switched on (should be empty).
select
  (select count(*) from pg_policies where policyname like 'accountant read only%') as rules_added,
  (select string_agg(relname, ', ') from pg_class
     where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity) as tables_without_protection;
