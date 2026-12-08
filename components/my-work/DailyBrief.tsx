"use client";

import { useEffect, useState } from "react";
import type { BriefResponse, DailyBriefItemWithMeta, DailyBriefSource } from "@/types/round-daily-brief";

/**
 * Daily Brief panel (migration 041, Phillip 8 July 2026) — BUILD-SPEC.md
 * §"Daily Brief": "My Work page = Daily Brief panel FIRST, then the My
 * Work groups." Sticky-note acknowledgement layer: ticking means
 * "seen/handled", it NEVER completes the underlying record — "open ->"
 * deep links are how you action the real thing.
 *
 * Admin-only in v1 (see GET /api/brief's own doc comment for the full
 * rationale) — a 403 here is treated as "nothing to render", not an
 * error banner, so a non-admin's My Work page simply shows the
 * existing groups with no Daily Brief section at all, same as how
 * MyWorkWorkspace already hides the lead_follow_up/ordering_due
 * sources from a non-admin without a visible "you can't see this" note.
 */
function formatDateHeader(date: Date): string {
  return new Intl.DateTimeFormat("en-AU", { weekday: "long", day: "numeric", month: "short", timeZone: "Australia/Adelaide" }).format(date);
}

function formatRefreshedAt(iso: string): string {
  return new Intl.DateTimeFormat("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Adelaide" }).format(new Date(iso));
}

const SOURCE_LABEL: Record<DailyBriefSource, string> = {
  booking: "Booking",
  ordering: "Ordering",
  lead: "Lead",
  trade: "Trade",
  email: "Email",
  invoice: "Invoice",
  manual: "Manual",
  aria: "Aria",
  // QA fix round (r27) item 14 — "proposal" was already a valid
  // daily_brief_items.source value (migration 051 widened the DB CHECK
  // constraint for POST /api/proposal/[token]/accept's own "Proposal
  // accepted — {residence}" attention row) but this map — the actual
  // label a Daily Brief row renders — never got the matching entry, so
  // an accepted-proposal item rendered with no source pill at all
  // (Record<DailyBriefSource, string> is exhaustive; this was silently
  // missing rather than a build error only because lib/daily-brief.ts's
  // own DailyBriefSource union hadn't been widened to include it either
  // — see that file's own comment on the same gap, fixed alongside
  // this one).
  proposal: "Proposal",
  calendar: "Calendar",
  birthday: "Birthday",
};

interface ProjectOption {
  id: string;
  name: string;
  alias: string | null;
}

