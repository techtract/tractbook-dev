-- Import history: every statement import keeps its original file, a fingerprint, the rows that were set aside,
-- and the balance check. Run once in the Supabase SQL editor.
--
-- Who can do what:
--   See history, set-aside rows, download the original file ... owner and admin (can_edit_books)
--   Delete the original file ................................... owner only, with a reason, never if its
--                                                                transactions are already in the books
--   Change or remove history lines directly .................... nobody (only the functions below write)
-- Every start, finish and delete is written to the audit log, which cannot be changed or deleted.

-- 1. A private bucket for the original files (10 MB, spreadsheets and CSV only).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bank-statements', 'bank-statements', false, 10485760,
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
    'text/plain'
  ]
)
on conflict (id) do update
  set public = false, file_size_limit = 10485760, allowed_mime_types = excluded.allowed_mime_types;

-- 2. One line per import.
create table if not exists public.bank_import_batches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  bank_account_id uuid references public.bank_accounts(id) on delete set null, -- history outlives the account
  account_name text,
  imported_by uuid not null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  sheet_name text check (sheet_name is null or char_length(sheet_name) <= 120),
  file_size bigint not null check (file_size between 1 and 10485760),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null unique,
  kind text not null check (kind in ('bank', 'card')),
  total_rows integer not null check (total_rows between 0 and 200000),
  expected_count integer not null check (expected_count between 0 and 200000), -- rows the person chose to import
  imported_count integer not null default 0,
  skipped_count integer not null default 0,
  set_aside_count integer not null default 0,
  proof jsonb,
  layout jsonb,
  reader_source text check (reader_source is null or reader_source in ('klara', 'rules')),
  reader_confidence text check (reader_confidence is null or reader_confidence in ('high', 'medium', 'low')),
  status text not null default 'importing' check (status in ('importing', 'complete')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  file_deleted_at timestamptz,
  file_deleted_by uuid,
  file_delete_reason text
);
create index if not exists bank_import_batches_business_idx on public.bank_import_batches (business_id, created_at desc);
create index if not exists bank_import_batches_hash_idx on public.bank_import_batches (business_id, file_sha256);

