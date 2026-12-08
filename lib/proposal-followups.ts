import { isProposalFollowupDue } from "./proposals";

/**
 * A fee-proposal follow-up is no longer actionable once its linked
 * lead has been formally lost. The database closes outstanding
 * proposals when that stage change happens; this helper is a
 * defensive read-side guard so My Work also stays correct if it reads
 * during a deployment or encounters older data.
 */
export function suppressProposalFollowupForLeadStage(
  leadStage: string | null | undefined
): boolean {
  return leadStage === "Lead Lost";
}

const adelaideDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Adelaide" });

export function proposalReminderDate(
  proposal: { status: string; sent_at: string | null },
  savedDate: string | null | undefined,
  now = new Date()
): string | null {
  if (proposal.status !== "sent" || !proposal.sent_at) return null;
  if (savedDate && savedDate >= adelaideDay.format(new Date(proposal.sent_at))) return savedDate;
  return isProposalFollowupDue(proposal, now) ? proposal.sent_at.slice(0, 10) : null;
}
