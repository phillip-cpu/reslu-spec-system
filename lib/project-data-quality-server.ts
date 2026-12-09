import { loadReleasedOrderTiming } from "@/lib/released-order-timing";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deriveProjectDataQuality } from "@/lib/project-data-quality";
import type {
  DataQualityColumnInput,
  DataQualityItemInput,
  DataQualityTaskInput,
  DataQualityVisitInput,
  ProjectDataQualityResponse,
} from "@/types/data-quality";

export function adelaideDateKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Adelaide",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

/**
 * Load the bounded project inputs used by the pure data-quality engine.
 * Keeping this in one server-only module means the Project Health panel,
 * Aria's company-wide feed and the automated action sync cannot drift into
 * three different definitions of the same risk.
 */
export async function loadProjectDataQuality(
  supabase: SupabaseClient,
  projectId: string,
  now = new Date()
): Promise<ProjectDataQualityResponse> {
  const [itemsResult, columnsResult, tasksResult, visitsResult, timing] =
    await Promise.all([
      supabase
        .from("items")
        .select(
          "id,item_code,category,name,quantity,cost_scope,status,supplier,supplier_contact_id,price_trade,price_rrp,lead_time_weeks,ordered_at,delivered_at"
        )
        .eq("project_id", projectId)
        .is("deleted_at", null),
      supabase.from("board_columns").select("id,name").eq("project_id", projectId),
      supabase
        .from("board_tasks")
        .select(
          "id,project_id,title,column_id,booking_date,booking_end_date,visit_id,contact_id"
        )
        .eq("project_id", projectId)
        .is("deleted_at", null),
      supabase
        .from("trade_visits")
        .select("id,project_id,status,start_date,end_date,contact_id")
        .eq("project_id", projectId)
        .is("deleted_at", null),
      loadReleasedOrderTiming(supabase, projectId, now),
    ]);

  const queryError =
    itemsResult.error ??
    columnsResult.error ??
    tasksResult.error ??
    visitsResult.error;
  if (queryError) throw new Error(queryError.message);

  const items = (itemsResult.data ?? []) as DataQualityItemInput[];
  const itemIds = items.map((item) => item.id);
  const { data: roomRows, error: roomsError } = itemIds.length
    ? await supabase.from("item_rooms").select("item_id").in("item_id", itemIds)
    : { data: [] as { item_id: string }[], error: null };
  if (roomsError) throw new Error(roomsError.message);

  const taskRows = (tasksResult.data ?? []) as Array<
    DataQualityTaskInput & { project_id: string; contact_id: string | null }
  >;
  const visitRows = (visitsResult.data ?? []) as Array<
    DataQualityVisitInput & { project_id: string; contact_id: string | null }
  >;

  const today = adelaideDateKey(now);
  const orderBy = timing.results.map((row) => ({
    item_id: row.item_id,
    status: row.status,
    order_by: row.order_by,
    works_date: row.works_date,
  }));

  return deriveProjectDataQuality({
    project_id: projectId,
    items,
    room_item_ids: (roomRows ?? []).map((row) => row.item_id),
    columns: (columnsResult.data ?? []) as DataQualityColumnInput[],
    tasks: taskRows,
    visits: visitRows,
    order_by: orderBy,
    today,
  });
}
