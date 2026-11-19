-- Customer responses on estimates: accept (typed name) and decline.
-- Run in the Supabase SQL editor BEFORE deploying public-estimate-action. Safe to run twice.

alter table public.estimates
  add column if not exists accepted_at timestamptz,
  add column if not exists accepted_by_name text,
  add column if not exists accepted_ip text,
  add column if not exists declined_at timestamptz,
  add column if not exists decline_reason text;

-- Make sure the status column allows 'declined'.
-- Works whether status is a check constraint or an enum; keeps every value it already allows.
do $$
declare
  col record;
  con record;
  vals text[];
begin
  select data_type, udt_name into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'estimates' and column_name = 'status';

  if col.data_type = 'USER-DEFINED' then
    execute format('alter type public.%I add value if not exists %L', col.udt_name, 'declined');
    raise notice 'status is an enum: declined added';
    return;
  end if;

  for con in
    select conname, pg_get_constraintdef(oid) as def
      from pg_constraint
     where conrelid = 'public.estimates'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%status%'
  loop
    if con.def ilike '%declined%' then
      raise notice 'constraint % already allows declined', con.conname;
    else
      select array_agg(distinct v) into vals
        from (
          select m[1] as v from regexp_matches(con.def, '''([a-z_ ]+)''', 'g') as m
          union
          select 'declined'
        ) s;
      execute format('alter table public.estimates drop constraint %I', con.conname);
      execute format('alter table public.estimates add constraint %I check (status = any (%L::text[]))', con.conname, vals);
      raise notice 'constraint % now allows %', con.conname, vals;
    end if;
  end loop;
end $$;

-- Check: should list a status rule that includes 'declined' (empty if status is an enum).
select conname, pg_get_constraintdef(oid) as rule
  from pg_constraint
 where conrelid = 'public.estimates'::regclass and contype = 'c';
