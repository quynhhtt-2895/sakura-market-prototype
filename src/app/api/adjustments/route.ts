import { must, withAuth } from "@/lib/api-handler";

// SCR-14/15: adjustment requests with the trade's values as they stand now (after earlier approved
// adjustments), because that is what an approval is measured against.
export const GET = withAuth(async ({ supabase, user }, req) => {
  const status = new URL(req.url).searchParams.get("status");
  let q = supabase
    .from("adjustments")
    .select("*,trades(id,trade_code,biz_date,qty,unit_price,amount),trade_deltas(delta_qty,delta_amount,applied_biz_date)")
    .order("id", { ascending: false });
  if (status) q = q.in("status", status.split(","));
  const rows = must(await q);
  const tradeIds = [...new Set(rows.map((r) => r.trade_id))];
  const [profiles, current] = await Promise.all([
    supabase.from("profiles").select("id,email"),
    supabase.from("v_trade_delivery").select("trade_id,final_qty,final_unit_price,final_amount").in("trade_id", tradeIds),
  ]);
  const emails = must(profiles);
  const now = must(current);
  const email = (id: string | null) => emails.find((p) => p.id === id)?.email ?? "—";
  return {
    rows: rows.map((r) => ({
      ...r,
      requested_email: email(r.requested_by),
      decided_email: email(r.decided_by),
      mine: r.requested_by === user.id,
      current: now.find((c) => c.trade_id === r.trade_id) ?? null,   // null: the trade is no longer confirmed
    })),
  };
});
