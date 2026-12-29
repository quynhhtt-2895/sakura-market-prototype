import { bizToday, must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }, req) => {
  const sp = new URL(req.url).searchParams;
  const date = sp.get("date") || (await bizToday(supabase));
  let q = supabase
    .from("trades")
    .select("id,trade_code,trade_type,biz_date,qty,unit_price,amount,status,lots(lot_code,item),participants(code,name,kind)")
    .eq("biz_date", date)
    .order("trade_code");
  const type = sp.get("type");
  if (type) q = q.eq("trade_type", type);
  const status = sp.get("status");
  if (status) q = q.eq("status", status);
  return { date, rows: must(await q) };
});
