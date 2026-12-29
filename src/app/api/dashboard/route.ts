import { bizToday, must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }) => {
  const today = await bizToday(supabase);
  const [lots, trades, deliveries, participants, adjustments, day] = await Promise.all([
    supabase.from("lots").select("status").eq("biz_date", today),
    supabase.from("trades").select("trade_type,status,amount").eq("biz_date", today),
    supabase.from("v_trade_delivery").select("trade_id,final_qty,delivered_qty,completed_at").is("completed_at", null),
    supabase.from("v_participants").select("code,name,kind,cred_type,valid_to,days_left,ineligible_reason"),
    supabase.from("adjustments").select("id").in("status", ["REQUESTED", "MORE_INFO"]),
    supabase.from("business_days").select("status").eq("biz_date", today).maybeSingle(),
  ]);
  const t = must(trades);
  const confirmed = t.filter((x) => x.status === "CONFIRMED");
  const sum = (arr: { amount: number }[]) => arr.reduce((s, x) => s + Number(x.amount), 0);
  const aitai = confirmed.filter((x) => x.trade_type === "AITAI");
  return {
    today,
    dayStatus: must(day)?.status ?? "OPEN",
    lots: must(lots).length,
    lotsToInspect: must(lots).filter((l) => l.status === "RECEIVED").length,
    tradesConfirmed: confirmed.length,
    tradesPending: t.filter((x) => x.status === "PENDING").length,
    amountTotal: sum(confirmed),
    aitaiShare: confirmed.length ? Math.round((sum(aitai) / Math.max(sum(confirmed), 1)) * 100) : 0,
    deliveriesOpen: must(deliveries).length,
    adjustmentsOpen: must(adjustments).length,
    alerts: must(participants).filter((p) => p.ineligible_reason || (p.days_left !== null && p.days_left <= 30)),
  };
});
