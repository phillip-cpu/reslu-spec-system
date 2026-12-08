import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { scrapeProductUrl, normalizeProductUrl } from "@/lib/scraper";
import { copyLibraryAssemblyComponentsToItem } from "@/lib/library-items";
import { DEFAULT_FFE_MARKUP_PERCENT } from "@/lib/ffe-pricing";
import {
  isSupportedBrowserImportUrl,
  shouldAutoScrapeProductUrl,
} from "@/lib/browser-product-import";
import type { CreateItemInput } from "@/types";
import type { ItemWithLinkedMeasurement } from "@/types/round-b";

/**
 * Columns returned by the Spec register (BUILD-SPEC.md §1–2 / Week 2 scope):
 * design data only. Deliberately excludes price_rrp, price_trade, markup_pct,
 * lead_time_weeks, ordered_at, eta, delivered_at, monday_item_id,
 * monday_synced_at — those belong to the internal Pricing & Procurement
 * view and must never appear in this response, even for admins. An explicit
 * column list (not `select("*")`) is used so a future schema addition can
 * never leak into this endpoint by accident.
 *
 * Round B additive: measurement_id/wastage_pct/coverage_per_unit
 * (migration 027) appended — not financial, just quantity-derivation
 * metadata, so team-visible like `quantity` itself. Needed so
 * ProcurementView.tsx (Pricing & Procurement view, which calls the
 * SEPARATE GET /api/items/[id] route for its own admin-gated fields —
 * see that route below) can also show the plain register a "linked"
 * badge if ever surfaced there; primarily consumed via the nested
 * `measurements(...)` join below for the derived-quantity note.
 */
const SPEC_VIEW_COLUMN_NAMES = [
  "id",
  "project_id",
  "library_item_id",
  "item_code",
  "category",
  "name",
  "description",
  "supplier",
  "supplier_email",
  "brand",
  "quantity",
  "cost_scope",
  "unit",
  "location",
  "application_note",
  "colour",
  "material",
  "finish",
  "width_mm",
  "height_mm",
  "length_mm",
  "depth_mm",
  "status",
  "product_url",
  "selected_image_url",
  "image_options",
  "product_details",
  "scrape_status",
  "scrape_attempted_at",
  "scrape_flagged",
  "scrape_flag_note",
  "client_approved",
  "client_flagged",
  "client_flag_note",
  "client_actioned_at",
  "created_by",
  "created_at",
  "updated_at",
  "deleted_at",
  "measurement_id",
  "wastage_pct",
  "coverage_per_unit",
] as const;

const SPEC_VIEW_COLUMNS = SPEC_VIEW_COLUMN_NAMES.join(",");

function toSpecViewItem(item: Record<string, unknown>) {
  return Object.fromEntries(
    SPEC_VIEW_COLUMN_NAMES.map((column) => [column, item[column]])
  );
}

/**
 * Round B additive — nested embed for the linked measurement's
 * label/value/unit, mirroring the exact PostgREST embedded-resource
 * pattern app/api/projects/[id]/estimate/route.ts already uses for
 * `measurements(*, measurement_groups(name))` (see that route). Kept
 * as its own constant (rather than concatenated inline into
 * SPEC_VIEW_COLUMNS above) since it's a joined-table select, not a
 * plain column list, and Supabase's `.select()` accepts both mixed
 * together in one string — see the GET query below where they're
 * combined.
 */
// PostgREST hint required: items↔measurements has TWO FK paths
// (items.measurement_id from 027, measurements.item_id from 007) —
// unhinted embed 500s with "more than one relationship" (Aria, 7 Jul).
const MEASUREMENT_EMBED =
  "measurements!items_measurement_id_fkey(id, label, value, unit)";

