"use client";
import { useState } from "react";
import { RoleNote, useCan } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { dt, yen } from "@/lib/labels";

type Result = {
  id: number; eligible_amount: number; on_time: boolean; rate: number | null; amount: number; is_delta: boolean; note: string | null; run_at: string;
  participants: { code: string; name: string }; rule_versions: { version_no: string } | null;
};
type Payment = { id: number; due_date: string; paid_date: string | null; participants: { code: string; name: string } };
type Vector = { id: string; label: string; eligible: number; rate: number; due: string; paid: string | null; expected: number; actual: number; pass: boolean };
type VersionCheck = { id: string; label: string; date: string; expected: string | null; actual: string | null; pass: boolean };

const Verdict = ({ pass }: { pass: boolean }) => <Badge tone={pass ? "green" : "red"}>{pass ? "PASS" : "FAIL"}</Badge>;

// SCR-24: 完納奨励金 batch (BR-INC-01: floor(eligible × rate × 110/100), late or unpaid → 0) + DS-INC-EDGE-01 vectors.
export default function IncentivesPage() {
  const [picked, setPicked] = useState("");
  const { data, error, loading, reload } = useData<{ period: string; rows: Result[]; payments: Payment[] }>(`/api/incentives${picked ? `?period=${picked}` : ""}`);
  const period = picked || data?.period || "";
  const vectors = useData<{ rows: Vector[]; versionChecks: VersionCheck[]; notes: string[] }>("/api/incentives/test-vectors");
  const { msg, busy, run } = useAction(reload);
  const allowed = useCan();
  const total = data?.rows.reduce((s, r) => s + Number(r.amount), 0) ?? 0;

  return (
    <>
      <PageHead title="Tính 完納奨励金" sub="Chạy lại cùng kỳ sẽ thay kết quả cũ. Điều chỉnh thuộc kỳ trước được tính thành dòng chênh lệch ở kỳ sau, theo biểu phí của kỳ gốc.">
        <input type="month" value={period} onChange={(e) => setPicked(e.target.value)} aria-label="Kỳ" />
        {allowed("run_incentive") && (
          <button className="btn" disabled={busy || !period} onClick={() => run("run_incentive", { p_period: period }, `Đã tính kỳ ${period}`)}>Chạy tính kỳ {period}</button>
        )}
      </PageHead>
      <RoleNote action="run_incentive" what="chạy tính 完納奨励金" />
      <Notice msg={msg} />
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="grid grid-2">
          <div className="card tablewrap">
            <h2>Kết quả · tổng {yen(total)}</h2>
            <table>
              <thead><tr><th>Người mua</th><th className="num">Giá trị đủ điều kiện</th><th>Đúng hạn</th><th>Phiên bản</th><th className="num">Tiền thưởng</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.participants.code} {r.participants.name}{r.is_delta && <> <Badge tone="blue">chênh lệch</Badge></>}{r.note && <div className="muted small">{r.note}</div>}</td>
                    <td className="num">{yen(r.eligible_amount)}</td>
                    <td>{r.on_time ? <Badge tone="green">Có</Badge> : <Badge tone="red">Không</Badge>}</td>
                    <td>{r.rule_versions?.version_no ?? "—"}{r.rate !== null && <span className="muted small"> ({(Number(r.rate) * 100).toFixed(2)}%)</span>}</td>
                    <td className="num"><b>{yen(r.amount)}</b></td>
                  </tr>
                ))}
                {!data.rows.length && <tr><td colSpan={5} className="muted">Chưa chạy tính cho kỳ này</td></tr>}
              </tbody>
            </table>
            {data.rows[0] && <p className="muted small mt">Chạy lúc {dt(data.rows[0].run_at)}</p>}
          </div>
          <div className="card tablewrap">
            <h2>Thanh toán của kỳ (dữ liệu mẫu)</h2>
            <table>
              <thead><tr><th>Người mua</th><th>Hạn</th><th>Ngày trả</th><th></th></tr></thead>
              <tbody>
                {data.payments.map((p) => {
                  const late = p.paid_date !== null && p.paid_date > p.due_date;
                  return (
                    <tr key={p.id}>
                      <td>{p.participants.code} {p.participants.name}</td><td>{p.due_date}</td><td>{p.paid_date ?? "—"}</td>
                      <td>{p.paid_date ? <Badge tone={late ? "red" : "green"}>{late ? "Trễ hạn" : "Đúng hạn"}</Badge> : <Badge tone="gray">Chưa trả</Badge>}</td>
                    </tr>
                  );
                })}
                {!data.payments.length && <tr><td colSpan={4} className="muted">Không có dữ liệu thanh toán</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="card mt tablewrap">
        <h2>Kiểm tra công thức bằng test vector (DS-INC-EDGE-01)</h2>
        <Loading error={vectors.error} loading={vectors.loading && !vectors.data} />
        {vectors.data && (
          <>
            <table>
              <thead><tr><th>ID</th><th>Tình huống</th><th className="num">Giá trị</th><th className="num">Tỷ lệ</th><th>Hạn / ngày trả</th><th className="num">Kỳ vọng</th><th className="num">Thực tế (DB)</th><th></th></tr></thead>
              <tbody>
                {vectors.data.rows.map((v) => (
                  <tr key={v.id}>
                    <td>{v.id}</td><td className="wrap">{v.label}</td><td className="num">{yen(v.eligible)}</td><td className="num">{(v.rate * 100).toFixed(2)}%</td>
                    <td>{v.due} / {v.paid ?? "—"}</td><td className="num">{yen(v.expected)}</td><td className="num">{yen(v.actual)}</td>
                    <td><Verdict pass={v.pass} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h3 className="mt">Áp dụng đúng phiên bản biểu phí đang hiệu lực (INC-EDGE-01)</h3>
            <table>
              <thead><tr><th>ID</th><th>Tình huống</th><th>Ngày</th><th>Kỳ vọng</th><th>Thực tế (DB)</th><th></th></tr></thead>
              <tbody>
                {vectors.data.versionChecks.map((c) => (
                  <tr key={c.label}>
                    <td>{c.id}</td><td className="wrap">{c.label}</td><td>{c.date}</td>
                    <td>{c.expected ?? "chưa có phiên bản"}</td><td>{c.actual ?? "chưa có phiên bản"}</td>
                    <td><Verdict pass={c.pass} /></td>
                  </tr>
                ))}
                {!vectors.data.versionChecks.length && <tr><td colSpan={6} className="muted">Chưa có phiên bản biểu phí nào được duyệt</td></tr>}
              </tbody>
            </table>
            {vectors.data.notes.map((n) => <p key={n} className="muted small mt">{n}</p>)}
          </>
        )}
      </div>
    </>
  );
}
