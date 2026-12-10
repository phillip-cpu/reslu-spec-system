// Synthetic test data.
import {ffeRollup, projectRollup, sectionRollup, wholeJobSummary} from "../../lib/estimate.ts";
import type {CostLine, EstimateProduct, EstimateResponse} from "../../types/index.ts";

const product = (id:string, name:string, qty:number, trade:number|null, rrp:number|null, section:string|null):EstimateProduct => ({
  id, name, item_code:id, category:id.split("-")[0], quantity:qty, price_trade:trade, price_rrp:rrp,
  estimate_section_id:section, supplier:null, estimate_package_id:null, markup_pct:30, cost_scope:"direct",
});
export function scenario() {
  const items = [
    product("TL-A","Example tile",2,50,null,"tiling"),
    product("TL-B","Example unpriced tile",1,null,null,"tiling"),
    product("SW-A","Example basin",1,null,60,"plumbing"),
    product("SW-B","Example fixture",2,null,20,"plumbing"),
    product("TW-DEMO","Illustrative basin mixer",1,100,null,null),
    {...product("CF-DEMO","Illustrative package-covered fitting",1,300,null,"cabinetry"),cost_scope:"trade_package" as const,estimate_package_id:"joinery"},
  ];
  const line = (id:string, section:string, description:string, cost:number) => ({
    id,section_id:section,project_id:"demo",description,qty:1,unit:"sum",cost_ex_gst:cost,rate_ex_gst:null,
    quoted_to_client_ex_gst:null,actual_paid_ex_gst:null,estimate_role:"trade",item_id:null,sort:0,
  }) as CostLine;
  const sections = [
    {id:"tiling",name:"Tiling",lines:[line("lay","tiling","Illustrative tile installation",1000)]},
    {id:"plumbing",name:"Plumbing",lines:[line("fit","plumbing","Illustrative plumbing labour",600)]},
    {id:"electrical",name:"Electrical",lines:[]},
    {id:"cabinetry",name:"Joinery / Cabinetry",lines:[line("joinery","cabinetry","Illustrative joinery package",800)]},
  ];
  const read = ():EstimateResponse => {
    const measurements = new Map();
    const rows = sections.map(s=>({...s,rollup:sectionRollup(s.lines,measurements,.25)}));
    const rollup=projectRollup({lines:rows.flatMap(s=>s.lines),markupPct:.25,variations:[]});
    const ffe=ffeRollup(items);
    return {sections:rows as EstimateResponse["sections"],ffe_items:items,rollup,ffe,wholeJob:wholeJobSummary(rollup,ffe),
      markup_pct:.25,measurements:[],quote_summaries:{}};
  };
  return {items,sections,read};
}
