-- Tractbook subscription billing, part 1: plan and trial dates for each business.
-- Run this whole file in the Supabase SQL editor. Safe to run again.

create table if not exists public.business_subscriptions (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  plan text not null default 'business',
  status text not null default 'trialing'
    check (status in ('trialing','active','past_due','canceled')),
  trial_starts_at timestamptz not null default now(),
  trial_ends_at timestamptz not null default now() + interval '30 days',
  is_early_customer boolean not null default false,
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_end timestamptz,
  created_at timestamptz not null default now()
);

-- Every time a trial is extended: who got how much, and why
create table if not exists public.trial_extensions (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  old_end timestamptz not null,
  new_end timestamptz not null,
  days integer not null,
  reason text not null,
  created_at timestamptz not null default now()
);

-- Members can read their own plan. Only the server (and you, here) can change it.
alter table public.business_subscriptions enable row level security;
alter table public.trial_extensions enable row level security;

drop policy if exists "subscription select members" on public.business_subscriptions;
create policy "subscription select members" on public.business_subscriptions
  for select to authenticated using (
    exists (select 1 from public.business_members m
      where m.user_id = auth.uid() and m.status = 'active'
        and m.business_id = business_subscriptions.business_id)
  );

revoke all on public.business_subscriptions, public.trial_extensions from anon, authenticated;
grant select on public.business_subscriptions to authenticated;
grant all on public.business_subscriptions, public.trial_extensions to service_role;

-- A new business gets its 30-day trial as soon as it is created
create or replace function public.start_business_trial()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.business_subscriptions (business_id)
  values (new.id)
  on conflict (business_id) do nothing;
  return new;
end;
$$;

drop trigger if exists businesses_start_trial on public.businesses;
create trigger businesses_start_trial after insert on public.businesses
  for each row execute function public.start_business_trial();

-- Businesses that already exist are early customers: free, with no end date
insert into public.business_subscriptions (business_id, is_early_customer)
select id, true from public.businesses
on conflict (business_id) do nothing;

-- Give a business more trial days. Run from the SQL editor only.
-- One extension of up to 15 days is normal; pass true as the 4th value to go beyond that.
create or replace function public.extend_trial(
  p_business_id uuid,
  p_days integer,
  p_reason text,
  p_override boolean default false
)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_old timestamptz;
  v_new timestamptz;
begin
  select trial_ends_at into v_old from public.business_subscriptions
  where business_id = p_business_id for update;
  if not found then
    raise exception 'No subscription row for that business';
  end if;
  if p_days is null or p_days < 1 then
    raise exception 'Days must be 1 or more';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Write a reason';
  end if;
  if not p_override and (p_days > 15
      or exists (select 1 from public.trial_extensions where business_id = p_business_id)) then
    raise exception 'Over the normal limit (one extension, up to 15 days). Add true as the 4th value to allow it.';
  end if;

  -- From the current end date, or from today if the trial has already finished
  v_new := greatest(v_old, now()) + make_interval(days => p_days);
  update public.business_subscriptions set trial_ends_at = v_new where business_id = p_business_id;
  insert into public.trial_extensions (business_id, old_end, new_end, days, reason)
  values (p_business_id, v_old, v_new, p_days, trim(p_reason));
  return v_new;
end;
$$;

revoke all on function public.extend_trial(uuid, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.start_business_trial() from public, anon, authenticated;
