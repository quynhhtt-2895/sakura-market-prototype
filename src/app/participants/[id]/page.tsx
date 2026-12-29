"use client";
import Link from "next/link";
import { use, useState } from "react";
import { RoleNote, useCan } from "@/components/me-context";
import { Badge, credTone, Loading, Notice, PageHead, StaleNote, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { CRED_STATUS, CRED_TYPE, KIND, TRADE_STATUS, TRADE_TYPE, dt, yen } from "@/lib/labels";

type Cred = { id: number; cred_type: string; cred_no: string; valid_from: string; valid_to: string; status: string };
type Detail = {
  participant: { code: string; name: string; kind: string; phone: string; ineligible_reason: string | null };
  credentials: Cred[];
  trades: { id: number; trade_code: string; trade_type: string; biz_date: string; qty: number; amount: number; status: string }[];
  audit: { id: number; at: string; actor_email: string; action: string; before: Cred; after: Cred; reason: string }[];
};

// FIG-010 allowed transitions (enforced again in the DB).
const NEXT: Record<string, string[]> = { ACTIVE: ["SUSPENDED", "EXPIRED"], SUSPENDED: ["ACTIVE", "EXPIRED"], EXPIRED: ["REVIEW"], REVIEW: ["ACTIVE", "EXPIRED"] };

// SCR-04: profile with its single legal basis, status changes per FIG-010, history.
export default function ParticipantDetail({ params }: PageProps<"/participants/[id]">) {
  const { id } = use(params);
  const { data, error, loading, reload } = useData<Detail>(`/api/participants/${id}`);
  const { msg, busy, run } = useAction(reload);
  const mayChange = useCan()("set_credential_status");
  const [form, setForm] = useState<{ cred: number; status: string; validTo: string; reason: string } | null>(null);

  if (!data) return <Loading error={error} loading={loading} />;
  const p = data.participant;
  return (
    <>
      <PageHead title={`${p.code} – ${p.name}`} sub={KIND[p.kind]}>
        {p.ineligible_reason ? <Badge tone="red">Không được giao dịch: {p.ineligible_reason}</Badge> : <Badge tone="green">Được phép giao dịch hôm nay</Badge>}
      </PageHead>
      <Notice msg={msg} />
      <StaleNote error={error} />
      <div className="card">
        <h2>Căn cứ tham gia: {CRED_TYPE[data.credentials[0]?.cred_type]}</h2>
        <p className="muted small">
          {p.kind === "NAKAOROSHI" && "Đơn vị trung gian chỉ có Giấy phép (許可)."}
          {p.kind === "BAIBAI" && "Người tham gia mua bán chỉ có Chấp thuận (承認)."}
          {p.kind === "WHOLESALER" && "Đơn vị bán buôn tham gia theo đăng ký thị trường."}
          {p.kind === "KAIDASHI" && "Người mua tại chợ đăng ký tại điểm giao dịch."}
        </p>
        <div className="tablewrap mt">
          <table>
            <thead><tr><th>Số</th><th>Hiệu lực từ</th><th>Hết hạn</th><th>Trạng thái</th></tr></thead>
            <tbody>
              {data.credentials.map((c) => (
                <tr key={c.id}>
                  <td>{c.cred_no}</td><td>{c.valid_from}</td><td>{c.valid_to}</td>
                  <td><Badge tone={credTone(c.status, null)}>{CRED_STATUS[c.status]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* The transition buttons sit under the table, so they stay on screen on a phone. */}
        {mayChange && data.credentials.map((c) => (
          <div className="row mt" key={c.id}>
            {data.credentials.length > 1 && <span className="muted small">{c.cred_no}:</span>}
            {NEXT[c.status].map((s) => (
              <button key={s} className="btn btn-ghost btn-sm" onClick={() => setForm({ cred: c.id, status: s, validTo: "", reason: "" })}>→ {CRED_STATUS[s]}</button>
            ))}
            <button className="btn btn-ghost btn-sm" onClick={() => setForm({ cred: c.id, status: c.status, validTo: c.valid_to, reason: "" })}>Gia hạn</button>
          </div>
        ))}
        <RoleNote action="set_credential_status" what="đổi trạng thái / gia hạn tư cách" />
        {form && (
          <div className="card mt">
            <h3>Chuyển sang: {CRED_STATUS[form.status]}</h3>
            <div className="fields">
              <label>Ngày hết hạn mới (tuỳ chọn)<input type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></label>
              <label>Lý do (bắt buộc)<input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
            </div>
            <div className="row mt">
              <button className="btn" disabled={busy} onClick={async () => {
                if (await run("set_credential_status", { p_cred: form.cred, p_status: form.status, p_valid_to: form.validTo, p_reason: form.reason }, "Đã cập nhật trạng thái"))
                  setForm(null);
              }}>Xác nhận</button>
              <button className="btn btn-ghost" onClick={() => setForm(null)}>Hủy</button>
            </div>
          </div>
        )}
      </div>
      <div className="grid grid-2 mt">
        <div className="card tablewrap">
          <h2>Giao dịch gần đây (người mua)</h2>
          <table>
            <thead><tr><th>Mã GD</th><th>Ngày</th><th>Loại</th><th className="num">Giá trị</th><th>Trạng thái</th></tr></thead>
            <tbody>
              {data.trades.map((t) => (
                <tr key={t.id}><td><Link href={`/trades/${t.id}`}>{t.trade_code}</Link></td><td>{t.biz_date}</td><td>{TRADE_TYPE[t.trade_type]}</td><td className="num">{yen(t.amount)}</td><td>{TRADE_STATUS[t.status]}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card tablewrap">
          <h2>Lịch sử thay đổi tư cách (audit)</h2>
          <table>
            <thead><tr><th>Thời điểm</th><th>Người</th><th>Trước → Sau</th><th>Lý do</th></tr></thead>
            <tbody>
              {data.audit.map((a) => (
                <tr key={a.id}><td>{dt(a.at)}</td><td>{a.actor_email}</td><td>{a.before?.status} ({a.before?.valid_to}) → {a.after?.status} ({a.after?.valid_to})</td><td className="wrap">{a.reason}</td></tr>
              ))}
              {!data.audit.length && <tr><td colSpan={4} className="muted">Chưa có thay đổi</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
