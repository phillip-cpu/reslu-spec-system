import { loadReleasedOrderTiming } from "@/lib/released-order-timing";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getUserRole } from "@/lib/auth";
import { missingLeadTimes } from "@/lib/order-by";
import type { OrderByResponse, OrderByRow } from "@/types/order-by";

export const runtime = "nodejs";

/** Admin-only planning dates for explicitly released project items. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;
  const supabase = await createClient();

  const info = await getUserRole(supabase);
  if (!info) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (info.role !== "admin") {
    return NextResponse.json(
      { error: "Only admins can access order-by data" },
      { status: 403 }
    );
  }

  const { items: items, results } = await loadReleasedOrderTiming(supabase, projectId);
  const missing = missingLeadTimes(items);

  const rows: OrderByRow[] = results.map((r) => ({
    item_id: r.item_id,
    status: r.status,
    order_by: r.order_by,
    works_date: r.works_date,
    matched_preset_name: r.matched_preset?.name ?? null,
    timing_basis: r.timing_basis ?? "category_contact_fallback",
    required_activity_id: r.required_activity_id ?? null,
    required_activity_title: r.required_activity_title ?? null,
    matched_trade_name: r.required_trade_role ?? r.matched_preset?.name ?? null,
    buffer_days: r.buffer_days ?? 0,
    matched_contact: null,
  }));

  const body: OrderByResponse = {
    rows,
    missing_lead_time_item_ids: missing.map((m) => m.item_id),
  };
  return NextResponse.json(body);
}
