"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import type { CostLine, EstimateResponse, MeasurementGroupWithRows, MeasurementWithGroup, Variation } from "@/types";
import { approvedVariationsTotal, estimatePricingReview, ffeRollup, projectRollup, sectionRollup, wholeJobSummary, wholeJobMarginExGst } from "@/lib/estimate";
import { EstimateView } from "./EstimateView";
import { VariationsView } from "./VariationsView";
import { MeasurementsView } from "./MeasurementsView";
import { VersionsPanel } from "./VersionsPanel";
import { CalculatorsPanel } from "@/components/calculators/CalculatorsPanel";
import { QuoteRequestsPanel } from "./QuoteRequestsPanel";
import type { SupplierQuoteLaunchOptions } from "@/types/supplier-quotes";

type View = "estimate" | "quotes" | "variations" | "measurements" | "versions" | "calculators";

interface Props {
  projectId: string;
  initialView?: View;
}

/**
 * Owns the shared fetch/refresh cycle for the Estimate module and
 * switches between the three views (tab strip within the page, per
 * the build brief) — mirrors ProjectWorkspace's role for the spec
 * register (components/items/ProjectWorkspace.tsx).
 *
 * All three views read admin-gated data from app/api/projects/[id]/estimate/**
 * and app/api/estimate/**; every fetch here hits routes that
 * independently re-check admin role server-side, so even if this
 * component somehow rendered for a non-admin, no data would come back.
 *
 * Week 7 line-entry UX fix (user-reported: per-cell save + full page
 * refresh made line entry painful): `onReload` (a full loadAll()
 * re-fetch of all three endpoints) is now reserved for structural
 * changes only (initialise from template, add/rename/delete a
 * section/group — where the shape of the tree itself changed and a
 * full re-derive is the simplest correct thing). Line/row-level edits
 * instead go through the onLineChanged/onVariationChanged/
 * onMeasurementChanged callbacks below, which patch local state
 * in-place — no network round-trip beyond the single PATCH/POST the
 * row itself issued, and the sticky summary / rollups recompute
 * instantly from that local state because lib/estimate.ts's rollup
 * functions are pure and already run client-side (see EstimateView).
 */
