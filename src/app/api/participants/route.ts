import { must, withAuth } from "@/lib/api-handler";

// SCR-03: filter by participant kind, credential status, and whether trading is allowed today.
export const GET = withAuth(async ({ supabase }, req) => {
  const sp = new URL(req.url).searchParams;
  let q = supabase.from("v_participants").select("*").order("code");
  const kind = sp.get("kind");
  if (kind) q = q.eq("kind", kind);
  const status = sp.get("status");
  if (status) q = q.eq("cred_status", status);
  const eligible = sp.get("eligible");
  if (eligible === "1") q = q.is("ineligible_reason", null);
  if (eligible === "0") q = q.not("ineligible_reason", "is", null);
  return { rows: must(await q) };
});
