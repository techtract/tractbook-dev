-- Bank feed (Plaid): connections, accounts, transactions and invoice payment matches.
-- Run this whole file once in the Supabase SQL editor.
--
-- Design rules:
--   * The Plaid access token lives ONLY in bank_connection_secrets. No signed-in user can
--     read it, not even the owner of the business. Only Edge Functions (service role) can.
--   * Signed-in users can READ their own business's bank data. All writes to connections,
--     accounts and transactions come from Edge Functions (service role).
--   * Every table has row-level security AND explicit grants.
--
-- Amount sign: bank_transactions.amount is positive for money IN (a deposit) and negative
-- for money OUT. Plaid sends the opposite sign, so the sync function flips it.

-- 1. Connections (one row per linked bank login) -------------------------------------------
create table if not exists public.bank_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  provider text not null default 'plaid' check (provider in ('plaid')),
  plaid_item_id text not null unique,
  institution_id text,
  institution_name text,
  status text not null default 'active'
    check (status in ('active','login_required','error','disconnected')),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bank_connections_business_idx on public.bank_connections (business_id);

-- 2. Secrets (access token + sync cursor): backend only ------------------------------------
create table if not exists public.bank_connection_secrets (
  connection_id uuid primary key references public.bank_connections(id) on delete cascade,
  access_token text not null,
  sync_cursor text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Accounts ------------------------------------------------------------------------------
create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.bank_connections(id) on delete cascade,
  plaid_account_id text not null unique,
  name text,
  mask text,
  type text,
  subtype text,
  currency text not null default 'CAD',
  current_balance numeric(14,2),
  available_balance numeric(14,2),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bank_accounts_business_idx on public.bank_accounts (business_id);
create index if not exists bank_accounts_connection_idx on public.bank_accounts (connection_id);

-- 4. Transactions --------------------------------------------------------------------------
-- plaid_transaction_id is unique, so syncing the same transaction twice never duplicates it.
create table if not exists public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  bank_account_id uuid not null references public.bank_accounts(id) on delete cascade,
  plaid_transaction_id text not null unique,
  posted_date date not null,
  authorized_date date,
  amount numeric(14,2) not null,
  currency text not null default 'CAD',
  name text,
  merchant_name text,
  payment_channel text,
  pending boolean not null default false,
  match_status text not null default 'unmatched'
    check (match_status in ('unmatched','suggested','matched','ignored')),
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bank_transactions_business_date_idx
  on public.bank_transactions (business_id, posted_date desc);
create index if not exists bank_transactions_account_idx on public.bank_transactions (bank_account_id);
create index if not exists bank_transactions_unmatched_idx
  on public.bank_transactions (business_id) where match_status = 'unmatched' and amount > 0;

-- 5. Payment matches (the agent's suggestions; one deposit can split across invoices) ------
create table if not exists public.payment_matches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  bank_transaction_id uuid not null references public.bank_transactions(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount_applied numeric(14,2) not null check (amount_applied > 0),
  confidence numeric(4,3) check (confidence between 0 and 1),
  tier text not null default 'fuzzy' check (tier in ('exact','fuzzy','manual')),
  reasons jsonb not null default '[]'::jsonb,
  status text not null default 'suggested' check (status in ('suggested','confirmed','rejected')),
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (bank_transaction_id, invoice_id)
);

create index if not exists payment_matches_business_status_idx
  on public.payment_matches (business_id, status);
create index if not exists payment_matches_invoice_idx on public.payment_matches (invoice_id);

-- 6. Webhook log (backend only; mirrors stripe_webhook_events) -----------------------------
create table if not exists public.bank_webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  webhook_type text,
  webhook_code text,
  raw_payload jsonb,
  created_at timestamptz not null default now()
);

-- 7. Row-level security --------------------------------------------------------------------
alter table public.bank_connections enable row level security;
alter table public.bank_connection_secrets enable row level security;
alter table public.bank_accounts enable row level security;
alter table public.bank_transactions enable row level security;
alter table public.payment_matches enable row level security;
alter table public.bank_webhook_events enable row level security;

-- Active members of a business may read that business's bank data.
drop policy if exists "bank connections select members" on public.bank_connections;
create policy "bank connections select members" on public.bank_connections
  for select to authenticated using (
    exists (
      select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active'
        and m.business_id = bank_connections.business_id
    )
  );

drop policy if exists "bank accounts select members" on public.bank_accounts;
create policy "bank accounts select members" on public.bank_accounts
  for select to authenticated using (
    exists (
      select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active'
        and m.business_id = bank_accounts.business_id
    )
  );

drop policy if exists "bank transactions select members" on public.bank_transactions;
create policy "bank transactions select members" on public.bank_transactions
  for select to authenticated using (
    exists (
      select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active'
        and m.business_id = bank_transactions.business_id
    )
  );

drop policy if exists "payment matches select members" on public.payment_matches;
create policy "payment matches select members" on public.payment_matches
  for select to authenticated using (
    exists (
      select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active'
        and m.business_id = payment_matches.business_id
    )
  );

-- bank_connection_secrets and bank_webhook_events have NO policies on purpose:
-- only the service role (Edge Functions) can touch them.

-- 8. Grants --------------------------------------------------------------------------------
revoke all on public.bank_connections, public.bank_connection_secrets, public.bank_accounts,
  public.bank_transactions, public.payment_matches, public.bank_webhook_events
  from anon, authenticated;

grant select on public.bank_connections, public.bank_accounts,
  public.bank_transactions, public.payment_matches to authenticated;

grant all on public.bank_connections, public.bank_connection_secrets, public.bank_accounts,
  public.bank_transactions, public.payment_matches, public.bank_webhook_events
  to service_role;

-- Not here yet: confirming or rejecting a match (it must also mark the invoice paid, so it
-- will be one function, like settle_invoice_payment) and the sync job. Both come next.
