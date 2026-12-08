"use client";

import { useState, type FormEvent } from "react";
import type { CostLine, EstimateProduct, EstimateResponse } from "@/types";
import { estimateProductAmounts, productGstById } from "@/lib/estimate";

const currency = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" });
type Props = { estimate: EstimateResponse; onReload: () => void };

function ProductRow({ item, lines, measurement, gst, onReload }: {
  item: EstimateProduct; gst: number; lines: CostLine[]; measurement: {value: number} | null; onReload: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scope, setScope] = useState(item.cost_scope ?? "direct");
  const linked = lines.filter(line => line.item_id === item.id);
  const covered = item.cost_scope === "trade_package";
  const pkg = lines.find(line => line.id === item.estimate_package_id);
  const {bestPrice, confidence, quantity: qty, selling} = estimateProductAmounts(item, measurement);
  const basis = covered ? "Package-covered" : item.estimate_basis === "excluded" ? "Excluded"
    : confidence === "unpriced" ? "Awaiting price" : confidence === "placeholder" ? "RRP placeholder" : "Trade quote";
  const amount = (n: number | null) => n === null ? "—" : currency.format(n);
  async function patch(url: string, payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify(payload)});
      if (!response.ok) throw new Error((await response.json()).error ?? "Save failed");
      setEditing(false);
      onReload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const changes: Record<string, unknown> = {};
    for (const key of ["price_trade","price_rrp","quantity","markup_pct"] as const) {
      if (!data.has(key)) continue;
      const value = data.get(key) === "" ? null : Number(data.get(key));
      if (value !== (item[key] ?? null)) changes[key] = value;
    }
    const supplier = String(data.get("supplier") ?? "").trim() || null;
    if (supplier !== item.supplier) changes.supplier = supplier;
    if (scope !== item.cost_scope) changes.cost_scope = scope;
    const packageId = scope === "trade_package" ? data.get("package") : null;
    if (packageId !== item.estimate_package_id) changes.estimate_package_id = packageId;
    if (data.get("basis") !== (item.estimate_basis ?? "auto")) changes.estimate_basis = data.get("basis");
    if (!Object.keys(changes).length) {setEditing(false); return;}
    void patch(`/api/items/${item.id}`, changes);
  }
  return <article className="border-t border-sand py-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><strong>{item.item_code} · {item.name}</strong><p className="text-caption">{item.supplier || "Supplier pending"} · {covered ? pkg?.description || "Package link pending" : "Direct purchase"} · {basis}</p></div>
      <button type="button" className="underline" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit pricing"}</button>
    </div>
    <dl className="mt-2 grid grid-cols-3 gap-2 text-caption md:grid-cols-6">
      {Object.entries({Quantity:qty,"Unit cost":amount(bestPrice),Markup:(item.markup_pct ?? 0)+"%","Selling ex GST":amount(selling), GST:amount(selling === null ? null : gst), "Inc GST":amount(selling === null ? null : selling + gst)}).map(([label,value])=><div key={label}><dt className="text-charcoal/60">{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {item.price_trade === 0 && item.price_rrp && (!item.estimate_basis || item.estimate_basis === "auto") ? <p className="text-caption">Zero trade price and an RRP are recorded. Confirm the pricing basis.</p> : null}
    {linked.map(line=><label className="mt-2 block text-caption" key={line.id}>{line.description} · linked trade line{" "}
      <select disabled={busy} value={line.estimate_role ?? "unreviewed"} onChange={e=>void patch(`/api/estimate/lines/${line.id}`,{estimate_role:e.target.value})}>
        <option value="unreviewed">Review linked charge</option><option value="trade">Charge trade / supply and install</option><option value="labour">Charge labour only</option>
        <option value="product_reference" disabled={covered}>Supply priced on product · omit trade charge</option>
      </select></label>)}
    {editing && <form onSubmit={save} className="mt-3 grid gap-3 border border-sand bg-offwhite p-3 text-caption sm:grid-cols-3">
      <label>Supply responsibility<select className="block" value={scope} onChange={e=>setScope(e.target.value as typeof scope)}><option value="direct">Direct purchase</option><option value="trade_package">Package-covered</option></select></label>
      {scope === "trade_package" && <label>Covering trade package<select name="package" className="block" required defaultValue={item.estimate_package_id ?? ""}><option value="">Choose package</option>{lines.filter(l=>l.estimate_role !== "product_reference").map(l=><option key={l.id} value={l.id}>{l.description}</option>)}</select>
      {!covered && <span>Moving into a trade package clears the item’s room allocations.</span>}</label>}
      <label>Pricing basis<select name="basis" className="block" defaultValue={item.estimate_basis ?? "auto"}><option value="auto">Existing trade → RRP rule</option><option value="trade">Trade quote (including $0)</option><option value="rrp">RRP placeholder</option><option value="awaiting">Awaiting price</option><option value="excluded">Excluded</option></select></label>
      <label>Supplier<input className="block" name="supplier" defaultValue={item.supplier ?? ""}/></label>
      {([["quantity","Quantity"],["price_trade","Trade unit cost"],["price_rrp","RRP unit cost"],["markup_pct","Item markup %"]] as const).map(([key,label])=><label key={key}>{label}<input className="block" name={key} type="number" step="any" min="0" required={key==="quantity"} disabled={key==="quantity" && !!measurement} defaultValue={(key==="quantity" ? qty : item[key]) ?? ""}/></label>)}
      <button className="bg-nearblack p-2 text-white" disabled={busy}>Save item</button>
    </form>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

export function EstimateProducts({estimate,onReload}:Props) {
  const groups = new Map<string,EstimateProduct[]>();
  for (const item of estimate.ffe_items ?? []) {
    const group = groups.get(item.category) ?? [];
    group.push(item);
    groups.set(item.category,group);
  }
  const lines = estimate.sections.flatMap(section=>section.lines);
  const measurements = new Map(estimate.measurements.map(row => [row.id, row]));
  const taxes = productGstById(estimate.ffe_items ?? [], measurements, estimate.wholeJob.combinedGst - estimate.rollup.gst);
  return <section className="border border-sand bg-white p-5"><h2 className="font-display text-section">Products &amp; FF&amp;E</h2>
    {Array.from(groups).sort(([a],[b])=>a.localeCompare(b)).map(([category,items])=><div key={category}><h3 className="mt-5 font-semibold">{category} {estimate.ffe.categories.find(c=>c.category===category)?.category_name}</h3>
      {items.sort((a,b)=>a.item_code.localeCompare(b.item_code)).map(item=><ProductRow key={item.id} item={item} lines={lines} gst={taxes.get(item.id) ?? 0} measurement={measurements.get(item.measurement_id ?? "") ?? null} onReload={onReload}/>)}</div>)}
    {!groups.size && <p>No products on this schedule.</p>}
  </section>;
}
