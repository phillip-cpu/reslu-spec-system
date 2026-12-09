import { deriveOrderBy, type OrderByItemInput } from "./order-by.ts";
import type { OrderByRequirementInput } from "../types/item-schedule-requirements.ts";

// Preview input only. Purpose and authority must be supplied explicitly.
export const milestoneTemplates = {
  construction: ["Trade booking", "Required on site", "Installation", "Site sign-off"],
  design: ["Brief", "Selection deadline", "Client approval", "Design handover"],
  imports: ["Purchase release", "Production", "Shipment", "Arrival", "Clearance", "Final delivery"],
  forecast: ["Forecast cash movement"],
  unknown: [],
} as const;

export interface ProcurementPreviewProject {
  id: string;
  purpose: keyof typeof milestoneTemplates;
  stage: "draft" | "quote" | "awarded" | "procurement-ready";
  active: boolean;
  purchasingInScope: boolean;
  releasedItemIds: readonly string[];
}

export function previewOrderReminders(
  project: ProcurementPreviewProject,
  items: OrderByItemInput[],
  requirements: OrderByRequirementInput[],
  now: Date,
) {
  if (!project.active || !project.purchasingInScope || project.stage !== "procurement-ready"
    || project.purpose === "forecast" || project.purpose === "unknown") return [];
  const released = new Set(project.releasedItemIds);
  const eligible = items.filter(item => item.project_id === project.id && released.has(item.id));
  // Empty booking/preset inputs deliberately exclude category-inferred dates.
  return deriveOrderBy(eligible, [], [], [], now, requirements)
    .filter(result => result.status === "overdue" || result.status === "due_soon");
}
