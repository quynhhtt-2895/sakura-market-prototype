// End-to-end smoke test of the business rules through the real API and the real Supabase DB.
//   node --env-file=.env.local scripts/smoke-test-business-rules.mjs [baseUrl] [--full]      (default http://localhost:3000)
//
// It WRITES test records (trades at ¥1,234, deliveries, adjustments, incentive runs, audit rows and
// one adjustment that stays pending), so run it on demo data only and restore the seed afterwards:
//   node --env-file=.env.local scripts/reset-demo-data.mjs --yes
//
// With the Supabase variables in the environment (node --env-file=.env.local …) it also probes the
// database directly: the anonymous key and, with the service key, a freshly created inactive account.
// --full additionally walks the day lifecycle (lock today → open the next business day) and then
// resets the demo data itself; it needs SUPABASE_SERVICE_ROLE_KEY.
const argv = process.argv.slice(2);
const FULL = argv.includes("--full");
const BASE = argv.find((a) => !a.startsWith("--")) ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD) {
  console.error("Missing DEMO_PASSWORD in the environment (see .env.local.example).");
  process.exit(2);
}
const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = (who) => `${who}@sakura-demo.example.com`;

if (FULL && !(SB_URL && SERVICE)) {
  console.error("--full needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (run with node --env-file=.env.local).");
  process.exit(2);
}

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log(`PASS  ${name}`); }
  else { failures.push(name); console.log(`FAIL  ${name}  ${detail}`); }
}
const skip = (name, why) => console.log(`SKIP  ${name}  (${why})`);

