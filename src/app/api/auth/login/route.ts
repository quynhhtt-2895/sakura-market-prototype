import { NextResponse } from "next/server";
import { createSupabaseServer } from "@/lib/supabase-server";

// Supabase Auth (email + password). Session cookies are set on the response by the SSR client.
export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  const { email, password } = (body && typeof body === "object" ? body : {}) as { email?: unknown; password?: unknown };
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) return NextResponse.json({ error: "Nhập email và mật khẩu" }, { status: 400 });
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return NextResponse.json({ error: "Sai email hoặc mật khẩu" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("active").eq("id", data.user.id).maybeSingle();
  if (!profile?.active) {
    await supabase.auth.signOut();
    return NextResponse.json({ error: "Tài khoản chưa được kích hoạt hoặc đã bị khóa" }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
