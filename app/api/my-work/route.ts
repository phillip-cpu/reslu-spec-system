import { applyDisposition } from "@/lib/my-work-disposition";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getUserRole } from "@/lib/auth";
import { loadMyWork } from "@/lib/my-work-server";

export async function GET() {
  const db = await createClient();
  const info = await getUserRole(db);
  if (!info) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await loadMyWork(db, info));
}

export async function PATCH(request: Request) {
  const db = await createClient();
  const info = await getUserRole(db);
  if (!info) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = await request.json().catch(() => null);
  return applyDisposition(db, info, input);
}