async function login(who) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email(who), password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`login ${who}: ${res.status} ${await res.text()}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const call = async (path, init = {}) => {
    const r = await fetch(`${BASE}${path}`, { ...init, redirect: "manual", headers: { ...init.headers, cookie, "Content-Type": "application/json" } });
    const type = r.headers.get("content-type") ?? "";
    return { status: r.status, type, body: type.includes("json") ? await r.json() : await r.text() };
  };
  return {
    get: (path) => call(path),
    act: (action, args) => call(`/api/actions/${action}`, { method: "POST", body: JSON.stringify(args) }),
  };
}

const errOf = (r) => (r.status >= 400 ? String(r.body?.error ?? r.body) : "");
// Every refusal comes back as 400, so a check on the status alone also passes when the function is
// broken or missing: checks on a refusal compare the message too.
const refused = (r, pattern) => r.status === 400 && pattern.test(errOf(r));
const wrongRole = (r) => refused(r, /không được phép thao tác này/);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const jstHour = (ts) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", hour12: false }).format(new Date(ts));
const json = (key, token = key) => ({ apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

const [trade, settle, delivery, ruleadmin, intake] = await Promise.all(["trade", "settlement", "delivery", "ruleadmin", "intake"].map(login));
const today = (await trade.get("/api/me")).body.today;
const parts = (await trade.get("/api/participants")).body.rows;
const byCode = (c) => parts.find((p) => p.code === c);
const ok = byCode("B01"), expired = byCode("N02"), suspended = byCode("B02"), wholesaler = byCode("W01");

/** Confirmed trades of the first market day found at or before `iso` (Sundays have no market). */
async function confirmedTradesNear(iso, tries = 5) {
  for (let n = 0; n < tries; n++) {
    const rows = (await trade.get(`/api/trades?date=${addDays(iso, -n)}&status=CONFIRMED`)).body.rows;
    if (rows?.length) return rows;
  }
  return [];
}

/** Trade detail plus its values after every approved adjustment. */
async function current(tradeId) {
  const detail = (await trade.get(`/api/trades/${tradeId}`)).body;
  const sum = (k) => detail.deltas.reduce((s, d) => s + Number(d[k]), 0);
  return {
    detail,
    qty: Number(detail.trade.qty) + sum("delta_qty"),
    amount: Number(detail.trade.amount) + sum("delta_amount"),
    price: Number(detail.progress?.final_unit_price ?? detail.trade.unit_price),
  };
}

async function requestAdjustment(who, tradeId, { qty = null, price = null, reason }) {
  const req = await who.act("request_adjustment", { p_trade: tradeId, p_reason: reason, p_evidence: "smoke test", p_new_qty: qty, p_new_price: price });
  return { req, id: req.body?.result };
}

// --- Access control: no session, anonymous key, inactive account ---
async function groupAccess() {
  const api = await fetch(`${BASE}/api/dashboard`, { redirect: "manual" });
  check("Chưa đăng nhập: API trả 401", api.status === 401, `status ${api.status}`);
  const page = await fetch(`${BASE}/trades`, { redirect: "manual" });
  check("Chưa đăng nhập: trang chuyển về /login", page.status >= 300 && page.status < 400 && (page.headers.get("location") ?? "").includes("/login"), `status ${page.status}`);
  const bad = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email("trade"), password: "wrong-password" }) });
  check("Sai mật khẩu bị từ chối", bad.status >= 400, `status ${bad.status}`);
  const deep = await fetch(`${BASE}/settlement?date=2026-12-20`, { redirect: "manual" });
  check("Chưa đăng nhập: địa chỉ đang mở (kèm ?date=) được giữ lại cho sau khi đăng nhập",
    decodeURIComponent(deep.headers.get("location") ?? "").endsWith("/login?next=/settlement?date=2026-12-20"), deep.headers.get("location") ?? "");
  const nullBody = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "null" });
  check("Đăng nhập với nội dung không hợp lệ trả 400, không lỗi máy chủ", nullBody.status === 400, `status ${nullBody.status}`);

  if (!(SB_URL && ANON)) return skip("Truy cập thẳng Supabase bằng khóa anon", "thiếu biến môi trường Supabase");
  const read = await fetch(`${SB_URL}/rest/v1/trades?select=id&limit=1`, { headers: json(ANON) });
  const readBody = await read.json().catch(() => null);
  check("Khóa anon: không đọc được bảng trades", read.status >= 400 || (Array.isArray(readBody) && readBody.length === 0), `status ${read.status}`);
  // Both the old and the new parameter names: neither may be callable without a session.
  for (const args of [{ p_entity: "probe", p_entity_id: "1", p_detail: "BR-CLOSE-01: probe" }, { p_action: "probe", p_target: "1", p_detail: "BR-CLOSE-01: probe" }]) {
    const w = await fetch(`${SB_URL}/rest/v1/rpc/log_blocked_attempt`, { method: "POST", headers: json(ANON), body: JSON.stringify(args) });
    check(`Khóa anon: không ghi được nhật ký giả (${Object.keys(args)[0]})`, w.status >= 400, `status ${w.status}`);
  }
  const settings = await (await fetch(`${SB_URL}/auth/v1/settings`, { headers: { apikey: ANON } })).json().catch(() => ({}));
  check("Supabase Auth: đã tắt tự đăng ký tài khoản", settings.disable_signup === true, `disable_signup=${settings.disable_signup}`);

  if (!SERVICE) return skip("Tài khoản chưa kích hoạt", "thiếu SUPABASE_SERVICE_ROLE_KEY");
  const mail = `smoke-inactive-${Date.now()}@sakura-demo.example.com`, pw = `Tmp-${crypto.randomUUID()}`;
  const created = await (await fetch(`${SB_URL}/auth/v1/admin/users`, { method: "POST", headers: json(SERVICE), body: JSON.stringify({ email: mail, password: pw, email_confirm: true }) })).json();
  try {
    const tok = await (await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email: mail, password: pw }) })).json();
    const h = json(ANON, tok.access_token);
    for (const table of ["trades", "audit_log", "profiles"]) {
      const rows = await (await fetch(`${SB_URL}/rest/v1/${table}?select=id&limit=1`, { headers: h })).json().catch(() => null);
      check(`Tài khoản chưa kích hoạt: không đọc được ${table}`, Array.isArray(rows) && rows.length === 0, JSON.stringify(rows).slice(0, 120));
    }
    const w = await fetch(`${SB_URL}/rest/v1/rpc/create_lot`, { method: "POST", headers: h, body: JSON.stringify({ p_shipper: "x", p_item: "x", p_unit: "x", p_qty: 1 }) });
    check("Tài khoản chưa kích hoạt: không ghi được dữ liệu", w.status >= 400, `status ${w.status}`);
    const log = await fetch(`${SB_URL}/rest/v1/rpc/log_blocked_attempt`, { method: "POST", headers: h, body: JSON.stringify({ p_action: "probe", p_target: "1", p_detail: "BR-CLOSE-01: probe" }) });
    check("Tài khoản chưa kích hoạt: không ghi được nhật ký", log.status >= 400, `status ${log.status}`);
    const app = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: mail, password: pw }) });
    check("Tài khoản chưa kích hoạt: ứng dụng từ chối đăng nhập", app.status === 403, `status ${app.status}`);
  } finally {
    await fetch(`${SB_URL}/auth/v1/admin/users/${created.id}`, { method: "DELETE", headers: json(SERVICE) });
  }
}

// --- Today's lot: BR-PERM-01, BR-LOT-02, deliveries with returns (BR-DEL-03) ---
async function groupToday() {
  check("Seed: N02 không đủ tư cách (許可 hết hạn)", !!expired?.ineligible_reason, JSON.stringify(expired));
  check("Seed: B02 không đủ tư cách (承認 tạm dừng)", !!suspended?.ineligible_reason, JSON.stringify(suspended));
  check("Seed: B01 đủ tư cách", ok && !ok.ineligible_reason, JSON.stringify(ok));
  const onlySuspended = (await trade.get("/api/participants?status=SUSPENDED")).body.rows;
  check("Lọc người tham gia theo trạng thái tư cách", onlySuspended.length > 0 && onlySuspended.every((p) => p.cred_status === "SUSPENDED"), `${onlySuspended.length} dòng`);

  const lots = (await trade.get("/api/lots?tradable=1")).body.rows;
  const lot = lots.find((l) => Number(l.available_qty) >= 3);
  check("Có lô hôm nay còn hàng để bán", !!lot, `${lots.length} lô`);
  if (!lot) return;
  const sell = (who, buyer, qty, price = 1000) => who.act("create_trade", { p_type: "AITAI", p_lot: lot.id, p_buyer: buyer.id, p_qty: qty, p_price: price, p_confirm: true });

  for (const [label, p] of [["N02 hết hạn", expired], ["B02 tạm dừng", suspended]]) {
    const r = await sell(trade, p, 1);
    check(`BR-PERM-01: từ chối người mua ${label}`, r.status === 400 && /hết hạn|tạm dừng/.test(errOf(r)), errOf(r) || `status ${r.status}`);
  }
  const seller = await sell(trade, wholesaler, 1);
  check("Đơn vị bán buôn (卸売業者) không thể là người mua", refused(seller, /bên bán/), errOf(seller) || `status ${seller.status}`);
  const notMine = await sell(settle, ok, 1);
  check("Phân quyền: vai trò Đối soát không nhập được giao dịch", wrongRole(notMine), errOf(notMine) || `status ${notMine.status}`);
  const emptyBody = await trade.act("create_trade", null);
  check("Thao tác với nội dung rỗng bị từ chối bằng thông báo nghiệp vụ", refused(emptyBody, /Loại giao dịch không hợp lệ/), errOf(emptyBody) || `status ${emptyBody.status}`);
  const expiredCred = (await settle.get(`/api/participants/${expired.id}`)).body.credentials[0];
  const renew = await settle.act("set_credential_status", { p_cred: expiredCred.id, p_status: "ACTIVE", p_valid_to: addDays(today, 365), p_reason: "smoke test: gia hạn tắt" });
  check("FIG-010: tư cách đã hết hạn không gia hạn thẳng được (phải qua xem xét lại)", refused(renew, /EXPIRED → REVIEW → ACTIVE/), errOf(renew) || `status ${renew.status}`);

  const before = (await trade.get(`/api/lots/${lot.id}`)).body.lot;
  const over = await sell(trade, ok, Number(before.available_qty) + 1);
  check("BR-LOT-02: không bán vượt số lượng khả dụng", over.status === 400 && /数量不足/.test(errOf(over)), errOf(over) || `status ${over.status}`);
  const good = await sell(trade, ok, 1, 1234);
  check("相対 hợp lệ được xác nhận", good.status === 200, errOf(good));
  const after = (await trade.get(`/api/lots/${lot.id}`)).body.lot;
  check("Số lượng khả dụng của lô giảm đúng 1", Number(after.available_qty) === Number(before.available_qty) - 1, `${before.available_qty} → ${after.available_qty}`);

  const id = good.body?.result;
  if (!id) return check("Tìm thấy giao dịch vừa tạo", false);
  const deliver = (qty, exception = "", reason = "") => delivery.act("record_delivery", { p_trade: id, p_qty: qty, p_exception: exception, p_reason: reason });
  const complete = () => delivery.act("complete_delivery", { p_trade: id });

  const early = await complete();
  check("BR-DEL-03: chưa giao đủ thì không hoàn tất được", early.status === 400, errOf(early) || `status ${early.status}`);
  const overDel = await deliver(2);
  check("Giao vượt số lượng mà không khai ngoại lệ bị từ chối", overDel.status === 400, errOf(overDel) || `status ${overDel.status}`);
  const zero = await deliver(0);
  check("Lần giao số lượng 0 (không phải giao thiếu) bị từ chối", zero.status === 400, errOf(zero) || `status ${zero.status}`);
  const dust = await deliver(0.004);
  check("Lần giao 0,004 (làm tròn thành 0) bị từ chối", refused(dust, /phải lớn hơn 0/), errOf(dust) || `status ${dust.status}`);
  const half = await deliver(0.5);
  const tooMuchBack = await deliver(0.6, "RETURN", "smoke test");
  check("Trả lại nhiều hơn số đã giao bị từ chối", half.status === 200 && tooMuchBack.status === 400, errOf(tooMuchBack) || `status ${tooMuchBack.status}`);
  const noReason = await deliver(0.1, "RETURN");
  check("Ngoại lệ giao hàng bắt buộc có lý do", noReason.status === 400, errOf(noReason) || `status ${noReason.status}`);
  const rest = await deliver(0.5);
  const back = await deliver(0.25, "RETURN", "smoke test: 1/4 thùng bị dập");
  const progress = (await trade.get(`/api/trades/${id}`)).body.progress;
  check("Hàng trả lại được trừ khỏi số đã giao", rest.status === 200 && back.status === 200 && Number(progress.delivered_qty) === 0.75, `đã giao ${progress.delivered_qty}`);
  const notFull = await complete();
  check("BR-DEL-03: sau khi trả lại, chưa đủ số lượng thì không hoàn tất được", notFull.status === 400, errOf(notFull) || `status ${notFull.status}`);
  const again = await deliver(0.25);
  const done = await complete();
  check("Giao bù rồi hoàn tất", again.status === 200 && done.status === 200, [errOf(again), errOf(done)].join(" | "));
  const moreAfterDone = await deliver(0.1);
  check("Đã hoàn tất thì không ghi thêm lần giao thường", refused(moreAfterDone, /đã hoàn tất giao hàng/), errOf(moreAfterDone) || `status ${moreAfterDone.status}`);
  const lateReturn = await deliver(0.25, "RETURN", "smoke test: khách trả lại sau khi nhận đủ");
  const reopened = (await trade.get(`/api/trades/${id}`)).body.progress;
  check("Trả lại sau khi đã hoàn tất → ghi được và mở lại giao hàng (BR-DEL-03)",
    lateReturn.status === 200 && reopened.completed_at === null && Number(reopened.delivered_qty) === 0.75, `${errOf(lateReturn)} ${JSON.stringify(reopened)}`);

  const pending = (await trade.get(`/api/trades?date=${today}&status=PENDING`)).body.rows[0];
  if (pending) {
    const c = await delivery.act("complete_delivery", { p_trade: pending.id });
    check("Không hoàn tất giao hàng cho giao dịch chưa xác nhận", c.status === 400, errOf(c) || `status ${c.status}`);
  }
}

// --- A locked past day: BR-CLOSE-01, adjustments (maker-checker, deltas), unlock with a reason ---
async function groupLockedDay() {
  const past = (await confirmedTradesNear(addDays(today, -10)))[0];
  check("Có giao dịch của ngày đã khóa", !!past);
  if (!past) return;
  check("Dữ liệu mẫu: giao dịch được xác nhận lúc 04 giờ (JST)", jstHour((await current(past.id)).detail.trade.confirmed_at) === "04");

  // Count before the attempt: rows left by an earlier run must not satisfy the check.
  const blockedRows = async () => (await current(past.id)).detail.audit.filter((a) => a.action === "BLOCKED_DIRECT_EDIT").length;
  const blockedBefore = await blockedRows();
  const cancel = await trade.act("cancel_trade", { p_trade: past.id, p_reason: "smoke test" });
  check("BR-CLOSE-01: không hủy được giao dịch của ngày đã khóa", cancel.status === 400 && /BR-CLOSE-01/.test(errOf(cancel)), errOf(cancel) || `status ${cancel.status}`);
  const audit = (await settle.get("/api/audit?action=BLOCKED_DIRECT_EDIT")).body.rows;
  check("Lần sửa bị chặn được ghi vào nhật ký", audit.some((a) => a.entity_id === past.trade_code), `${audit.length} dòng`);
  const base = await current(past.id);
  const blockedAfter = await blockedRows();
  check("Lần sửa bị chặn thêm đúng 1 dòng vào lịch sử của chính giao dịch", blockedAfter === blockedBefore + 1, `${blockedBefore} → ${blockedAfter}`);

  // Price first, then quantity only: the second delta must keep the adjusted price.
  const a1 = await requestAdjustment(trade, past.id, { price: base.price + 10, reason: "smoke test: cân lại" });
  check("Lập phiếu điều chỉnh cho giao dịch ngày đã khóa", a1.req.status === 200, errOf(a1.req));
  const byTrader = await trade.act("decide_adjustment", { p_adj: a1.id, p_decision: "APPROVED", p_note: "" });
  check("Người lập phiếu (vai trò Giao dịch) không tự duyệt được", wrongRole(byTrader), errOf(byTrader) || `status ${byTrader.status}`);
  const approve1 = await settle.act("decide_adjustment", { p_adj: a1.id, p_decision: "APPROVED", p_note: "ok" });
  check("Đối soát duyệt phiếu", approve1.status === 200, errOf(approve1));
  const one = await current(past.id);
  check("Duyệt sinh bản ghi chênh lệch, giao dịch gốc giữ nguyên",
    one.detail.deltas.length === base.detail.deltas.length + 1 && Number(one.detail.trade.unit_price) === Number(past.unit_price),
    `deltas ${one.detail.deltas.length}, giá gốc ${one.detail.trade.unit_price}`);
  check("Điều chỉnh giá: giá trị mới = số lượng × giá mới", one.amount === Math.round(base.qty * (base.price + 10)), `${one.amount} ≠ ${Math.round(base.qty * (base.price + 10))}`);

  const a2 = await requestAdjustment(trade, past.id, { qty: base.qty + 1, reason: "smoke test: đếm lại số thùng" });
  const approve2 = await settle.act("decide_adjustment", { p_adj: a2.id, p_decision: "APPROVED", p_note: "ok" });
  const two = await current(past.id);
  check("Điều chỉnh lần 2 chỉ đổi số lượng: vẫn dùng giá đã điều chỉnh", approve2.status === 200 && two.amount === Math.round((base.qty + 1) * (base.price + 10)),
    `${errOf(approve2)} ${two.amount} ≠ ${Math.round((base.qty + 1) * (base.price + 10))}`);
  check("Đổi số lượng sau khi đã giao xong → mở lại giao hàng (BR-DEL-03)",
    two.detail.progress.completed_at === null && Number(two.detail.progress.final_qty) === base.qty + 1, JSON.stringify(two.detail.progress));
  const extra = await delivery.act("record_delivery", { p_trade: past.id, p_qty: 1 });
  const redo = await delivery.act("complete_delivery", { p_trade: past.id });
  check("Giao bù phần chênh rồi hoàn tất lại", extra.status === 200 && redo.status === 200, [errOf(extra), errOf(redo)].join(" | "));

  // BR-LOT-02 also binds adjustments: a trade cannot grow beyond what its lot received.
  const lotOfPast = (await trade.get(`/api/lots/${base.detail.trade.lots.id}`)).body.lot;
  const tooBig = await requestAdjustment(trade, past.id, { qty: Number(lotOfPast.initial_qty) + 1, reason: "smoke test: tăng vượt số lượng của lô" });
  const approveTooBig = await settle.act("decide_adjustment", { p_adj: tooBig.id, p_decision: "APPROVED", p_note: "ok" });
  check("BR-LOT-02: phiếu điều chỉnh không tăng số lượng vượt quá lô", refused(approveTooBig, /BR-LOT-02/), errOf(approveTooBig) || `status ${approveTooBig.status}`);
  await settle.act("decide_adjustment", { p_adj: tooBig.id, p_decision: "REJECTED", p_note: "smoke test: vượt số lượng của lô" });

  // Reject needs a note; "more info" goes back to the requester and returns to the queue.
  const a3 = await requestAdjustment(trade, past.id, { price: base.price + 20, reason: "smoke test: luồng bổ sung" });
  const noNote = await settle.act("decide_adjustment", { p_adj: a3.id, p_decision: "REJECTED", p_note: "" });
  check("Từ chối phiếu bắt buộc có ghi chú", refused(noNote, /Bắt buộc nhập ghi chú/), errOf(noNote) || `status ${noNote.status}`);
  const more = await settle.act("decide_adjustment", { p_adj: a3.id, p_decision: "MORE_INFO", p_note: "Cần ảnh phiếu cân" });
  check("Yêu cầu bổ sung thông tin", more.status === 200, errOf(more));
  const approveEarly = await settle.act("decide_adjustment", { p_adj: a3.id, p_decision: "APPROVED", p_note: "" });
  check("Phiếu đang chờ bổ sung thì chưa duyệt được", refused(approveEarly, /chờ người lập bổ sung/), errOf(approveEarly) || `status ${approveEarly.status}`);
  const notRequester = await delivery.act("supplement_adjustment", { p_adj: a3.id, p_info: "không phải người lập" });
  check("Chỉ người lập phiếu mới bổ sung được", refused(notRequester, /Chỉ người lập phiếu/), errOf(notRequester) || `status ${notRequester.status}`);
  const supplement = await trade.act("supplement_adjustment", { p_adj: a3.id, p_info: "Ảnh phiếu cân #77" });
  const queued = (await settle.get("/api/adjustments?status=REQUESTED")).body.rows.find((a) => a.id === a3.id);
  check("Người lập bổ sung → phiếu quay lại chờ duyệt kèm nội dung bổ sung",
    supplement.status === 200 && !!queued && String(queued.evidence).includes("Ảnh phiếu cân #77"), errOf(supplement) || JSON.stringify(queued?.evidence));
  const reject = await settle.act("decide_adjustment", { p_adj: a3.id, p_decision: "REJECTED", p_note: "smoke test: từ chối có lý do" });
  check("Từ chối có ghi chú", reject.status === 200, errOf(reject));

  // Nobody else holds the settlement role, so this request stays pending (reset the demo data afterwards).
  const own = await requestAdjustment(settle, past.id, { price: base.price + 30, reason: "smoke test: tự duyệt" });
  if (own.id) {
    const selfOk = await settle.act("decide_adjustment", { p_adj: own.id, p_decision: "APPROVED", p_note: "" });
    check("Maker-checker: không tự duyệt phiếu của chính mình", selfOk.status === 400 && /khác người yêu cầu/.test(errOf(selfOk)), errOf(selfOk) || `status ${selfOk.status}`);
  } else check("Vai trò Đối soát lập được phiếu điều chỉnh", false, errOf(own.req));

  const csv = await settle.get(`/api/export/accounting?date=${past.biz_date}`);
  check("CSV kế toán xuất được cho ngày đã khóa", csv.status === 200 && csv.type.includes("csv"), `status ${csv.status} ${csv.type}`);
  const csvOther = await trade.get(`/api/export/accounting?date=${past.biz_date}`);
  check("CSV kế toán chỉ vai trò Đối soát tải được", csvOther.status === 403, `status ${csvOther.status}`);
  const csvSpelling = await settle.get(`/api/export/accounting?date=${past.biz_date.replaceAll("-", "")}`);
  check("CSV kế toán chỉ nhận ngày dạng YYYY-MM-DD", refused(csvSpelling, /YYYY-MM-DD/), errOf(csvSpelling) || `status ${csvSpelling.status}`);
  const doneList = (await delivery.get("/api/deliveries?done=1")).body;
  check("Danh sách giao hàng đã hoàn tất: báo rõ khi bị cắt ở giới hạn hiển thị",
    doneList.rows.length <= doneList.limit && doneList.truncated === (doneList.rows.length === doneList.limit), `${doneList.rows?.length} dòng, truncated=${doneList.truncated}`);

  // 締め解除: sensitive, needs a reason and leaves an audit row; lock the day again afterwards.
  const dayStatus = async () => (await settle.get(`/api/settlement?date=${past.biz_date}`)).body.day.status;
  const noReason = await settle.act("unlock_day", { p_date: past.biz_date, p_reason: "" });
  check("Mở khóa ngày bắt buộc có lý do", refused(noReason, /Bắt buộc nhập lý do mở khóa/), errOf(noReason) || `status ${noReason.status}`);
  const byTrade = await trade.act("unlock_day", { p_date: past.biz_date, p_reason: "smoke test" });
  check("Vai trò Giao dịch không mở khóa ngày được", wrongRole(byTrade), errOf(byTrade) || `status ${byTrade.status}`);
  const unlock = await settle.act("unlock_day", { p_date: past.biz_date, p_reason: "smoke test: mở khóa để kiểm tra" });
  check("Đối soát mở khóa ngày có lý do", unlock.status === 200 && (await dayStatus()) === "OPEN", errOf(unlock));
  const unlockLog = (await settle.get("/api/audit?action=UNLOCK_DAY")).body.rows;
  check("Mở khóa ngày được ghi vào nhật ký kèm lý do", unlockLog.some((r) => r.entity_id === past.biz_date && r.reason), `${unlockLog.length} dòng`);
  const relock = await settle.act("lock_day", { p_date: past.biz_date });
  check("Khóa lại ngày vừa mở", relock.status === 200 && (await dayStatus()) === "LOCKED", errOf(relock));
}

// --- The current business day stays open while a trade is pending ---
async function groupCalendar() {
  const csvToday = await settle.get(`/api/export/accounting?date=${today}`);
  check("CSV kế toán bị từ chối cho ngày chưa khóa", csvToday.status === 400, `status ${csvToday.status}`);
  const stl = (await settle.get("/api/settlement")).body;
  check("Màn hình đối soát biết ngày nghiệp vụ hiện tại", stl.today === today, `today=${stl.today}`);
  const future = await settle.act("lock_day", { p_date: addDays(today, 7) });
  check("Không khóa trước một ngày trong tương lai", refused(future, /tương lai/), errOf(future) || `status ${future.status}`);
  // Only try to lock / move on while a pending trade exists: if a rule were broken, the demo day would change.
  const pendingToday = (await trade.get(`/api/trades?date=${today}&status=PENDING`)).body.rows;
  check(`Ngày nghiệp vụ ${today} có giao dịch chờ xác nhận`, pendingToday.length > 0);
  if (!pendingToday.length) return;
  const lockToday = await settle.act("lock_day", { p_date: today });
  check("Không khóa ngày khi còn giao dịch chờ xác nhận", refused(lockToday, /giao dịch chờ xác nhận/), errOf(lockToday) || `status ${lockToday.status}`);
  const next = await settle.act("open_next_day", {});
  check("Chưa khóa ngày hiện tại thì không mở được ngày kế tiếp", refused(next, /Phải khóa ngày/), errOf(next) || `status ${next.status}`);
}

// --- Rate versions (GOV-RULE-01) and master data ---
async function groupRules() {
  const year = Number(today.slice(0, 4));
  const newDraft = (effective, by = ruleadmin) => by.act("create_rule_draft", { p_version: `SMOKE-${Date.now()}`, p_rate: 0.005, p_effective: effective, p_note: "smoke" });
  const pastRule = await newDraft("2020-01-01");
  check("GOV-RULE-01: ngày hiệu lực trong quá khứ bị từ chối", refused(pastRule, /phải ở tương lai/), errOf(pastRule) || `status ${pastRule.status}`);
  const midMonth = await newDraft(`${year + 1}-05-15`);
  check("Biểu phí chỉ đổi từ ngày đầu tháng (không tách phiên bản giữa kỳ)", refused(midMonth, /ngày đầu tháng/), errOf(midMonth) || `status ${midMonth.status}`);
  const made = await newDraft(`${year + 1}-07-01`);
  check("Quản lý biểu phí soạn được bản nháp hợp lệ", made.status === 200 && !!made.body?.result, errOf(made) || `status ${made.status}`);
  const draftId = made.body?.result;
  if (!draftId) return;
  const byMaker = await ruleadmin.act("approve_rule", { p_rule: draftId });
  check("GOV-RULE-01: người soạn biểu phí không duyệt được bản của mình", wrongRole(byMaker), errOf(byMaker) || `status ${byMaker.status}`);
  const approved = await settle.act("approve_rule", { p_rule: draftId });
  check("Đối soát (checker) duyệt biểu phí có hiệu lực trong tương lai", approved.status === 200, errOf(approved));
  const inForce = (await ruleadmin.get("/api/rules")).body.rows.find((r) => r.status === "APPROVED" && r.effective_from <= today);
  const retro = await ruleadmin.act("rollback_rule", { p_rule: inForce?.id, p_reason: "smoke test: rollback hồi tố" });
  check("GOV-RULE-01: không rollback phiên bản đang có hiệu lực (hồi tố)", refused(retro, /không rollback hồi tố/), errOf(retro) || `status ${retro.status}`);
  const noWhy = await ruleadmin.act("rollback_rule", { p_rule: draftId, p_reason: "" });
  check("Rollback bắt buộc có lý do", refused(noWhy, /Bắt buộc nhập lý do rollback/), errOf(noWhy) || `status ${noWhy.status}`);
  const back = await ruleadmin.act("rollback_rule", { p_rule: draftId, p_reason: "smoke test: rút lại trước ngày hiệu lực" });
  check("Rollback phiên bản chưa đến ngày hiệu lực", back.status === 200, errOf(back));
  const dup = await settle.act("create_participant", { p_code: "N01", p_name: "smoke test", p_kind: "NAKAOROSHI", p_phone: "", p_cred_no: "KY-SMOKE", p_valid_from: today, p_valid_to: addDays(today, 30) });
  check("Trùng mã người tham gia bị từ chối kèm thông báo rõ", dup.status === 400 && /đã tồn tại/.test(errOf(dup)), errOf(dup) || `status ${dup.status}`);
}

// --- 完納奨励金: formula vectors, version boundary, delta in the next period (INC-EDGE-02) ---
async function groupIncentive() {
  const tv = (await settle.get("/api/incentives/test-vectors")).body;
  for (const v of tv.rows) check(`奨励金 ${v.id}: kỳ vọng ${v.expected}, DB ra ${v.actual}`, v.pass);
  check("INC-EDGE-01: có kiểm tra phiên bản tại đúng ngày biên", Array.isArray(tv.versionChecks) && tv.versionChecks.length > 0 && tv.versionChecks.every((v) => v.pass), JSON.stringify(tv.versionChecks));

  const period = (await settle.get("/api/incentives")).body.period;   // month before the business date
  const thisPeriod = today.slice(0, 7);
  const run = await settle.act("run_incentive", { p_period: period });
  check("Chạy tính 完納奨励金 kỳ trước", run.status === 200, errOf(run));
  const inc = (await settle.get(`/api/incentives?period=${period}`)).body;
  const late = inc.rows.find((r) => r.participants.code === "N01" && !r.is_delta);
  check("N01 trả trễ kỳ trước → tiền thưởng 0", late && Number(late.amount) === 0 && late.on_time === false, JSON.stringify(late));
  check("Có người mua trả đúng hạn được thưởng > 0", inc.rows.some((r) => Number(r.amount) > 0));

  const onTime = inc.rows.filter((r) => !r.is_delta && r.on_time).map((r) => r.participants.code);
  const old = (await confirmedTradesNear(`${period}-20`)).find((t) => onTime.includes(t.participants.code));
  check("Có giao dịch kỳ trước của người mua trả đúng hạn", !!old);
  if (old) {
    const base = await current(old.id);
    const adj = await requestAdjustment(trade, old.id, { price: base.price + 10, reason: "smoke test: INC-EDGE-02" });
    const approve = await settle.act("decide_adjustment", { p_adj: adj.id, p_decision: "APPROVED", p_note: "ok" });
    const runNow = await settle.act("run_incentive", { p_period: thisPeriod });
    const delta = (await settle.get(`/api/incentives?period=${thisPeriod}`)).body.rows.find((r) => r.is_delta && r.participants.code === old.participants.code);
    check("INC-EDGE-02: điều chỉnh giao dịch kỳ trước → dòng chênh lệch ở kỳ này, theo biểu phí của kỳ gốc",
      approve.status === 200 && runNow.status === 200 && !!delta && Number(delta.eligible_amount) > 0 && Number(delta.amount) >= 0 && String(delta.note).includes(period),
      [errOf(approve), errOf(runNow), JSON.stringify(delta)].join(" "));
    await settle.act("run_incentive", { p_period: period });
    const rerun = (await settle.get(`/api/incentives?period=${period}`)).body.rows.find((r) => !r.is_delta && r.participants.code === old.participants.code);
    const first = inc.rows.find((r) => !r.is_delta && r.participants.code === old.participants.code);
    check("Kết quả kỳ trước không đổi khi điều chỉnh được ghi ở kỳ sau", rerun && Number(rerun.eligible_amount) === Number(first.eligible_amount) && Number(rerun.amount) === Number(first.amount),
      `${first?.eligible_amount} → ${rerun?.eligible_amount}`);
  }
  const badPeriod = await settle.act("run_incentive", { p_period: `${today.slice(0, 4)}-13` });
  check("Kỳ tính không hợp lệ bị từ chối", refused(badPeriod, /Kỳ không hợp lệ/), errOf(badPeriod) || `status ${badPeriod.status}`);
  const futurePeriod = await settle.act("run_incentive", { p_period: `${Number(today.slice(0, 4)) + 1}-01` });
  check("Không chạy tính cho kỳ chưa bắt đầu", refused(futurePeriod, /chưa bắt đầu/), errOf(futurePeriod) || `status ${futurePeriod.status}`);
}

async function groupAdmin() {
  const me = (await trade.get("/api/me")).body;
  const promote = await trade.act("set_user_role", { p_user: me.user.id, p_role: "ROLE-SYS-ADMIN", p_active: true });
  check("Vai trò Giao dịch không tự nâng quyền được", wrongRole(promote), errOf(promote) || `status ${promote.status}`);
}

// --- --full: lock today, unlock, open the next business day, then restore the demo data ---
async function dayLifecycle() {
  const reset = () => fetch(`${SB_URL}/rest/v1/rpc/demo_reset_data`, { method: "POST", headers: json(SERVICE), body: "{}" });
  try {
    for (const t of (await trade.get(`/api/trades?date=${today}&status=PENDING`)).body.rows) {
      await trade.act("cancel_trade", { p_trade: t.id, p_reason: "smoke test --full: dọn giao dịch chờ trước khi khóa ngày" });
    }
    const pastTrade = (await confirmedTradesNear(addDays(today, -12)))[0];
    const waiting = await requestAdjustment(trade, pastTrade.id, { price: Number(pastTrade.unit_price) + 7, reason: "smoke test --full: duyệt khi ngày hiện tại đã khóa" });
    const lock = await settle.act("lock_day", { p_date: today });
    check("Khóa ngày nghiệp vụ hiện tại", lock.status === 200, errOf(lock));
    const approveLocked = await settle.act("decide_adjustment", { p_adj: waiting.id, p_decision: "APPROVED", p_note: "ok" });
    check("Ngày hiện tại đã khóa thì chưa duyệt phiếu được (chênh lệch ghi vào ngày đang mở)", refused(approveLocked, /đã khóa/), errOf(approveLocked) || `status ${approveLocked.status}`);
    const lotAfterLock = await intake.act("create_lot", { p_shipper: "smoke", p_item: "smoke", p_unit: "thùng", p_qty: 1 });
    check("BR-CLOSE-01: ngày đã khóa không nhận thêm lô", lotAfterLock.status === 400 && /BR-CLOSE-01/.test(errOf(lotAfterLock)), errOf(lotAfterLock) || `status ${lotAfterLock.status}`);
    const unlock = await settle.act("unlock_day", { p_date: today, p_reason: "smoke test --full: mở lại để sửa" });
    const lotAfterUnlock = await intake.act("create_lot", { p_shipper: "smoke", p_item: "smoke", p_unit: "thùng", p_qty: 1 });
    check("Mở khóa ngày hiện tại → thao tác lại được", unlock.status === 200 && lotAfterUnlock.status === 200, [errOf(unlock), errOf(lotAfterUnlock)].join(" | "));
    const relock = await settle.act("lock_day", { p_date: today });
    const next = await settle.act("open_next_day", {});
    let expected = addDays(today, 1);
    if (new Date(`${expected}T00:00:00Z`).getUTCDay() === 0) expected = addDays(expected, 1);   // no market on Sundays
    const nowToday = (await trade.get("/api/me")).body.today;
    check("Khóa ngày rồi mở ngày nghiệp vụ kế tiếp", relock.status === 200 && next.status === 200 && nowToday === expected, `${errOf(relock)} ${errOf(next)} today=${nowToday}, kỳ vọng ${expected}`);
    const dash = (await trade.get("/api/dashboard")).body;
    const lotNewDay = await intake.act("create_lot", { p_shipper: "smoke", p_item: "smoke", p_unit: "thùng", p_qty: 1 });
    check("Ngày mới đang mở và nhận được lô", dash.dayStatus === "OPEN" && lotNewDay.status === 200, `${dash.dayStatus} ${errOf(lotNewDay)}`);
    const approveNewDay = await settle.act("decide_adjustment", { p_adj: waiting.id, p_decision: "APPROVED", p_note: "ok" });
    check("Sang ngày mới thì duyệt được phiếu", approveNewDay.status === 200, errOf(approveNewDay));
  } finally {
    const r = await reset();
    const back = (await trade.get("/api/me")).body.today;
    check("Khôi phục dữ liệu demo sau khi kiểm tra", r.ok && back === today, `status ${r.status}, today=${back}`);
  }
}

const groups = { access: groupAccess, today: groupToday, lockedDay: groupLockedDay, calendar: groupCalendar, rules: groupRules, incentive: groupIncentive, admin: groupAdmin };
await Promise.all(Object.entries(groups).map(([name, run]) => run().catch((e) => check(`Nhóm kiểm tra "${name}" chạy hết`, false, e?.stack ?? String(e)))));
if (FULL) await dayLifecycle().catch((e) => check("Vòng đời ngày nghiệp vụ chạy hết", false, e?.stack ?? String(e)));

console.log(`\n${passed} passed, ${failures.length} failed`);
if (!FULL) console.log("Dữ liệu thử đã được ghi vào DB. Khôi phục dữ liệu demo: node --env-file=.env.local scripts/reset-demo-data.mjs --yes");
process.exit(failures.length ? 1 : 0);
