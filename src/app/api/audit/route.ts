import { must, withAuth } from "@/lib/api-handler";

// SCR-27 / FR-AUDIT-02: search by code, entity type or action.
export const GET = withAuth(async ({ supabase }, req) => {
  const sp = new URL(req.url).searchParams;
  let q = supabase.from("audit_log").select("*").order("at", { ascending: false }).limit(200);
  const text = sp.get("q")?.trim();
  if (text) q = q.or(`entity_id.ilike.%${text.replace(/[,()%]/g, "")}%,actor_email.ilike.%${text.replace(/[,()%]/g, "")}%`);
  const entity = sp.get("entity");
  if (entity) q = q.eq("entity", entity);
  const action = sp.get("action");
  if (action) q = q.eq("action", action);
  return { rows: must(await q) };
});
