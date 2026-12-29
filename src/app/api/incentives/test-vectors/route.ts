import { must, withAuth } from "@/lib/api-handler";

// DS-INC-EDGE-01 (Appendix C.3), run against the functions the batch itself uses.
// Formula (BR-INC-01): floor(eligible × rate × 110/100); paid after the due date or unpaid → 0.
const VECTORS = [
  { id: "BR-INC-01 (đúng hạn)", label: "Trả đúng ngày hạn vẫn là đúng hạn", eligible: 1_000_000, rate: 0.005, due: "2026-11-10", paid: "2026-11-10", expected: 5500 },
  { id: "INC-EDGE-03", label: "Số lẻ sau hệ số 110/100 → làm tròn xuống JPY", eligible: 123_457, rate: 0.005, due: "2026-11-10", paid: "2026-11-05", expected: 679 },
  { id: "BR-INC-01 (quá hạn)", label: "Trả trễ 1 ngày, không ân hạn → 0", eligible: 1_000_000, rate: 0.005, due: "2026-11-10", paid: "2026-11-11", expected: 0 },
  { id: "BR-INC-01 (chưa trả)", label: "Chưa thanh toán → 0", eligible: 500_000, rate: 0.005, due: "2026-11-10", paid: null, expected: 0 },
];

const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export const GET = withAuth(async ({ supabase }) => {
  const rows = await Promise.all(
    VECTORS.map(async (v) => {
      const actual = Number(must(await supabase.rpc("calc_incentive", {
        p_eligible: v.eligible, p_rate: v.rate, p_due: v.due, p_paid: v.paid,
      })));
      return { ...v, actual, pass: actual === v.expected };
    }),
  );

  // INC-EDGE-01, the part that can be tested: the version in force is applied. Checked at the
  // exact boundary of every approved version: on its effective date it applies, the day before the
  // previous one (or none) does.
  const versions = must(
    await supabase.from("rule_versions").select("id,version_no,effective_from").eq("status", "APPROVED").order("effective_from"),
  );
  const inForce = async (date: string) => {
    const id = must(await supabase.rpc("rule_in_force", { p_date: date }));
    return versions.find((v) => v.id === id)?.version_no ?? null;
  };
  const versionChecks = (
    await Promise.all(
      versions.map(async (v, i) => {
        const previous = i > 0 ? versions[i - 1].version_no : null;
        const eve = dayBefore(v.effective_from);
        const [onDay, onEve] = await Promise.all([inForce(v.effective_from), inForce(eve)]);
        return [
          { id: "INC-EDGE-01", label: `Đúng ngày hiệu lực của ${v.version_no}`, date: v.effective_from, expected: v.version_no, actual: onDay, pass: onDay === v.version_no },
          { id: "INC-EDGE-01", label: `Một ngày trước ngày hiệu lực của ${v.version_no}`, date: eve, expected: previous, actual: onEve, pass: onEve === previous },
        ];
      }),
    )
  ).flat();

  return {
    rows,
    versionChecks,
    notes: [
      "INC-EDGE-01: đề yêu cầu áp dụng đúng phiên bản khi tỷ lệ giao dịch vừa bằng ngưỡng tối thiểu, nhưng không định nghĩa ngưỡng nào. Prototype kiểm tra phần “áp dụng đúng phiên bản hiệu lực” tại đúng ngày biên; định nghĩa ngưỡng tối thiểu cần khách hàng xác nhận.",
      "INC-EDGE-02 (điều chỉnh sau khi chốt kỳ → chênh lệch ở kỳ sau) được kiểm bằng luồng thật: duyệt phiếu điều chỉnh cho giao dịch kỳ trước rồi chạy tính kỳ này – xem scripts/smoke-test-business-rules.mjs.",
    ],
  };
});
