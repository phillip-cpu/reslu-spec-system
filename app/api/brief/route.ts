import { loadBrief } from "@/lib/my-work-brief";
import { loadClosedJobIndex } from "@/lib/closed-job-reminders";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getUserRole } from "@/lib/auth";

export const runtime = "nodejs";

/**
 * GET /api/brief
 * Returns every OPEN item regardless of brief_date. Completed items
 * remain stored for audit/deduplication but are deliberately omitted
 * from My Work so ticking a row clears it from the active view.
 * Carried-over open items keep their "from yesterday"/weekday label.
 *
 * Admin-gated (this round's own "brief admin-gating consistent"
 * verification note): the brief mixes admin-only-sourced rows (leads
 * nurture/stale, ordering_due) with team-visible ones (bookings,
 * trade proposals, insurance) into ONE shared single-team feed
 * (v1 — no per-user brief yet, see migration 041's user_id doc
 * comment) that cannot be split per-role without either exposing
 * admin-only titles/links to non-admins or maintaining two divergent
 * brief views. Gating the WHOLE brief (panel + every /api/brief*
 * route) to admin-only in v1 is the simplest rule that can't leak
 * admin-only data — same "if (isAdmin)" precedent GET /api/my-work's
 * own lead_follow_up/ordering_due sources already established, just
 * applied to the whole feed rather than per-source. Documented here,
 * in this round's docs/API.md, and in the final report.
 * components/my-work/DailyBrief.tsx self-gates by treating a 403 here
 * as "render nothing" rather than needing a separate is_admin prop
 * threaded through MyWorkWorkspace.
 */
export async function GET() {
  const supabase = await createClient();
  const info = await getUserRole(supabase);
  if (!info) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (info.role !== "admin") {
    return NextResponse.json({ error: "The Daily Brief is admin-only in v1." }, { status: 403 });
  }

  return NextResponse.json(await loadBrief(supabase, await loadClosedJobIndex(supabase)));
}
