"use client";
import { useState } from "react";
import { RoleGate, RoleNote, useCan } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { RULE_STATUS, dt } from "@/lib/labels";

type Rule = { id: number; version_no: string; rate: number; effective_from: string; status: string; note: string | null; maker_email: string; checker_email: string; approved_at: string | null };

const EMPTY = { p_version: "", p_rate: "", p_effective: "", p_note: "" };

// SCR-22/23: 完納奨励金 rate versions with maker-checker, max 4 approvals a year, rollback (GOV-RULE-01).
export default function RulesPage() {
  const { data, error, loading, reload } = useData<{ rows: Rule[] }>("/api/rules");
  const { msg, busy, run } = useAction(reload);
  const allowed = useCan();
  const [f, setF] = useState(EMPTY);
  const [reasons, setReasons] = useState<Record<number, string>>({});

  return (
    <>
      <PageHead title="Biểu phí 完納奨励金 (交付率)" sub="Người lập (ROLE-RULE-ADMIN) khác người duyệt (ROLE-SETTLEMENT). Tối đa 4 lần duyệt mỗi năm. Ngày hiệu lực phải còn ở tương lai, cả khi lập và khi duyệt." />
      <Notice msg={msg} />
      <RoleGate action="create_rule_draft" what="lập nháp và rollback biểu phí">
        <div className="card">
          <h2>Tạo phiên bản nháp</h2>
          <div className="fields">
            <label>Mã phiên bản<input placeholder="VD: R2027.2" value={f.p_version} onChange={(e) => setF({ ...f, p_version: e.target.value })} /></label>
            <label>Tỷ lệ 交付率 (0–1)<input type="number" step="0.0001" placeholder="0.0055" value={f.p_rate} onChange={(e) => setF({ ...f, p_rate: e.target.value })} /></label>
            <label>Hiệu lực từ (ngày 1 của tháng)<input type="date" value={f.p_effective} onChange={(e) => setF({ ...f, p_effective: e.target.value })} /></label>
            <label>Ghi chú<input value={f.p_note} onChange={(e) => setF({ ...f, p_note: e.target.value })} /></label>
          </div>
          <p className="muted small">Giả định của prototype: biểu phí đổi vào ngày 1 của tháng, để một kỳ tính thưởng chỉ dùng một phiên bản. Cần khách hàng xác nhận.</p>
          <button className="btn mt" disabled={busy} onClick={async () => {
            if (await run("create_rule_draft", { ...f, p_rate: f.p_rate ? Number(f.p_rate) : null }, `Đã tạo nháp ${f.p_version}`)) setF(EMPTY);
          }}>Lưu nháp</button>
        </div>
      </RoleGate>
      <RoleNote action="approve_rule" what="duyệt biểu phí" />
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card mt tablewrap">
          <table>
            <thead><tr><th>Phiên bản</th><th className="num">交付率</th><th>Hiệu lực từ</th><th>Trạng thái</th><th>Người lập</th><th>Người duyệt</th><th>Ghi chú</th><th>Thao tác</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.version_no}</b></td>
                  <td className="num">{(Number(r.rate) * 100).toFixed(2)}%</td>
                  <td>{r.effective_from}</td>
                  <td><Badge tone={r.status === "APPROVED" ? "green" : r.status === "DRAFT" ? "amber" : "gray"}>{RULE_STATUS[r.status]}</Badge></td>
                  <td>{r.maker_email}</td>
                  <td>{r.checker_email}{r.approved_at && <div className="muted small">{dt(r.approved_at)}</div>}</td>
                  <td className="wrap">{r.note}</td>
                  <td>
                    {r.status === "DRAFT" && allowed("approve_rule") && (
                      <button className="btn btn-sm" disabled={busy} onClick={() => run("approve_rule", { p_rule: r.id }, `Đã duyệt ${r.version_no}`)}>Duyệt</button>
                    )}
                    {r.status === "APPROVED" && allowed("rollback_rule") && (
                      <div className="row">
                        <input placeholder="Lý do rollback" aria-label={`Lý do rollback ${r.version_no}`} value={reasons[r.id] ?? ""} onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })} />
                        <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => run("rollback_rule", { p_rule: r.id, p_reason: reasons[r.id] ?? "" }, `Đã rollback ${r.version_no}`)}>Rollback</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
