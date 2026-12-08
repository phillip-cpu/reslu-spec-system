"use client";

import { useState } from "react";
import type { MyWorkItem, MyWorkResponse } from "@/types/phase-12a-b";

export function FollowupRow({ item, historical, onUpdate }: {
  item: MyWorkItem; historical?: boolean; onUpdate: (feed: MyWorkResponse) => void;
}) {
  const [date, setDate] = useState(item.due?.slice(0, 10) ?? "");
  const [outcome, setOutcome] = useState(item.outcome ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(state: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/my-work", { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: item.kind, id: item.id, condition_version: item.condition_version,
          state, next_date: date, outcome }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not save follow-up.");
      onUpdate(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save follow-up.");
    } finally {
      setBusy(false);
    }
  }
  return <li className="space-y-2 border border-[#dcd6cc] bg-offwhite p-3">
    <a className="underline" href={item.href}>{item.title}</a>
    <p>{item.meta}{item.due && ` · ${item.due}`}{historical && ` · ${item.disposition}`}</p>
    {historical && item.outcome && <p>{item.outcome}</p>}
    <fieldset disabled={busy} className="flex flex-wrap items-center gap-3 text-caption">
      {historical ? item.restorable !== false && <button onClick={() => save("restore")}>Restore</button> : <>
        <label>Next date <input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <button disabled={!date} onClick={() => save("scheduled")}>Snooze to date</button>
        <label>Outcome <input maxLength={1000} value={outcome} onChange={e => setOutcome(e.target.value)} /></label>
        <button disabled={!outcome.trim()} onClick={() => save("completed")}>Record outcome and finish</button>
        <button onClick={() => save("dismissed")}>Dismiss</button>
      </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </li>;
}
