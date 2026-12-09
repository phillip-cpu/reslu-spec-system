import { buildOrderingCandidates } from "./daily-brief.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deriveOrderBy, type OrderByItemInput } from "./order-by.ts";
import { loadItemScheduleRequirementData } from "./item-schedule-requirements-server";

export async function loadReleasedOrderTiming(supabase: SupabaseClient, projectId?: string, now = new Date()) {
  let query = supabase.from("released_procurement_items").select("*").order("id");
  if (projectId) query = query.eq("project_id", projectId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const items = (data ?? []) as (OrderByItemInput & { item_code: string; name: string })[];
  const ids = [...new Set(items.map(item => item.project_id))];
  const links = ids.length ? (await loadItemScheduleRequirementData(supabase, ids)).orderByInputs : [];
  return { items, results: deriveOrderBy(items, [], [], [], now, links) };
}

export async function loadReleasedBriefCandidates(supabase: SupabaseClient, now: Date) {
  const { items: itemRows, results: orderingResults } = await loadReleasedOrderTiming(supabase, undefined, now);
  if (!itemRows.length) return [];
  const dueOrOverdue = orderingResults.filter((r) => r.status === "due_soon" || r.status === "overdue");
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  const rollup = new Map<
    string,
    { project_id: string; preset_name: string; count: number; earliest_order_by: string; earliest_works_date: string; first_item_id: string }
  >();
  for (const r of dueOrOverdue) {
    const item = itemById.get(r.item_id);
    if (!item || !r.order_by || !r.works_date) continue;
    const presetName = r.required_trade_role ?? r.matched_preset?.name ?? "Unmapped trade";
    const key = `${item.project_id}::${presetName}`;
    const existingGroup = rollup.get(key);
    if (!existingGroup) {
      rollup.set(key, {
        project_id: item.project_id,
        preset_name: presetName,
        count: 1,
        earliest_order_by: r.order_by,
        earliest_works_date: r.works_date,
        first_item_id: r.item_id,
      });
    } else {
      existingGroup.count += 1;
      if (r.order_by < existingGroup.earliest_order_by) existingGroup.earliest_order_by = r.order_by;
      if (r.works_date < existingGroup.earliest_works_date) existingGroup.earliest_works_date = r.works_date;
    }
  }

  return buildOrderingCandidates([...rollup.values()]);
}

// Preserve historical rows while dropping obsolete system reminders from active feeds.
export async function currentBriefRows<T extends {source: string; title: string; link_href: string | null; created_by_kind: string}>(
  supabase: SupabaseClient, rows: T[], now: Date
): Promise<T[]> {
  const managed = (row: T) => row.source === "ordering" && row.created_by_kind === "system";
  if (!rows.some(managed)) return rows;
  const candidates = await loadReleasedBriefCandidates(supabase, now);
  const byLink = new Map(candidates.map(row => [row.link_href, row.title]));
  return rows.flatMap(row => {
    if (!managed(row)) return [row];
    const title = byLink.get(row.link_href ?? "");
    return title ? [{ ...row, title }] : [];
  });
}
