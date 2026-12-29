import { must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }, _req, ctx: RouteContext<"/api/trades/[id]">) => {
  const { id } = await ctx.params;
  const trade = must(
    await supabase.from("trades").select("*,lots(id,lot_code,item,unit),participants(id,code,name,kind)").eq("id", id).single(),
  );
  const [deliveries, deltas, adjustments, progress, audit, day] = await Promise.all([
    supabase.from("deliveries").select("*").eq("trade_id", id).order("seq"),
    supabase.from("trade_deltas").select("*").eq("trade_id", id).order("id"),
    supabase.from("adjustments").select("*").eq("trade_id", id).order("id"),
    supabase.from("v_trade_delivery").select("*").eq("trade_id", id).maybeSingle(),
    supabase.from("audit_log").select("*").eq("entity", "trade").eq("entity_id", trade.trade_code).order("at", { ascending: false }),
    supabase.from("business_days").select("status").eq("biz_date", trade.biz_date).maybeSingle(),
  ]);
  return {
    trade,
    locked: must(day)?.status === "LOCKED",
    deliveries: must(deliveries),
    deltas: must(deltas),
    adjustments: must(adjustments),
    progress: must(progress),
    audit: must(audit),
  };
});
