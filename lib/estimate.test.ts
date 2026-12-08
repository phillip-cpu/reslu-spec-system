import assert from "node:assert/strict";
import test from "node:test";
import {
  ffeRollup,
  estimatePricingReview,
  productGstById,
  lineClientPrice,
  lineCost,
  lineProfitLoss,
  projectRollup,
  wholeJobSummary,
  wholeJobMarginExGst,
} from "./estimate.ts";

test("a stale zero cost override does not block qty times rate", () => {
  assert.equal(lineCost({ qty: 4, rate_ex_gst: 600, cost_ex_gst: 0 }), 2400);
});

test("real manual cost overrides and genuine zero-cost rows are preserved", () => {
  assert.equal(lineCost({ qty: 4, rate_ex_gst: 600, cost_ex_gst: 1800 }), 1800);
  assert.equal(lineCost({ qty: 4, rate_ex_gst: 0, cost_ex_gst: 0 }), 0);
  assert.equal(lineCost({ qty: null, rate_ex_gst: null, cost_ex_gst: 0 }), 0);
});

test("client price follows cost plus default markup until deliberately overridden", () => {
  const automatic = {
    qty: 2,
    rate_ex_gst: 400,
    cost_ex_gst: null,
    quoted_to_client_ex_gst: null,
  };
  assert.equal(lineClientPrice(automatic, 0.3), 1040);
  assert.equal(
    lineClientPrice({ ...automatic, quoted_to_client_ex_gst: 975 }, 0.3),
    975
  );
  assert.equal(
    lineClientPrice({ ...automatic, quoted_to_client_ex_gst: 0 }, 0.3),
    0
  );
});

test("profit or loss uses the automatic client price and approved actual cost", () => {
  const line = {
    qty: 2,
    rate_ex_gst: 400,
    cost_ex_gst: null,
    quoted_to_client_ex_gst: null,
    actual_paid_ex_gst: 900,
  };
  assert.equal(lineProfitLoss(line, 0.3), 140);
  assert.equal(
    lineProfitLoss({ ...line, quoted_to_client_ex_gst: 0 }, 0.3),
    -900
  );
  assert.equal(lineProfitLoss({ ...line, actual_paid_ex_gst: null }, 0.3), null);
});

test("manual client-price overrides flow into the estimate total", () => {
  const rollup = projectRollup({
    lines: [
      {
        qty: 1,
        rate_ex_gst: 1000,
        cost_ex_gst: null,
        quoted_to_client_ex_gst: 1500,
        actual_paid_ex_gst: null,
      },
      {
        qty: 1,
        rate_ex_gst: 500,
        cost_ex_gst: null,
        quoted_to_client_ex_gst: null,
        actual_paid_ex_gst: null,
      },
    ],
    variations: [],
    markupPct: 0.3,
  });

  assert.equal(rollup.allTradesSubtotalExGst, 1500);
  assert.equal(rollup.quotedExGst, 2150);
  assert.equal(rollup.markupExGst, 650);
  assert.equal(rollup.totalToClientExGst, 2150);
});

test("trade-package reference items stay out of FF&E cost rollups", () => {
  const rollup = ffeRollup([
    {
      id: "direct",
      category: "HD",
      quantity: 2,
      price_trade: 10,
      price_rrp: null,
      markup_pct: 30,
      cost_scope: "direct",
    },
    {
      id: "joiner-package",
      category: "HD",
      quantity: 20,
      price_trade: 50,
      price_rrp: null,
      cost_scope: "trade_package",
    },
  ]);

  assert.equal(rollup.total, 20);
  assert.equal(rollup.client_total, 26);
  assert.equal(rollup.item_count, 1);
  assert.equal(rollup.categories[0]?.item_count, 1);
  assert.equal(rollup.categories[0]?.client_total, 26);
});

test("legacy/custom FF&E markups remain explicit and RRP stays a placeholder", () => {
  const rollup = ffeRollup([
    {
      id: "legacy",
      category: "FA",
      quantity: 1,
      price_trade: 100,
      price_rrp: null,
      markup_pct: null,
    },
    {
      id: "custom",
      category: "FA",
      quantity: 2,
      price_trade: 50,
      price_rrp: null,
      markup_pct: 10,
    },
    {
      id: "placeholder",
      category: "FA",
      quantity: 1,
      price_trade: null,
      price_rrp: 200,
      markup_pct: 30,
    },
  ]);

  assert.equal(rollup.total, 400);
  assert.equal(rollup.client_total, 470);
});

