-- Delete a draft invoice safely (22 Dec 2026). Replaces the direct delete from the browser.
create or replace function public.delete_draft_invoice(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v public.invoices%rowtype;
begin
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if not public.can_edit_books(v.business_id) then
    raise exception 'Only the business owner or an admin can delete invoices.';
  end if;
  if v.status <> 'draft' then raise exception 'Only a draft can be deleted.'; end if;
  if exists (select 1 from public.payments where invoice_id = p_invoice_id) then
    raise exception 'This draft has payments recorded, so it can''t be deleted.';
  end if;

  delete from public.invoice_activity where invoice_id = p_invoice_id;
  delete from public.invoices where id = p_invoice_id;

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v.business_id, auth.uid(), 'invoice.draft_deleted', 'invoices', p_invoice_id,
          jsonb_build_object('invoice_number', v.invoice_number, 'total', v.total));
end $$;

revoke all on function public.delete_draft_invoice(uuid) from public, anon;
grant execute on function public.delete_draft_invoice(uuid) to authenticated;
