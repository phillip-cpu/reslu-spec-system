import { briefAlertItem } from "./my-work-brief";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadMyWork } from "./my-work-server";

export async function applyDisposition(db: SupabaseClient, info: { userId: string; role: string }, input: {
  kind?: string; id?: string; condition_version?: string; state?: string; next_date?: string; outcome?: string;
} | null) {
  if (!input?.state || !["scheduled", "dismissed", "completed", "restore"].includes(input.state))
    return Response.json({ error: "Invalid disposition" }, { status: 400 });
  const { next_date: date, outcome } = input;
  if (input.state === "scheduled" && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date))
    return Response.json({ error: "Choose a valid next date" }, { status: 400 });
  if ((outcome != null && (typeof outcome !== "string" || outcome.length > 1000))
      || (input.state === "completed" && !outcome?.trim()))
    return Response.json({ error: "Enter an outcome of up to 1000 characters" }, { status: 400 });
  const feed = await loadMyWork(db, info);
  const alerts = (feed.brief?.items ?? []).map(briefAlertItem);
  const item = [...feed.followups, ...feed.history, ...alerts].find(row => row.kind === input.kind && row.id === input.id
    && row.condition_version === input.condition_version && row.restorable !== false);
  if (item?.kind === "brief_alert" && !["dismissed", "restore"].includes(input.state))
    return Response.json({ error: "Unsupported alert action" }, { status: 400 });
  if (!item) return Response.json({ error: "This follow-up has changed. Refresh My Work." }, { status: 409 });
  const key = { user_id: info.userId, kind: item.kind, source_id: item.id, condition_version: item.condition_version };
  const table = db.from("my_work_dispositions");
  const { error } = input.state === "restore" ? await table.delete().match(key) :
    await table.upsert({ ...key, state: input.state, next_date: input.state === "scheduled" ? date : null,
      outcome: outcome?.trim() || null, snapshot: item });
  if (error) return Response.json({ error: "Could not save follow-up" }, { status: 500 });
  return Response.json(await loadMyWork(db, info));
}