test("whole job includes placeholder markup once, separate from trade markup and GST", () => {
  const trades = projectRollup({
    lines: [{ qty: 1, rate_ex_gst: 100, cost_ex_gst: null, quoted_to_client_ex_gst: 150, actual_paid_ex_gst: null }],
    variations: [{ status: "approved", cost_ex_gst: 20 }], markupPct: 0.25,
  });
  const ffe = ffeRollup([
    { id: "allowance", category: "AP", quantity: 2, price_trade: null, price_rrp: 80, markup_pct: 12.5 },
    { id: "normal", category: "HD", quantity: 1, price_trade: 40, price_rrp: 100, markup_pct: 25 },
    { id: "reference", category: "HD", quantity: 100, price_trade: null, price_rrp: 500, markup_pct: 30, cost_scope: "trade_package" },
    { id: "missing", category: "AP", quantity: 3, price_trade: null, price_rrp: null, markup_pct: 30 },
  ]);
  const summary = wholeJobSummary(trades, ffe);
  assert.equal(ffe.total, 200);
  assert.equal(ffe.client_total, 230);
  assert.equal(ffe.placeholder_total, 160);
  assert.equal(ffe.placeholder_count, 1);
  assert.equal(ffe.item_count, 3);
  assert.equal(summary.combinedExGst, 405);
  assert.equal(summary.combinedGst, 40.5);
  assert.equal(summary.combinedIncGst, 445.5);
  assert.equal(wholeJobMarginExGst(summary), 85);
});

test("margin reconciles rounded headline and costs, including zero rates", () => {
  const trades = projectRollup({ lines: [], variations: [], markupPct: 0 });
  const row = { id: "fractional", category: "AP", quantity: 3, price_trade: null, price_rrp: 0.33, markup_pct: 12.5 };
  const summary = wholeJobSummary(trades, ffeRollup([row]));
  assert.equal(summary.ffe.total, 0.99);
  assert.equal(summary.combinedExGst, 1.11);
  assert.equal(summary.combinedGst, 0.11);
  assert.equal(summary.combinedIncGst, 1.22);
  assert.equal(wholeJobMarginExGst(summary), 0.12);
  const zero = wholeJobSummary(trades, ffeRollup([{ ...row, markup_pct: 0 }]));
  assert.equal(wholeJobMarginExGst(zero), 0);
  assert.equal(zero.combinedIncGst, 1.09);
});

test("Linked supply can be resolved independently of installation and similar names", () => {
  const product = { id: "light", category: "LT", quantity: 4, price_trade: 100, price_rrp: 140, markup_pct: 30 };
  const supply = { qty: 4, rate_ex_gst: 100, cost_ex_gst: 400, quoted_to_client_ex_gst: 460, actual_paid_ex_gst: null };
  const rollup = projectRollup({ lines: [
    { ...supply, estimate_role: "product_reference" },
    { ...supply, qty: 1, cost_ex_gst: 250, quoted_to_client_ex_gst: null, estimate_role: "labour" },
    { ...supply, qty: 1, cost_ex_gst: 50, quoted_to_client_ex_gst: null },
  ], markupPct: 0.2, variations: [] });
  const ffe = ffeRollup([product, { ...product, id: "fixture-oven", cost_scope: "trade_package" }]);
  assert.equal(rollup.allTradesSubtotalExGst, 300);
  assert.equal(ffe.client_total, 520);
  assert.equal(wholeJobSummary(rollup, ffe).combinedIncGst, 968);
});

test("zero trade, RRP placeholder and awaiting price remain explicit choices", () => {
  const item = { id: "x", category: "LT", quantity: 2, price_trade: 0, price_rrp: 50 };
  assert.equal(ffeRollup([{ ...item, estimate_basis: "trade" }]).quoted_count, 1);
  assert.equal(ffeRollup([{ ...item, estimate_basis: "rrp" }]).placeholder_total, 100);
  assert.equal(ffeRollup([{ ...item, estimate_basis: "awaiting" }]).unpriced_count, 1);
  assert.equal(ffeRollup([{ ...item, estimate_basis: "excluded" }]).total, 0);
});

test("product cents reconcile across categories and negative quantities cannot reduce the job", () => {
  const item = { id: "x", category: "LT", quantity: 0.5, price_trade: 0.01, price_rrp: null };
  const ffe = ffeRollup([item, {...item, category: "AP"}, {...item, quantity: -5}]);
  assert.equal(ffe.total, 0.02);
  assert.equal(ffe.client_total, 0.02);
  assert.equal(ffe.categories.reduce((sum,c) => sum+c.total,0), ffe.total);
});

test("unresolved legacy links and ambiguous zero prices are flagged before issue", () => {
  const item = {id:"item", item_code:"LT-01", category:"LT", quantity:4, price_trade:0, price_rrp:100};
  const supply = {id:"supply",item_id:"item",description:"Downlight supply"};
  assert.equal(estimatePricingReview([item],[supply]).length, 2);
  assert.deepEqual(estimatePricingReview([{...item, estimate_basis:"rrp"}],[{...supply,estimate_role:"product_reference"}]), []);
  assert.equal(estimatePricingReview([{...item,cost_scope:"trade_package"}],[supply]).length,1);
  assert.deepEqual(estimatePricingReview([{...item,cost_scope:"trade_package",estimate_package_id:"supply"}],[supply]),[]);
});

test("displayed row GST shares reconcile to the combined tax after trade GST", () => {
  const item = {id:"a", category:"LT", quantity:1, price_trade:.05, price_rrp:null};
  const rows = [item,{...item,id:"b"}];
  const first = productGstById(rows,new Map(),.01);
  assert.deepEqual([...first], [["a",.01],["b",0]]);
  assert.deepEqual(first, productGstById(rows.reverse(),new Map(),.01));
});
