import { renderToBuffer } from "@react-pdf/renderer";
import { NextResponse } from "next/server";
import { ProposalPdf } from "@/components/pdf/ProposalPdf";
import { getUserRole } from "@/lib/auth";
import { isConstruction } from "@/lib/construction-proposals";
import { residenceLabel } from "@/lib/proposals";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await createClient();
  const user = await getUserRole(db);
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: user ? 403 : 401 });
  }
  const { id } = await params;
  const { data: proposal } = await db.from("proposals").select("*").eq("id", id).eq("status", "draft").maybeSingle();
  if (!proposal || isConstruction(proposal.content)) {
    return NextResponse.json({ error: "Design fee draft not found" }, { status: 404 });
  }
  const [{ data: lead }, { data: project }] = await Promise.all([
    proposal.lead_id ? db.from("leads").select("id,first_name,surname_project,location").eq("id", proposal.lead_id).maybeSingle() : { data: null },
    proposal.project_id ? db.from("projects").select("id,name,alias,address,client_name").eq("id", proposal.project_id).maybeSingle() : { data: null },
  ]);
  const bytes = await renderToBuffer(ProposalPdf({
    proposal: { ...proposal, total_inc: Number(proposal.total_inc), deposit_inc: Number(proposal.deposit_inc) },
    residence: residenceLabel({ lead, project }),
    address: project?.address ?? lead?.location ?? null,
    clientName: project?.client_name || lead?.first_name || "Client",
    coverDateLabel: new Date(proposal.created_at).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Adelaide" }),
    signedDateLabel: "",
  }));
  return new NextResponse(new Uint8Array(bytes), { headers: {
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="design-fee-draft-${id}.pdf"`,
    "Cache-Control": "private, no-store",
  } });
}
