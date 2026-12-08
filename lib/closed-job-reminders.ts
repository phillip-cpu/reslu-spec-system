import type { SupabaseClient } from "@supabase/supabase-js";

type ProjectState = {
  id: string;
  status: string | null;
  project_stage: string | null;
  deleted_at: string | null;
  lead_id: string | null;
};

type JobLink = { project_id?: string | null; lead_id?: string | null; link_href?: string | null };

export function indexClosedJobs(projects: readonly ProjectState[]) {
  const projectIds = new Set<string>();
  const closedLeads = new Set<string>();
  const openLeads = new Set<string>();

  for (const project of projects) {
    const closed = Boolean(project.deleted_at) ||
      ["archived", "completed", "closed"].includes(project.status ?? "") ||
      project.project_stage === "complete";
    if (closed) projectIds.add(project.id);
    if (project.lead_id) (closed ? closedLeads : openLeads).add(project.lead_id);
  }

  return {
    projectIds,
    leadIds: new Set([...closedLeads].filter((id) => !openLeads.has(id))),
  };
}

/** A direct project takes precedence over lead history; never match a display name. */
export function isClosedJobReminder(index: ReturnType<typeof indexClosedJobs>, row: JobLink): boolean {
  if (row.project_id) return index.projectIds.has(row.project_id);
  const href = row.link_href ?? "";
  const projectId = /^\/projects\/([a-f0-9-]{36})(?=[/?#]|$)/i.exec(href)?.[1];
  if (projectId) return index.projectIds.has(projectId);
  const leadId = row.lead_id ??
    (href.startsWith("/leads?") ? new URLSearchParams(href.slice(7).split("#")[0]).get("lead") : null);
  return leadId != null && index.leadIds.has(leadId);
}

/** Keep reminders visible if this read fails rather than hiding valid work. */
export async function loadClosedJobIndex(supabase: SupabaseClient, requireComplete = false) {
  const projects: ProjectState[] = [];
  const size = 500;
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase.from("projects")
      .select("id,status,project_stage,deleted_at,lead_id")
      .order("id")
      .range(from, from + size - 1);
    if (error) {
      if (requireComplete) throw new Error("Unable to verify closed jobs before reminder generation");
      console.warn("Unable to load closed jobs for My Work:", error.code);
      return indexClosedJobs([]);
    }
    projects.push(...(data ?? []));
    if ((data?.length ?? 0) < size) return indexClosedJobs(projects);
  }
}
