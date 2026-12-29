// node --test tests/
// The action catalogue (API whitelist + what each screen offers per role) must say the same as the
// database functions, which are the ones that actually enforce it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ACTIONS } from "../src/lib/business-actions.ts";

const dir = new URL("../supabase/migrations/", import.meta.url);
// Migrations run in file-name order and later ones replace functions: the last definition wins.
const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
  .map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");

function lastDefinition(name) {
  const pattern = String.raw`create\s+(?:or\s+replace\s+)?function\s+public\.${name}\s*\(([^)]*)\)[\s\S]*?\$\$([\s\S]*?)\$\$`;
  let found = null;
  for (const m of sql.matchAll(new RegExp(pattern, "gi"))) found = { args: m[1], body: m[2] };
  return found;
}

for (const [name, action] of Object.entries(ACTIONS)) {
  test(`${name}: roles and parameters match the database function`, () => {
    const def = lastDefinition(name);
    assert.ok(def, `no function public.${name} in the migrations`);
    const guard = def.body.match(/require_role\(array\[([^\]]*)\]\)/);
    assert.ok(guard, `public.${name} does not call require_role`);
    const roles = [...guard[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual([...action.roles].sort(), roles.sort());
    const params = def.args.split(",").map((arg) => arg.trim().split(/\s+/)[0]).filter(Boolean);
    assert.deepEqual([...action.params], params);
  });
}

test("signed-in users may execute exactly the catalogue plus the read helpers", () => {
  const grants = [...sql.matchAll(/grant\s+execute\s+on\s+function([\s\S]*?)\bto\s+authenticated\s*;/gi)];
  assert.ok(grants.length > 0, "no grant to authenticated found");
  const granted = [...grants.at(-1)[1].matchAll(/public\.(\w+)\s*\(/g)].map((m) => m[1]).sort();
  const helpers = ["is_active_user", "jst_today", "eligibility_reason", "calc_incentive", "rule_in_force", "log_blocked_attempt"];
  assert.deepEqual(granted, [...Object.keys(ACTIONS), ...helpers].sort());
});
