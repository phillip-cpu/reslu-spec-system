"use client";

import { useEffect, useState } from "react";
import { milestoneTemplates } from "@/lib/procurement-preview";
import type { Item } from "@/types";

const purposes = {
  quote: "Quote only",
  forecast: "Cash-flow forecast only",
  hold: "Purchasing on hold",
  construction: "Construction in progress — purchasing authorised",
  design: "Design in progress — purchasing commissioned",
  imports: "Import job in progress — purchasing authorised",
};
type Purpose = keyof typeof purposes;
type Scope = { id: number; purpose: Purpose };

export function ProcurementReleasePanel({ projectId, items, releasedIds, refresh }: {
  projectId: string; items: Item[]; releasedIds: Set<string>; refresh?: () => void;
}) {
  const endpoint = `/api/projects/${projectId}/procurement-release`;
  const [scope, setScope] = useState<Scope | null>();
  const [purpose, setPurpose] = useState<Purpose | "">("");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    fetch(endpoint, {signal:abort.signal, cache:"no-store"}).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      if (!abort.signal.aborted) {
        setScope(body.scope);
        setPurpose(body.scope?.purpose ?? "");
      }
    }).catch(error => { if (!abort.signal.aborted) setMessage(String(error)); });
    return () => abort.abort();
  }, [endpoint, revision]);
  const item = items.find(row => row.id === selected);
  const released = releasedIds.has(selected);
  async function save(action: "scope" | "release" | "revoke") {
    setBusy(true);
    try {
      const response = await fetch(endpoint, {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({scope:scope?.id ?? null, action, purpose, item:item?.id, version:item?.updated_at})});
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setMessage(action === "scope" ? "Purchasing scope saved." : "Item decision recorded.");
      setSelected("");
      refresh?.();
    } catch (error) { setMessage(String(error)); }
    finally { setScope(undefined); setRevision(value => value + 1); setBusy(false); }
  }
  return <details className="border border-charcoal/20 p-3">
    <summary>Purchasing authorisation</summary>
    <fieldset className="mt-2 space-y-2" disabled={busy || scope === undefined}>
      <label>Project scope <select value={purpose} onChange={event => setPurpose(event.target.value as Purpose)}>
        <option value="">Choose scope</option>
        {Object.entries(purposes).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button type="button" disabled={!purpose || purpose === scope?.purpose} onClick={() => save("scope")}>Save scope</button>
      {purpose && purpose in milestoneTemplates && <p>Suggested milestones · {milestoneTemplates[purpose as keyof typeof milestoneTemplates].join(" → ")}</p>}
      {scope && purpose !== scope.purpose && <p>Changing scope ends existing item releases.</p>}
      {scope && purpose === scope.purpose && ["design","construction","imports"].includes(scope.purpose) && <div>
        <label>Approved item <select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">Select one item</option>
          {items.filter(row => row.client_approved && row.quantity > 0 && row.cost_scope !== "trade_package"
            && !row.ordered_at && !row.delivered_at && !["Ordered","On Site","Installed","Delivered"].includes(row.status))
            .map(row => <option key={row.id} value={row.id}>{row.item_code} · {row.name} · Qty {row.quantity}</option>)}
        </select></label>
        <button type="button" disabled={!item} onClick={() => save(released ? "revoke" : "release")}>
          {released ? "Withdraw item release" : "Release selected item for reminders"}
        </button>
      </div>}
    </fieldset>
    <p role="status">{message}</p>
  </details>;
}
