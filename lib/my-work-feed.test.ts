import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { generateDailyBrief } from "./daily-brief-generate";
import { applyDisposition } from "./my-work-disposition";
import { bucketFor } from "./my-work";
import { loadMyWork } from "./my-work-server";

test("Adelaide calendar midnight in summer and winter, wall-clock deadlines", () => {
  for (const [day, instant] of [["2026-12-09", "2026-12-08T13:30:00Z"], ["2026-07-09", "2026-07-08T14:30:00Z"]]) {
    const midnight = new Date(instant);
    assert.equal(bucketFor(day, midnight), "today");
    assert.equal(bucketFor(day, new Date(midnight.getTime() - 1)), "this_week");
    assert.equal(bucketFor(day, new Date(midnight.getTime() + 60000), "00:00"), "overdue");
    assert.equal(bucketFor(instant, midnight), "today");
    assert.equal(bucketFor(null, midnight), "no_date");
  }
});

test("feed includes all 22 undated assignments, dates future reminders, preserves history and respects changed conditions", async () => {
  const tasks = Array.from({ length: 11 }, (_, i) => ({ id: String(i), title: 'Task ' + i, due_date: null, kind: "task" }));
  const sent = "2026-12-01T20:00:00Z";
  const project = { id: "11111111-1111-1111-1111-111111111111", status: "closed", name: "Closed job" };
  const fixture: Record<string, unknown[]> = {
    projects: [project], office_tasks: tasks, design_tasks: tasks,
    office_task_assignees: tasks.map(t => ({ task_id: t.id })), design_task_assignees: tasks.map(t => ({ task_id: t.id })),
    proposals: [{ id: "proposal", status: "sent", sent_at: sent }],
    leads: [{ id: "lead", surname_project: "Future lead", follow_up_date: "2099-01-01" }],
    daily_brief_items: Array.from({ length: 33 }, (_, i) => ({ id: String(i), project_id: project.id })),
    my_work_dispositions: [],
  };
  const client = createClient("https://fixture.invalid", "synthetic", { global: {
    fetch: async (request, init) => {
      const table = new URL(String(request)).pathname.split("/").pop()!;
      if (init?.method === "DELETE" || init?.method === "POST") {
        assert.equal(table, "my_work_dispositions");
        fixture[table] = init.method === "POST" ? [JSON.parse(String(init.body))] : [];
        return new Response(null, { status: 204 });
      }
      assert.equal(init?.method, "GET");
      return Response.json(fixture[table] ?? []);
    },
  } });
  const user = { userId: "one", role: "admin" };
  const feed = await loadMyWork(client, user);
  assert.equal(feed.groups.no_date.filter(row => ["design_task","office_task"].includes(row.kind)).length, 22);
  assert.equal(feed.brief?.items.length, 0);
  assert.equal(feed.followups.find(row => row.id === "lead")?.href, "/leads?lead=lead");
  const proposal = feed.followups.find(row => row.id === "proposal")!;
  assert.equal(proposal.due, "2026-12-07");
  const action = async (state: string, next_date?: string, outcome?: string) =>
    applyDisposition(client, user, { ...proposal, state, next_date, outcome });
  assert.equal((await action("scheduled", "2026-02-31")).status, 400);
  assert.equal((await action("scheduled", "2099-02-01")).status, 200);
  assert.equal((await loadMyWork(client,user)).followups.find(row => row.id === proposal.id)?.due, "2099-02-01");
  assert.equal((await action("dismissed")).status, 200);
  assert.equal((await loadMyWork(client,user)).history[0].disposition, "dismissed");
  assert.equal((await action("restore")).status, 200);
  assert.equal((await loadMyWork(client,user)).history.length, 0);
  assert.equal((await action("completed", undefined, "Spoke to client")).status, 200);
  const completed = await loadMyWork(client,user);
  assert.equal(completed.history[0].outcome, "Spoke to client");
  assert.equal(completed.followups.some(row => row.id === proposal.id), false);
  fixture.proposals = [{ id: proposal.id, status: "sent", sent_at: "2027-01-01T00:00:00Z" }];
  assert.equal((await action("restore")).status, 409);
  const changed = await loadMyWork(client,user);
  assert.equal(changed.history[0].restorable, false);
  assert.equal(changed.followups.find(row => row.id === proposal.id)?.condition_version, "2027-01-01T00:00:00Z");
});


test("generator leaves stale closed agenda untouched and inserts only the open job candidate", async () => {
  const now = new Date("2026-12-08T01:00:00Z");
  const projects = [{ id: "closed", status: "closed" }, { id: "open", status: "active" }];
  const writes: string[] = [];
  const db = createClient("https://fixture.invalid", "synthetic", { global: { fetch: async (request, init) => {
    const url = new URL(String(request));
    const table = url.pathname.split("/").pop();
    if (init?.method === "POST") {
      assert.equal(table, "daily_brief_items");
      const rows = JSON.parse(String(init.body));
      assert.deepEqual(rows.map((row: { project_id: string }) => row.project_id), ["open"]);
      assert.equal(url.searchParams.get("on_conflict"), "source,link_href,generation_guard");
      writes.push(table);
      return Response.json([{ source: "calendar" }]);
    }
    assert.equal(init?.method, "GET");
    if (table === "projects") return Response.json(projects);
    if (table === "daily_brief_items" && url.searchParams.has("source"))
      return Response.json([{ id: "historic", project_id: "closed" }]);
    if (table === "client_events") return Response.json(projects.map(p =>
      ({ id: p.id, title: "Review", project_id: p.id, starts_at: now.toISOString() })));
    return Response.json([]);
  } } });
  const result = await generateDailyBrief(db, now);
  assert.equal(result.created, 1);
  assert.equal(result.by_source.calendar, 1);
  assert.deepEqual(writes, ["daily_brief_items"]);
});

test("a deferred unsigned proposal follows its linked lead's date through Adelaide midnight", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-08T01:00:00Z") });
  const sent = "2026-11-20T01:00:00Z";
  const db = createClient("https://fixture.invalid", "synthetic", { global: { fetch: async (request, init) => {
    assert.equal(init?.method, "GET");
    const url = new URL(String(request));
    if (url.pathname.endsWith("/proposals")) {
      assert.equal(url.searchParams.get("status"), "eq.sent");
      return Response.json([{ id: "proposal", lead_id: "lead", sent_at: sent, status: "sent" }]);
    }
    if (url.pathname.endsWith("/leads")) {
      if (url.searchParams.has("id")) assert.ok(url.searchParams.get("select")?.split(",").includes("follow_up_date"));
      return Response.json([{ id: "lead", surname_project: "Fixture", follow_up_date: "2026-12-18" }]);
    }
    return Response.json([]);
  } } });
  const user = { userId: "test", role: "admin" };
  const before = await loadMyWork(db, user);
  const card = before.followups.find(row => row.kind === "proposal_followup");
  assert.equal(card?.due, "2026-12-18");
  assert.equal(card?.meta, "Sent, not yet accepted");
  assert.equal(before.groups.overdue.length, 0);
  assert.equal(before.due_count, 0);
  t.mock.timers.setTime(new Date("2026-12-17T13:30:00Z").getTime());
  const onDate = await loadMyWork(db, user);
  assert.equal(onDate.followups.find(row => row.kind === "proposal_followup")?.due, "2026-12-18");
  assert.equal(onDate.due_count, 2); // Both the lead and its unsigned proposal are now due.
});