/**
 * GET /api/projects/[id]/items
 * Returns all active (non-soft-deleted) spec items for a project,
 * ordered by category then item code. Auth enforced by middleware;
 * RLS restricts to authenticated team sessions (team_all policy).
 *
 * Query filters: ?category=TW&status=Specced&q=basin — category and status
 * are exact matches against the stored values; q does a case-insensitive
 * partial match across name, item_code, supplier, and brand.
 *
 * Phase 14A pagination (BUILD-SPEC.md Phase 14 "pagination/windowing
 * for 200+ item registers"): optional ?limit / ?offset, additive.
 * SpecRegister.tsx (protected, not touched by this change) calls this
 * route with no limit/offset params at all, so it now implicitly gets
 * DEFAULT_LIMIT (500) items rather than a truly unbounded result set.
 * HONEST CAVEAT (not "byte-for-byte unchanged"): a project with MORE
 * than 500 active items would see the register silently show only the
 * first 500 rather than erroring or paging — no project in this
 * studio's real data is anywhere near that today (BUILD-SPEC.md's own
 * framing is "200+ item registers" as the stress case this task
 * future-proofs for, an order of magnitude below DEFAULT_LIMIT), but
 * if that ever changes, the register UI needs to actually adopt
 * limit/offset (or the on-machine engineer should raise DEFAULT_LIMIT)
 * before it silently truncates — flagged here explicitly rather than
 * glossed over. `total` is returned alongside `items` (a `count:
 * "exact"` head query) so a future paged UI has something to page
 * against without a second round trip; any caller destructuring only
 * `{ items }` is unaffected by the extra field.
 */
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 2000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category");
  const status = searchParams.get("status");
  const q = searchParams.get("q");

  const limitParam = Number(searchParams.get("limit"));
  const offsetParam = Number(searchParams.get("offset"));
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(Math.floor(limitParam), MAX_LIMIT)
      : DEFAULT_LIMIT;
  const offset =
    Number.isFinite(offsetParam) && offsetParam > 0 ? Math.floor(offsetParam) : 0;

  let query = supabase
    .from("items")
    .select(`${SPEC_VIEW_COLUMNS},${MEASUREMENT_EMBED}`, { count: "exact" })
    .eq("project_id", id)
    .is("deleted_at", null);

  if (category && category !== "all") {
    query = query.eq("category", category);
  }
  if (status && status !== "all") {
    query = query.eq("status", status);
  }
  if (q && q.trim()) {
    const term = q.trim().replace(/[%_]/g, (m) => `\\${m}`);
    query = query.or(
      `name.ilike.%${term}%,item_code.ilike.%${term}%,supplier.ilike.%${term}%,brand.ilike.%${term}%`
    );
  }

  const { data: rows, error, count } = await query
    .order("category", { ascending: true })
    .order("item_code", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Round B additive: flatten the nested `measurements` embed (a
  // to-one join via items.measurement_id) into `linked_measurement`,
  // same "strip the join, attach a flat named field" shape
  // app/api/projects/[id]/estimate/route.ts already uses for
  // `measurement_groups(name)` → `group_name`. Supabase returns the
  // embed as an object (not array) here since items.measurement_id is
  // a to-one FK, not the reverse one-to-many direction.
  const items: ItemWithLinkedMeasurement[] = (rows ?? []).map((row) => {
    const { measurements: linked, ...rest } = row as unknown as Record<string, unknown> & {
      measurements: { id: string; label: string; value: number; unit: string } | null;
    };
    return {
      ...(rest as unknown as ItemWithLinkedMeasurement),
      linked_measurement: linked ?? null,
    };
  });

  return NextResponse.json({
    items,
    total: count ?? items?.length ?? 0,
    limit,
    offset,
  });
}

/**
 * POST /api/projects/[id]/items
 * body: CreateItemInput (name + category required).
 *
 * item_code is deliberately NOT set here — the DB trigger
 * assign_item_code() generates it per project/category with a
 * race-safe counter (BUILD-SPEC.md §3). The public/reference RRP may
 * be captured during quick-add so an item cannot silently lose its
 * estimate value; negotiated trade price and markup remain confined
 * to the internal Pricing & Procurement view.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: CreateItemInput;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const toNum = (v: unknown) =>
    v === undefined || v === null || v === "" ? null : Number(v);

  // If created from a library item, hydrate defaults from it (the request
  // body still wins for any field it supplies — e.g. a project-specific
  // location or quantity).
  let libraryDefaults: Record<string, unknown> = {};
  if (body.library_item_id) {
    const { data: lib } = await supabase
      .from("library_items")
      .select("*")
      .eq("id", body.library_item_id)
      .single();
    if (lib) {
      libraryDefaults = {
        category: lib.category,
        name: lib.name,
        description: lib.description,
        supplier: lib.supplier,
        supplier_email: lib.supplier_email,
        brand: lib.brand,
        colour: lib.colour,
        material: lib.material,
        finish: lib.finish,
        width_mm: lib.width_mm,
        height_mm: lib.height_mm,
        length_mm: lib.length_mm,
        depth_mm: lib.depth_mm,
        product_url: lib.product_url,
        selected_image_url: lib.default_image_url,
        price_rrp: lib.price_rrp,
        price_trade: lib.price_trade,
      };
    }
  }

  const category = (body.category ?? libraryDefaults.category) as string | undefined;
  const name = (body.name ?? libraryDefaults.name) as string | undefined;

  if (!name?.trim()) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }
  if (!category?.trim()) {
    return NextResponse.json({ error: "category is required" }, { status: 400 });
  }
  if (
    body.cost_scope !== undefined &&
    body.cost_scope !== "direct" &&
    body.cost_scope !== "trade_package"
  ) {
    return NextResponse.json(
      { error: "cost_scope must be direct or trade_package" },
      { status: 400 }
    );
  }
  if (body.quantity != null && (!Number.isFinite(Number(body.quantity)) || Number(body.quantity) < 0)) {
    return NextResponse.json({ error: "Quantity must be non-negative" }, { status: 400 });
  }
  const requestedRrp = toNum(body.price_rrp);
  if (
    body.price_rrp !== undefined &&
    (requestedRrp === null || !Number.isFinite(requestedRrp) || requestedRrp <= 0)
  ) {
    return NextResponse.json(
      { error: "price_rrp must be a number greater than 0" },
      { status: 400 }
    );
  }

  const pick = (bodyVal: string | undefined, libKey: string) =>
    bodyVal?.trim() || (libraryDefaults[libKey] as string | null) || null;
  const productUrl = pick(body.product_url, "product_url");
  const requiresBrowserImport = isSupportedBrowserImportUrl(productUrl);
  const shouldAutoScrape = shouldAutoScrapeProductUrl(productUrl);

  const { data: item, error } = await supabase
    .from("items")
    .insert({
      project_id: id,
      category: category.trim(),
      name: name.trim(),
      description: pick(body.description, "description"),
      supplier: pick(body.supplier, "supplier"),
      supplier_email: pick(body.supplier_email, "supplier_email"),
      brand: pick(body.brand, "brand"),
      quantity: toNum(body.quantity) ?? 1,
      cost_scope: body.cost_scope ?? "direct",
      location: body.location?.trim() || null,
      application_note: body.application_note?.trim() || null,
      colour: pick(body.colour, "colour"),
      material: pick(body.material, "material"),
      finish: pick(body.finish, "finish"),
      width_mm: toNum(body.width_mm) ?? (libraryDefaults.width_mm as number | null) ?? null,
      height_mm: toNum(body.height_mm) ?? (libraryDefaults.height_mm as number | null) ?? null,
      length_mm: toNum(body.length_mm) ?? (libraryDefaults.length_mm as number | null) ?? null,
      depth_mm: toNum(body.depth_mm) ?? (libraryDefaults.depth_mm as number | null) ?? null,
      product_url: productUrl,
      // Duplicate detection (BUILD-SPEC.md "Library — trade price capture
      // & duplicate detection"): keep normalised URL in sync wherever
      // product_url is set. Never blocks creation — normalize returns
      // null on unparsable input.
      product_url_normalized: normalizeProductUrl(productUrl),
      // Bunnings rejects Vercel-origin product fetches with 403. Mark it
      // as intentionally skipped so quick-add does not present a known
      // failure as if it were still loading; product details come from
      // the user-installed browser importer instead.
      scrape_status: requiresBrowserImport ? "skipped" : "pending",
      scrape_flag_note: requiresBrowserImport
        ? "Bunnings product — use the RESLU browser importer"
        : null,
      selected_image_url: (libraryDefaults.selected_image_url as string | null) ?? null,
      // Quick-add sends the canonical ex-GST RRP. A staff-entered value
      // wins over a reusable library default and the scraper only fills
      // price_rrp when it is still null, so this cannot be overwritten by
      // the later fire-and-forget product scrape.
      price_rrp:
        (body.cost_scope ?? "direct") === "trade_package"
          ? null
          : requestedRrp ?? (libraryDefaults.price_rrp as number | null) ?? null,
      price_trade: (libraryDefaults.price_trade as number | null) ?? null,
      // Project selling policy, not reusable library data. Existing
      // items are untouched and the P&P markup cell remains editable.
      markup_pct: DEFAULT_FFE_MARKUP_PERCENT,
      library_item_id: body.library_item_id ?? null,
      created_by: user.id,
    })
    .select()
    .single();

  if (error) {
    // Branch on stable Postgres codes rather than exposing a raw constraint
    // name to staff. 23505 should be unreachable after the counter-repair
    // migration, but a concurrent explicit import may still legitimately
    // claim the same code first; asking the user to retry is safe because the
    // failed INSERT is atomic and created no partial item.
    if (error.code === "23503") {
      return NextResponse.json({ error: "Unknown FF&E category" }, { status: 400 });
    }
    if (error.code === "23505") {
      return NextResponse.json(
        { error: "That FF&E code was just used by another item. Please try adding this item again." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Could not add the FF&E item. Please try again." }, { status: 500 });
  }

  // Track library usage (best-effort) and the project↔library link.
  if (body.library_item_id) {
    const { data: lib } = await supabase
      .from("library_items")
      .select("usage_count")
      .eq("id", body.library_item_id)
      .single();
    if (lib) {
      await supabase
        .from("library_items")
        .update({ usage_count: (lib.usage_count ?? 0) + 1 })
        .eq("id", body.library_item_id);
    }
    await supabase
      .from("project_library_items")
      .upsert(
        { project_id: id, library_item_id: body.library_item_id },
        { onConflict: "project_id,library_item_id" }
      );
    await copyLibraryAssemblyComponentsToItem(
      supabase,
      body.library_item_id,
      item.id,
      user.id
    );
  }

  // Fetch-first scraping (BUILD-SPEC.md: "never block item creation" on
  // scrape outcome) — fire-and-forget, response already carries the
  // created item; the register picks up scrape_status via its own
  // polling/refresh. scrapeProductUrl never throws. Wrapped in
  // next/server's after() so the work isn't killed the instant the
  // response is sent on serverless runtimes (Vercel) — plain
  // `void scrapeProductUrl(...)` is not guaranteed to complete post-response
  // outside a long-lived server.
  if (item?.product_url && shouldAutoScrape) {
    after(() => scrapeProductUrl(item.id, item.product_url));
  }

  // Use an explicit allowlist for the response. Library defaults may include
  // a negotiated trade price, but that internal value must not leak to an
  // ordinary quick-add caller (or reappear through a future schema column).
  return NextResponse.json({ item: toSpecViewItem(item) }, { status: 201 });
}
