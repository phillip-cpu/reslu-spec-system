import { currentBriefRows } from "@/lib/released-order-timing";
import { isClosedJobReminder, type loadClosedJobIndex } from "@/lib/closed-job-reminders";
import { carriedOverLabel } from "@/lib/daily-brief";
import { rankMorningBriefItems } from "@/lib/morning-brief";
import type { BriefResponse, DailyBriefItem, DailyBriefItemWithMeta } from "@/types/round-daily-brief";

import type { MyWorkItem } from "@/types/phase-12a-b";
import type { SupabaseClient } from "@supabase/supabase-js";

export function briefAlertItem(row: DailyBriefItemWithMeta): MyWorkItem {
  const generated = row.created_by_kind === "system" && row.link_href &&
    ["booking", "ordering", "lead", "trade", "birthday", "calendar"].includes(row.source);
  // Repeated open reminders share the first occurrence of the same condition.
  return { kind: "brief_alert", id: generated ? JSON.stringify([row.source, row.link_href]) : row.id,
    condition_version: row.created_at, title: row.title, due: row.brief_date,
    project: row.project, href: row.link_href ?? "/my-work", meta: row.source };
}

export async function loadBrief(supabase: SupabaseClient, closedJobs: Awaited<ReturnType<typeof loadClosedJobIndex>>) {
  const { data: openRows, error: openError } = await supabase
    .from("daily_brief_items")
    .select("*")
    .eq("status", "open")
    .order("brief_date", { ascending: true })
    .order("created_at", { ascending: true });

  if (openError) {
    throw new Error("Could not load Daily Brief");
  }
  const refreshedAt = new Date();
  const rows = await currentBriefRows(supabase, (openRows ?? []) as DailyBriefItem[], refreshedAt);
  const seen = new Set<string>();
  const active = rows.filter(row => {
    if (isClosedJobReminder(closedJobs, row)) return false;
    if (row.created_by_kind !== "system" || !row.link_href || !["booking", "ordering", "lead", "trade", "birthday", "calendar"].includes(row.source)) return true;
    const source = JSON.stringify([row.source, row.link_href, row.title]);
    if (seen.has(source)) return false;
    seen.add(source);
    return true;
  });
  const rankedRows = rankMorningBriefItems(active, refreshedAt);

  const projectIds = [...new Set(rankedRows.map((r) => r.project_id).filter((id): id is string => !!id))];
  const { data: projects } = projectIds.length
    ? await supabase.from("projects").select("id,name,alias").in("id", projectIds)
    : { data: [] as { id: string; name: string; alias: string | null }[] };
  const projectById = new Map((projects ?? []).map((p) => [p.id, p]));

  const items: DailyBriefItemWithMeta[] = rankedRows.map((r) => {
    const project = r.project_id ? projectById.get(r.project_id) ?? null : null;
    // "added to {project}" (board-task conversion) / "added to Office"
    // (office-task conversion, converted_office_task_id) — see
    // migration 041's own "SECOND DEVIATION NOTE" for why these are
    // two separate FK columns, and daily_brief_items' own comment for
    // why this label is computed here rather than stored.
    const convertedLabel = r.converted_task_id
      ? `added to ${project?.name ?? "project"}`
      : r.converted_office_task_id
        ? "added to Office"
        : null;
    return {
      ...r,
      project,
      carried_over_label: carriedOverLabel(r.brief_date, refreshedAt),
      converted_label: convertedLabel,
    };
  });

  const body: BriefResponse = {
    items,
    refreshed_at: refreshedAt.toISOString(),
    done_count: 0,
    total_count: items.length,
  };
  return body;
}
