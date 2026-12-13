-- Tractbook subscription billing, part 2: remember when a subscription is set to end.
-- Run this whole file in the Supabase SQL editor. Safe to run again.

alter table public.business_subscriptions
  add column if not exists cancel_at_period_end boolean not null default false;