export function EstimateWorkspace({ projectId, initialView = "estimate" }: Props) {
  const [view, setView] = useState<View>(initialView);
  const [estimate, setEstimate] = useState<EstimateResponse | null>(null);
  const [variations, setVariations] = useState<Variation[]>([]);
  const [measurementGroups, setMeasurementGroups] = useState<MeasurementGroupWithRows[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notInitialised, setNotInitialised] = useState(false);
  const [quoteLaunch, setQuoteLaunch] = useState<SupplierQuoteLaunchOptions>({});

  const loadAll = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError(null);
    try {
      const [estimateRes, variationsRes, measurementsRes] = await Promise.all([
        fetch(`/api/projects/${projectId}/estimate`),
        fetch(`/api/projects/${projectId}/estimate/variations`),
        fetch(`/api/projects/${projectId}/estimate/measurements/groups`),
      ]);

      if (estimateRes.status === 403) {
        setError("This area is restricted.");
        return;
      }

      const estimateBody: EstimateResponse = await estimateRes.json();
      if (!estimateRes.ok) {
        throw new Error((estimateBody as unknown as { error?: string }).error ?? "Could not load estimate.");
      }
      setEstimate(estimateBody);
      setNotInitialised(estimateBody.sections.length === 0 && !estimateBody.ffe_items?.length);

      const variationsBody = await variationsRes.json();
      if (variationsRes.ok) setVariations(variationsBody.variations ?? []);

      const measurementsBody = await measurementsRes.json();
      if (measurementsRes.ok) setMeasurementGroups(measurementsBody.groups ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the estimate.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadAll(), 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  // ── local, in-place mutation helpers (Week 7 line-entry UX fix) ──
  // These update the already-loaded tree directly, so a single line
  // edit/add never re-fetches the other two tabs' data or re-renders
  // the whole page from a network round-trip. Each child view is
  // still responsible for the optimistic-update + rollback dance
  // around its own PATCH/POST call (see EstimateView/VariationsView/
  // MeasurementsView) — these helpers are just where the resulting
  // "here's the new/changed row" gets folded back into shared state.
  //
  // Every helper that can move a number the sticky summary shows also
  // recomputes `estimate.rollup`/`section.rollup`/`estimate.ffe`/
  // `estimate.wholeJob` right here, client-side, using the exact same
  // pure functions (lib/estimate.ts) the server uses for the initial
  // load — so the summary strip updates the instant a row saves, with
  // no extra round-trip and no drift from the server's own math.

  /** Re-derive every rollup in `estimate` from its current sections/measurements + the given variations. */
  function recomputeRollups(
    est: EstimateResponse,
    sections: EstimateResponse["sections"],
    variationsForRollup: Pick<Variation, "status" | "cost_ex_gst">[]
  ): EstimateResponse {
    const measurementsById = new Map(est.measurements.map((m) => [m.id, { value: m.value }]));
    const sectionsWithRollups = sections.map((s) => ({
      ...s,
      rollup: sectionRollup(s.lines, measurementsById, est.markup_pct),
    }));
    const allLines = sectionsWithRollups.flatMap((s) => s.lines);
    const rollup = projectRollup({
      lines: allLines,
      variations: variationsForRollup,
      markupPct: est.markup_pct,
      measurementsById,
    });
    const ffe = est.ffe_items ? ffeRollup(est.ffe_items, measurementsById) : est.ffe;
    const names = new Map(est.ffe.categories.map(row => [row.category, row.category_name]));
    for (const row of ffe.categories) {
      Object.assign(row, { category_name: names.get(row.category) });
    }
    const wholeJob = wholeJobSummary(rollup, ffe);
    return { ...est, sections: sectionsWithRollups, rollup, ffe, wholeJob };
  }

  /** Replace one cost line in place, wherever its section is, then recompute totals. */
  const patchLineLocal = useCallback((line: CostLine) => {
    setEstimate((cur) => {
      if (!cur) return cur;
      const sections = cur.sections.map((s) =>
        s.id === line.section_id
          ? { ...s, lines: s.lines.map((l) => (l.id === line.id ? line : l)) }
          : s
      );
      return recomputeRollups(cur, sections, variations);
    });
  }, [variations]);

  /** Append a newly-created cost line to its section, then recompute totals. */
  const addLineLocal = useCallback((line: CostLine) => {
    setEstimate((cur) => {
      if (!cur) return cur;
      const sections = cur.sections.map((s) =>
        s.id === line.section_id ? { ...s, lines: [...s.lines, line] } : s
      );
      return recomputeRollups(cur, sections, variations);
    });
  }, [variations]);

  /** Remove a cost line from local state (after a successful DELETE), then recompute totals. */
  const removeLineLocal = useCallback((sectionId: string, lineId: string) => {
    setEstimate((cur) => {
      if (!cur) return cur;
      const sections = cur.sections.map((s) =>
        s.id === sectionId ? { ...s, lines: s.lines.filter((l) => l.id !== lineId) } : s
      );
      return recomputeRollups(cur, sections, variations);
    });
  }, [variations]);

  /**
   * Reorder a section's lines without replacing their current values.
   * This is ID-based so a reorder rollback cannot discard an edit that
   * finished saving while the line was being dragged.
   */
  const reorderLinesLocal = useCallback((sectionId: string, lineIds: string[]) => {
    setEstimate((cur) => {
      if (!cur) return cur;
      const sections = cur.sections.map((section) => {
        if (section.id !== sectionId) return section;

        const byId = new Map(section.lines.map((line) => [line.id, line]));
        const ordered = lineIds
          .map((id, index) => {
            const line = byId.get(id);
            if (!line) return null;
            byId.delete(id);
            return { ...line, sort: (index + 1) * 10 };
          })
          .filter((line): line is CostLine => line !== null);

        // Preserve a line that may have been created concurrently.
        const remaining = [...byId.values()].map((line, index) => ({
          ...line,
          sort: (ordered.length + index + 1) * 10,
        }));
        return { ...section, lines: [...ordered, ...remaining] };
      });
      return recomputeRollups(cur, sections, variations);
    });
  }, [variations]);

  // Variations feed projectRollup via approvedVariationsTotal, so every
  // variation mutation also recomputes `estimate`'s rollups (using the
  // NEW variations list, not the stale closure) in addition to updating
  // the variations list itself.
  const patchVariationLocal = useCallback((variation: Variation) => {
    setVariations((cur) => {
      const next = cur.map((v) => (v.id === variation.id ? variation : v));
      setEstimate((est) => (est ? recomputeRollups(est, est.sections, next) : est));
      return next;
    });
  }, []);

  const addVariationLocal = useCallback((variation: Variation) => {
    setVariations((cur) => {
      const next = [...cur, variation];
      setEstimate((est) => (est ? recomputeRollups(est, est.sections, next) : est));
      return next;
    });
  }, []);

  const removeVariationLocal = useCallback((id: string) => {
    setVariations((cur) => {
      const next = cur.filter((v) => v.id !== id);
      setEstimate((est) => (est ? recomputeRollups(est, est.sections, next) : est));
      return next;
    });
  }, []);

  // Measurement edits (value/wastage) change effectiveQty() for every
  // cost line linked to that measurement, which changes that line's
  // computed cost — so a measurement patch also refreshes
  // `estimate.measurements` and recomputes rollups against the new
  // measurement value, even though no cost_lines row itself changed.
  const patchMeasurementLocal = useCallback(
    (groupId: string, measurement: MeasurementGroupWithRows["measurements"][number]) => {
      setMeasurementGroups((cur) =>
        cur.map((g) =>
          g.id === groupId
            ? { ...g, measurements: g.measurements.map((m) => (m.id === measurement.id ? measurement : m)) }
            : g
        )
      );
      setEstimate((est) => {
        if (!est) return est;
        const groupName = est.measurements.find((m) => m.id === measurement.id)?.group_name ?? "";
        const measurements: MeasurementWithGroup[] = est.measurements.map((m) =>
          m.id === measurement.id ? { ...measurement, group_name: groupName } : m
        );
        const withMeasurements = { ...est, measurements };
        return recomputeRollups(withMeasurements, withMeasurements.sections, variations);
      });
    },
    [variations]
  );

  const addMeasurementLocal = useCallback(
    (groupId: string, measurement: MeasurementGroupWithRows["measurements"][number]) => {
      setMeasurementGroups((cur) =>
        cur.map((g) => (g.id === groupId ? { ...g, measurements: [...g.measurements, measurement] } : g))
      );
      setEstimate((est) => {
        if (!est) return est;
        const group = measurementGroups.find((g) => g.id === groupId);
        const measurements: MeasurementWithGroup[] = [
          ...est.measurements,
          { ...measurement, group_name: group?.name ?? "" },
        ];
        return { ...est, measurements };
      });
    },
    [measurementGroups]
  );

  const removeMeasurementLocal = useCallback((groupId: string, measurementId: string) => {
    setMeasurementGroups((cur) =>
      cur.map((g) =>
        g.id === groupId
          ? { ...g, measurements: g.measurements.filter((m) => m.id !== measurementId) }
          : g
      )
    );
    setEstimate((est) =>
      est ? recomputeRollups({ ...est, measurements: est.measurements.filter((m) => m.id !== measurementId) }, est.sections, variations) : est
    );
  }, [variations]);

  async function initialiseFromTemplate() {
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/estimate/init`, { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Could not initialise the estimate.");
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not initialise the estimate.");
    }
  }

  if (loading) {
    return <p className="text-body text-charcoal/50">Loading estimate…</p>;
  }

  if (error === "This area is restricted.") {
    return (
      <div className="mx-auto max-w-md border border-[#dcd6cc] bg-offwhite p-8 text-center">
        <p className="label-caps mb-2">Restricted</p>
        <p className="text-body text-charcoal/70">{error}</p>
      </div>
    );
  }

  const approvedVariations = approvedVariationsTotal(variations);

  const review = estimate ? estimatePricingReview(estimate.ffe_items ?? [], estimate.sections.flatMap(section => section.lines)) : [];
  return (
    <div className="space-y-6">
      {error && (
        <p className="border border-red-700/40 bg-red-50 px-4 py-2 text-body text-red-700">
          {error}
        </p>
      )}

      {/* Whole-job summary strip — trades (all-trades + approved
          variations + markup) folded with FF&E, added AFTER markup per
          the Estimate ↔ Schedule integration cascade decision (see
          lib/estimate.ts wholeJobSummary() for the full rationale). */}
      {estimate && (estimate.sections.length > 0 || !!estimate.ffe_items?.length) && (
        <div className="border border-nearblack bg-offwhite px-6 py-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="label-caps mb-1">Whole job total — inc GST</p>
              <p className="font-display text-section text-nearblack">
                {review.length ? "Pending pricing review" : formatMoney(estimate.wholeJob.combinedIncGst)}
              </p>
            </div>
            <div>
              <p className="label-caps mb-1">Margin — ex GST</p>
              <p className="font-display text-section text-nearblack">
                {review.length ? "—" : formatMoney(wholeJobMarginExGst(estimate.wholeJob))}
              </p>
            </div>
            <p className="max-w-sm text-caption text-charcoal/50">
              Trades {formatMoney(estimate.rollup.totalIncGst)} inc GST + FF&amp;E client quote{" "}
              {formatMoney(estimate.ffe.client_total)} ex GST (base product cost{" "}
              {formatMoney(estimate.ffe.total)}). FF&amp;E is priced
              separately from the trade estimate and is not marked up by
              the trade markup % below; it uses each item&apos;s FF&amp;E markup.
            </p>
          </div>
        </div>
      )}

      {review.length > 0 && <aside className="border border-sand bg-white p-4">
        <strong>Provisional estimate · pricing decisions needed before issue</strong>
        <ul className="list-disc pl-5">{review.map((message, index) => <li key={index}>{message}</li>)}</ul>
      </aside>}
      {/* Tab strip */}
      <div className="flex border border-[#c9c2b4]">
        {(
          [
            { key: "estimate", label: "Estimate" },
            { key: "quotes", label: "Quotes & RFQs" },
            { key: "variations", label: "Variations" },
            { key: "measurements", label: "Areas & Measurements" },
            { key: "versions", label: "Versions" },
            { key: "calculators", label: "Calculators" },
          ] as { key: View; label: string }[]
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              if (t.key === "quotes") setQuoteLaunch({});
              setView(t.key);
            }}
            className={clsx(
              "px-4 py-2 text-subhead transition-colors",
              view === t.key
                ? "bg-nearblack text-white"
                : "text-charcoal hover:bg-nearwhite"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {view === "estimate" && (
        <EstimateView
          projectId={projectId}
          estimate={estimate}
          notInitialised={notInitialised}
          onInitialise={initialiseFromTemplate}
          onReload={() => loadAll(false)}
          onLineAdded={addLineLocal}
          onLineChanged={patchLineLocal}
          onLineRemoved={removeLineLocal}
          onLinesReordered={reorderLinesLocal}
          approvedVariationsTotal={approvedVariations}
          measurements={estimate?.measurements ?? []}
          onOpenQuoteRequests={(options = {}) => {
            setQuoteLaunch(options);
            setView("quotes");
            if (!options.packageId) window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}

      {view === "variations" && (
        <VariationsView
          projectId={projectId}
          variations={variations}
          onReload={loadAll}
          onVariationAdded={addVariationLocal}
          onVariationChanged={patchVariationLocal}
          onVariationRemoved={removeVariationLocal}
        />
      )}

      {view === "quotes" && (
        <QuoteRequestsPanel
          projectId={projectId}
          estimate={estimate}
          onEstimateReload={loadAll}
          initialLineIds={quoteLaunch.lineIds ?? []}
          initialPackageId={quoteLaunch.packageId}
          initialMode={quoteLaunch.mode}
        />
      )}

      {view === "measurements" && (
        <MeasurementsView
          projectId={projectId}
          groups={measurementGroups}
          onReload={loadAll}
          onMeasurementAdded={addMeasurementLocal}
          onMeasurementChanged={patchMeasurementLocal}
          onMeasurementRemoved={removeMeasurementLocal}
        />
      )}

      {view === "versions" && <VersionsPanel projectId={projectId} />}

      {view === "calculators" && (
        <CalculatorsPanel
          projectId={projectId}
          sections={(estimate?.sections ?? []).map((s) => ({ id: s.id, name: s.name }))}
          onLineInserted={(line) => addLineLocal(line as CostLine)}
        />
      )}
    </div>
  );
}

/** Shared money formatter — display-only, uses the already-rounded values from lib/estimate.ts. */
export function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}
