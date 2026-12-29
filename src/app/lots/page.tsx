"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { RoleGate } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { LOT_STATUS } from "@/lib/labels";

type Lot = { id: number; lot_code: string; shipper: string; item: string; unit: string; initial_qty: number; available_qty: number; status: string; inspection_grade: string | null };

// SCR-06 (quick intake) + SCR-07 (lot list).
export default function LotsPage() {
  const [date, setDate] = useState("");
  const { data, error, loading, reload } = useData<{ date: string; rows: Lot[] }>(`/api/lots${date ? `?date=${date}` : ""}`);
  return (
    <>
      <PageHead title="Lô hàng & thẩm định" sub="Tiếp nhận lô tại bến → thẩm định bằng mắt (người nhập) → công bố → giao dịch">
        <input type="date" value={date || data?.date || ""} onChange={(e) => setDate(e.target.value)} aria-label="Ngày nghiệp vụ" />
      </PageHead>
      <RoleGate action="create_lot" what="tiếp nhận lô">{/* A new lot always belongs to the current business day: go back to it so the lot shows up. */}
      <Intake onDone={() => { setDate(""); reload(); }} /></RoleGate>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card tablewrap">
          <table>
            <thead><tr><th>Mã lô</th><th>Chủ hàng / tàu</th><th>Mặt hàng</th><th className="num">SL ban đầu</th><th className="num">SL khả dụng</th><th>Thẩm định</th><th>Trạng thái</th></tr></thead>
            <tbody>
              {data.rows.map((l) => (
                <tr key={l.id}>
                  <td><Link href={`/lots/${l.id}`}>{l.lot_code}</Link></td>
                  <td className="wrap">{l.shipper}</td><td className="wrap">{l.item}</td>
                  <td className="num">{l.initial_qty} {l.unit}</td><td className="num">{l.available_qty}</td>
                  <td>{l.inspection_grade ?? <Badge tone="amber">Chưa thẩm định</Badge>}</td>
                  <td><Badge tone={l.status === "RECEIVED" ? "amber" : "blue"}>{LOT_STATUS[l.status]}</Badge></td>
                </tr>
              ))}
              {!data.rows.length && <tr><td colSpan={7} className="muted">Không có lô trong ngày</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Intake({ onDone }: { onDone: () => void }) {
  const { msg, busy, run } = useAction(onDone);
  const [f, setF] = useState({ p_shipper: "", p_item: "", p_unit: "thùng", p_qty: "" });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run("create_lot", { ...f, p_qty: Number(f.p_qty) }, "Đã tạo lô – mã lô được cấp tự động")) setF({ ...f, p_item: "", p_qty: "" });
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2>Tiếp nhận lô (ROLE-INTAKE)</h2>
      <Notice msg={msg} />
      <form className="form" onSubmit={submit}>
        <div className="fields">
          <label>Chủ hàng / tàu<input value={f.p_shipper} onChange={(e) => setF({ ...f, p_shipper: e.target.value })} required /></label>
          <label>Mặt hàng<input value={f.p_item} onChange={(e) => setF({ ...f, p_item: e.target.value })} required /></label>
          <label>Đơn vị<input value={f.p_unit} onChange={(e) => setF({ ...f, p_unit: e.target.value })} /></label>
          <label>Số lượng<input type="number" min="0.01" step="0.01" value={f.p_qty} onChange={(e) => setF({ ...f, p_qty: e.target.value })} required /></label>
        </div>
        <div><button className="btn btn-lg" disabled={busy}>Tạo lô</button></div>
      </form>
    </div>
  );
}
