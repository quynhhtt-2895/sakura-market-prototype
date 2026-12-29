import { bizToday, must, withAuth } from "@/lib/api-handler";

// SCR-18: daily reconciliation table (FR-SETTLE-01) for one business day.
export const GET = withAuth(async ({ supabase }, req) => {
  const today = await bizToday(supabase);
  const date = new URL(req.url).searchParams.get("date") || today;
  const [trades, day, deltas] = await Promise.all([
    supabase.from("trades").select("id,trade_code,trade_type,qty,amount,status,participants(id,code,name)").eq("biz_date", date),
    supabase.from("business_days").select("*").eq("biz_date", date).maybeSingle(),
    supabase.from("trade_deltas").select("trade_id,delta_amount,trades!inner(biz_date)").eq("trades.biz_date", date),
  ]);
  const all = must(trades);
  const confirmed = all.filter((t) => t.status === "CONFIRMED");
  const progress = confirmed.length
    ? must(await supabase.from("v_trade_delivery").select("*").in("trade_id", confirmed.map((t) => t.id)))
    : [];

  type Row = { code: string; name: string; count: number; aitai: number; seri: number; amount: number; delta: number; undelivered: number; exceptions: number };
  const byBuyer = new Map<string, Row>();
  for (const t of confirmed) {
    const p = t.participants as unknown as { code: string; name: string };
    const r = byBuyer.get(p.code) ?? { code: p.code, name: p.name, count: 0, aitai: 0, seri: 0, amount: 0, delta: 0, undelivered: 0, exceptions: 0 };
    const pr = progress.find((x) => x.trade_id === t.id);
    r.count += 1;
    if (t.trade_type === "AITAI") r.aitai += 1; else r.seri += 1;
    r.amount += Number(t.amount);
    r.delta += must(deltas).filter((d) => d.trade_id === t.id).reduce((s, d) => s + Number(d.delta_amount), 0);
    if (pr && !pr.completed_at) r.undelivered += 1;
    r.exceptions += Number(pr?.exception_count ?? 0);
    byBuyer.set(p.code, r);
  }
  const rows = [...byBuyer.values()].sort((a, b) => a.code.localeCompare(b.code));
  return {
    date,
    today,   // the current business date: only that day can be followed by "open the next day"
    day: must(day) ?? { biz_date: date, status: "OPEN" },
    pending: all.filter((t) => t.status === "PENDING").length,
    cancelled: all.filter((t) => t.status === "CANCELLED").length,
    rows,
    total: rows.reduce((s, r) => s + r.amount + r.delta, 0),
  };
});
