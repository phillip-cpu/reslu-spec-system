import assert from "node:assert/strict";
import test from "node:test";
import { indexClosedJobs, isClosedJobReminder } from "./closed-job-reminders";

const archived = "11111111-1111-1111-1111-111111111111";
const active = "22222222-2222-2222-2222-222222222222";
const job = (id: string, fields: Partial<Parameters<typeof indexClosedJobs>[0][number]> = {}) => ({
  id, status: "active", project_stage: "design", deleted_at: null, lead_id: null, ...fields,
});

test("archived, finished and removed jobs lose reminders without lifecycle writes", () => {
  const index = indexClosedJobs([
    job(archived, { status: "archived" }), job("complete", { project_stage: "complete" }),
    job("removed", { deleted_at: "2026-12-03" }), job(active, { project_stage: "handover" }),
  ]);
  assert.equal(isClosedJobReminder(index, { project_id: archived }), true);
  assert.equal(isClosedJobReminder(index, { project_id: "complete" }), true);
  assert.equal(isClosedJobReminder(index, { project_id: "removed" }), true);
  assert.equal(isClosedJobReminder(index, { project_id: active }), false);
  assert.equal(isClosedJobReminder(indexClosedJobs([job(archived)]), { project_id: archived }), false);
});

test("legacy project and lead links are handled, not unlinked office work", () => {
  const index = indexClosedJobs([job(archived, { status: "archived", lead_id: "closed-lead" })]);
  assert.equal(isClosedJobReminder(index, { link_href: `/projects/${archived}/board?focus=old` }), true);
  assert.equal(isClosedJobReminder(index, { link_href: "/leads?lead=closed-lead#notes" }), true);
  assert.equal(isClosedJobReminder(index, { link_href: "/office?focus=task" }), false);
  assert.equal(isClosedJobReminder(index, { project_id: active, link_href: `/projects/${archived}` }), false);
});

test("a lead reused on a current job isn't suppressed by an archived sibling", () => {
  const index = indexClosedJobs([job(archived, { status: "archived", lead_id: "shared" }), job(active, { lead_id: "shared" })]);
  assert.equal(isClosedJobReminder(index, { lead_id: "shared" }), false);
  assert.equal(isClosedJobReminder(index, { project_id: archived, lead_id: "shared" }), true);
});
