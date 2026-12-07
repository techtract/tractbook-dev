-- Tractbook: import wizard support + permanent delete of voided entries
-- Safe to run again. Run in the Supabase SQL editor.

-- 1. Remember how each bank account's file is laid out, so the next import maps itself. ---------
create table if not exists public.bank_import_mappings (
  bank_account_id uuid primary key references public.bank_accounts(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  mapping jsonb not null default '{}'::jsonb,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

alter table public.bank_import_mappings enable row level security;

drop policy if exists "import mappings select" on public.bank_import_mappings;
create policy "import mappings select" on public.bank_import_mappings
  for select to authenticated using (public.can_edit_books(business_id));

drop policy if exists "import mappings insert" on public.bank_import_mappings;
create policy "import mappings insert" on public.bank_import_mappings
  for insert to authenticated with check (
    public.can_edit_books(business_id)
    and exists (select 1 from public.bank_accounts a where a.id = bank_account_id and a.business_id = bank_import_mappings.business_id)
  );

drop policy if exists "import mappings update" on public.bank_import_mappings;
create policy "import mappings update" on public.bank_import_mappings
  for update to authenticated
  using (public.can_edit_books(business_id))
  with check (
    public.can_edit_books(business_id)
    and exists (select 1 from public.bank_accounts a where a.id = bank_account_id and a.business_id = bank_import_mappings.business_id)
  );

revoke all on public.bank_import_mappings from anon, authenticated;
grant select, insert, update on public.bank_import_mappings to authenticated;
grant all on public.bank_import_mappings to service_role;

-- 2. Lines guard: still blocks edits to posted or void entries, but lets the owner's purge function through.
create or replace function public.guard_journal_lines()
returns trigger language plpgsql set search_path = public as $$
declare
  v_status text;
begin
  if tg_op = 'DELETE' and coalesce(current_setting('tractbook.purge_voided', true), '') = '1' then
    return old;
  end if;
  select status into v_status from public.journal_entries
    where id = coalesce(old.entry_id, new.entry_id);
  if v_status is not null and v_status <> 'draft' then
    raise exception 'A posted journal entry cannot be changed. Void it and post a new one.';
  end if;
  return coalesce(new, old);
end $$;

-- 3. Permanently delete VOIDED entries. Owner only. Every deleted entry is written to the audit log
--    by the existing trigger, plus one summary row. Posted entries and drafts are never touched here.
create or replace function public.delete_voided_entries(p_business_id uuid, p_entry_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_deleted integer := 0;
  v_asked integer := coalesce(array_length(p_entry_ids, 1), 0);
begin
  if not exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id and m.user_id = auth.uid() and m.status = 'active' and m.role::text = 'owner'
  ) then
    raise exception 'Only the business owner can permanently delete voided entries.';
  end if;
  if v_asked = 0 then raise exception 'No entries were chosen.'; end if;
  if v_asked > 2000 then raise exception 'Delete at most 2,000 entries at a time.'; end if;

  perform set_config('tractbook.purge_voided', '1', true);

  with gone as (
    delete from public.journal_entries
     where business_id = p_business_id and id = any(p_entry_ids) and status = 'void'
    returning id
  )
  select count(*) into v_deleted from gone;

  perform set_config('tractbook.purge_voided', '', true);

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (p_business_id, auth.uid(), 'journal_entries.purged_voided', 'journal_entries', null,
          jsonb_build_object('requested', v_asked, 'deleted', v_deleted, 'skipped', v_asked - v_deleted));

  return jsonb_build_object('deleted', v_deleted, 'skipped', v_asked - v_deleted);
end $$;

revoke all on function public.delete_voided_entries(uuid, uuid[]) from public, anon;
grant execute on function public.delete_voided_entries(uuid, uuid[]) to authenticated;
