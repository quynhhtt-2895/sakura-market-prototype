"use client";
import { useState } from "react";
import { Loading, PageHead } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { dt } from "@/lib/labels";

type Row = { id: number; at: string; actor_email: string | null; action: string; entity: string; entity_id: string | null; before: unknown; after: unknown; reason: string | null };

// Every entity and action the business functions write (see write_audit calls in supabase/migrations).
const ENTITIES = ["participant", "credential", "lot", "trade", "adjustment", "business_day", "rule_version", "incentive", "profile", "action", "system"];
const AUDIT_ACTIONS = [
  "CREATE", "CONFIRM", "CANCEL", "STATUS_CHANGE", "INSPECT", "PUBLISH",
  "REQUEST", "APPROVED", "REJECTED", "MORE_INFO", "SUPPLEMENT",
  "DELIVER", "DELIVERY_COMPLETE", "DELIVERY_REOPENED",
  "LOCK_DAY", "UNLOCK_DAY", "OPEN_DAY",
  "CREATE_DRAFT", "APPROVE", "ROLLBACK", "RUN_INCENTIVE", "ROLE_CHANGE", "DEMO_RESET",
];

// SCR-27: audit log search (FR-AUDIT-01/02). Append-only; written only by DB functions.
export default function AuditPage() {
  const [q, setQ] = useState("");
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [applied, setApplied] = useState({ q: "", entity: "", action: "" });
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v)).toString();
  const { data, error, loading } = useData<{ rows: Row[] }>(`/api/audit${qs ? `?${qs}` : ""}`);

  return (
    <>
      <PageHead title="Nhật ký kiểm toán" sub="200 bản ghi mới nhất. Mọi thao tác ghi và mọi lần sửa bị chặn (ngày đã khóa) đều được lưu.">
        <form className="row" onSubmit={(e) => { e.preventDefault(); setApplied({ q, entity, action }); }}>
          <input placeholder="Mã đối tượng hoặc email" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Đối tượng">
            <option value="">Mọi đối tượng</option>
            {ENTITIES.map((x) => <option key={x}>{x}</option>)}
          </select>
          <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Thao tác">
            <option value="">Mọi thao tác</option>
            <option value="BLOCKED_DIRECT_EDIT">Bị chặn (ngày đã khóa)</option>
            {AUDIT_ACTIONS.map((x) => <option key={x}>{x}</option>)}
          </select>
          <button className="btn">Tìm</button>
        </form>
      </PageHead>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card tablewrap">
          <table>
            <thead><tr><th>Thời điểm</th><th>Người</th><th>Thao tác</th><th>Đối tượng</th><th>Trước → Sau</th><th>Lý do</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td>{dt(r.at)}</td><td>{r.actor_email ?? "—"}</td><td>{r.action}</td><td>{r.entity} {r.entity_id}</td>
                  <td className="wrap small">{r.before ? JSON.stringify(r.before) : "—"} → {r.after ? JSON.stringify(r.after) : "—"}</td>
                  <td className="wrap">{r.reason}</td>
                </tr>
              ))}
              {!data.rows.length && <tr><td colSpan={6} className="muted">Không có bản ghi khớp bộ lọc (dữ liệu mẫu nạp thẳng vào DB, không qua nhật ký)</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
