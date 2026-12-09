-- Empty until an administrator explicitly records purchasing scope and selects an item.
create table public.procurement_scopes (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects(id),
  purpose text not null check (purpose in ('quote','forecast','hold','construction','design','imports')),
  recorded_by uuid not null default auth.uid(),
  recorded_at timestamptz not null default now()
);
create index on public.procurement_scopes(project_id, id desc);

create table public.procurement_item_decisions (
  id bigint generated always as identity primary key,
  scope_id bigint not null references public.procurement_scopes(id),
  item_id uuid not null references public.items(id),
  released boolean not null,
  quantity numeric not null,
  selection_version timestamptz not null,
  recorded_by uuid not null default auth.uid(),
  recorded_at timestamptz not null default now()
);
create index on public.procurement_item_decisions(scope_id,item_id,id desc);

alter table public.procurement_scopes enable row level security;
alter table public.procurement_item_decisions enable row level security;
revoke all on public.procurement_scopes, public.procurement_item_decisions from public, anon, authenticated;
grant select on public.procurement_scopes, public.procurement_item_decisions to authenticated, service_role;
create policy procurement_scope_admin_read on public.procurement_scopes for select to authenticated using (exists (select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy procurement_decision_admin_read on public.procurement_item_decisions for select to authenticated using (exists (select 1 from public.profiles where id=auth.uid() and role='admin'));

-- Serialise scope changes and item decisions for each project. A caller must act
-- against the scope and item version it reviewed. New scopes invalidate prior releases.
create function public.record_procurement_decision(p_project uuid, p_scope bigint, p_action text,
  p_purpose text default null, p_item uuid default null, p_version timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.projects;
  scope public.procurement_scopes;
  selection public.items;
  previous public.procurement_item_decisions;
begin
  if auth.uid() is null or not exists (select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception 'Administrator required' using errcode='42501';
  end if;
  select * into strict job from public.projects where id=p_project and deleted_at is null for update;
  select * into scope from public.procurement_scopes where project_id=p_project order by id desc limit 1;
  if p_scope is distinct from scope.id then raise exception 'Purchasing scope changed. Refresh and review.'; end if;

  if p_action='scope' then
    if p_purpose in ('design','construction','imports') and
       (job.status is distinct from 'active' or job.project_stage not in ('design','preconstruction','construction','handover')) then
      raise exception 'Job stage does not permit purchasing';
    end if;
    if p_purpose is distinct from scope.purpose then
      insert into public.procurement_scopes(project_id,purpose) values(p_project,p_purpose);
    end if;
  elsif p_action in ('release','revoke') then
    select * into strict selection from public.items where id=p_item and project_id=p_project and deleted_at is null for update;
    if selection.updated_at is distinct from p_version then raise exception 'Item changed. Refresh and review.'; end if;
    if p_action='release' and (scope.id is null or scope.purpose not in ('design','construction','imports')
      or job.status is distinct from 'active' or job.project_stage not in ('design','preconstruction','construction','handover')
      or selection.client_approved is not true or selection.quantity <= 0 or selection.cost_scope='trade_package'
      or selection.ordered_at is not null or selection.delivered_at is not null
      or selection.status::text in ('Ordered','On Site','Installed','Delivered')) then
      raise exception 'Item is ineligible for purchasing release';
    end if;
    select * into previous from public.procurement_item_decisions
      where scope_id=scope.id and item_id=p_item order by id desc limit 1;
    if previous.released=(p_action='release') and previous.selection_version=selection.updated_at then return; end if;
    insert into public.procurement_item_decisions(scope_id,item_id,released,quantity,selection_version)
      values(scope.id,p_item,p_action='release',selection.quantity,selection.updated_at);
  else raise exception 'Unknown purchasing action';
  end if;
end;
$$;
revoke all on function public.record_procurement_decision(uuid,bigint,text,text,uuid,timestamptz) from public,anon;
grant execute on function public.record_procurement_decision(uuid,bigint,text,text,uuid,timestamptz) to authenticated;

create view public.released_procurement_items with (security_invoker=true) as
select i.id,i.project_id,i.category,i.item_code,i.name,i.status,i.cost_scope,i.ordered_at,i.delivered_at,i.lead_time_weeks
from public.items i
join public.projects p on p.id=i.project_id
join lateral (select * from public.procurement_scopes where project_id=p.id order by id desc limit 1) s on true
join lateral (select * from public.procurement_item_decisions where scope_id=s.id and item_id=i.id order by id desc limit 1) d on true
where p.deleted_at is null and p.status='active' and p.project_stage in ('design','preconstruction','construction','handover')
  and s.purpose in ('design','construction','imports') and d.released and i.client_approved and i.quantity>0
  and d.quantity=i.quantity and d.selection_version=i.updated_at and i.deleted_at is null and i.ordered_at is null
  and i.delivered_at is null and i.status::text not in ('Ordered','On Site','Installed','Delivered')
  and i.cost_scope is distinct from 'trade_package';
revoke all on public.released_procurement_items from public,anon,authenticated;
grant select on public.released_procurement_items to authenticated,service_role;
notify pgrst,'reload schema';
