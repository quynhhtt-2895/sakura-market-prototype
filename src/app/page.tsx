"use client";
import Link from "next/link";
import { Badge, Loading, PageHead } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { CRED_TYPE, KIND, yen } from "@/lib/labels";

type Dash = {
  today: string; dayStatus: string; lots: number; lotsToInspect: number; tradesConfirmed: number; tradesPending: number;
  amountTotal: number; aitaiShare: number; deliveriesOpen: number; adjustmentsOpen: number;
  alerts: { code: string; name: string; kind: string; cred_type: string; valid_to: string; days_left: number; ineligible_reason: string | null }[];
};

export default function Dashboard() {
  const { data, error, loading } = useData<Dash>("/api/dashboard");
  return (
    <>
      <PageHead title="Dashboard" sub={data ? `Ngày nghiệp vụ ${data.today}` : undefined}>
        {data && <Badge tone={data.dayStatus === "LOCKED" ? "red" : "green"}>{data.dayStatus === "LOCKED" ? "Ngày đã khóa" : "Ngày đang mở"}</Badge>}
      </PageHead>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <>
          <div className="grid grid-4">
            <Kpi v={data.lots} l="Lô tiếp nhận hôm nay" href="/lots" sub={`${data.lotsToInspect} lô chờ thẩm định`} />
            <Kpi v={data.tradesConfirmed} l="Giao dịch đã xác nhận" href="/trades" sub={`${data.tradesPending} giao dịch chờ xác nhận`} />
            <Kpi v={yen(data.amountTotal)} l="Giá trị giao dịch hôm nay" sub={`相対 chiếm ${data.aitaiShare}% giá trị`} />
            <Kpi v={data.deliveriesOpen} l="Giao dịch chưa giao xong" href="/deliveries" />
            <Kpi v={data.adjustmentsOpen} l="Phiếu điều chỉnh chờ duyệt" href="/adjustments" />
          </div>
          <div className="card mt">
            <h2>Cảnh báo tư cách tham gia (FR-PARTY-03)</h2>
            <p className="muted small">Hết hiệu lực hoặc còn ≤ 30 ngày. Giao dịch với người mua đã mất hiệu lực sẽ bị từ chối khi xác nhận (BR-PERM-01).</p>
            <div className="tablewrap mt">
              <table>
                <thead><tr><th>Mã</th><th>Tên</th><th>Loại</th><th>Căn cứ</th><th>Hết hạn</th><th>Tình trạng</th></tr></thead>
                <tbody>
                  {data.alerts.map((a) => (
                    <tr key={a.code}>
                      <td>{a.code}</td><td className="wrap">{a.name}</td><td className="wrap">{KIND[a.kind]}</td><td className="wrap">{CRED_TYPE[a.cred_type]}</td><td>{a.valid_to}</td>
                      <td className="wrap">{a.ineligible_reason ? <Badge tone="red">{a.ineligible_reason}</Badge> : <Badge tone="amber">Còn {a.days_left} ngày</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="hint mt">
            Luồng chính của chợ là <b>giao dịch thỏa thuận (相対取引, ~90% giá trị)</b>; đấu giá (せり) chỉ ghi kết quả cuối do người điều hành xác nhận.
            Thẩm định chất lượng (目利き) luôn do người nhập – hệ thống không tự chấm điểm.
          </div>
        </>
      )}
    </>
  );
}

function Kpi({ v, l, sub, href }: { v: number | string; l: string; sub?: string; href?: string }) {
  const body = (<><div className="v">{v}</div><div className="l">{l}</div>{sub && <div className="muted small">{sub}</div>}</>);
  return <div className="card kpi">{href ? <Link href={href} style={{ color: "inherit" }}>{body}</Link> : body}</div>;
}
