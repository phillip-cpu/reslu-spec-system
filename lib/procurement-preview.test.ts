import test from "node:test";
import assert from "node:assert/strict";
import { previewOrderReminders, milestoneTemplates, type ProcurementPreviewProject } from "./procurement-preview.ts";

const project: ProcurementPreviewProject = { id: "p", purpose: "construction", stage: "procurement-ready",
  active: true, purchasingInScope: true, releasedItemIds: ["tap"] };
const item = { id: "tap", project_id: "p", category: "TW", ordered_at: null, lead_time_weeks: 1 };
const link = { id: "link", project_id: "p", item_id: "tap", board_task_id: "rough-in",
  activity_title: "Rough-in", trade_role: "Plumber", required_on_site_date: "2026-12-14", buffer_days: 0 };
const now = new Date("2026-12-07T13:30:00Z");

test("only released, in-scope items on proceeding jobs qualify", () => {
  const overrides: Partial<ProcurementPreviewProject>[] = [
    {stage:"draft"}, {stage:"quote"}, {stage:"awarded"}, {purpose:"forecast"}, {purpose:"unknown"},
    {active:false}, {purchasingInScope:false}, {releasedItemIds:[]}, {id:"other"},
  ];
  for (const patch of overrides) assert.deepEqual(previewOrderReminders({...project,...patch},[item],[link],now), []);
});

test("a dated link and known lead time are required", () => {
  for (const links of [[], [{...link, project_id:"other"}], [{...link, required_on_site_date:null}]])
    assert.deepEqual(previewOrderReminders(project,[item],links,now), []);
  assert.deepEqual(previewOrderReminders(project,[{...item,lead_time_weeks:null}],[link],now), []);
});

test("receipt evidence and advanced states suppress purchasing", () => {
  for (const patch of [{delivered_at:"2026-12-04"}, {ordered_at:"2026-12-01"}, {status:"Delivered"},
      {status:"On Site"}, {status:"Installed"}, {status:"Ordered"}, {cost_scope:"trade_package" as const}])
    assert.deepEqual(previewOrderReminders(project,[{...item,...patch}],[link],now), []);
});

test("deadline changes at Adelaide midnight in summer and winter", () => {
  for (const [works, boundary] of [["2026-12-14","2026-12-07T13:30:00Z"],["2026-06-14","2026-06-07T14:30:00Z"]]) {
    const links = [{...link, required_on_site_date:works}];
    const at = new Date(boundary);
    assert.equal(previewOrderReminders(project,[item],links,new Date(at.getTime()-1))[0].status,"due_soon");
    assert.equal(previewOrderReminders(project,[item],links,at)[0].status,"overdue");
  }
});

test("rescheduling recalculates the plan and leaves source evidence intact", () => {
  const stocked = Object.freeze({...item, eta:"2026-12-18"});
  const moved = {...link, required_on_site_date:"2026-12-12", buffer_days:2};
  assert.equal(previewOrderReminders(project,[stocked],[moved],now)[0].order_by,"2026-12-03");
  assert.equal(stocked.eta,"2026-12-18");
  assert.equal(link.required_on_site_date,"2026-12-14");
});

test("forecast and unknown templates carry no operational milestones", () => {
  assert.deepEqual(milestoneTemplates.forecast,["Forecast cash movement"]);
  assert.deepEqual(milestoneTemplates.unknown,[]);
  assert.ok(milestoneTemplates.imports.includes("Clearance"));
  assert.ok(milestoneTemplates.design.includes("Client approval"));
  assert.ok(milestoneTemplates.construction.includes("Site sign-off"));
});
