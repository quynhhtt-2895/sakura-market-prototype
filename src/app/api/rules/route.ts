import { must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }) => {
  const rows = must(await supabase.from("rule_versions").select("*").order("effective_from", { ascending: false }));
  const profiles = must(await supabase.from("profiles").select("id,email"));
  const email = (id: string | null) => (id ? profiles.find((p) => p.id === id)?.email ?? "—" : "(dữ liệu mẫu)");
  return { rows: rows.map((r) => ({ ...r, maker_email: email(r.maker), checker_email: r.checker ? email(r.checker) : "—" })) };
});
