"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { RoleGate } from "@/components/me-context";
import { Notice, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { KIND } from "@/lib/labels";

type Lot = { id: number; lot_code: string; item: string; unit: string; available_qty: number };
type Buyer = { id: number; code: string; name: string; kind: string; ineligible_reason: string | null };

/**
 * Keyboard-only entry (NFR-USE-01): Tab between fields, Enter submits.
 * AITAI (相対, main flow) can be saved as pending or confirmed at once;
 * SERI records only the final floor result, already fixed by the operator (no OCR / inference).
 * Eligibility and quantity are checked by the DB at confirmation time, not here.
 */
export function TradeEntryForm({ type }: { type: "AITAI" | "SERI" }) {
  const isSeri = type === "SERI";
  const lots = useData<{ rows: Lot[] }>("/api/lots?tradable=1");
  const buyers = useData<{ rows: Buyer[] }>("/api/participants");
  const { msg, busy, run } = useAction(lots.reload);
  const [f, setF] = useState({ lot: "", buyer: "", qty: "", price: "" });
  const first = useRef<HTMLSelectElement>(null);
  const lot = lots.data?.rows.find((l) => String(l.id) === f.lot);
  const buyer = buyers.data?.rows.find((b) => String(b.id) === f.buyer);
  const buyerOptions = buyers.data?.rows.filter((b) => b.kind !== "WHOLESALER") ?? [];

  const submit = (confirm: boolean) => async (e?: FormEvent) => {
    e?.preventDefault();
    const confirmedText = isSeri ? "Đã ghi kết quả せり (確定)" : "Đã xác nhận giao dịch 相対 (確定)";
    const ok = await run(
      "create_trade",
      { p_type: type, p_lot: Number(f.lot), p_buyer: Number(f.buyer), p_qty: Number(f.qty), p_price: Number(f.price), p_confirm: confirm },
      confirm ? confirmedText : "Đã lưu giao dịch ở trạng thái chờ xác nhận",
    );
    if (ok) {
      setF({ lot: f.lot, buyer: "", qty: "", price: "" });
      first.current?.focus();
    }
  };

  return (
    <RoleGate action="create_trade" what={isSeri ? "ghi kết quả せり" : "nhập giao dịch"}>
      <div className="card">
        <Notice msg={msg} />
        <form className="form" onSubmit={submit(true)}>
          <div className="fields">
            <label>Lô hàng
              <select ref={first} autoFocus value={f.lot} onChange={(e) => setF({ ...f, lot: e.target.value })} required>
                <option value="">— chọn lô —</option>
                {lots.data?.rows.map((l) => <option key={l.id} value={l.id}>{l.lot_code} · {l.item} · còn {l.available_qty} {l.unit}</option>)}
              </select>
            </label>
            <label>{isSeri ? "Người trúng (落札者)" : "Người mua"}
              <select value={f.buyer} onChange={(e) => setF({ ...f, buyer: e.target.value })} required>
                <option value="">— chọn người mua —</option>
                {buyerOptions.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}{b.ineligible_reason ? " ⚠" : ""}</option>)}
              </select>
            </label>
            <label>Số lượng {lot && `(còn ${lot.available_qty} ${lot.unit})`}
              <input type="number" min="0.01" step="0.01" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} required />
            </label>
            <label>Đơn giá (¥)
              <input type="number" min="1" step="1" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} required />
            </label>
          </div>
          {buyer && (
            <p className="small" style={{ margin: 0 }}>
              {KIND[buyer.kind]} –{" "}
              {buyer.ineligible_reason
                ? <span style={{ color: "var(--red)" }}>⚠ {buyer.ineligible_reason}: hệ thống sẽ từ chối khi xác nhận</span>
                : <span style={{ color: "var(--green)" }}>tư cách còn hiệu lực</span>}
              {" · "}<Link href={`/participants/${buyer.id}`}>xem hồ sơ</Link>
            </p>
          )}
          <div className="row">
            <button className="btn" disabled={busy}>{isSeri ? "Ghi kết quả (Enter)" : "Xác nhận giao dịch (Enter)"}</button>
            {!isSeri && (
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={(e) => { if (e.currentTarget.form?.reportValidity()) submit(false)(); }}>Lưu chờ xác nhận</button>
            )}
          </div>
        </form>
      </div>
    </RoleGate>
  );
}
