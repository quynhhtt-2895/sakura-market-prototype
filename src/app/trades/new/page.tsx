import { PageHead } from "@/components/ui";
import { TradeEntryForm } from "@/components/trade-entry-form";

// SCR-10: the most used screen – 相対取引 is the market's main flow (~90% of value).
export default function NewAitaiPage() {
  return (
    <>
      <PageHead title="Nhập & xác nhận giao dịch thỏa thuận (相対取引)" sub="Luồng chính của chợ. Nhập bằng bàn phím: Tab chuyển ô, Enter để xác nhận." />
      <div className="hint">
        Khi xác nhận, hệ thống kiểm tra tại đúng thời điểm đó: (1) tư cách của người mua còn hiệu lực – 許可 / 承認 / đăng ký (BR-PERM-01);
        (2) lô còn đủ số lượng (BR-LOT-02). Không đạt thì từ chối, hiện lý do và <b>không tạo giao dịch</b>.
      </div>
      <TradeEntryForm type="AITAI" />
    </>
  );
}
