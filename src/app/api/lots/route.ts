import { bizToday, must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }, req) => {
  const sp = new URL(req.url).searchParams;
  const date = sp.get("date") || (await bizToday(supabase));
  let q = supabase.from("lots").select("*").eq("biz_date", date).order("lot_code");
  if (sp.get("tradable")) q = q.in("status", ["INSPECTED", "PUBLISHED", "CONFIRMED"]).gt("available_qty", 0);
  return { date, rows: must(await q) };
});
