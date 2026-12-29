import { PageHead } from "@/components/ui";
import { TradeEntryForm } from "@/components/trade-entry-form";

// SCR-13: record the final せり result only (FR-SERI-01/02).
export default function SeriPage() {
  return (
    <>
      <PageHead title="Ghi kết quả đấu giá (せり)" sub="Luồng phụ. Chỉ ghi kết quả cuối cùng đã được người điều hành xác nhận tại sàn (FORM-SERI-01)." />
      <div className="hint">
        Hệ thống <b>không nhận dạng ký hiệu tay (手やり) hay ký hiệu riêng của chợ (符丁)</b>, không có OCR hay suy luận kết quả (SCOPE-OUT-02).
        Người điều hành diễn giải tại sàn rồi nhập người trúng, số lượng, đơn giá; thời điểm và người xác nhận được lưu tự động.
      </div>
      <TradeEntryForm type="SERI" />
    </>
  );
}
