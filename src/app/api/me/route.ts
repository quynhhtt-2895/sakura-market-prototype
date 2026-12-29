import { NextResponse } from "next/server";
import { bizToday, must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase, user }) => {
  const [profile, today] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    bizToday(supabase),
  ]);
  // RLS hides every row, the profile included, from an account that is not activated.
  const p = must(profile);
  if (!p?.active) {
    return NextResponse.json({ error: "Tài khoản chưa được kích hoạt hoặc đã bị khóa" }, { status: 403 });
  }
  return { user: { id: user.id, email: user.email }, profile: p, today };
});
