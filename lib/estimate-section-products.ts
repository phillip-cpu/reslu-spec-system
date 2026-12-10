import type { CostSection, EstimateProduct, EstimateResponse } from "../types/index.ts";
import { estimateProductAmounts, lineCost, productGstById, roundMoney } from "./estimate.ts";

const defaults: Record<string, string[]> = {
  tiling: ["TL"], plumbing: ["TW", "SW"], electrical: ["EL", "LI"],
  "joinery / cabinetry": ["CF", "HD"], cabinetry: ["CF", "HD"], joinery: ["CF", "HD"],
};

export function suggestedCategories(section: Pick<CostSection, "name" | "estimate_categories">) {
  return section.estimate_categories ?? defaults[section.name.trim().toLowerCase()] ?? [];
}

// A presentation partition. The project and snapshot pricing functions never consume these subtotals.
export function sectionProductGroups(estimate: EstimateResponse) {
  const sections = new Map(estimate.sections.map(section => [section.id, {
    items: [] as EstimateProduct[], cost: section.rollup.costExGst, selling: section.rollup.quotedExGst,
    productSelling: 0, unpriced: 0, missingTradeCosts: 0, unresolvedLinks: 0,
  }]));
  const items = estimate.ffe_items ?? [];
  const direct = new Set(items.filter(item => item.cost_scope !== "trade_package" && item.estimate_basis !== "excluded").map(item => item.id));
  const measurements = new Map(estimate.measurements.map(row => [row.id, row]));
  const taxes = productGstById(items, measurements, estimate.wholeJob.combinedGst - estimate.rollup.gst);
  const unassigned: EstimateProduct[] = [];
  for (const section of estimate.sections) {
    const group = sections.get(section.id)!;
    group.missingTradeCosts = section.lines.filter(line =>
      lineCost(line, measurements.get(line.measurement_id ?? "")) === null
    ).length;
    group.unresolvedLinks = section.lines.filter(line =>
      line.item_id && direct.has(line.item_id) && (!line.estimate_role || line.estimate_role === "unreviewed")
    ).length;
  }
  for (const item of items) {
    const group = item.estimate_section_id ? sections.get(item.estimate_section_id) : undefined;
    if (!group) { unassigned.push(item); continue; }
    group.items.push(item);
    const {cost, selling} = estimateProductAmounts(item, measurements.get(item.measurement_id ?? "") ?? null);
    if (direct.has(item.id) && selling === null) group.unpriced++;
    group.cost = roundMoney(group.cost + (cost ?? 0));
    group.productSelling = roundMoney(group.productSelling + (selling ?? 0));
    group.selling = roundMoney(group.selling + (selling ?? 0));
  }
  return {sections, unassigned, measurements, taxes, lines: estimate.sections.flatMap(section => section.lines)};
}
