import { must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }, _req, ctx: RouteContext<"/api/lots/[id]">) => {
  const { id } = await ctx.params;
  const lot = must(await supabase.from("lots").select("*").eq("id", id).single());
  const [trades, audit] = await Promise.all([
    supabase.from("trades").select("id,trade_code,trade_type,qty,unit_price,amount,status,participants(code,name)")
      .eq("lot_id", id).order("id"),
    supabase.from("audit_log").select("*").eq("entity", "lot").eq("entity_id", lot.lot_code).order("at", { ascending: false }),
  ]);
  return { lot, trades: must(trades), audit: must(audit) };
});
