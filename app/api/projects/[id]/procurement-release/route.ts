import { NextResponse } from "next/server";
import { getUserRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

async function signedInAdmin() {
  const db = await createClient();
  const user = await getUserRole(db);
  if (user?.role === "admin") return { db };
  return { response: NextResponse.json({ error: "Administrator required" }, { status: user ? 403 : 401 }) };
}

export async function GET(_request: Request, context: Context) {
  const auth = await signedInAdmin();
  if (!auth.db) return auth.response;
  const { id } = await context.params;
  const scope = await auth.db.from("procurement_scopes").select("id,purpose").eq("project_id", id)
    .order("id", {ascending:false}).limit(1).maybeSingle();
  if (scope.error) return NextResponse.json({error:scope.error.message},{status:500});
  return NextResponse.json({scope:scope.data});
}

export async function POST(request: Request, context: Context) {
  const auth = await signedInAdmin();
  if (!auth.db) return auth.response;
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || !["release","revoke","scope"].includes(body.action)
      || !(body.scope === null || Number.isSafeInteger(body.scope))
      || (body.action === "scope" ? !["quote","forecast","hold","construction","design","imports"].includes(body.purpose)
        : typeof body.item !== "string" || typeof body.version !== "string")) {
    return NextResponse.json({error:"Invalid purchasing decision"},{status:400});
  }
  const {error} = await auth.db.rpc("record_procurement_decision", {
    p_project:id, p_scope:body.scope, p_action:body.action, p_purpose:body.purpose ?? null,
    p_item:body.item ?? null, p_version:body.version ?? null,
  });
  if (error) return NextResponse.json({error:error.message},{status:error.code === "42501" ? 403 : 409});
  return NextResponse.json({saved:true});
}
