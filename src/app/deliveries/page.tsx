"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Loading, PageHead } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { TRADE_TYPE, dt } from "@/lib/labels";

type Row = {
  trade_id: number; trade_code: string; trade_type: string; biz_date: string; final_qty: number; delivered_qty: number;
  exception_count: number; completed_at: string | null; lots: { lot_code: string; item: string; unit: string }; participants: { code: string; name: string };
};

// SCR-16: delivery board (FR-DEL-01..05). Recording each delivery happens on the trade detail screen.
export default function DeliveriesPage() {
  const [done, setDone] = useState(false);
  const { data, error, loading } = useData<{ rows: Row[]; truncated: boolean; limit: number }>(`/api/deliveries${done ? "?done=1" : ""}`);

  return (
    <>
      <PageHead title="Theo dõi giao hàng (引渡し)" sub="Giao nhiều lần; chỉ hoàn tất khi đã giao đủ số lượng cuối cùng (sau điều chỉnh).">
        <select value={done ? "1" : ""} onChange={(e) => setDone(e.target.value === "1")} aria-label="Lọc">
          <option value="">Chưa hoàn tất</option><option value="1">Đã hoàn tất</option>
        </select>
      </PageHead>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card tablewrap">
          {data.truncated && (
            <div className="hint">Chỉ hiển thị {data.limit} giao dịch {done ? "hoàn tất gần nhất" : "cũ nhất chưa hoàn tất"}; các giao dịch khác xem ở Danh sách giao dịch theo ngày.</div>
          )}
          <table>
            <thead><tr><th>Ngày</th><th>Mã GD</th><th>Loại</th><th>Lô / mặt hàng</th><th>Người mua</th><th className="num">Đã giao / cần giao</th><th>Tình trạng</th></tr></thead>
            <tbody>
              {data.rows.map((r) => {
                const partial = Number(r.delivered_qty) > 0;
                return (
                  <tr key={r.trade_id}>
                    <td>{r.biz_date}</td>
                    <td><Link href={`/trades/${r.trade_id}`}>{r.trade_code}</Link></td>
                    <td>{TRADE_TYPE[r.trade_type]}</td>
                    <td>{r.lots?.lot_code} · {r.lots?.item}</td>
                    <td>{r.participants?.code} {r.participants?.name}</td>
                    <td className="num">{r.delivered_qty} / {r.final_qty} {r.lots?.unit}</td>
                    <td>
                      {r.completed_at ? <Badge tone="green">Hoàn tất {dt(r.completed_at)}</Badge>
                        : <Badge tone={partial ? "amber" : "gray"}>{partial ? "Đang giao từng phần" : "Chờ giao"}</Badge>}
                      {Number(r.exception_count) > 0 && <> <Badge tone="red">{r.exception_count} ngoại lệ</Badge></>}
                    </td>
                  </tr>
                );
              })}
              {!data.rows.length && <tr><td colSpan={7} className="muted">Không có giao dịch</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
