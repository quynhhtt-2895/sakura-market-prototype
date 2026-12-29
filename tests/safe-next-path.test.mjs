// node --test tests/
import assert from "node:assert/strict";
import { test } from "node:test";
import { safeNextPath } from "../src/lib/safe-next-path.ts";

test("keeps a path on this site, with its query and hash", () => {
  assert.equal(safeNextPath("/"), "/");
  assert.equal(safeNextPath("/trades"), "/trades");
  assert.equal(safeNextPath("/trades/313?tab=delivery#history"), "/trades/313?tab=delivery#history");
});

test("falls back to the dashboard when nothing usable is given", () => {
  for (const next of [null, undefined, "", "trades", "https://evil.example/", "javascript:alert(1)"]) {
    assert.equal(safeNextPath(next), "/", JSON.stringify(next));
  }
});

test("refuses every spelling that makes a browser leave the site", () => {
  const offSite = ["//evil.example", "//evil.example/trades", "///evil.example", "/\\evil.example", "/\\/evil.example",
    "\\\\evil.example", "/\t/evil.example", "/\n/evil.example"];
  for (const next of offSite) assert.equal(safeNextPath(next), "/", JSON.stringify(next));
});

test("refuses a path that only turns into //host once the browser normalises it", () => {
  const offSite = ["/.//evil.example", "/x/..//evil.example", "/..//evil.example", "/%2e//evil.example",
    "/%2E%2E//evil.example", "/trades/..//evil.example?x=1#y"];
  for (const next of offSite) assert.equal(safeNextPath(next), "/", JSON.stringify(next));
});

test("does not send the user to the API or back to the login page", () => {
  assert.equal(safeNextPath("/api/export/accounting?date=2026-12-24"), "/");
  assert.equal(safeNextPath("/login"), "/");
  assert.equal(safeNextPath("/login?next=/trades"), "/");
});
