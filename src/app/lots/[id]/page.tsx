"use client";
import Link from "next/link";
import { use, useState } from "react";
import { RoleGate, useCan } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, StaleNote, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { LOT_STATUS, TRADE_STATUS, TRADE_TYPE, dt, yen } from "@/lib/labels";

type Detail = {
  lot: { lot_code: string; biz_date: string; shipper: string; item: string; unit: string; initial_qty: number; available_qty: number; status: string; inspection_grade: string | null; inspection_note: string | null; inspected_at: string | null };
  trades: { id: number; trade_code: string; trade_type: string; qty: number; unit_price: number; amount: number; status: string; participants: { code: string; name: string } }[];
  audit: { id: number; at: string; actor_email: string; action: string; after: Record<string, unknown> }[];
};

// SCR-08 lot detail + SCR-09 inspection entry (FR-LOT-02, CAP-HUMAN-01: typed by the judge, no auto-grading).
export default function LotDetail({ params }: PageProps<"/lots/[id]">) {
  const { id } = use(params);
  const { data, error, loading, reload } = useData<Detail>(`/api/lots/${id}`);
  const { msg, busy, run } = useAction(reload);
  const allowed = useCan();
  const [grade, setGrade] = useState("A");
  const [note, setNote] = useState("");
  if (!data) return <Loading error={error} loading={loading} />;
  const l = data.lot;
  const canInspect = l.status === "RECEIVED" || l.status === "INSPECTED";

  return (
    <>
      <PageHead title={`Lô ${l.lot_code}`} sub={`${l.item} · ${l.shipper} · ngày ${l.biz_date}`}>
        <Badge tone="blue">{LOT_STATUS[l.status]}</Badge>
        {l.status === "INSPECTED" && allowed("publish_lot") && (
          <button className="btn" disabled={busy} onClick={() => run("publish_lot", { p_lot: id }, "Đã công bố lô (公開)")}>Công bố lô</button>
        )}
      </PageHead>
      <Notice msg={msg} />
      <StaleNote error={error} />
      <div className="grid grid-2">
        <div className="card">
          <h2>Số lượng (BR-LOT-02)</h2>
          <p>Ban đầu: <b>{l.initial_qty} {l.unit}</b> · Khả dụng: <b>{l.available_qty} {l.unit}</b></p>
          <p className="muted small">Trừ khi giao dịch được xác nhận, hoàn lại khi hủy; không bao giờ âm.</p>
          <h2 className="mt">Kết quả thẩm định</h2>
          {l.inspection_grade
            ? <p>Hạng <b>{l.inspection_grade}</b> – {l.inspection_note} <span className="muted small">({dt(l.inspected_at)})</span></p>
            : <p className="muted">Chưa thẩm định</p>}
        </div>
        <div className="card">
          <h2>Ghi kết quả thẩm định (ROLE-JUDGE)</h2>
          <div className="hint">Người thẩm định nhập kết quả mình đã đánh giá bằng mắt (目利き/下見). Hệ thống <b>không gợi ý hay tự chấm</b> (SCOPE-OUT-01).</div>
          {canInspect ? (
            <RoleGate action="inspect_lot" what="ghi kết quả thẩm định">
              <div className="form">
                <div className="fields">
                  <label>Hạng<select value={grade} onChange={(e) => setGrade(e.target.value)}>{["A", "B", "C", "Loại bỏ"].map((g) => <option key={g}>{g}</option>)}</select></label>
                  <label>Ghi chú<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Độ tươi, kích cỡ…" /></label>
                </div>
                <div><button className="btn" disabled={busy} onClick={() => run("inspect_lot", { p_lot: id, p_grade: grade, p_note: note }, "Đã ghi kết quả thẩm định")}>Lưu kết quả</button></div>
              </div>
            </RoleGate>
          ) : (
            <p className="muted">Lô đã vào giao dịch: sửa kết quả thẩm định là thao tác nhạy cảm, phải qua phiếu điều chỉnh.</p>
          )}
        </div>
      </div>
      <div className="card mt tablewrap">
        <h2>Giao dịch của lô</h2>
        <table>
          <thead><tr><th>Mã GD</th><th>Loại</th><th>Người mua</th><th className="num">SL</th><th className="num">Đơn giá</th><th className="num">Giá trị</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {data.trades.map((t) => (
              <tr key={t.id}><td><Link href={`/trades/${t.id}`}>{t.trade_code}</Link></td><td>{TRADE_TYPE[t.trade_type]}</td><td>{t.participants.code} {t.participants.name}</td><td className="num">{t.qty}</td><td className="num">{yen(t.unit_price)}</td><td className="num">{yen(t.amount)}</td><td>{TRADE_STATUS[t.status]}</td></tr>
            ))}
            {!data.trades.length && <tr><td colSpan={7} className="muted">Chưa có giao dịch</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card mt tablewrap">
        <h2>Lịch sử (audit)</h2>
        <table>
          <thead><tr><th>Thời điểm</th><th>Người</th><th>Thao tác</th><th>Nội dung</th></tr></thead>
          <tbody>
            {data.audit.map((a) => <tr key={a.id}><td>{dt(a.at)}</td><td>{a.actor_email ?? "(dữ liệu mẫu)"}</td><td>{a.action}</td><td className="wrap">{JSON.stringify(a.after)}</td></tr>)}
            {!data.audit.length && <tr><td colSpan={4} className="muted">Lô dữ liệu mẫu – chưa có thao tác</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