-- 3. The rows that were NOT imported, with the reason. Removed together with the file if the file is deleted.
create table if not exists public.bank_import_set_aside (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.bank_import_batches(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  source_row integer not null,
  kind text not null,
  reason text not null,
  row_text text not null,
  needs_look boolean not null default false
);
create index if not exists bank_import_set_aside_batch_idx on public.bank_import_set_aside (batch_id, source_row);

-- 4. Each imported transaction remembers which file and which row it came from.
alter table public.bank_transactions add column if not exists import_batch_id uuid references public.bank_import_batches(id) on delete set null;
alter table public.bank_transactions add column if not exists source_row integer;
create index if not exists bank_transactions_batch_idx on public.bank_transactions (import_batch_id, source_row);

-- 5. Row level security. Reading: owner and admin. Writing: only through the functions below.
alter table public.bank_import_batches enable row level security;
alter table public.bank_import_set_aside enable row level security;

drop policy if exists "import batches select" on public.bank_import_batches;
create policy "import batches select" on public.bank_import_batches for select to authenticated using (public.can_edit_books(business_id));
drop policy if exists "import set aside select" on public.bank_import_set_aside;
create policy "import set aside select" on public.bank_import_set_aside for select to authenticated using (public.can_edit_books(business_id));

revoke all on public.bank_import_batches from anon, authenticated;
revoke all on public.bank_import_set_aside from anon, authenticated;
grant select on public.bank_import_batches to authenticated;
grant select on public.bank_import_set_aside to authenticated;

-- 6. Start an import: checks who is asking, writes the history line and the set-aside rows, returns where the file goes.
create or replace function public.start_bank_import(p_bank_account_id uuid, p_file jsonb, p_set_aside jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  if not public.can_edit_books(v_acct.business_id) then
    raise exception 'Only the business owner or an admin can import statements.';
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
end $$;

-- 7. Import rows into an account. Same checks as before, and each row now remembers its batch and file row.
drop function if exists public.import_bank_rows(uuid, jsonb);
create or replace function public.import_bank_rows(p_bank_account_id uuid, p_rows jsonb, p_batch_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acct public.bank_accounts%rowtype;
  v_batch public.bank_import_batches%rowtype;
  v_provider text;
  v_total integer;
  v_inserted integer;
begin
  select * into v_acct from public.bank_accounts where id = p_bank_account_id;
  if not found then raise exception 'Bank account not found.'; end if;
  if not public.can_edit_books(v_acct.business_id) then
    raise exception 'Only the business owner can import transactions.';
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
end $$;

-- 8. Finish an import: counts come from the database, not from the browser.
create or replace function public.complete_bank_import(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.bank_import_batches%rowtype;
  v_in integer;
  v_skip integer;
begin
  select * into v_batch from public.bank_import_batches where id = p_batch_id;
  if not found then raise exception 'Import not found.'; end if;
  if not public.can_edit_books(v_batch.business_id) then raise exception 'Not allowed.'; end if;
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
end $$;

-- 9. Delete the original file. Owner only, with a reason. Refused when its transactions are already in the books.
-- The history line, the fingerprint and the counts stay forever. Only the file and the set-aside text go.
create or replace function public.delete_bank_import_file(p_batch_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.bank_import_batches%rowtype;
  v_in_books integer;
begin
  select * into v_batch from public.bank_import_batches where id = p_batch_id;
  if not found then raise exception 'Import not found.'; end if;
  if not public.is_business_owner(v_batch.business_id, auth.uid()) then
    raise exception 'Only the business owner can delete an original file.';
  end if;
  if v_batch.file_deleted_at is not null then raise exception 'This file was already deleted.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for deleting the file.'; end if;

  select count(*) into v_in_books from public.bank_transactions
   where import_batch_id = p_batch_id and match_status not in ('unmatched', 'suggested');
  if v_in_books > 0 then
    raise exception 'Cannot delete: % transaction(s) from this file are already in your books. Keep the file as their source.', v_in_books;
  end if;

  update public.bank_import_batches
     set file_deleted_at = now(), file_deleted_by = auth.uid(), file_delete_reason = left(trim(p_reason), 500)
   where id = p_batch_id;
  delete from public.bank_import_set_aside where batch_id = p_batch_id;

  insert into public.audit_logs (business_id, actor_id, action, table_name, record_id, details)
  values (v_batch.business_id, auth.uid(), 'bank_imports.file_deleted', 'bank_import_batches', p_batch_id,
          jsonb_build_object('file_name', v_batch.file_name, 'file_sha256', v_batch.file_sha256,
                             'file_size', v_batch.file_size, 'imported', v_batch.imported_count,
                             'set_aside', v_batch.set_aside_count, 'reason', left(trim(p_reason), 500)));

  return jsonb_build_object('storage_path', v_batch.storage_path);
end $$;

revoke all on function public.start_bank_import(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.import_bank_rows(uuid, jsonb, uuid) from public, anon;
revoke all on function public.complete_bank_import(uuid) from public, anon;
revoke all on function public.delete_bank_import_file(uuid, text) from public, anon;
grant execute on function public.start_bank_import(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.import_bank_rows(uuid, jsonb, uuid) to authenticated;
grant execute on function public.complete_bank_import(uuid) to authenticated;
grant execute on function public.delete_bank_import_file(uuid, text) to authenticated;

-- 10. Who may touch the files. The first folder of a file's path is its business, so nobody can reach another business's file.
create or replace function public.statement_object_business(p_name text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end
$$;

drop policy if exists "bank statements read" on storage.objects;
create policy "bank statements read" on storage.objects for select to authenticated
  using (bucket_id = 'bank-statements' and public.can_edit_books(public.statement_object_business(name)));

-- Upload only into a file slot that an open import just created for you. No overwrite: there is no update policy.
drop policy if exists "bank statements upload" on storage.objects;
create policy "bank statements upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'bank-statements'
    and public.can_edit_books(public.statement_object_business(name))
    and exists (
      select 1 from public.bank_import_batches b
      where b.storage_path = name and b.imported_by = auth.uid() and b.status = 'importing' and b.file_deleted_at is null
    )
  );

-- Remove a file only after the owner deleted it through delete_bank_import_file, which writes the audit row first.
drop policy if exists "bank statements delete" on storage.objects;
create policy "bank statements delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'bank-statements'
    and public.is_business_owner(public.statement_object_business(name), auth.uid())
    and exists (
      select 1 from public.bank_import_batches b
      where b.storage_path = name and b.file_deleted_at is not null
    )
  );
