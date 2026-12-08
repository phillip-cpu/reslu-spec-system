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

export function savedProposalFollowupDate(sentAt: string, savedDate: string | null | undefined) {
  return savedDate && savedDate >= adelaideDay.format(new Date(sentAt)) ? savedDate : null;
}

export function proposalReminderDate(
  proposal: { status: string; sent_at: string | null },
  savedDate: string | null | undefined,
  now = new Date()
): string | null {
  if (proposal.status !== "sent" || !proposal.sent_at) return null;
  const requested = savedProposalFollowupDate(proposal.sent_at, savedDate);
  if (requested) return requested;
  return isProposalFollowupDue(proposal, now) ? proposal.sent_at.slice(0, 10) : null;
}
