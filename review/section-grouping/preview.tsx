import {createRoot} from "react-dom/client";
import {EstimateWorkspace} from "../../components/estimate/EstimateWorkspace";
import {scenario} from "./fixture";

const demo = scenario();
window.fetch = async (url, init) => {
  const path = String(url);
  if(init?.method === "PATCH") {
    const id = path.split("/").at(-1);
    const item = demo.items.find(p => p.id === id);
    const section = demo.sections.find(s => s.id === id);
    const body=JSON.parse(String(init.body));
    if(path.startsWith("/api/items/") && item) {
      Object.assign(item,body);
      return Response.json({item});
    }
    if(path.startsWith("/api/estimate/sections/") && section) {
      Object.assign(section,body);
      return Response.json({section});
    }
  }
  if(path.endsWith("/estimate")) return Response.json(demo.read());
  if(path.endsWith("/variations")) return Response.json({variations:[]});
  if(path.endsWith("/measurements/groups")) return Response.json({groups:[]});
  return Response.json({error:"Outside this offline estimate example"},{status:400});
};
createRoot(document.querySelector("main")!).render(<><h1 className="font-display text-section">Section costing preview</h1>
  <p className="mb-5">Synthetic estimate for testing product assignments. Changes reset on refresh.</p>
  <EstimateWorkspace projectId="demo"/></>);
