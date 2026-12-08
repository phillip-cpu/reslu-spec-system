create table public.my_work_dispositions (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  source_id text not null,
  condition_version text not null,
  state text not null check (state in ('scheduled','dismissed','completed')),
  next_date date,
  outcome text,
  snapshot jsonb not null,
  primary key (user_id, kind, source_id, condition_version),
  check (state <> 'scheduled' or next_date is not null)
);
alter table public.my_work_dispositions enable row level security;
create policy own_dispositions on public.my_work_dispositions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- Migration 002 grants broad default table privileges; limit personal history to row-level operations.
revoke all on public.my_work_dispositions from authenticated;
grant select, insert, update, delete on public.my_work_dispositions to authenticated;
revoke all on public.my_work_dispositions from anon;

-- Existing duplicates retain their original records. Only new generated rows
-- participate in this unique index. The trigger also checks older open rows.
alter table public.daily_brief_items add column generation_guard boolean;
create unique index daily_brief_generated_open on public.daily_brief_items(source, link_href, generation_guard);
create function public.guard_brief_generation() returns trigger language plpgsql
set search_path = public as $$
begin
  if new.status <> 'open' then
    new.generation_guard := null;
  elsif tg_op = 'INSERT' and new.generation_guard is true then
    if exists (select 1 from daily_brief_items where status = 'open'
               and source = new.source and link_href = new.link_href) then
      return null;
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_brief_generation before insert or update of status on public.daily_brief_items
  for each row execute function public.guard_brief_generation();