export function DailyBrief({ initial, onUpdate }: { initial: BriefResponse; onUpdate: (feed: import("@/types/phase-12a-b").MyWorkResponse) => void }) {
  const [data, setData] = useState<BriefResponse>(initial);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectOption[] | null>(null);

  useEffect(() => setData(initial), [initial]);

  function ensureProjectsLoaded() {
    if (projects !== null) return;
    setProjects([]); // guard against a second concurrent fetch while the first is in flight
    fetch("/api/projects")
      .then((r) => r.json())
      // GET /api/projects responds { projects: ProjectWithCounts[] } —
      // not a bare array (see that route's own final NextResponse.json
      // call) — this picker only needs id/name/alias off each row.
      .then((body: { projects?: { id: string; name: string; alias: string | null }[] }) => {
        setProjects((body.projects ?? []).map((p) => ({ id: p.id, name: p.name, alias: p.alias })));
      })
      .catch(() => setProjects([]));
  }

  async function toggleStatus(item: DailyBriefItemWithMeta) {
    if (!data) return;
    const prev = data;
    setData({
      ...data,
      items: data.items.filter((i) => i.id !== item.id),
      total_count: Math.max(0, data.total_count - 1),
    });
    try {
      const res = await fetch(`/api/brief/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not update this item.");
    } catch (err) {
      setData(prev);
      setError(err instanceof Error ? err.message : "Could not update this item.");
    }
  }

  async function dismiss(item: DailyBriefItemWithMeta) {
    try {
      const res = await fetch("/api/my-work", { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "brief_alert", id: item.disposition_id ?? item.id, condition_version: item.created_at, state: "dismissed" }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not dismiss alert.");
      onUpdate(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not dismiss alert.");
    }
  }

  async function addManualItem(title: string, linkHref: string, projectId: string) {
    if (!data) return;
    setError(null);
    try {
      const res = await fetch("/api/brief/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          link_href: linkHref.trim() || undefined,
          project_id: projectId || undefined,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not add this item.");
      const { item } = await res.json();
      const project = projectId ? projects?.find((p) => p.id === projectId) ?? null : null;
      setData({
        ...data,
        items: [
          ...data.items,
          {
            ...item,
            project,
            carried_over_label: null,
            converted_label: null,
            morning_rank: data.items.length + 1,
            action_label: "Action",
            is_first_up: false,
            carried_over_days: 0,
          },
        ],
        total_count: data.total_count + 1,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add this item.");
    }
  }

  async function convert(item: DailyBriefItemWithMeta, projectId: string | null) {
    if (!data) return;
    setError(null);
    try {
      const res = await fetch(`/api/brief/items/${item.id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not add this to a project.");
      await res.json();
      setData({
        ...data,
        items: data.items.filter((i) => i.id !== item.id),
        total_count: Math.max(0, data.total_count - 1),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add this to a project.");
    }
  }


  // Use the fetched server timestamp only after data arrives. Rendering
  // `new Date()` during SSR let UTC and Adelaide disagree around midnight,
  // producing a hydration warning even though the underlying data was fine.
  const briefDate = data ? new Date(data.refreshed_at) : null;
  const activeItems = data?.items.filter((item) => item.status === "open") ?? [];
  const agendaItems = activeItems.filter((item) => item.source === "calendar" || item.source === "birthday");
  const actionItems = activeItems.filter((item) => item.source !== "calendar" && item.source !== "birthday");
  const firstUpItems = actionItems.filter((item) => item.is_first_up);
  const remainingItems = actionItems.filter((item) => !item.is_first_up);
  const carriedCount = activeItems.filter((item) => item.carried_over_days > 0).length;

  return (
    <section id="daily-brief" className="scroll-mt-4 border border-[#dcd6cc] bg-offwhite">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dcd6cc] px-4 py-3">
        <div>
          <p className="text-body font-medium text-nearblack">
            Daily Brief{briefDate ? ` · ${formatDateHeader(briefDate)}` : ""}
          </p>
          {data && (
            <p className="mt-0.5 text-caption text-charcoal/45">
              {agendaItems.length > 0 ? `${agendaItems.length} today · ` : ""}
              {firstUpItems.length} first up
              {remainingItems.length > 0 ? ` · ${remainingItems.length} next` : ""}
              {carriedCount > 0 ? ` · ${carriedCount} carried over` : ""}
              {" · "}refreshed {formatRefreshedAt(data.refreshed_at)}
            </p>
          )}
        </div>
      </div>

      <div className="p-3">
        {error && <p className="mb-3 border border-red-700/40 bg-red-50 px-3 py-2 text-caption text-red-700">{error}</p>}

        {!data ? (
          <p className="px-1 py-2 text-caption text-charcoal/40">Loading…</p>
        ) : activeItems.length === 0 ? (
          <p className="px-1 py-2 text-caption text-charcoal/40">Nothing in the brief right now.</p>
        ) : (
          <div className="space-y-4">
            {agendaItems.length > 0 && (
              <BriefGroup
                label="Today"
                description="Appointments, site activity and occasions"
                items={agendaItems}
                projects={projects}
                onEnsureProjects={ensureProjectsLoaded}
                onDismiss={dismiss} onToggle={toggleStatus}
                onConvert={convert}
              />
            )}
            <BriefGroup
              label="First up"
              description="The three actions most likely to unblock today"
              items={firstUpItems}
              projects={projects}
              onEnsureProjects={ensureProjectsLoaded}
              onDismiss={dismiss} onToggle={toggleStatus}
              onConvert={convert}
            />
            {remainingItems.length > 0 && (
              <BriefGroup
                label="Then"
                description="Everything else worth keeping on today’s radar"
                items={remainingItems}
                projects={projects}
                onEnsureProjects={ensureProjectsLoaded}
                onDismiss={dismiss} onToggle={toggleStatus}
                onConvert={convert}
              />
            )}
          </div>
        )}

        <ManualAddForm
          projects={projects}
          onFocusProjects={ensureProjectsLoaded}
          onSubmit={addManualItem}
        />
      </div>
    </section>
  );
}

function BriefGroup({
  label,
  description,
  items,
  projects,
  onEnsureProjects,
  onDismiss,
  onToggle,
  onConvert,
}: {
  label: string;
  description: string;
  items: DailyBriefItemWithMeta[];
  projects: ProjectOption[] | null;
  onEnsureProjects: () => void;
  onDismiss: (item: DailyBriefItemWithMeta) => void;
  onToggle: (item: DailyBriefItemWithMeta) => void;
  onConvert: (item: DailyBriefItemWithMeta, projectId: string | null) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-1 px-1">
        <p className="label-caps !text-charcoal/65">{label}</p>
        <p className="text-caption text-charcoal/40">{description}</p>
      </div>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <BriefRow
            key={item.id}
            item={item}
            projects={projects}
            onEnsureProjects={onEnsureProjects}
            onDismiss={() => onDismiss(item)}
            onToggle={() => onToggle(item)}
            onConvert={(projectId) => onConvert(item, projectId)}
          />
        ))}
      </ul>
    </div>
  );
}

