"use client";
import Link from "next/link";
import { useState } from "react";
import { RoleNote, useCan } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { ADJ_STATUS, dt, yen, yenDelta } from "@/lib/labels";

type Adj = {
  id: number; reason: string; evidence: string | null; new_qty: number | null; new_unit_price: number | null; status: string;
  requested_at: string; decided_at: string | null; decision_note: string | null; requested_email: string; decided_email: string;
  mine: boolean;
  /** The trade as it stands now, after earlier approved adjustments; null once it is no longer confirmed. */
  current: { final_qty: number; final_unit_price: number; final_amount: number } | null;
  trades: { id: number; trade_code: string; biz_date: string; qty: number; unit_price: number; amount: number };
  trade_deltas: { delta_qty: number; delta_amount: number; applied_biz_date: string }[];
};

const tone = (s: string) => (s === "APPROVED" ? "green" : s === "REJECTED" ? "red" : s === "MORE_INFO" ? "blue" : "amber");

const asked = (a: Adj) =>
  [a.new_qty !== null && `số lượng mới ${a.new_qty}`, a.new_unit_price !== null && `đơn giá mới ${yen(a.new_unit_price)}`]
    .filter(Boolean).join(" · ");

/** What approving would change, measured from the trade's current values (the rule decide_adjustment applies). */
function proposal(a: Adj) {
  if (!a.current) return null;
  const qty = Number(a.new_qty ?? a.current.final_qty);
  const price = Number(a.new_unit_price ?? a.current.final_unit_price);
  const amount = Math.round((Math.round(qty * 100) * price) / 100);
  return { qty, price, amount, delta: amount - Number(a.current.final_amount) };
}

