// Display labels: Vietnamese first, the Japanese business term kept for traceability (E.1 glossary).

export const KIND: Record<string, string> = {
  WHOLESALER: "Đơn vị bán buôn (卸売業者)",
  NAKAOROSHI: "Đơn vị trung gian (仲卸)",
  BAIBAI: "Người tham gia mua bán (売買参加者)",
  KAIDASHI: "Người mua tại chợ (買出人)",
};

export const CRED_TYPE: Record<string, string> = {
  MARKET_REG: "Đăng ký thị trường",
  PERMIT: "Giấy phép (許可)",
  APPROVAL: "Chấp thuận (承認)",
  SITE_REG: "Đăng ký tại điểm giao dịch",
};

export const CRED_STATUS: Record<string, string> = {
  ACTIVE: "Hiệu lực (有効)",
  SUSPENDED: "Tạm dừng (一時停止)",
  EXPIRED: "Mất hiệu lực (失効)",
  REVIEW: "Thẩm định lại (再審査)",
};

export const LOT_STATUS: Record<string, string> = {
  RECEIVED: "Tiếp nhận (受付)",
  INSPECTED: "Đã thẩm định (下見済)",
  PUBLISHED: "Công bố (公開)",
  CONFIRMED: "Đã chốt (確定)",
  DELIVERED: "Giao xong (引渡し完了)",
};

export const TRADE_TYPE: Record<string, string> = { AITAI: "Thỏa thuận (相対)", SERI: "Đấu giá (せり)" };

export const TRADE_STATUS: Record<string, string> = {
  PENDING: "Chờ xác nhận (確認待ち)",
  CONFIRMED: "Đã xác nhận (確定)",
  CANCELLED: "Đã hủy (取消)",
};

export const ADJ_STATUS: Record<string, string> = {
  REQUESTED: "Chờ duyệt (申請中)",
  APPROVED: "Đã duyệt (承認)",
  REJECTED: "Từ chối (却下)",
  MORE_INFO: "Yêu cầu bổ sung (追加情報要求)",
};

export const EXCEPTION: Record<string, string> = {
  SHORT: "Giao thiếu",
  OVER: "Giao thừa",
  RETURN: "Trả lại",
  PARTIAL_CANCEL: "Hủy một phần",
};

export const RULE_STATUS: Record<string, string> = { DRAFT: "Nháp", APPROVED: "Đã duyệt", ROLLED_BACK: "Đã rollback" };

export const ROLE: Record<string, string> = {
  "ROLE-INTAKE": "Tiếp nhận lô",
  "ROLE-JUDGE": "Thẩm định (目利き)",
  "ROLE-TRADE": "Giao dịch",
  "ROLE-DELIVERY": "Giao hàng",
  "ROLE-SETTLEMENT": "Đối soát / phê duyệt",
  "ROLE-RULE-ADMIN": "Quản trị biểu phí",
  "ROLE-SYS-ADMIN": "Quản trị hệ thống",
};

export const yen = (n: number | string | null | undefined) =>
  n === null || n === undefined ? "—" : `¥${Number(n).toLocaleString("ja-JP")}`;

/** Signed amount for a difference: +¥1,200 / −¥800 / ¥0. */
export const yenDelta = (n: number | string) => {
  const v = Number(n);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}¥${Math.abs(v).toLocaleString("ja-JP")}`;
};

export const dt = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("vi-VN", { timeZone: "Asia/Tokyo", hour12: false }) : "—";
