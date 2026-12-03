/** Known operating bills that must never be automatically assigned to Studio #050. */
export const STUDIO_RENOVATION_PROJECT_ID = "83523056-b0de-4d10-afa7-bd9d5e9351d0";

export function studioOperatingExpense(supplier: string | null | undefined, purpose: string | null | undefined = "") {
  const name = (supplier ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/^adjoy investments\b/.test(name)) return "rent" as const;
  if (/^(red energy|telstra)\b/.test(name)) return "utilities" as const;
  if (/^(accounting genie|snd accountants|paul thompson tp)\b/.test(name)) return "professional_fees" as const;
  if (/^(archipro|semrush)\b/.test(name)) return "marketing" as const;
  if (/^(supabase|netlify|sanity as|xero|x subscription corp)\b/.test(name)) return "software" as const;
  if (/^google australia\b/.test(name) && /\bgoogle workspace\b/i.test(purpose ?? "")) return "software" as const;
  if (/^lava cleaning solutions\b/.test(name) && /\b(studio clean|office clean)\b/i.test(purpose ?? "") &&
      !/\b(builders?|construction|post[- ]reno|fit[- ]out)\b/i.test(purpose ?? "")) return "other" as const;
  return null;
}
