import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getUserRole } from "@/lib/auth";
import type { PatchForeignCashCostLineInput } from "@/types/foreign-cost-cash";

const VALID_QUOTE_STATUS = new Set(["Q", "S", "NA"]);
const VALID_LINE_KINDS = new Set(["standard", "delivery_allowance"]);
const VALID_GST_TREATMENTS = new Set(["exclusive", "inclusive", "gst_free", "not_applicable"]);

const EDITABLE_FIELDS = new Set([
  "description",
  "estimate_role",
  "qty",
  "unit",
  "rate_ex_gst",
  "cost_ex_gst",
  "quoted_to_client_ex_gst",
  "actual_paid_ex_gst",
  "quote_status",
  "item_id",
  "notes",
  "sort",
  // Week 7 — Estimate ↔ Schedule integration (migration 009_assets_bucket.sql)
  "measurement_id",
  "wastage_pct",
  // Week 9 — Address Book link point (migration 013_boards_contacts.sql):
  // who's quoting/doing the trade for this line.
  "contact_id",
  "line_kind",
  "gst_treatment",
  "source_currency",
  "source_forecast_total_minor",
  "forecast_fx_rate",
]);

const NUMERIC_FIELDS = new Set([
  "qty",
  "rate_ex_gst",
  "cost_ex_gst",
  "quoted_to_client_ex_gst",
  "actual_paid_ex_gst",
  "sort",
  "wastage_pct",
  "source_forecast_total_minor",
  "forecast_fx_rate",
]);

/**
 * PATCH /api/estimate/lines/[id]
 * body: PatchCostLineInput (partial). Validates quote_status enum per
 * the build brief ("PATCH validates quote_status enum"). Whitelisted
 * fields only — section_id/project_id are immutable via this route
 * (moving a line to another section is out of scope this release).
 *
 * Admin-only, per BUILD-SPEC.md §Financial visibility.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  const info = await getUserRole(supabase);
  if (!info) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (info.role !== "admin") {
    return NextResponse.json(
      { error: "Only admins can access the Estimate module" },
      { status: 403 }
    );
  }

  let body: PatchForeignCashCostLineInput;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (
    body.quote_status !== undefined &&
    body.quote_status !== null &&
    !VALID_QUOTE_STATUS.has(body.quote_status)
  ) {
    return NextResponse.json(
      { error: "quote_status must be one of Q, S, NA" },
      { status: 400 }
    );
  }

  if (
    body.line_kind !== undefined &&
    body.line_kind !== null &&
    !VALID_LINE_KINDS.has(body.line_kind)
  ) {
    return NextResponse.json(
      { error: "line_kind must be standard or delivery_allowance" },
      { status: 400 }
    );
  }
  if (body.line_kind === "delivery_allowance" && body.item_id) {
    return NextResponse.json(
      { error: "A Delivery allowance cannot be a reusable FF&E product line" },
      { status: 400 }
    );
  }

  if (
    body.gst_treatment !== undefined &&
    !VALID_GST_TREATMENTS.has(body.gst_treatment)
  ) {
    return NextResponse.json({ error: "Invalid gst_treatment" }, { status: 400 });
  }
  if (
    body.source_currency !== undefined &&
    body.source_currency !== null &&
    !/^[A-Za-z]{3}$/.test(body.source_currency)
  ) {
    return NextResponse.json({ error: "source_currency must be a three-letter code" }, { status: 400 });
  }
  if (
    body.source_forecast_total_minor !== undefined &&
    body.source_forecast_total_minor !== null &&
    (!Number.isSafeInteger(body.source_forecast_total_minor) || body.source_forecast_total_minor < 0)
  ) {
    return NextResponse.json({ error: "source_forecast_total_minor must be a non-negative integer" }, { status: 400 });
  }
  if (
    body.forecast_fx_rate !== undefined &&
    body.forecast_fx_rate !== null &&
    (!Number.isFinite(body.forecast_fx_rate) || body.forecast_fx_rate <= 0)
  ) {
    return NextResponse.json({ error: "forecast_fx_rate must be greater than zero" }, { status: 400 });
  }

  // Week 7 — Estimate ↔ Schedule integration: wastage only makes sense
  // as a percent addition on top of a linked measurement's value, so
  // it's capped at a sane 0–50% range (also enforced by a DB check
  // constraint in migration 009_assets_bucket.sql as a second line of
  // defence for any future direct-SQL write).
  if (
    body.wastage_pct !== undefined &&
    body.wastage_pct !== null &&
    (typeof body.wastage_pct !== "number" ||
      !Number.isFinite(body.wastage_pct) ||
      body.wastage_pct < 0 ||
      body.wastage_pct > 50)
  ) {
    return NextResponse.json(
      { error: "wastage_pct must be a number between 0 and 50" },
      { status: 400 }
    );
  }

  const update: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!EDITABLE_FIELDS.has(key)) continue;
    if (NUMERIC_FIELDS.has(key)) {
      update[key] = value === "" || value === undefined || value === null ? null : Number(value);
    } else if (key === "description" && typeof value === "string") {
      update[key] = value.trim();
    } else if (typeof value === "string") {
      update[key] = key === "source_currency"
        ? value.trim().toUpperCase() || null
        : value.trim() || null;
    } else {
      update[key] = value;
    }
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }
  if (typeof update.qty === "number" && (!Number.isFinite(update.qty) || update.qty < 0)) return NextResponse.json({error: "Quantity must be non-negative"}, {status: 400});
  if (update.description === "") {
    return NextResponse.json({ error: "description cannot be empty" }, { status: 400 });
  }

  const { data: row, error } = await supabase
    .from("cost_lines")
    .update(update)
    .eq("id", id)
    .is("deleted_at", null)
    .select("*, cost_line_source_payments(*)")
    .single();

  if (error) {
    const status = ["23503", "23514"].includes(error.code) ? 400 : 500;
    return NextResponse.json({ error: error.message }, { status });
  }
  if (!row) {
    return NextResponse.json({ error: "Line not found" }, { status: 404 });
  }

  const { cost_line_source_payments, ...line } = row;

  return NextResponse.json({
    line: {
      ...line,
      source_payments: [...(cost_line_source_payments ?? [])].sort((a, b) =>
        a.paid_on.localeCompare(b.paid_on)
      ),
    },
  });
}

/**
 * DELETE /api/estimate/lines/[id]
 * Soft-delete (deleted_at = now()) per BUILD-SPEC.md's cost_lines
 * column list ("...sort, deleted_at)") — financial line items keep an
 * audit trail rather than vanishing outright.
 *
 * Admin-only.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  const info = await getUserRole(supabase);
  if (!info) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (info.role !== "admin") {
    return NextResponse.json(
      { error: "Only admins can access the Estimate module" },
      { status: 403 }
    );
  }

  const { error } = await supabase
    .from("cost_lines")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
