import { NextResponse } from "next/server";
import { bizToday, must, withAuth } from "@/lib/api-handler";
import { can } from "@/lib/business-actions";

// SCR-26 / IF-ACC-01: CSV for the accounting system, only for a locked business day.
// Columns follow D.2: batch code, business day, participant code, gross, tax, line status.
export const GET = withAuth(async ({ supabase, user }, req) => {
  const me = must(await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle());
  if (!can(me?.role, "lock_day")) {
    return NextResponse.json({ error: "Chỉ vai trò Đối soát được xuất dữ liệu kế toán" }, { status: 403 });
  }
  const date = new URL(req.url).searchParams.get("date") || (await bizToday(supabase));
  // The date goes into the batch code and the file name: only the canonical spelling is accepted.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Ngày không hợp lệ: nhập theo dạng YYYY-MM-DD" }, { status: 400 });
  }
  const day = must(await supabase.from("business_days").select("status").eq("biz_date", date).maybeSingle());
  if (day?.status !== "LOCKED") {
    return NextResponse.json({ error: `Ngày ${date} chưa khóa – chỉ xuất được ngày đã khóa (DR-SETTLE-01)` }, { status: 400 });
  }
  const trades = must(
    await supabase.from("trades").select("id,amount,participants(code),trade_deltas(delta_amount)")
      .eq("biz_date", date).eq("status", "CONFIRMED"),
  );
  const lines = new Map<string, { gross: number; adjusted: boolean }>();
  for (const t of trades) {
    const code = (t.participants as unknown as { code: string }).code;
    const deltas = (t.trade_deltas as { delta_amount: number }[]) ?? [];
    const l = lines.get(code) ?? { gross: 0, adjusted: false };
    l.gross += Number(t.amount) + deltas.reduce((s, d) => s + Number(d.delta_amount), 0);
    l.adjusted ||= deltas.length > 0;
    lines.set(code, l);
  }
  const batch = `ACC-${date.replaceAll("-", "")}`;
  // Fresh-fish wholesale assumed at the reduced 8% consumption-tax rate (mock assumption, see docs/scope.md).
  const rows = [...lines.entries()].sort().map(([code, l]) =>
    [batch, date, code, l.gross, Math.floor(l.gross * 0.08), l.adjusted ? "調整済" : "確認済"].join(","));
  const csv = [
    `# generated_at=${new Date().toISOString()},business_day=${date},run_by=${user.email},batch=${batch}`,
    "batch_code,business_day,participant_code,gross_amount,tax_amount,line_status",
    ...rows,
  ].join("\r\n");
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${batch}.csv"`,
    },
  });
});
