// Restores the demo data set by calling the database function demo_reset_data():
// every business table and the audit log are emptied and the mock data is loaded again.
// Demo accounts (profiles) are kept.
//   node --env-file=.env.local scripts/reset-demo-data.mjs --yes [--date=YYYY-MM-DD]
// --date sets the business date the data is built around (default 2026-12-25).
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (service key stays local, never in Vercel).
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in the environment.");
  process.exit(1);
}

const args = process.argv.slice(2);
const date = args.find((a) => a.startsWith("--date="))?.slice("--date=".length);
if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error("--date must look like 2026-12-25.");
  process.exit(1);
}
if (!args.includes("--yes")) {
  console.error(
    "This deletes every lot, trade, adjustment, delivery, rule version, payment, incentive result and the\n" +
    "whole audit log of the Supabase project in .env.local, then loads the mock data again.\n" +
    "Run it again with --yes to go ahead.",
  );
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const { data, error } = await admin.rpc("demo_reset_data", date ? { p_today: date } : {});
if (error) {
  console.error(`Reset failed: ${error.message}`);
  process.exit(1);
}
console.log("Demo data restored:");
for (const [name, value] of Object.entries(data)) console.log(`  ${name.padEnd(14)} ${value}`);
