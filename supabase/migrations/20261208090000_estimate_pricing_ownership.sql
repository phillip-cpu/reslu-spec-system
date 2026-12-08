-- Legacy prices and saved estimates retain their original values.
alter table public.cost_lines
  add column estimate_role text not null default 'unreviewed'
    check (estimate_role in ('unreviewed','trade','labour','product_reference')),
  add constraint estimate_reference_requires_item
    check (estimate_role <> 'product_reference' or item_id is not null),
  add constraint estimate_line_project_key unique (project_id,id);
alter table public.items
  add column estimate_basis text not null default 'auto'
    check (estimate_basis in ('auto','trade','rrp','awaiting','excluded')),
  add column estimate_package_id uuid,
  add constraint estimate_package_same_project foreign key (project_id,estimate_package_id)
    references public.cost_lines(project_id,id),
  add constraint estimate_package_scope check (estimate_package_id is null or cost_scope = 'trade_package');

-- Changing the linked item invalidates the previous pricing decision.
create function public.reset_estimate_role_on_relink()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.item_id is distinct from new.item_id then
    new.estimate_role := 'unreviewed';
  end if;
  return new;
end $$;
create trigger reset_estimate_role_on_relink before update of item_id on public.cost_lines
for each row execute function public.reset_estimate_role_on_relink();

create or replace function job_revision_private.clone_json(p jsonb, ids jsonb) returns jsonb language plpgsql set search_path='' as $$
declare result jsonb; k text; v jsonb;
begin
 if jsonb_typeof(p)='array' then select coalesce(jsonb_agg(job_revision_private.clone_json(value,ids)),'[]') into result from jsonb_array_elements(p); return result; end if;
 if jsonb_typeof(p)<>'object' then return p; end if;
 result='{}';
 for k,v in select * from jsonb_each(p) loop
  if k in ('actual_paid_ex_gst','invoice_id','invoice_line_id','payment_id','xero_id','xero_invoice_id','ordered_at','delivered_at','client_actioned_at') then v='null';
  elsif k in ('source_payments','cost_line_source_payments') then v='[]';
  elsif k='client_approved' then v='false';
  elsif k in ('id','section_id','group_id','measurement_id','item_id','sow_id','parent_item_id','option_id','estimate_package_id') and ids ? (v#>>'{}') then v=ids->(v#>>'{}');
  else v=job_revision_private.clone_json(v,ids); end if;
  result=result||jsonb_build_object(k,v);
 end loop;
 if ids ? (p->>'id') then result=result||jsonb_build_object('origin_id',p->>'id'); end if;
 return result;
end$$;
