"use client";
import { useState } from "react";
import { RoleNote, useCan, useMe } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { dt, yen, yenDelta } from "@/lib/labels";

type Data = {
  date: string; today: string; day: { status: string; locked_at?: string | null }; pending: number; cancelled: number; total: number;
  rows: { code: string; name: string; count: number; aitai: number; seri: number; amount: number; delta: number; undelivered: number; exceptions: number }[];
};

// SCR-18/19: daily reconciliation, day lock / unlock (BR-CLOSE-01, 締め解除), opening the next business
// day, and the accounting CSV (FR-SETTLE-03, mocked integration).
export default function SettlementPage() {
  const [date, setDate] = useState("");
  const { data, error, loading, reload } = useData<Data>(`/api/settlement${date ? `?date=${date}` : ""}`);
  const { msg, busy, run } = useAction(reload);
  const { reload: reloadMe } = useMe();
  const allowed = useCan();
  const [unlockReason, setUnlockReason] = useState("");
  const locked = data?.day.status === "LOCKED";
  const isToday = !!data && data.date === data.today;
  const future = !!data && data.date > data.today;

  const openNextDay = async () => {
    if (!data || !confirm(`Mở ngày nghiệp vụ kế tiếp sau ${data.today}? Lô chưa bán hết của ngày cũ không tự chuyển sang ngày mới.`)) return;
    if (await run("open_next_day", {}, "Đã mở ngày nghiệp vụ kế tiếp – ngày mới hiển thị ở thanh trên cùng")) {
      setDate("");      // show the new current day
      reloadMe();       // the business date in the top bar
    }
  };

  return (
    <>
      <PageHead title="Đối soát cuối ngày & khóa ngày" sub="Sau khi khóa, mọi thay đổi giao dịch / lô của ngày đó bị chặn và ghi nhật ký; sửa sai đi qua phiếu điều chỉnh.">
        {data && !isToday && <button className="btn btn-ghost" onClick={() => setDate("")}>Về ngày hiện tại ({data.today})</button>}
        <input type="date" value={date || data?.date || ""} onChange={(e) => setDate(e.target.value)} aria-label="Ngày nghiệp vụ" />
      </PageHead>
      <Notice msg={msg} />
      <Loading error={error} loading={loading && !data} />
      {data && (
        <>
          <div className="grid grid-4">
            <div className="card kpi"><div className="muted small">Trạng thái ngày {data.date}</div>
              <div><Badge tone={locked ? "red" : "green"}>{locked ? "Đã khóa (締め済)" : "Đang mở"}</Badge></div>
              {locked && data.day.locked_at && <div className="muted small">khóa lúc {dt(data.day.locked_at)}</div>}
            </div>
            <div className="card kpi"><div className="muted small">Tổng giá trị (gồm chênh lệch)</div><b>{yen(data.total)}</b></div>
            <div className="card kpi"><div className="muted small">GD chờ xác nhận</div><b>{data.pending}</b></div>
            <div className="card kpi"><div className="muted small">GD đã hủy</div><b>{data.cancelled}</b></div>
          </div>
          <div className="card mt">
            <div className="row">
              {!locked && !future && allowed("lock_day") && (
                <button className="btn" disabled={busy || data.pending > 0} onClick={() => {
                  if (confirm(`Khóa ngày ${data.date}? Sau khi khóa không sửa trực tiếp được nữa.`)) run("lock_day", { p_date: data.date }, `Đã khóa ngày ${data.date}`);
                }}>Khóa ngày {data.date}</button>
              )}
              {!locked && future && <span className="muted">Ngày {data.date} ở tương lai (ngày nghiệp vụ hiện tại: {data.today}) – chưa khóa được.</span>}
              {!locked && !future && data.pending > 0 && <span className="muted">Còn {data.pending} giao dịch chờ xác nhận – xác nhận hoặc hủy trước khi khóa.</span>}
              {locked && isToday && allowed("open_next_day") && (
                <button className="btn" disabled={busy} onClick={openNextDay}>Mở ngày nghiệp vụ kế tiếp</button>
              )}
              {locked && allowed("lock_day") && (
                <a className="btn btn-ghost" href={`/api/export/accounting?date=${data.date}`}>Tải CSV kế toán (ACC-{data.date.replaceAll("-", "")})</a>
              )}
              {!locked && <span className="muted">CSV kế toán chỉ xuất được cho ngày đã khóa.</span>}
            </div>
            {locked && allowed("unlock_day") && (
              <div className="row mt">
                <input style={{ flex: "1 1 260px", minWidth: 0 }} aria-label="Lý do mở khóa ngày" placeholder="Lý do mở khóa ngày (bắt buộc, được ghi nhật ký)"
                  value={unlockReason} onChange={(e) => setUnlockReason(e.target.value)} />
                <button className="btn btn-danger" disabled={busy} onClick={async () => {
                  if (await run("unlock_day", { p_date: data.date, p_reason: unlockReason }, `Đã mở khóa ngày ${data.date} (締め解除)`)) setUnlockReason("");
                }}>Mở khóa ngày (締め解除)</button>
              </div>
            )}
            <RoleNote action="lock_day" what="khóa, mở khóa và mở ngày nghiệp vụ" />
          </div>
          <div className="card mt tablewrap">
            <h2>Theo người mua</h2>
            <table>
              <thead><tr><th>Mã</th><th>Tên</th><th className="num">Số GD</th><th className="num">相対 / せり</th><th className="num">Giá trị gốc</th><th className="num">Chênh lệch</th><th className="num">Chưa giao xong</th><th className="num">Ngoại lệ</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.code}>
                    <td>{r.code}</td><td className="wrap">{r.name}</td><td className="num">{r.count}</td><td className="num">{r.aitai} / {r.seri}</td>
                    <td className="num">{yen(r.amount)}</td><td className="num">{r.delta ? yenDelta(r.delta) : "—"}</td>
                    <td className="num">{r.undelivered || "—"}</td><td className="num">{r.exceptions || "—"}</td>
                  </tr>
                ))}
                {!data.rows.length && <tr><td colSpan={8} className="muted">Không có giao dịch đã xác nhận (Chủ nhật không họp chợ trong dữ liệu mẫu)</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
