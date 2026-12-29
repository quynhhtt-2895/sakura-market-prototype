-- Fixes from the second review (2026-12-29). Functions are replaced in place, so the grants set up
-- at the end of migration 007 keep applying.

-- =====================================================================================
-- 1. Business-day lock: no write may slip in while the day is being locked
-- =====================================================================================
-- lock_day takes this lock exclusively, every writer to a day takes it shared, so "lock" waits for
-- writes in flight and writes that start later see the day as locked.
create or replace function public.bizday_lock_key(p_date date) returns integer
language sql immutable as $$ select hashtext('bizday:' || p_date::text) $$;

create or replace function public.block_locked_day() returns trigger
language plpgsql as $$
declare d date;
begin
  d := case when tg_op = 'DELETE' then old.biz_date else new.biz_date end;
  perform pg_advisory_xact_lock_shared(public.bizday_lock_key(d));
  -- Note: an audit row written here would be rolled back by the exception below,
  -- so the blocked attempt is logged by the API layer (log_blocked_attempt) instead.
  if public.is_locked(d) or (tg_op <> 'INSERT' and public.is_locked(old.biz_date)) then
    raise exception 'BR-CLOSE-01: ngày nghiệp vụ % đã khóa, chỉ được điều chỉnh qua phiếu FORM-CORR-01', d;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function public.lock_day(p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  if p_date is null then raise exception 'Thiếu ngày cần khóa'; end if;
  if p_date > jst_today() then
    raise exception 'Không khóa trước một ngày trong tương lai (ngày nghiệp vụ hiện tại: %)', jst_today();
  end if;
  perform pg_advisory_xact_lock(bizday_lock_key(p_date));
  if is_locked(p_date) then raise exception 'Ngày % đã khóa', p_date; end if;
  select count(*) into n from trades where biz_date = p_date and status = 'PENDING';
  if n > 0 then raise exception 'Còn % giao dịch chờ xác nhận trong ngày %: xác nhận hoặc hủy trước khi khóa', n, p_date; end if;
  insert into business_days (biz_date, status, locked_by, locked_at) values (p_date, 'LOCKED', auth.uid(), now())
  on conflict (biz_date) do update set status = 'LOCKED', locked_by = auth.uid(), locked_at = now();
  perform write_audit('LOCK_DAY', 'business_day', p_date::text, jsonb_build_object('status', 'OPEN'),
    jsonb_build_object('status', 'LOCKED'));
end $$;

create or replace function public.create_lot(p_shipper text, p_item text, p_unit text, p_qty numeric)
returns bigint language plpgsql security definer set search_path = public as $$
declare lid bigint; d date := jst_today(); code text; v_qty numeric := round(p_qty, 2);
begin
  perform require_role(array['ROLE-INTAKE']);
  perform pg_advisory_xact_lock_shared(bizday_lock_key(d));
  if is_locked(d) then raise exception 'BR-CLOSE-01: ngày nghiệp vụ % đã khóa, không nhận thêm lô', d; end if;
  if coalesce(trim(p_shipper), '') = '' or coalesce(trim(p_item), '') = '' then
    raise exception 'Bắt buộc nhập chủ hàng và mặt hàng';
  end if;
  if v_qty is null or v_qty <= 0 then raise exception 'Số lượng phải lớn hơn 0'; end if;
  perform pg_advisory_xact_lock(hashtext('lot_code:' || d::text));
  code := 'L' || to_char(d, 'YYMMDD') || '-' ||
          lpad(((select count(*) from lots where biz_date = d) + 1)::text, 3, '0');
  insert into lots (lot_code, biz_date, shipper, item, unit, initial_qty, available_qty)
  values (code, d, trim(p_shipper), trim(p_item), coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'thùng'), v_qty, v_qty)
  returning id into lid;
  perform write_audit('CREATE', 'lot', code, null,
    jsonb_build_object('shipper', trim(p_shipper), 'item', trim(p_item), 'qty', v_qty));
  return lid;
end $$;

