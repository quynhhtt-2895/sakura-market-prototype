import { must, withAuth } from "@/lib/api-handler";

export const GET = withAuth(async ({ supabase }) => {
  return { rows: must(await supabase.from("profiles").select("*").order("email")) };
});
