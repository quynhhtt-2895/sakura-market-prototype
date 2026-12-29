import { bizToday, must, withAuth } from "@/lib/api-handler";

/** Month before the given business date (YYYY-MM): the period that is normally settled. */
function monthBefore(bizDate: string): string {
  const [y, m] = bizDate.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

// SCR-24: results of the 完納奨励金 run for a period, plus the payments it is based on.
export const GET = withAuth(async ({ supabase }, req) => {
  const period = new URL(req.url).searchParams.get("period") || monthBefore(await bizToday(supabase));
  const [rows, payments] = await Promise.all([
    supabase.from("incentive_results").select("*,participants(code,name),rule_versions(version_no,effective_from)")
      .eq("period", period).order("is_delta").order("participant_id"),
    supabase.from("payments").select("*,participants(code,name)").eq("period", period).order("participant_id"),
  ]);
  return { period, rows: must(rows), payments: must(payments) };
});
