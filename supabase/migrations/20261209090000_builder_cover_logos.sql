create table public.builder_cover_logos (
  builder_id uuid primary key references public.builder_profiles(id) on delete cascade,
  image text not null check (length(image) <= 700000 and image ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$')
);
alter table public.builder_cover_logos enable row level security;
revoke all on public.builder_cover_logos from public, anon, authenticated;
grant select, insert, update, delete on public.builder_cover_logos to authenticated;
create policy team_read on public.builder_cover_logos for select to authenticated using (true);
create policy admin_write on public.builder_cover_logos for all to authenticated
  using (exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin')) with check (exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'));
