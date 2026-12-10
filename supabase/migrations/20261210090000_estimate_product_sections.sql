-- Display ownership is independent of package coverage and pricing. No historical backfill.
alter table public.cost_sections
  add column estimate_categories text[],
  add constraint estimate_section_project_key unique (project_id, id);
alter table public.items
  add column estimate_section_id uuid,
  add constraint estimate_section_same_project foreign key (project_id, estimate_section_id)
    references public.cost_sections(project_id, id) on delete set null (estimate_section_id);
create index items_estimate_section_idx on public.items(estimate_section_id) where estimate_section_id is not null;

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
  elsif k in ('id','section_id','group_id','measurement_id','item_id','sow_id','parent_item_id','option_id','estimate_package_id','estimate_section_id') and ids ? (v#>>'{}') then v=ids->(v#>>'{}');
  else v=job_revision_private.clone_json(v,ids); end if;
  result=result||jsonb_build_object(k,v);
 end loop;
 if ids ? (p->>'id') then result=result||jsonb_build_object('origin_id',p->>'id'); end if;
 return result;
end$$;
