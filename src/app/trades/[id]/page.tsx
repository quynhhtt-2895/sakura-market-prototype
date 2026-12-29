"use client";
import Link from "next/link";
import { use, useState } from "react";
import { RoleGate, RoleNote, useCan } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, StaleNote, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { ADJ_STATUS, EXCEPTION, KIND, TRADE_STATUS, TRADE_TYPE, dt, yen, yenDelta } from "@/lib/labels";

type Delivery = { id: number; seq: number; qty: number; exception_type: string | null; reason: string | null; recorded_at: string };
type Detail = {
  trade: { id: number; trade_code: string; trade_type: string; biz_date: string; qty: number; unit_price: number; amount: number; status: string; confirmed_at: string | null; result_time: string | null; cancel_reason: string | null;
           lots: { id: number; lot_code: string; item: string; unit: string }; participants: { id: number; code: string; name: string; kind: string } };
  locked: boolean;
  deliveries: Delivery[];
  deltas: { id: number; adjustment_id: number; delta_qty: number; delta_amount: number; applied_biz_date: string }[];
  adjustments: { id: number; reason: string; new_qty: number | null; new_unit_price: number | null; status: string; requested_at: string }[];
  /** Current values of a confirmed trade (v_trade_delivery); null while pending or once cancelled. */
  progress: { final_qty: number; final_unit_price: number; final_amount: number; delivered_qty: number; completed_at: string | null } | null;
  audit: { id: number; at: string; actor_email: string | null; action: string; before: unknown; after: unknown; reason: string | null }[];
};

const EMPTY_ADJ = { p_reason: "", p_evidence: "", p_new_qty: "", p_new_price: "" };
const EMPTY_DEL = { p_qty: "", p_exception: "", p_reason: "" };

// How a delivery line counts towards "delivered": a return subtracts, a partial cancel does not count.
const deliveredText = (d: Delivery) =>
  d.exception_type === "RETURN" ? `−${d.qty}` : d.exception_type === "PARTIAL_CANCEL" ? `(${d.qty})` : `${d.qty}`;

