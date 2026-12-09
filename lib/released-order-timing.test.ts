import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { currentBriefRows, loadReleasedOrderTiming } from "./released-order-timing";
import { buildOrderingCandidates } from "./daily-brief";

test("active feeds use selected items and explicit dates, and suppress superseded system alerts", async () => {
  const rows: Record<string, unknown[]> = {
    released_procurement_items: [{id:"i",project_id:"p",category:"TW",lead_time_weeks:1,ordered_at:null}],
    item_schedule_requirements: [{id:"link",project_id:"p",item_id:"i",board_task_id:"t",buffer_days:1}],
    board_tasks: [{id:"t",project_id:"p",title:"Fit off",trade_role:"Plumber",booking_date:"2026-12-15"}],
  };
  const db = createClient("https://fixture.invalid","synthetic",{global:{fetch:async (req,init) => {
    assert.equal(init?.method,"GET");
    const table = new URL(String(req)).pathname.split("/").pop()!;
    assert.ok(table in rows,table);
    return Response.json(rows[table]);
  }}});
  const now = new Date("2026-12-07T13:30:00Z");
  const {results} = await loadReleasedOrderTiming(db,"p",now);
  assert.equal(results[0].status,"overdue");
  assert.equal(results[0].order_by,"2026-12-07");
  const [candidate] = buildOrderingCandidates([{project_id:"p",preset_name:"Plumber",count:1,
    earliest_works_date:"2026-12-15",first_item_id:"i",earliest_order_by:"2026-12-07"}]);
  const stored = {...candidate,title:"Old date",created_by_kind:"system"};
  const manual = {...stored,created_by_kind:"user"};
  assert.deepEqual(await currentBriefRows(db,[stored,manual],now),[{...stored,title:candidate.title},manual]);
  rows.item_schedule_requirements = [];
  assert.equal((await loadReleasedOrderTiming(db,"p",now)).results[0].order_by,null);
  rows.released_procurement_items = [];
  assert.deepEqual(await currentBriefRows(db,[stored,manual],now),[manual]);
});
