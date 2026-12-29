// Creates (or resets) one demo account per role. Run once after `supabase db push`:
//   node --env-file=.env.local scripts/seed-demo-users.mjs
// Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DEMO_PASSWORD (service key stays local, never in Vercel).
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.DEMO_PASSWORD;
if (!url || !serviceKey || !password) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or DEMO_PASSWORD in the environment.");
  process.exit(1);
}

const USERS = [
  ["intake@sakura-demo.example.com", "Tiếp nhận – Sato", "ROLE-INTAKE"],
  ["judge@sakura-demo.example.com", "Thẩm định – Suzuki", "ROLE-JUDGE"],
  ["trade@sakura-demo.example.com", "Giao dịch – Takahashi", "ROLE-TRADE"],
  ["delivery@sakura-demo.example.com", "Giao hàng – Tanaka", "ROLE-DELIVERY"],
  ["settlement@sakura-demo.example.com", "Đối soát – Ito", "ROLE-SETTLEMENT"],
  ["ruleadmin@sakura-demo.example.com", "Quản trị biểu phí – Watanabe", "ROLE-RULE-ADMIN"],
  ["admin@sakura-demo.example.com", "Quản trị hệ thống – Yamamoto", "ROLE-SYS-ADMIN"],
];

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const existing = new Map();
for (let page = 1; ; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  data.users.forEach((u) => existing.set(u.email, u.id));
  if (data.users.length < 200) break;
}

for (const [email, fullName, role] of USERS) {
  let id = existing.get(email);
  if (id) {
    const { error } = await admin.auth.admin.updateUserById(id, { password, email_confirm: true });
    if (error) throw error;
  } else {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    id = data.user.id;
  }
  // The signup trigger creates the profile as an inactive ROLE-TRADE; the service key sets the real role.
  const { error } = await admin.from("profiles").upsert({ id, email, full_name: fullName, role, active: true });
  if (error) throw error;
  console.log(`ok  ${role.padEnd(16)} ${email}`);
}
console.log("\nAll demo accounts use the password in DEMO_PASSWORD.");
