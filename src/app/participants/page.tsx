"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useCan } from "@/components/me-context";
import { Badge, credTone, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { CRED_STATUS, CRED_TYPE, KIND } from "@/lib/labels";

type P = { id: number; code: string; name: string; kind: string; cred_type: string; cred_no: string; valid_to: string; cred_status: string; ineligible_reason: string | null; days_left: number };

// SCR-03 + registration part of SCR-04 (FR-PARTY-01, FT-05/06/09).
export default function ParticipantsPage() {
  const [filter, setFilter] = useState({ kind: "", status: "", eligible: "" });
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useData<{ rows: P[] }>(`/api/participants${qs ? `?${qs}` : ""}`);
  const [open, setOpen] = useState(false);
  const allowed = useCan();
  const pick = (key: keyof typeof filter) => (e: { target: { value: string } }) => setFilter({ ...filter, [key]: e.target.value });

  return (
    <>
      <PageHead title="Người tham gia & tư cách" sub="4 loại người tham gia, mỗi loại một căn cứ pháp lý riêng – 許可 (仲卸) và 承認 (売買参加者) không gộp chung (02-08)">
        <select value={filter.kind} onChange={pick("kind")} aria-label="Lọc loại">
          <option value="">Tất cả loại</option>
          {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={filter.status} onChange={pick("status")} aria-label="Lọc trạng thái tư cách">
          <option value="">Mọi trạng thái tư cách</option>
          {Object.entries(CRED_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={filter.eligible} onChange={pick("eligible")} aria-label="Lọc theo quyền giao dịch hôm nay">
          <option value="">Giao dịch hôm nay: tất cả</option>
          <option value="1">Được phép</option>
          <option value="0">Không được phép</option>
        </select>
        {allowed("create_participant") && <button className="btn" onClick={() => setOpen(!open)}>{open ? "Đóng" : "+ Đăng ký người tham gia"}</button>}
      </PageHead>
      {open && <NewParticipant onDone={() => { setOpen(false); reload(); }} />}
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card tablewrap">
          <table>
            <thead><tr><th>Mã</th><th>Tên</th><th>Loại</th><th>Căn cứ tham gia</th><th>Số</th><th>Hết hạn</th><th>Trạng thái</th><th>Giao dịch hôm nay?</th></tr></thead>
            <tbody>
              {data.rows.map((p) => (
                <tr key={p.id}>
                  <td><Link href={`/participants/${p.id}`}>{p.code}</Link></td>
                  <td className="wrap">{p.name}</td><td className="wrap">{KIND[p.kind]}</td><td className="wrap">{CRED_TYPE[p.cred_type]}</td><td>{p.cred_no}</td><td>{p.valid_to}</td>
                  <td className="wrap"><Badge tone={credTone(p.cred_status, null)}>{CRED_STATUS[p.cred_status]}</Badge></td>
                  <td className="wrap">{p.ineligible_reason ? <Badge tone="red">Không – {p.ineligible_reason}</Badge> : <Badge tone="green">Được phép</Badge>}</td>
                </tr>
              ))}
              {!data.rows.length && <tr><td colSpan={8} className="muted">Không có người tham gia khớp bộ lọc</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function NewParticipant({ onDone }: { onDone: () => void }) {
  const { msg, busy, run } = useAction();
  const [f, setF] = useState({ p_code: "", p_name: "", p_kind: "NAKAOROSHI", p_phone: "", p_cred_no: "", p_valid_from: "", p_valid_to: "" });
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const basis = { WHOLESALER: "MARKET_REG", NAKAOROSHI: "PERMIT", BAIBAI: "APPROVAL", KAIDASHI: "SITE_REG" }[f.p_kind]!;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run("create_participant", f, `Đã đăng ký ${f.p_code}`)) onDone();
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2>Đăng ký người tham gia</h2>
      <Notice msg={msg} />
      <form className="form" onSubmit={submit}>
        <div className="fields">
          <label>Mã<input value={f.p_code} onChange={set("p_code")} required placeholder="VD: N10" /></label>
          <label>Tên<input value={f.p_name} onChange={set("p_name")} required /></label>
          <label>Loại người tham gia
            <select value={f.p_kind} onChange={set("p_kind")}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label>Điện thoại<input value={f.p_phone} onChange={set("p_phone")} /></label>
        </div>
        <div className="hint">Căn cứ tham gia được xác định theo loại: <b>{CRED_TYPE[basis]}</b>. Hệ thống từ chối nếu gán sai loại căn cứ, và từ chối mã đã tồn tại.</div>
        <div className="fields">
          <label>Số {CRED_TYPE[basis]}<input value={f.p_cred_no} onChange={set("p_cred_no")} required /></label>
          <label>Hiệu lực từ<input type="date" value={f.p_valid_from} onChange={set("p_valid_from")} required /></label>
          <label>Hết hạn<input type="date" value={f.p_valid_to} onChange={set("p_valid_to")} required /></label>
        </div>
        <div><button className="btn" disabled={busy}>Lưu</button></div>
      </form>
    </div>
  );
}