function BriefRow({
  item,
  projects,
  onEnsureProjects,
  onDismiss,
  onToggle,
  onConvert,
}: {
  item: DailyBriefItemWithMeta;
  projects: ProjectOption[] | null;
  onEnsureProjects: () => void;
  onDismiss: () => void;
  onToggle: () => void;
  onConvert: (projectId: string | null) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const alreadyConverted = !!item.converted_label;

  return (
    <li className="flex flex-wrap items-start gap-2.5 border border-[#e5e0d6] bg-white px-3 py-2">
      <input
        type="checkbox"
        aria-label={`Mark ${item.title} handled for the team`}
        checked={false}
        onChange={onToggle}
        className="mt-0.5 h-3.5 w-3.5 shrink-0"
      />

      <button type="button" className="text-caption underline" onClick={onDismiss}>Dismiss for me</button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="label-caps shrink-0 bg-nearblack px-1.5 py-0.5 !text-white">
            {item.morning_rank > 0 ? `${item.morning_rank}. ` : ""}{item.action_label}
          </span>
          <span className="label-caps shrink-0 border border-[#c9c2b4] px-1.5 py-0.5 !text-charcoal/50">
            {SOURCE_LABEL[item.source]}
          </span>
          {item.project && (
            <span className="label-caps shrink-0 border border-[#c9c2b4] px-1.5 py-0.5 !text-charcoal/50">
              {item.project.name}
            </span>
          )}
          {item.carried_over_label && (
            <span className="label-caps shrink-0 !text-sand">{item.carried_over_label}</span>
          )}
        </div>
        <p className="mt-1 text-body text-nearblack">{item.title}</p>
        {item.converted_label && (
          <p className="mt-0.5 text-caption text-charcoal/45">{item.converted_label}</p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {item.link_href && (
          <a href={item.link_href} className="text-caption text-charcoal/60 hover:text-nearblack hover:underline">
            {item.action_label} →
          </a>
        )}
        {!alreadyConverted && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (item.source === "invoice") { onConvert(null); return; }
                onEnsureProjects();
                setPickerOpen((o) => !o);
              }}
              className="border border-[#c9c2b4] px-1.5 py-1 text-caption text-charcoal hover:border-nearblack"
            >
              {item.source === "invoice" ? "Add to My Work →" : "Add to project →"}
            </button>
            {pickerOpen && (
              <ProjectPickerPopover
                projects={projects}
                onClose={() => setPickerOpen(false)}
                onPick={(projectId) => {
                  setPickerOpen(false);
                  onConvert(projectId);
                }}
              />
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function ProjectPickerPopover({
  projects,
  onClose,
  onPick,
}: {
  projects: ProjectOption[] | null;
  onClose: () => void;
  onPick: (projectId: string | null) => void;
}) {
  const [q, setQ] = useState("");
  const filtered = (projects ?? []).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="absolute right-0 top-full z-30 mt-1 w-64 border border-[#dcd6cc] bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-[#e5e0d6] px-2 py-1.5">
        <span className="label-caps !text-charcoal/45">Add to project</span>
        <button type="button" onClick={onClose} className="text-caption text-charcoal/40 hover:text-nearblack">
          ✕
        </button>
      </div>
      <div className="p-2">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search projects…"
          className="mb-1.5 w-full border border-[#c9c2b4] bg-nearwhite px-2 py-1 text-caption focus:border-nearblack focus:outline-none"
        />
        <button
          type="button"
          onClick={() => onPick(null)}
          className="mb-1 w-full border border-[#c9c2b4] px-2 py-1 text-left text-caption text-charcoal hover:border-nearblack"
        >
          No project — Office task (Phillip)
        </button>
        <div className="max-h-48 overflow-y-auto">
          {projects === null || projects.length === 0 ? (
            <p className="px-1 py-1 text-caption text-charcoal/40">{projects === null ? "Loading…" : "No projects found."}</p>
          ) : (
            filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onPick(p.id)}
                className="block w-full truncate px-1.5 py-1 text-left text-caption text-nearblack hover:bg-nearwhite"
              >
                {p.name}
                {p.alias && <span className="text-charcoal/40"> · {p.alias}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function ManualAddForm({
  projects,
  onFocusProjects,
  onSubmit,
}: {
  projects: ProjectOption[] | null;
  onFocusProjects: () => void;
  onSubmit: (title: string, linkHref: string, projectId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");
  const [projectId, setProjectId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    await onSubmit(title.trim(), link, projectId);
    setTitle("");
    setLink("");
    setProjectId("");
    setSubmitting(false);
    setOpen(false);
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          onFocusProjects();
        }}
        className="mt-2 w-full border border-dashed border-[#c9c2b4] px-2 py-1.5 text-left text-caption text-charcoal/50 hover:border-nearblack hover:text-nearblack"
      >
        + Add a brief item
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="mt-2 space-y-1.5 border border-[#e5e0d6] bg-white p-2">
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Title…"
        className="w-full border border-[#c9c2b4] bg-nearwhite px-2 py-1 text-caption focus:border-nearblack focus:outline-none"
      />
      <div className="flex flex-wrap gap-1.5">
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Link (optional) — e.g. /projects/…"
          className="min-w-0 flex-1 border border-[#c9c2b4] bg-nearwhite px-2 py-1 text-caption focus:border-nearblack focus:outline-none"
        />
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="border border-[#c9c2b4] bg-nearwhite px-2 py-1 text-caption text-charcoal focus:border-nearblack focus:outline-none"
        >
          <option value="">No project</option>
          {(projects ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="px-2 py-1 text-caption text-charcoal/50 hover:text-nearblack"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!title.trim() || submitting}
          className="bg-nearblack px-3 py-1 text-caption text-white hover:bg-charcoal disabled:opacity-60"
        >
          Add
        </button>
      </div>
    </form>
  );
}