// SCR-14/15: correction requests and maker-checker decision (FR-CORR-01/02, BR-CORR-01).
// One card per request: the decision controls stay on screen at any width.
export default function AdjustmentsPage() {
  const [status, setStatus] = useState("REQUESTED,MORE_INFO");
  const { data, error, loading, reload } = useData<{ rows: Adj[] }>(`/api/adjustments${status ? `?status=${status}` : ""}`);
  const { msg, busy, run } = useAction(reload);
  const allowed = useCan();
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [target, setTarget] = useState<number | null>(null);   // the request the last action was run on
  const note = (a: Adj) => notes[a.id] ?? "";

  const send = async (a: Adj, action: string, args: Record<string, unknown>, done: string) => {
    setTarget(a.id);
    if (await run(action, { p_adj: a.id, ...args }, `Phiếu #${a.id}: ${done}`)) setNotes((n) => ({ ...n, [a.id]: "" }));
  };
  const decide = (a: Adj, decision: string, done: string) => send(a, "decide_adjustment", { p_decision: decision, p_note: note(a) }, done);
  // The result is shown on the card it belongs to; once that card has left the list, above the list.
  const targetListed = data?.rows.some((r) => r.id === target) ?? false;

  return (
    <>
      <PageHead title="Điều chỉnh & phê duyệt" sub="Người duyệt phải khác người lập phiếu. Duyệt → sinh bản ghi chênh lệch tính từ giá trị hiện tại; giao dịch gốc giữ nguyên.">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Trạng thái">
          <option value="REQUESTED,MORE_INFO">Đang chờ xử lý</option>
          <option value="">Tất cả</option>
          {Object.entries(ADJ_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </PageHead>
      <RoleNote action="decide_adjustment" what="duyệt / từ chối phiếu" />
      {!targetListed && <Notice msg={msg} />}
      <Loading error={error} loading={loading && !data} />
      {data?.rows.map((a) => {
        const waiting = a.status === "MORE_INFO";
        const open = a.status === "REQUESTED" || waiting;
        const next = open ? proposal(a) : null;
        const delta = a.trade_deltas[0];
        const canDecide = open && !a.mine && allowed("decide_adjustment");
        const canSupplement = waiting && a.mine && allowed("supplement_adjustment");
        return (
          <div className="card adj" key={a.id}>
            <div className="adj-head">
              <div>
                <b>Phiếu #{a.id}</b> · <Link href={`/trades/${a.trades.id}`}>{a.trades.trade_code}</Link>{" "}
                <span className="muted small">ngày {a.trades.biz_date} · lập {dt(a.requested_at)} bởi {a.requested_email}{a.mine && " (bạn)"}</span>
              </div>
              <Badge tone={tone(a.status)}>{ADJ_STATUS[a.status]}</Badge>
            </div>
            <dl className="adj-grid">
              <div><dt>Giá trị gốc</dt><dd>{a.trades.qty} × {yen(a.trades.unit_price)} = {yen(a.trades.amount)}</dd></div>
              {open && a.current && (
                <div><dt>Giá trị hiện tại (sau các phiếu đã duyệt)</dt>
                  <dd>{a.current.final_qty} × {yen(a.current.final_unit_price)} = {yen(a.current.final_amount)}</dd></div>
              )}
              <div><dt>Đề nghị: {asked(a)}</dt>
                <dd>
                  {next && <>{next.qty} × {yen(next.price)} = <b>{yen(next.amount)}</b> <span className="muted small">(chênh lệch nếu duyệt: {yenDelta(next.delta)})</span></>}
                  {delta && <>Đã ghi chênh lệch <b>{yenDelta(delta.delta_amount)}</b>{Number(delta.delta_qty) !== 0 && `, số lượng ${Number(delta.delta_qty) > 0 ? "+" : ""}${delta.delta_qty}`} vào ngày {delta.applied_biz_date}</>}
                  {!next && !delta && "—"}
                </dd></div>
              <div><dt>Lý do</dt><dd>{a.reason}</dd></div>
              {a.evidence && <div><dt>Chứng cứ / bổ sung</dt><dd>{a.evidence}</dd></div>}
              {a.decided_at && (
                <div><dt>{a.status === "REQUESTED" ? "Yêu cầu bổ sung trước đó" : "Người xử lý"}</dt>
                  <dd>{a.decided_email} · {dt(a.decided_at)}{a.decision_note && <> – {a.decision_note}</>}</dd></div>
              )}
            </dl>
            {a.id === target && <Notice msg={msg} />}
            {open && !a.current && <div className="hint">Giao dịch không còn ở trạng thái đã xác nhận: phiếu này chỉ có thể bị từ chối.</div>}
            {waiting && !a.mine && <div className="hint">Đang chờ người lập phiếu ({a.requested_email}) bổ sung thông tin. Trong lúc chờ chỉ có thể từ chối.</div>}
            {open && a.mine && allowed("decide_adjustment") && <div className="hint">Phiếu do bạn lập: người duyệt phải là người khác (maker ≠ checker).</div>}
            {canDecide && (
              <div className="adj-actions">
                <input aria-label={`Ghi chú cho phiếu #${a.id}`} placeholder="Ghi chú (bắt buộc khi từ chối / yêu cầu bổ sung)"
                  value={note(a)} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                {!waiting && a.current && <button className="btn btn-sm" disabled={busy} onClick={() => decide(a, "APPROVED", "đã duyệt")}>Duyệt</button>}
                <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => decide(a, "REJECTED", "đã từ chối")}>Từ chối</button>
                {!waiting && <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => decide(a, "MORE_INFO", "đã yêu cầu bổ sung")}>Yêu cầu bổ sung</button>}
              </div>
            )}
            {canSupplement && (
              <div className="adj-actions">
                <input aria-label={`Nội dung bổ sung cho phiếu #${a.id}`} placeholder="Nội dung bổ sung (mã chứng từ, giải thích…)"
                  value={note(a)} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                <button className="btn btn-sm" disabled={busy} onClick={() => send(a, "supplement_adjustment", { p_info: note(a) }, "đã bổ sung, chờ duyệt lại")}>Gửi bổ sung</button>
              </div>
            )}
          </div>
        );
      })}
      {data && !data.rows.length && <div className="card muted">Không có phiếu. Tạo phiếu từ màn hình chi tiết giao dịch đã xác nhận.</div>}
    </>
  );
}