-- =====================================================================================
-- 2. BR-LOT-02 also holds after adjustments
-- =====================================================================================
-- What a lot can still give: its initial quantity minus the CURRENT quantity (after adjustments) of
-- its confirmed trades. lots.available_qty does not know about adjustments, and cannot be updated
-- for a lot of a locked day.
create or replace function public.lot_remaining(p_lot bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select l.initial_qty - coalesce((select sum(v.final_qty) from v_trade_delivery v
                                   join trades t on t.id = v.trade_id where t.lot_id = l.id), 0)
  from lots l where l.id = p_lot
$$;

create or replace function public.confirm_trade(p_trade bigint)
returns void language plpgsql security definer set search_path = public as $$
declare t trades; l lots; why text; remaining numeric;
begin
  perform require_role(array['ROLE-TRADE']);
  select * into t from trades where id = p_trade for update;
  if not found then raise exception 'Không tìm thấy giao dịch %', p_trade; end if;
  if t.status <> 'PENDING' then raise exception 'Giao dịch không ở trạng thái chờ xác nhận'; end if;
  why := eligibility_reason(t.buyer_id, jst_today());
  if why is not null then raise exception 'Từ chối xác nhận – người mua: %', why; end if;
  select * into l from lots where id = t.lot_id for update;
  if l.status not in ('INSPECTED','PUBLISHED','CONFIRMED') then
    raise exception 'Lô % chưa thẩm định, chưa được giao dịch', l.lot_code;
  end if;
  -- An approved increase of another trade uses up the lot too; a decrease does not free quantity
  -- in the prototype (the stricter of the two figures applies).
  remaining := least(l.available_qty, lot_remaining(l.id));
  if remaining < t.qty then
    raise exception 'Từ chối xác nhận – 数量不足: lô % còn %, yêu cầu %', l.lot_code, remaining, t.qty;
  end if;
  update lots set available_qty = available_qty - t.qty, status = 'CONFIRMED' where id = l.id;
  update trades set status = 'CONFIRMED', confirmed_by = auth.uid(), confirmed_at = now() where id = p_trade;
  perform write_audit('CONFIRM', 'trade', t.trade_code, jsonb_build_object('status', 'PENDING', 'lot_available', l.available_qty),
    jsonb_build_object('status', 'CONFIRMED', 'lot_available', l.available_qty - t.qty));
end $$;

create or replace function public.create_trade(
  p_type text, p_lot bigint, p_buyer bigint, p_qty numeric, p_price integer, p_confirm boolean)
returns bigint language plpgsql security definer set search_path = public as $$
declare tid bigint; d date := jst_today(); code text; buyer_kind text; v_qty numeric := round(p_qty, 2);
begin
  perform require_role(array['ROLE-TRADE']);
  if p_type is null or p_type not in ('AITAI','SERI') then raise exception 'Loại giao dịch không hợp lệ'; end if;
  if v_qty is null or v_qty <= 0 then raise exception 'Số lượng phải lớn hơn 0'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Đơn giá phải lớn hơn 0'; end if;
  if not exists (select 1 from lots where id = p_lot) then raise exception 'Không tìm thấy lô %', p_lot; end if;
  select kind into buyer_kind from participants where id = p_buyer;
  if not found then raise exception 'Không tìm thấy người mua %', p_buyer; end if;
  if buyer_kind = 'WHOLESALER' then
    raise exception 'Đơn vị bán buôn (卸売業者) là bên bán, không thể là người mua';
  end if;
  perform pg_advisory_xact_lock(hashtext('trade_code:' || d::text));
  code := (case p_type when 'AITAI' then 'A' else 'S' end) || to_char(d, 'YYMMDD') || '-' ||
          lpad(((select count(*) from trades where biz_date = d) + 1)::text, 4, '0');
  insert into trades (trade_code, trade_type, biz_date, lot_id, buyer_id, qty, unit_price, result_time)
  values (code, p_type, d, p_lot, p_buyer, v_qty, p_price, case when p_type = 'SERI' then now() end)
  returning id into tid;
  perform write_audit('CREATE', 'trade', code, null,
    jsonb_build_object('type', p_type, 'lot_id', p_lot, 'buyer_id', p_buyer, 'qty', v_qty, 'unit_price', p_price));
  if p_confirm then perform confirm_trade(tid); end if;
  return tid;
end $$;

-- Approval: (a) a quantity increase must fit in the lot; (b) the delta is booked on the current
-- business day, so nothing is approved while that day is locked.
create or replace function public.decide_adjustment(p_adj bigint, p_decision text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a adjustments; t trades; v v_trade_delivery; new_q numeric; new_p integer; new_amount bigint;
        l lots; remaining numeric; today date := jst_today();
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  if p_decision is null or p_decision not in ('APPROVED','REJECTED','MORE_INFO') then raise exception 'Quyết định không hợp lệ'; end if;
  select * into a from adjustments where id = p_adj for update;
  if not found then raise exception 'Không tìm thấy phiếu điều chỉnh %', p_adj; end if;
  if a.status not in ('REQUESTED','MORE_INFO') then raise exception 'Phiếu đã được xử lý'; end if;
  if a.requested_by = auth.uid() then raise exception 'Người duyệt phải khác người yêu cầu (02-08)'; end if;
  if a.status = 'MORE_INFO' and p_decision <> 'REJECTED' then
    raise exception 'Phiếu đang chờ người lập bổ sung thông tin: chỉ có thể từ chối, hoặc chờ bổ sung';
  end if;
  if p_decision <> 'APPROVED' and coalesce(trim(p_note), '') = '' then
    raise exception 'Bắt buộc nhập ghi chú khi từ chối hoặc yêu cầu bổ sung';
  end if;
  if p_decision = 'APPROVED' then
    perform pg_advisory_xact_lock_shared(bizday_lock_key(today));
    if is_locked(today) then
      raise exception 'Ngày nghiệp vụ % đã khóa: chênh lệch được ghi vào ngày hiện tại, hãy mở ngày nghiệp vụ kế tiếp rồi duyệt', today;
    end if;
    select * into t from trades where id = a.trade_id for update;
    if t.status <> 'CONFIRMED' then
      raise exception 'Giao dịch % không còn ở trạng thái đã xác nhận: không duyệt được, hãy từ chối phiếu', t.trade_code;
    end if;
    select * into l from lots where id = t.lot_id for update;
    select * into v from v_trade_delivery where trade_id = t.id;
    new_q := coalesce(a.new_qty, v.final_qty);
    new_p := coalesce(a.new_unit_price, v.final_unit_price);
    new_amount := round(new_q * new_p);
    if new_q = v.final_qty and new_p = v.final_unit_price then
      raise exception 'Giá trị đề nghị trùng với giá trị hiện tại: không còn gì để điều chỉnh, hãy từ chối phiếu';
    end if;
    remaining := lot_remaining(l.id);
    if new_q - v.final_qty > remaining then
      raise exception 'BR-LOT-02: lô % chỉ còn %, không đủ để tăng số lượng từ % lên %', l.lot_code, remaining, v.final_qty, new_q;
    end if;
    -- Original trade row stays untouched; only a delta record is added (FR-CORR-02).
    insert into trade_deltas (adjustment_id, trade_id, delta_qty, delta_amount)
    values (p_adj, t.id, new_q - v.final_qty, new_amount - v.final_amount);
    -- BR-DEL-03: "completed" holds only while delivered = settled quantity, so a quantity change reopens it.
    if new_q <> v.final_qty and v.completed_at is not null then
      delete from delivery_completions where trade_id = t.id;
      perform write_audit('DELIVERY_REOPENED', 'trade', t.trade_code,
        jsonb_build_object('final_qty', v.final_qty, 'completed_at', v.completed_at),
        jsonb_build_object('final_qty', new_q), 'Số lượng đổi theo phiếu điều chỉnh #' || p_adj);
    end if;
  end if;
  update adjustments set status = p_decision, decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(trim(coalesce(p_note, '')), '')
  where id = p_adj;
  perform write_audit(p_decision, 'adjustment', p_adj::text, jsonb_build_object('status', a.status),
    jsonb_build_object('status', p_decision), p_note);
end $$;

-- =====================================================================================
-- 3. Deliveries: quantity is kept to 2 decimals; a return after completion reopens the delivery
-- =====================================================================================
create or replace function public.record_delivery(p_trade bigint, p_qty numeric, p_exception text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v v_trade_delivery; nseq int; code text; ex text := nullif(trim(coalesce(p_exception, '')), '');
        v_qty numeric := round(p_qty, 2);
begin
  perform require_role(array['ROLE-DELIVERY']);
  perform 1 from trades where id = p_trade for update;   -- one delivery at a time per trade
  select * into v from v_trade_delivery where trade_id = p_trade;
  if not found then raise exception 'Chỉ giao hàng cho giao dịch đã xác nhận'; end if;
  if ex is not null and ex not in ('SHORT','OVER','RETURN','PARTIAL_CANCEL') then raise exception 'Loại ngoại lệ không hợp lệ'; end if;
  if v.completed_at is not null and ex is distinct from 'RETURN' then
    raise exception 'Giao dịch đã hoàn tất giao hàng (sau hoàn tất chỉ ghi được hàng trả lại)';
  end if;
  if v_qty is null or v_qty < 0 then raise exception 'Số lượng không hợp lệ'; end if;
  if v_qty = 0 and ex is distinct from 'SHORT' then
    raise exception 'Số lượng phải lớn hơn 0 (chỉ ngoại lệ giao thiếu mới được ghi 0)';
  end if;
  if ex is not null and coalesce(trim(p_reason), '') = '' then
    raise exception 'Ngoại lệ bắt buộc có lý do (FR-DEL-03)';
  end if;
  if (ex is null or ex = 'SHORT') and v.delivered_qty + v_qty > v.final_qty then
    raise exception 'Vượt số lượng giao dịch (còn %). Nếu thực tế giao thừa, chọn ngoại lệ OVER', v.final_qty - v.delivered_qty;
  end if;
  if ex = 'RETURN' and v_qty > v.delivered_qty then
    raise exception 'Số lượng trả lại (%) lớn hơn số đã giao (%)', v_qty, v.delivered_qty;
  end if;
  if ex = 'PARTIAL_CANCEL' and v_qty > v.final_qty - v.delivered_qty then
    raise exception 'Số lượng hủy một phần (%) lớn hơn phần chưa giao (%)', v_qty, v.final_qty - v.delivered_qty;
  end if;
  select coalesce(max(seq), 0) + 1 into nseq from deliveries where trade_id = p_trade;
  insert into deliveries (trade_id, seq, qty, exception_type, reason)
  values (p_trade, nseq, v_qty, ex, nullif(trim(coalesce(p_reason, '')), ''));
  select trade_code into code from trades where id = p_trade;
  perform write_audit('DELIVER', 'trade', code, null,
    jsonb_build_object('seq', nseq, 'qty', v_qty, 'exception', ex), p_reason);
  -- BR-DEL-03: after a return the delivered quantity no longer equals the settled quantity.
  if v.completed_at is not null then
    delete from delivery_completions where trade_id = p_trade;
    perform write_audit('DELIVERY_REOPENED', 'trade', code,
      jsonb_build_object('completed_at', v.completed_at), jsonb_build_object('returned_qty', v_qty),
      'Hàng trả lại sau khi đã hoàn tất giao');
  end if;
end $$;

-- =====================================================================================
-- 4. Rule versions (GOV-RULE-01)
-- =====================================================================================
-- "At most 4 changes a year" counts every version that was ever approved for that year, also the
-- ones rolled back later, and two approvals at the same moment are counted one after the other.
create or replace function public.approve_rule(p_rule bigint)
returns void language plpgsql security definer set search_path = public as $$
declare r rule_versions; n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  select * into r from rule_versions where id = p_rule for update;
  if not found then raise exception 'Không tìm thấy phiên bản biểu phí %', p_rule; end if;
  if r.status <> 'DRAFT' then raise exception 'Chỉ duyệt được bản nháp'; end if;
  if r.maker = auth.uid() then raise exception 'Người duyệt (checker) phải khác người soạn (maker)'; end if;
  if r.effective_from <= jst_today() then
    raise exception 'GOV-RULE-01: ngày hiệu lực % đã đến hoặc đã qua – không duyệt hồi tố, hãy soạn bản nháp mới', r.effective_from;
  end if;
  perform pg_advisory_xact_lock(hashtext('rule_year:' || extract(year from r.effective_from)::int::text));
  select count(*) into n from rule_versions
  where status in ('APPROVED','ROLLED_BACK') and extract(year from effective_from) = extract(year from r.effective_from);
  if n >= 4 then raise exception 'GOV-RULE-01: đã có % lần thay đổi trong năm %, tối đa 4', n, extract(year from r.effective_from); end if;
  update rule_versions set status = 'APPROVED', checker = auth.uid(), approved_at = now() where id = p_rule;
  perform write_audit('APPROVE', 'rule_version', r.version_no, jsonb_build_object('status', 'DRAFT'),
    jsonb_build_object('status', 'APPROVED'));
end $$;

-- A version already in force has been used for periods in the past: taking it back would change those
-- results on the next run. Only a version that has not started yet can be rolled back.
create or replace function public.rollback_rule(p_rule bigint, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare r rule_versions;
begin
  perform require_role(array['ROLE-RULE-ADMIN']);
  select * into r from rule_versions where id = p_rule for update;
  if not found then raise exception 'Không tìm thấy phiên bản biểu phí %', p_rule; end if;
  if r.status <> 'APPROVED' then raise exception 'Chỉ rollback được phiên bản đã duyệt'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do rollback'; end if;
  if r.effective_from <= jst_today() then
    raise exception 'GOV-RULE-01: phiên bản % đã có hiệu lực từ % – không rollback hồi tố, hãy soạn phiên bản mới thay thế', r.version_no, r.effective_from;
  end if;
  update rule_versions set status = 'ROLLED_BACK' where id = p_rule;
  perform write_audit('ROLLBACK', 'rule_version', r.version_no, jsonb_build_object('status', 'APPROVED'),
    jsonb_build_object('status', 'ROLLED_BACK'), p_reason);
end $$;

-- =====================================================================================
-- 5. Credentials (FIG-010): an expired credential is renewed through EXPIRED → REVIEW → ACTIVE
-- =====================================================================================
create or replace function public.set_credential_status(p_cred bigint, p_status text, p_valid_to date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare old_row credentials;
begin
  perform require_role(array['ROLE-SETTLEMENT','ROLE-SYS-ADMIN']);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do'; end if;
  if p_status is null or p_status not in ('ACTIVE','SUSPENDED','EXPIRED','REVIEW') then
    raise exception 'Trạng thái tư cách không hợp lệ';
  end if;
  select * into old_row from credentials where id = p_cred for update;
  if not found then raise exception 'Không tìm thấy tư cách'; end if;
  if old_row.status = p_status and p_status = 'ACTIVE' and old_row.valid_to < jst_today() then
    raise exception 'Tư cách đã hết hạn từ %: gia hạn phải qua EXPIRED → REVIEW → ACTIVE (FIG-010)', old_row.valid_to;
  end if;
  if not (
    (old_row.status = 'ACTIVE' and p_status in ('SUSPENDED','EXPIRED')) or
    (old_row.status = 'SUSPENDED' and p_status in ('ACTIVE','EXPIRED')) or
    (old_row.status = 'EXPIRED' and p_status = 'REVIEW') or
    (old_row.status = 'REVIEW' and p_status in ('ACTIVE','EXPIRED')) or
    (old_row.status = p_status and p_valid_to is not null)) then
    raise exception 'Không cho phép chuyển trạng thái % → % (FIG-010)', old_row.status, p_status;
  end if;
  if coalesce(p_valid_to, old_row.valid_to) < old_row.valid_from then
    raise exception 'Ngày hết hạn mới phải từ ngày bắt đầu hiệu lực (%) trở đi', old_row.valid_from;
  end if;
  update credentials set status = p_status, valid_to = coalesce(p_valid_to, valid_to), updated_at = now()
  where id = p_cred;
  perform write_audit('STATUS_CHANGE', 'credential', p_cred::text, to_jsonb(old_row),
    (select to_jsonb(c) from credentials c where id = p_cred), p_reason);
end $$;

-- =====================================================================================
-- 6. Privileges for the two new helpers (internal: not callable by clients)
-- =====================================================================================
revoke all on function public.bizday_lock_key(date) from public, anon, authenticated;
revoke all on function public.lot_remaining(bigint) from public, anon, authenticated;
grant execute on function public.bizday_lock_key(date), public.lot_remaining(bigint) to service_role;

notify pgrst, 'reload schema';
