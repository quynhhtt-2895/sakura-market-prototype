-- cancel_trade checked "already delivered" before the day lock, so cancelling a trade of a locked
-- day (always delivered in practice) reported the wrong rule and never reached BR-CLOSE-01 logging.
-- Check the lock first, and reject a missing trade instead of silently doing nothing.
create or replace function public.cancel_trade(p_trade bigint, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare t trades;
begin
  perform require_role(array['ROLE-TRADE']);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do hủy'; end if;
  select * into t from trades where id = p_trade for update;
  if not found then raise exception 'Không tìm thấy giao dịch %', p_trade; end if;
  if is_locked(t.biz_date) then
    raise exception 'BR-CLOSE-01: ngày nghiệp vụ % đã khóa, chỉ được điều chỉnh qua phiếu FORM-CORR-01', t.biz_date;
  end if;
  if t.status = 'CANCELLED' then raise exception 'Giao dịch đã hủy'; end if;
  if exists (select 1 from deliveries where trade_id = p_trade) then
    raise exception 'Đã có giao hàng: không hủy được, hãy lập phiếu điều chỉnh';
  end if;
  update trades set status = 'CANCELLED', cancel_reason = p_reason where id = p_trade;
  if t.status = 'CONFIRMED' then
    update lots set available_qty = available_qty + t.qty where id = t.lot_id;
  end if;
  perform write_audit('CANCEL', 'trade', t.trade_code, jsonb_build_object('status', t.status),
    jsonb_build_object('status', 'CANCELLED'), p_reason);
end $$;
