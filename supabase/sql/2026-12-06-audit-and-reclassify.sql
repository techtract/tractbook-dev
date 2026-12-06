-- Tractbook: audit log + reclassify with AJE numbering
-- Safe to run again. Run in the Supabase SQL editor (or save under supabase/sql/ and run it).

-- 1. Audit log: who did what, when. Nobody can edit or delete rows, not even the owner. ----------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  actor_id uuid,
  action text not null,
  table_name text not null,
  record_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_business_time_idx on public.audit_logs (business_id, created_at desc);
create index if not exists audit_logs_record_idx on public.audit_logs (record_id);

alter table public.audit_logs enable row level security;

drop policy if exists "audit logs select owners admins" on public.audit_logs;
create policy "audit logs select owners admins" on public.audit_logs
  for select to authenticated
  using (public.can_edit_books(business_id));

revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
grant all on public.audit_logs to service_role;

create or replace function public.audit_logs_immutable()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'The audit log cannot be changed or deleted.';
end $$;

drop trigger if exists audit_logs_no_change on public.audit_logs;
create trigger audit_logs_no_change
  before update or delete on public.audit_logs
  for each row execute function public.audit_logs_immutable();

-- 2. Write to the log automatically, whichever screen or function made the change. ----------------
create or replace function public.log_journal_entry_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
    values (new.business_id, auth.uid(),
            case when new.source = 'adjustment' then 'journal_entry.adjusted' else 'journal_entry.created' end,
            'journal_entries', new.id,
            jsonb_build_object('entry_number', new.entry_number, 'status', new.status,
                               'source', new.source, 'memo', new.memo));
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
    values (new.business_id, auth.uid(), 'journal_entry.' || new.status, 'journal_entries', new.id,
            jsonb_build_object('entry_number', new.entry_number, 'from', old.status, 'to', new.status,
                               'void_reason', new.void_reason));
  elsif tg_op = 'DELETE' then
    insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
    values (old.business_id, auth.uid(), 'journal_entry.deleted', 'journal_entries', old.id,
            jsonb_build_object('entry_number', old.entry_number, 'status', old.status));
    return old;
  end if;
  return new;
end $$;

drop trigger if exists journal_entries_audit on public.journal_entries;
create trigger journal_entries_audit
  after insert or update or delete on public.journal_entries
  for each row execute function public.log_journal_entry_change();

create or replace function public.log_account_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (new.business_id, auth.uid(),
          case when tg_op = 'INSERT' then 'account.created' else 'account.changed' end,
          'chart_of_accounts', new.id,
          jsonb_build_object('code', new.code, 'name', new.name, 'is_active', new.is_active));
  return new;
end $$;

drop trigger if exists chart_of_accounts_audit on public.chart_of_accounts;
create trigger chart_of_accounts_audit
  after insert or update on public.chart_of_accounts
  for each row execute function public.log_account_change();

-- 3. Adjusting entries (AJE series) and a link back to the entry being corrected. ------------------
alter table public.journal_counters add column if not exists aje_last_number integer not null default 0;
alter table public.journal_entries add column if not exists reclassified_from uuid
  references public.journal_entries(id) on delete set null;

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.journal_entries'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%source%'
  loop
    execute format('alter table public.journal_entries drop constraint %I', c);
  end loop;
  alter table public.journal_entries add constraint journal_entries_source_check
    check (source in ('manual','bank','invoice','expense','system','adjustment'));
end $$;

-- 4. Reclassify: move what a posted entry put in one account to another account. ------------------
-- The original entry is never touched. A new posted AJE entry reverses the old account and
-- books the new one, so the history shows both.
create or replace function public.reclassify_entry(
  p_entry_id uuid,
  p_from_account uuid,
  p_to_account uuid,
  p_reason text
) returns uuid language plpgsql security definer set search_path = public as $$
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
  if not public.can_edit_books(v_entry.business_id) then
    raise exception 'Only the business owner or an admin can reclassify.';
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
end $$;

revoke all on function public.reclassify_entry(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.reclassify_entry(uuid, uuid, uuid, text) to authenticated;

-- 5. Fix from the security check: pin the search path on the line guard. ---------------------------
alter function public.guard_journal_lines() set search_path = public;
