import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { proposalReminderDate, suppressProposalFollowupForLeadStage } from "./proposal-followups.ts";

const migration = readFileSync(
  new URL(
    "../supabase/migrations/068_close_proposals_for_lost_leads.sql",
    import.meta.url
  ),
  "utf8"
);

test("lost leads never surface fee-proposal follow-ups", () => {
  assert.equal(suppressProposalFollowupForLeadStage("Lead Lost"), true);
  assert.equal(suppressProposalFollowupForLeadStage("Proposal Sent"), false);
  assert.equal(suppressProposalFollowupForLeadStage("Potential Future Lead"), false);
  assert.equal(suppressProposalFollowupForLeadStage(null), false);
});

test("lost-lead migration closes outstanding proposals and queued sends", () => {
  assert.match(
    migration,
    /new\.stage = 'Lead Lost'[\s\S]+p\.status in \('draft', 'sent'\)/
  );
  assert.match(
    migration,
    /update email_sends[\s\S]+status = 'skipped'[\s\S]+record_type = 'proposal'/
  );
  assert.match(
    migration,
    /update proposals[\s\S]+set status = 'closed'/
  );
  assert.match(
    migration,
    /l\.stage = 'Lead Lost'[\s\S]+p\.status in \('draft', 'sent'\)/
  );
});

test("unsigned reminders use the saved lead date and preserve the unscheduled five-day rule", () => {
  const now = new Date("2026-12-08T01:00:00Z");
  const unsigned = { status: "sent", sent_at: "2026-11-20T01:00:00Z" };
  for (const date of ["2026-12-15", "2026-12-18"]) {
    assert.equal(proposalReminderDate(unsigned, date, now), date);
    assert.equal(proposalReminderDate({ ...unsigned, status: "accepted" }, date, now), null);
  }
  assert.equal(proposalReminderDate(unsigned, null, now), "2026-11-20");
  const recent = { status: "sent", sent_at: "2026-12-07T14:00:00Z" };
  assert.equal(proposalReminderDate(recent, "2026-12-07", now), null);
  assert.equal(proposalReminderDate(recent, "2026-12-15", now), "2026-12-15");
});