// SCR-12 trade detail: status, cancel, adjustment request (SCR-14), deliveries (SCR-17), history.
export default function TradeDetail({ params }: PageProps<"/trades/[id]">) {
  const { id } = use(params);
  const { data, error, loading, reload } = useData<Detail>(`/api/trades/${id}`);
  const { msg, busy, run } = useAction(reload);
  const allowed = useCan();
  const [cancelReason, setCancelReason] = useState("");
  const [adj, setAdj] = useState(EMPTY_ADJ);
  const [del, setDel] = useState(EMPTY_DEL);
  if (!data) return <Loading error={error} loading={loading} />;
  const t = data.trade;
  const p = data.progress;
  // Quantities have 2 decimals: round, or 5.3 − 5.1 shows as 0.20000000000000018.
  const remaining = p ? Math.round((Number(p.final_qty) - Number(p.delivered_qty)) * 100) / 100 : 0;

  return (
    <>
      <PageHead title={`Giao dịch ${t.trade_code}`} sub={`${TRADE_TYPE[t.trade_type]} · ngày nghiệp vụ ${t.biz_date}`}>
        <Badge tone={t.status === "CONFIRMED" ? "green" : t.status === "PENDING" ? "amber" : "gray"}>{TRADE_STATUS[t.status]}</Badge>
        {data.locked && <Badge tone="red">Ngày đã khóa</Badge>}
      </PageHead>
      <Notice msg={msg} />
      <StaleNote error={error} />
      <div className="grid grid-2">
        <div className="card">
          <h2>Thông tin</h2>
          <table className="kv"><tbody>
            <tr><th>Lô</th><td><Link href={`/lots/${t.lots.id}`}>{t.lots.lot_code}</Link> · {t.lots.item}</td></tr>
            <tr><th>Người mua</th><td><Link href={`/participants/${t.participants.id}`}>{t.participants.code} {t.participants.name}</Link> <span className="muted small">{KIND[t.participants.kind]}</span></td></tr>
            <tr><th>Số lượng × đơn giá (gốc)</th><td>{t.qty} {t.lots.unit} × {yen(t.unit_price)} = <b>{yen(t.amount)}</b></td></tr>
            {p && data.deltas.length > 0 && (
              <tr><th>Hiện tại (sau điều chỉnh)</th><td>{p.final_qty} {t.lots.unit} × {yen(p.final_unit_price)} = <b>{yen(p.final_amount)}</b> <span className="muted small">(bản ghi gốc giữ nguyên, cộng {data.deltas.length} bản ghi chênh lệch)</span></td></tr>
            )}
            <tr><th>Xác nhận lúc</th><td>{dt(t.confirmed_at)}</td></tr>
            {t.result_time && <tr><th>Thời điểm kết quả せり</th><td>{dt(t.result_time)}</td></tr>}
            {t.cancel_reason && <tr><th>Lý do hủy</th><td>{t.cancel_reason}</td></tr>}
          </tbody></table>
          {t.status === "PENDING" && allowed("confirm_trade") && (
            <div className="row mt">
              <button className="btn" disabled={busy} onClick={() => run("confirm_trade", { p_trade: t.id }, "Đã xác nhận giao dịch")}>Xác nhận (kiểm tra tư cách + số lượng)</button>
            </div>
          )}
          {t.status !== "CANCELLED" && allowed("cancel_trade") && (
            <>
              {data.locked && <div className="hint mt" style={{ marginBottom: 0 }}>Ngày đã khóa: hệ thống sẽ từ chối thao tác hủy (BR-CLOSE-01) và ghi lần thử vào lịch sử bên dưới. Sửa sai bằng phiếu điều chỉnh.</div>}
              <div className="row mt">
                <input placeholder="Lý do hủy (bắt buộc)" aria-label="Lý do hủy" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} style={{ flex: "1 1 180px", minWidth: 0 }} />
                <button className="btn btn-danger" disabled={busy} onClick={async () => {
                  // A refused attempt on a locked day is logged: reload so it shows in the history below.
                  if (!(await run("cancel_trade", { p_trade: t.id, p_reason: cancelReason }, "Đã hủy, số lượng đã hoàn về lô"))) reload();
                }}>Hủy giao dịch</button>
              </div>
            </>
          )}
          {t.status !== "CANCELLED" && <RoleNote action="cancel_trade" what="xác nhận / hủy giao dịch" />}
        </div>

        {t.status === "CONFIRMED" && p && (
          <div className="card">
            <h2>Yêu cầu điều chỉnh (FORM-CORR-01)</h2>
            <p className="muted small">Không sửa trực tiếp giao dịch đã xác nhận. Phiếu được người khác duyệt; khi duyệt hệ thống sinh bản ghi chênh lệch tính từ giá trị hiện tại, bản gốc giữ nguyên.</p>
            <RoleGate action="request_adjustment" what="lập phiếu điều chỉnh">
              <div className="fields mt">
                <label>Số lượng mới<input type="number" step="0.01" min="0.01" placeholder={`hiện tại ${p.final_qty}`} value={adj.p_new_qty} onChange={(e) => setAdj({ ...adj, p_new_qty: e.target.value })} /></label>
                <label>Đơn giá mới<input type="number" min="1" placeholder={`hiện tại ${p.final_unit_price}`} value={adj.p_new_price} onChange={(e) => setAdj({ ...adj, p_new_price: e.target.value })} /></label>
              </div>
              <div className="fields mt">
                <label>Lý do (bắt buộc)<input value={adj.p_reason} onChange={(e) => setAdj({ ...adj, p_reason: e.target.value })} /></label>
                <label>Chứng cứ (mô tả / mã chứng từ)<input value={adj.p_evidence} onChange={(e) => setAdj({ ...adj, p_evidence: e.target.value })} /></label>
              </div>
              <button className="btn mt" disabled={busy} onClick={async () => {
                if (await run("request_adjustment", { p_trade: t.id, ...adj, p_new_qty: adj.p_new_qty ? Number(adj.p_new_qty) : null, p_new_price: adj.p_new_price ? Number(adj.p_new_price) : null }, "Đã gửi phiếu điều chỉnh – chờ duyệt"))
                  setAdj(EMPTY_ADJ);
              }}>Gửi yêu cầu</button>
            </RoleGate>
          </div>
        )}
      </div>

      {t.status === "CONFIRMED" && p && (
        <div className="card mt">
          <h2>Giao hàng (引渡し) – đã giao {p.delivered_qty} / {p.final_qty} {t.lots.unit}</h2>
          {p.completed_at
            ? <Badge tone="green">Hoàn tất giao hàng {dt(p.completed_at)}</Badge>
            : <Badge tone={Number(p.delivered_qty) === 0 ? "gray" : "amber"}>{Number(p.delivered_qty) === 0 ? "Chờ giao" : `Chờ lần giao tiếp (còn ${remaining})`}</Badge>}
          <div className="tablewrap mt">
            <table>
              <thead><tr><th>Lần</th><th className="num">SL</th><th>Ngoại lệ</th><th>Lý do</th><th>Ghi lúc</th></tr></thead>
              <tbody>
                {data.deliveries.map((d) => <tr key={d.id}><td>{d.seq}</td><td className="num">{deliveredText(d)}</td><td>{d.exception_type ? <Badge tone="red">{EXCEPTION[d.exception_type]}</Badge> : "—"}</td><td className="wrap">{d.reason}</td><td>{dt(d.recorded_at)}</td></tr>)}
                {!data.deliveries.length && <tr><td colSpan={5} className="muted">Chưa giao lần nào</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="muted small">Trả lại (−) được trừ khỏi số đã giao. Hủy một phần (số trong ngoặc) không tính vào số đã giao: phần đó sẽ không giao, số lượng giao dịch được sửa bằng phiếu điều chỉnh.</p>
          {!p.completed_at && (
            <RoleGate action="record_delivery" what="ghi lần giao và xác nhận hoàn tất">
              <div className="fields mt">
                <label>Số lượng lần này<input type="number" step="0.01" min="0" value={del.p_qty} onChange={(e) => setDel({ ...del, p_qty: e.target.value })} /></label>
                <label>Ngoại lệ<select value={del.p_exception} onChange={(e) => setDel({ ...del, p_exception: e.target.value })}>
                  <option value="">Không</option>{Object.entries(EXCEPTION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></label>
                <label>Lý do (bắt buộc nếu ngoại lệ)<input value={del.p_reason} onChange={(e) => setDel({ ...del, p_reason: e.target.value })} /></label>
              </div>
              <div className="row mt">
                <button className="btn" disabled={busy || del.p_qty === ""} onClick={async () => {
                  if (await run("record_delivery", { p_trade: t.id, ...del, p_qty: Number(del.p_qty) }, "Đã ghi lần giao")) setDel(EMPTY_DEL);
                }}>Ghi lần giao</button>
                <button className="btn btn-ghost" disabled={busy} onClick={() => run("complete_delivery", { p_trade: t.id }, "Đã xác nhận hoàn tất giao hàng")}>Xác nhận hoàn tất (BR-DEL-03)</button>
              </div>
            </RoleGate>
          )}
        </div>
      )}

      <div className="grid grid-2 mt">
        <div className="card tablewrap">
          <h2>Phiếu điều chỉnh & bản ghi chênh lệch</h2>
          <table>
            <thead><tr><th>Phiếu</th><th>Đề nghị</th><th>Trạng thái</th><th className="num">Δ SL</th><th className="num">Δ giá trị</th></tr></thead>
            <tbody>
              {data.adjustments.map((a) => {
                const d = data.deltas.find((x) => x.adjustment_id === a.id);
                return (
                  <tr key={a.id}><td>#{a.id}</td><td className="wrap">{a.new_qty ? `SL ${a.new_qty} ` : ""}{a.new_unit_price ? `giá ${yen(a.new_unit_price)}` : ""} – {a.reason}</td>
                    <td className="wrap">{ADJ_STATUS[a.status]}</td><td className="num">{d?.delta_qty ?? "—"}</td><td className="num">{d ? yenDelta(d.delta_amount) : "—"}</td></tr>
                );
              })}
              {!data.adjustments.length && <tr><td colSpan={5} className="muted">Chưa có</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card tablewrap">
          <h2>Lịch sử (audit)</h2>
          <table>
            <thead><tr><th>Thời điểm</th><th>Người</th><th>Thao tác</th><th>Trước → Sau</th></tr></thead>
            <tbody>
              {data.audit.map((a) => <tr key={a.id}><td>{dt(a.at)}</td><td>{a.actor_email ?? "—"}</td><td>{a.action}</td><td className="wrap small">{JSON.stringify(a.before)} → {JSON.stringify(a.after)}{a.reason ? ` · ${a.reason}` : ""}</td></tr>)}
              {!data.audit.length && <tr><td colSpan={4} className="muted">Giao dịch dữ liệu mẫu – chưa có thao tác</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
