// ============================================================
// RESLU Spec System — My Work shared math (Phase 12a-B)
// Pure, dependency-free helpers used by both GET /api/my-work and any
// UI that needs to re-derive a bucket client-side — mirrors
// lib/leads.ts's and lib/trade-visits.ts's established shape (plain
// data in, plain data out, no Supabase/Next imports) so bucketing can
// never drift between server and client.
//
// BUILD-SPEC.md "Phase 12a — My Work": "today / this week / overdue
// groupings". This task's brief adds a fourth bucket, "No date", for
// items with nothing to sort by (per the brief's explicit
// "Today / This week / Overdue / No date across ...").
// ============================================================

import type { MyWorkGroups, MyWorkItem } from "@/types/phase-12a-b";
import { adelaideNowParts, compareDueTimeOnly } from "@/lib/time-format";

export function bucketFor(due: string | null, now: Date = new Date(), dueTime?: string | null): keyof MyWorkGroups {
  if (!due) return "no_date";
  const { date, time } = adelaideNowParts(now);
  const day = due.length === 10 ? due : adelaideNowParts(new Date(due)).date;
  if (day < date || (day === date && dueTime && dueTime.slice(0, 5) < time)) return "overdue";
  return day === date ? "today" : "this_week";
}

/**
 * Groups a flat MyWorkItem[] into the four buckets, sorted within each
 * bucket by due date ascending (nulls last), with a same-date
 * secondary sort by due_time ascending — BUILD-SPEC.md "Small pair"
 * item 2: "My Work sorts same-day items by time" — items with no
 * due_time on a shared date sort after every timed item that same day
 * (see lib/time-format.ts's compareDueTimeOnly doc comment), falling
 * back to title for a fully deterministic order when dates AND times
 * both tie (or both are absent).
 */
export function groupMyWorkItems(items: MyWorkItem[], now: Date = new Date()): MyWorkGroups {
  const groups: MyWorkGroups = { overdue: [], today: [], this_week: [], no_date: [] };
  for (const item of items) {
    groups[bucketFor(item.due, now, item.due_time)].push(item);
  }
  for (const key of Object.keys(groups) as (keyof MyWorkGroups)[]) {
    groups[key].sort((a, b) => {
      if (a.due && b.due) {
        const byDate = a.due.localeCompare(b.due);
        if (byDate !== 0) return byDate;
        const byTime = compareDueTimeOnly(a.due_time, b.due_time);
        if (byTime !== 0) return byTime;
        return a.title.localeCompare(b.title);
      }
      if (a.due) return -1;
      if (b.due) return 1;
      return a.title.localeCompare(b.title);
    });
  }
  return groups;
}

/** Total item count across all four buckets — convenience for a sidebar badge if one is ever added (not built in this task; kept here so a future one-line addition doesn't need new math). */
export function totalMyWorkCount(groups: MyWorkGroups): number {
  return groups.overdue.length + groups.today.length + groups.this_week.length + groups.no_date.length;
}
