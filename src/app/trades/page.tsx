"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Loading, PageHead } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { TRADE_STATUS, TRADE_TYPE, yen } from "@/lib/labels";

type T = { id: number; trade_code: string; trade_type: string; qty: number; unit_price: number; amount: number; status: string; lots: { lot_code: string; item: string }; participants: { code: string; name: string } };

// SCR-11: search 相対 + せり by business day, type, status (FT-20).
export default function TradesPage() {
  const [date, setDate] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const qs = new URLSearchParams(Object.entries({ date, type, status }).filter(([, v]) => v)).toString();
  const { data, error, loading } = useData<{ date: string; rows: T[] }>(`/api/trades${qs ? `?${qs}` : ""}`);
  const confirmed = data?.rows.filter((r) => r.status === "CONFIRMED") ?? [];
  const total = confirmed.reduce((s, r) => s + Number(r.amount), 0);

  return (
    <>
      <PageHead title="Danh sách giao dịch" sub={data ? `${confirmed.length} giao dịch đã xác nhận · ${yen(total)}` : undefined}>
        <input type="date" value={date || data?.date || ""} onChange={(e) => setDate(e.target.value)} aria-label="Ngày nghiệp vụ" />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Loại">
          <option value="">Tất cả loại</option><option value="AITAI">Thỏa thuận (相対)</option><option value="SERI">Đấu giá (せり)</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Trạng thái">
          <option value="">Tất cả trạng thái</option>
          {Object.entries(TRADE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </PageHead>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card tablewrap">
          <table>
            <thead><tr><th>Mã GD</th><th>Loại</th><th>Lô</th><th>Người mua</th><th className="num">SL</th><th className="num">Đơn giá</th><th className="num">Giá trị</th><th>Trạng thái</th></tr></thead>
            <tbody>
              {data.rows.map((t) => (
                <tr key={t.id}>
                  <td><Link href={`/trades/${t.id}`}>{t.trade_code}</Link></td>
                  <td><Badge tone={t.trade_type === "AITAI" ? "blue" : "gray"}>{TRADE_TYPE[t.trade_type]}</Badge></td>
                  <td>{t.lots.lot_code} · {t.lots.item}</td><td>{t.participants.code} {t.participants.name}</td>
                  <td className="num">{t.qty}</td><td className="num">{yen(t.unit_price)}</td><td className="num">{yen(t.amount)}</td>
                  <td><Badge tone={t.status === "CONFIRMED" ? "green" : t.status === "PENDING" ? "amber" : "gray"}>{TRADE_STATUS[t.status]}</Badge></td>
                </tr>
              ))}
              {!data.rows.length && <tr><td colSpan={8} className="muted">Không có giao dịch</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
