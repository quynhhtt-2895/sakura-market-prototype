import { must, withAuth } from "@/lib/api-handler";

const LIMIT = 300;

// SCR-16: delivery board – confirmed trades not yet completed (oldest first), or the completed ones
// (latest completion first). At most LIMIT rows; `truncated` tells the screen that more exist.
export const GET = withAuth(async ({ supabase }, req) => {
  const showDone = new URL(req.url).searchParams.get("done") === "1";
  const q = supabase.from("v_trade_delivery").select("*");
  const found = must(await (showDone
    ? q.not("completed_at", "is", null).order("completed_at", { ascending: false }).order("trade_id", { ascending: false })
    : q.is("completed_at", null).order("trade_id")
  ).limit(LIMIT + 1));
  const truncated = found.length > LIMIT;
  const progress = found.slice(0, LIMIT);
  const ids = progress.map((p) => p.trade_id);
  const trades = ids.length
    ? must(await supabase.from("trades").select("id,trade_code,trade_type,biz_date,lots(lot_code,item,unit),participants(code,name)").in("id", ids))
    : [];
  const rows = progress
    .map((p) => ({ ...p, ...trades.find((t) => t.id === p.trade_id) }))
    .sort((a, b) => String(a.biz_date).localeCompare(String(b.biz_date)) || String(a.trade_code).localeCompare(String(b.trade_code)));
  return { rows, truncated, limit: LIMIT };
});
