import { NextResponse } from "next/server";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { getUserRole } from "@/lib/auth";
import { loadMyWork } from "@/lib/my-work-server";
import { adelaideNowParts } from "@/lib/time-format";
import { computeSpecHealth } from "@/lib/health";
import { channelPillLevel, heartbeatAgeLevel, overallHealthLevel } from "@/lib/health-status";
import type { HealthChannel, HealthHeartbeat, HealthPillLevel } from "@/types/health-push";

export const runtime = "nodejs";

export async function GET() {
  const supabase = await createClient();
  const info = await getUserRole(supabase);
  if (!info) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { role } = info;
  const isAdmin = role === "admin";

  const today = new Date();
  const todayStr = adelaideNowParts(today).date;

  // ---- leads_followups (admin only) ----
  let leadsFollowups = 0;
  if (isAdmin) {
    const { count } = await supabase
      .from("leads")
      .select("id", { count: "exact", head: true })
      .is("deleted_at", null)
      .not("follow_up_date", "is", null)
      .lte("follow_up_date", todayStr);
    leadsFollowups = count ?? 0;
  }

  const { due_count: myWorkDue } = await loadMyWork(supabase, info);

  let healthLevel: HealthPillLevel = "green";
  if (isAdmin) {
    try {
      const service = createServiceRoleClient();
      const [{ data: heartbeat }, { data: channels }, specHealth] = await Promise.all([
        service.from("health_heartbeats").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
        service.from("health_channels").select("*").order("channel", { ascending: true }),
        computeSpecHealth(service),
      ]);
      const latestHeartbeat = (heartbeat as HealthHeartbeat | null) ?? null;
      const heartbeatMinutes = latestHeartbeat
        ? (Date.now() - new Date(latestHeartbeat.created_at).getTime()) / 60_000
        : Infinity;
      const levels: HealthPillLevel[] = [
        heartbeatAgeLevel(heartbeatMinutes),
        ...((channels ?? []) as HealthChannel[]).map((channel) =>
          channelPillLevel(channel.status, channel.session_valid)
        ),
        ...specHealth.crons.map((cron) => cron.level),
        specHealth.conversation_transport.level,
      ];
      healthLevel = overallHealthLevel(levels, {
        openclawUp: latestHeartbeat?.openclaw_up,
        failedEmailSends: specHealth.failed_email_sends_7d,
        stuckAriaQueue: specHealth.aria_queue_stuck,
      });
    } catch {
      // A failed health read is itself unknown/degraded, never green.
      healthLevel = "amber";
    }
  }

  return NextResponse.json({
    leads_followups: leadsFollowups,
    my_work_due: myWorkDue,
    health_level: healthLevel,
  });
}
