import test from "node:test";
import assert from "node:assert/strict";
import {scenario} from "../review/section-grouping/fixture.ts";
import {sectionProductGroups, suggestedCategories} from "./estimate-section-products.ts";

test("assign, move and clear preserve all pricing and account for every canonical item once",()=>{
  const demo=scenario(), original=demo.read();
  const mixer=demo.items.find(p=>p.id==="TW-DEMO")!;
  for(const id of ["plumbing","tiling","tiling",null,"obsolete"]) {
    mixer.estimate_section_id=id;
    const est=demo.read(), grouped=sectionProductGroups(est);
    assert.deepEqual(est.wholeJob,original.wholeJob);
    const all=[...grouped.sections.values()].flatMap(g=>g.items).concat(grouped.unassigned);
    assert.deepEqual(all.map(i=>i.id).sort(),demo.items.map(i=>i.id).sort());
    assert.equal(grouped.sections.get("plumbing")!.selling, 750+78+52+(id==="plumbing"?130:0));
    assert.equal(grouped.sections.get("tiling")!.unpriced,1);
    assert.equal(grouped.sections.get("cabinetry")!.selling,1000);
  }
});
test("legacy items stay unassigned even when suggestions match; custom category rules override defaults",()=>{
  const demo=scenario();for(const item of demo.items)delete item.estimate_section_id;
  const groups=sectionProductGroups(demo.read());
  assert.equal(groups.unassigned.length,demo.items.length);
  assert.deepEqual(suggestedCategories({name:"Plumbing"}),["TW","SW"]);
  assert.deepEqual(suggestedCategories({name:"Plumbing",estimate_categories:[]}),[]);
  assert.deepEqual(suggestedCategories({name:"Specialist",estimate_categories:["TL"]}),["TL"]);
});
test("possible duplicate linked supply and missing trade costs remain visible",()=>{
  const demo=scenario();const line=demo.sections[0].lines[0];line.item_id="TL-A";line.estimate_role="unreviewed";line.cost_ex_gst=null;
  const group=sectionProductGroups(demo.read()).sections.get("tiling")!;
  assert.equal(group.unresolvedLinks,1);assert.equal(group.missingTradeCosts,1);
});
