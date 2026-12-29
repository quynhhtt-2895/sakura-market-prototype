import { must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }, _req, ctx: RouteContext<"/api/participants/[id]">) => {
  const { id } = await ctx.params;
  const participant = must(await supabase.from("v_participants").select("*").eq("id", id).single());
  const [credentials, trades] = await Promise.all([
    supabase.from("credentials").select("*").eq("participant_id", id).order("valid_to", { ascending: false }),
    supabase.from("trades").select("id,trade_code,trade_type,biz_date,qty,unit_price,amount,status")
      .eq("buyer_id", id).order("biz_date", { ascending: false }).limit(20),
  ]);
  const credIds = must(credentials).map((c) => String(c.id));
  const audit = credIds.length
    ? must(await supabase.from("audit_log").select("*").eq("entity", "credential").in("entity_id", credIds)
        .order("at", { ascending: false }))
    : [];
  return { participant, credentials: must(credentials), trades: must(trades), audit };
});
