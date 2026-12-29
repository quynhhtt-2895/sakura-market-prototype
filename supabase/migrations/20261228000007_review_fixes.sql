-- Fixes from the 2026-12-28 review of the prototype. One block per finding:
--   1. Access: inactive accounts read nothing, no anonymous access, audit log cannot be forged.
--   2. v_trade_delivery: returned goods are subtracted; current unit price and amount after adjustments.
--   3. Adjustments: the amount follows earlier approved changes; notes, "more info" round trip.
--   4. Deliveries: quantity / exception checks, missing-record guards.
--   5. Business day: no lock ahead of time, unlock with a reason (締め解除), open the next business day.
--   6. Rules and 完納奨励金: no retroactive approval, delta rows per original period.
--   7. Missing-record and input guards on the remaining functions.
--   8. demo_reset_data(): rebuilds the mock data with JST timestamps (also removes test records).

-- =====================================================================================
-- 1. Access
-- =====================================================================================
create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active)
$$;

-- Read policies used `using (true)`: a self-registered (inactive) account could read every table
-- straight from the Supabase API. Reading now needs an activated profile.
do $$
declare t text;
begin
  foreach t in array array['profiles','audit_log','participants','credentials','business_days','lots','trades',
                           'adjustments','trade_deltas','deliveries','delivery_completions','rule_versions',
                           'payments','incentive_results','app_settings']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_active_user()))',
                   t || '_read', t);
  end loop;
end $$;

-- RLS already denies writes (no write policy exists); the grants go too, so nothing depends on RLS alone.
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- BR-CLOSE-01 attempts are logged by the API after the rejection (the rejecting transaction rolls
-- back, so the trigger cannot log). The old version was callable with the anonymous key and stored
-- any text; this one needs an active account, accepts only a BR-CLOSE-01 rejection, and files the
-- entry under the trade / lot it was aimed at so it shows in that record's history.
drop function if exists public.log_blocked_attempt(text, text, text);
create function public.log_blocked_attempt(p_action text, p_target text, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
declare v_action text := left(coalesce(p_action, ''), 60); ent text := 'action'; ent_id text;
begin
  if not is_active_user() then raise exception 'Chưa đăng nhập hoặc tài khoản bị khóa'; end if;
  if p_detail is null or p_detail not like 'BR-CLOSE-01:%' then
    raise exception 'Chỉ ghi nhận lần sửa bị chặn bởi BR-CLOSE-01';
  end if;
  ent_id := v_action;
  if p_target ~ '^[0-9]{1,18}$' then
    if v_action in ('cancel_trade', 'confirm_trade') then
      select 'trade', t.trade_code into ent, ent_id from trades t where t.id = p_target::bigint;
    elsif v_action in ('create_trade', 'inspect_lot', 'publish_lot') then
      select 'lot', l.lot_code into ent, ent_id from lots l where l.id = p_target::bigint;
    end if;
    if ent is null then ent := 'action'; ent_id := v_action; end if;
  end if;
  perform write_audit('BLOCKED_DIRECT_EDIT', ent, ent_id, null, jsonb_build_object('action', v_action), left(p_detail, 300));
end $$;

-- =====================================================================================
-- 2. Delivery progress and current values of a confirmed trade
-- =====================================================================================
-- delivered_qty: normal, SHORT and OVER deliveries add; RETURN subtracts; PARTIAL_CANCEL only records
-- that part of the trade will not be delivered (the quantity itself is corrected by an adjustment).
create or replace view public.v_trade_delivery with (security_invoker = true) as
select t.id as trade_id,
       t.qty + coalesce((select sum(d.delta_qty) from public.trade_deltas d where d.trade_id = t.id), 0) as final_qty,
       coalesce((select sum(case dl.exception_type when 'RETURN' then -dl.qty when 'PARTIAL_CANCEL' then 0 else dl.qty end)
                 from public.deliveries dl where dl.trade_id = t.id), 0) as delivered_qty,
       (select count(*) from public.deliveries dl where dl.trade_id = t.id and dl.exception_type is not null) as exception_count,
       (select c.completed_at from public.delivery_completions c where c.trade_id = t.id) as completed_at,
       coalesce((select a.new_unit_price from public.adjustments a
                 where a.trade_id = t.id and a.status = 'APPROVED' and a.new_unit_price is not null
                 order by a.decided_at desc, a.id desc limit 1), t.unit_price) as final_unit_price,
       t.amount + coalesce((select sum(d.delta_amount) from public.trade_deltas d where d.trade_id = t.id), 0) as final_amount
from public.trades t where t.status = 'CONFIRMED';

-- =====================================================================================
-- 3. Adjustments (FR-CORR-01/02)
-- =====================================================================================
create or replace function public.request_adjustment(
  p_trade bigint, p_reason text, p_evidence text, p_new_qty numeric, p_new_price integer)
returns bigint language plpgsql security definer set search_path = public as $$
declare aid bigint; t trades; v v_trade_delivery;
begin
  perform require_role(array['ROLE-TRADE','ROLE-SETTLEMENT','ROLE-DELIVERY']);
  select * into t from trades where id = p_trade;
  if not found then raise exception 'Không tìm thấy giao dịch %', p_trade; end if;
  if t.status <> 'CONFIRMED' then raise exception 'Chỉ điều chỉnh giao dịch đã xác nhận'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do điều chỉnh'; end if;
  if p_new_qty is null and p_new_price is null then raise exception 'Nhập số lượng mới hoặc đơn giá mới'; end if;
  if p_new_qty <= 0 or p_new_price <= 0 then raise exception 'Số lượng mới và đơn giá mới phải lớn hơn 0'; end if;
  select * into v from v_trade_delivery where trade_id = p_trade;
  if coalesce(p_new_qty, v.final_qty) = v.final_qty and coalesce(p_new_price, v.final_unit_price) = v.final_unit_price then
    raise exception 'Giá trị đề nghị trùng với giá trị hiện tại (% × ¥%)', v.final_qty, v.final_unit_price;
  end if;
  insert into adjustments (trade_id, reason, evidence, new_qty, new_unit_price)
  values (p_trade, trim(p_reason), nullif(trim(coalesce(p_evidence, '')), ''), p_new_qty, p_new_price) returning id into aid;
  perform write_audit('REQUEST', 'adjustment', aid::text, null,
    jsonb_build_object('trade', t.trade_code, 'new_qty', p_new_qty, 'new_unit_price', p_new_price), p_reason);
  return aid;
end $$;

-- States: REQUESTED → APPROVED | REJECTED | MORE_INFO;  MORE_INFO → REQUESTED (requester adds info) | REJECTED.
-- The delta is measured from the trade's CURRENT quantity, price and amount, so a quantity-only
-- change after an approved price change keeps the adjusted price (it used the original price before).
create or replace function public.decide_adjustment(p_adj bigint, p_decision text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a adjustments; t trades; v v_trade_delivery; new_q numeric; new_p integer; new_amount bigint;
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
    select * into t from trades where id = a.trade_id for update;
    if t.status <> 'CONFIRMED' then
      raise exception 'Giao dịch % không còn ở trạng thái đã xác nhận: không duyệt được, hãy từ chối phiếu', t.trade_code;
    end if;
    select * into v from v_trade_delivery where trade_id = t.id;
    new_q := coalesce(a.new_qty, v.final_qty);
    new_p := coalesce(a.new_unit_price, v.final_unit_price);
    new_amount := round(new_q * new_p);
    if new_q = v.final_qty and new_p = v.final_unit_price then
      raise exception 'Giá trị đề nghị trùng với giá trị hiện tại: không còn gì để điều chỉnh, hãy từ chối phiếu';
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

create or replace function public.supplement_adjustment(p_adj bigint, p_info text)
returns void language plpgsql security definer set search_path = public as $$
declare a adjustments; v_info text := trim(coalesce(p_info, ''));
begin
  perform require_role(array['ROLE-TRADE','ROLE-SETTLEMENT','ROLE-DELIVERY']);
  if v_info = '' then raise exception 'Nhập nội dung bổ sung'; end if;
  select * into a from adjustments where id = p_adj for update;
  if not found then raise exception 'Không tìm thấy phiếu điều chỉnh %', p_adj; end if;
  if a.status <> 'MORE_INFO' then raise exception 'Phiếu không ở trạng thái yêu cầu bổ sung'; end if;
  if a.requested_by <> auth.uid() then raise exception 'Chỉ người lập phiếu mới bổ sung được'; end if;
  update adjustments
     set status = 'REQUESTED',
         evidence = concat_ws(E'\n', nullif(evidence, ''),
                              'Bổ sung ' || to_char(now() at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI') || ': ' || v_info)
   where id = p_adj;
  perform write_audit('SUPPLEMENT', 'adjustment', p_adj::text, jsonb_build_object('status', 'MORE_INFO'),
    jsonb_build_object('status', 'REQUESTED'), left(v_info, 300));
end $$;

-- =====================================================================================
-- 4. Deliveries (FR-DEL-01..05)
-- =====================================================================================
create or replace function public.record_delivery(p_trade bigint, p_qty numeric, p_exception text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v v_trade_delivery; nseq int; code text; ex text := nullif(trim(coalesce(p_exception, '')), '');
begin
  perform require_role(array['ROLE-DELIVERY']);
  perform 1 from trades where id = p_trade for update;   -- one delivery at a time per trade
  select * into v from v_trade_delivery where trade_id = p_trade;
  if not found then raise exception 'Chỉ giao hàng cho giao dịch đã xác nhận'; end if;
  if v.completed_at is not null then raise exception 'Giao dịch đã hoàn tất giao hàng'; end if;
  if ex is not null and ex not in ('SHORT','OVER','RETURN','PARTIAL_CANCEL') then raise exception 'Loại ngoại lệ không hợp lệ'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'Số lượng không hợp lệ'; end if;
  if p_qty = 0 and ex is distinct from 'SHORT' then
    raise exception 'Số lượng phải lớn hơn 0 (chỉ ngoại lệ giao thiếu mới được ghi 0)';
  end if;
  if ex is not null and coalesce(trim(p_reason), '') = '' then
    raise exception 'Ngoại lệ bắt buộc có lý do (FR-DEL-03)';
  end if;
  if (ex is null or ex = 'SHORT') and v.delivered_qty + p_qty > v.final_qty then
    raise exception 'Vượt số lượng giao dịch (còn %). Nếu thực tế giao thừa, chọn ngoại lệ OVER', v.final_qty - v.delivered_qty;
  end if;
  if ex = 'RETURN' and p_qty > v.delivered_qty then
    raise exception 'Số lượng trả lại (%) lớn hơn số đã giao (%)', p_qty, v.delivered_qty;
  end if;
  if ex = 'PARTIAL_CANCEL' and p_qty > v.final_qty - v.delivered_qty then
    raise exception 'Số lượng hủy một phần (%) lớn hơn phần chưa giao (%)', p_qty, v.final_qty - v.delivered_qty;
  end if;
  select coalesce(max(seq), 0) + 1 into nseq from deliveries where trade_id = p_trade;
  insert into deliveries (trade_id, seq, qty, exception_type, reason)
  values (p_trade, nseq, p_qty, ex, nullif(trim(coalesce(p_reason, '')), ''));
  select trade_code into code from trades where id = p_trade;
  perform write_audit('DELIVER', 'trade', code, null,
    jsonb_build_object('seq', nseq, 'qty', p_qty, 'exception', ex), p_reason);
end $$;

-- BR-DEL-03: completion only when delivered quantity equals the settled quantity.
create or replace function public.complete_delivery(p_trade bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v v_trade_delivery; code text;
begin
  perform require_role(array['ROLE-DELIVERY']);
  perform 1 from trades where id = p_trade for update;
  select * into v from v_trade_delivery where trade_id = p_trade;
  if not found then raise exception 'Chỉ hoàn tất giao hàng cho giao dịch đã xác nhận'; end if;
  if v.completed_at is not null then raise exception 'Đã hoàn tất trước đó'; end if;
  if v.delivered_qty <> v.final_qty then
    raise exception 'BR-DEL-03: đã giao % / % – chưa khớp số lượng quyết toán', v.delivered_qty, v.final_qty;
  end if;
  insert into delivery_completions (trade_id) values (p_trade);
  select trade_code into code from trades where id = p_trade;
  perform write_audit('DELIVERY_COMPLETE', 'trade', code, null, jsonb_build_object('qty', v.final_qty));
end $$;

-- =====================================================================================
-- 5. Business day: lock, unlock (締め解除), open the next business day
-- =====================================================================================
create or replace function public.lock_day(p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  if p_date is null then raise exception 'Thiếu ngày cần khóa'; end if;
  if p_date > jst_today() then
    raise exception 'Không khóa trước một ngày trong tương lai (ngày nghiệp vụ hiện tại: %)', jst_today();
  end if;
  if is_locked(p_date) then raise exception 'Ngày % đã khóa', p_date; end if;
  select count(*) into n from trades where biz_date = p_date and status = 'PENDING';
  if n > 0 then raise exception 'Còn % giao dịch chờ xác nhận trong ngày %: xác nhận hoặc hủy trước khi khóa', n, p_date; end if;
  insert into business_days (biz_date, status, locked_by, locked_at) values (p_date, 'LOCKED', auth.uid(), now())
  on conflict (biz_date) do update set status = 'LOCKED', locked_by = auth.uid(), locked_at = now();
  perform write_audit('LOCK_DAY', 'business_day', p_date::text, jsonb_build_object('status', 'OPEN'),
    jsonb_build_object('status', 'LOCKED'));
end $$;

-- 締め解除 is a sensitive operation of the settlement role: a reason is mandatory and it is audited.
-- (LAB-1 SCR-19 asks for a second approver; the prototype records reason + actor only.)
create or replace function public.unlock_day(p_date date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare bd business_days;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do mở khóa ngày (締め解除)'; end if;
  select * into bd from business_days where biz_date = p_date for update;
  if not found or bd.status <> 'LOCKED' then raise exception 'Ngày % chưa khóa', p_date; end if;
  update business_days set status = 'OPEN', locked_by = null, locked_at = null where biz_date = p_date;
  perform write_audit('UNLOCK_DAY', 'business_day', p_date::text,
    jsonb_build_object('status', 'LOCKED', 'locked_at', bd.locked_at), jsonb_build_object('status', 'OPEN'), trim(p_reason));
end $$;

-- The business date is a setting (migration 005), so once the current day was locked nothing could
-- be entered any more. This moves it to the next market day (Sundays closed in the demo calendar).
create or replace function public.open_next_day()
returns date language plpgsql security definer set search_path = public as $$
declare cur date; nxt date;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  select biz_date into cur from app_settings where id = 1 for update;
  if not found then raise exception 'Chưa thiết lập ngày nghiệp vụ'; end if;
  if not is_locked(cur) then raise exception 'Phải khóa ngày % trước khi mở ngày nghiệp vụ kế tiếp', cur; end if;
  nxt := cur + 1;
  if extract(dow from nxt) = 0 then nxt := nxt + 1; end if;
  update app_settings set biz_date = nxt where id = 1;
  insert into business_days (biz_date, status) values (nxt, 'OPEN') on conflict (biz_date) do nothing;
  perform write_audit('OPEN_DAY', 'business_day', nxt::text, jsonb_build_object('biz_date', cur),
    jsonb_build_object('biz_date', nxt));
  return nxt;
end $$;

-- =====================================================================================
-- 6. Rule versions (GOV-RULE-01) and 完納奨励金 (BR-INC-01)
-- =====================================================================================
create or replace function public.create_rule_draft(p_version text, p_rate numeric, p_effective date, p_note text)
returns bigint language plpgsql security definer set search_path = public as $$
declare rid bigint; v_version text := trim(coalesce(p_version, ''));
begin
  perform require_role(array['ROLE-RULE-ADMIN']);
  if v_version = '' then raise exception 'Bắt buộc nhập mã phiên bản'; end if;
  if p_rate is null or round(p_rate, 4) <= 0 or p_rate >= 1 then
    raise exception 'Tỷ lệ 交付率 phải lớn hơn 0 và nhỏ hơn 1 (ví dụ 0.005 = 0,5%%)';
  end if;
  if p_effective is null or p_effective <= jst_today() then raise exception 'Ngày hiệu lực phải ở tương lai'; end if;
  -- Assumption of the prototype: the incentive is settled per month, one rate version per period.
  if extract(day from p_effective) <> 1 then
    raise exception 'Ngày hiệu lực phải là ngày đầu tháng: kỳ tính 奨励金 theo tháng, không tách hai phiên bản trong một kỳ';
  end if;
  if exists (select 1 from rule_versions where version_no = v_version) then
    raise exception 'Mã phiên bản % đã tồn tại', v_version;
  end if;
  insert into rule_versions (version_no, rate, effective_from, note) values (v_version, p_rate, p_effective, p_note)
  returning id into rid;
  perform write_audit('CREATE_DRAFT', 'rule_version', v_version, null,
    jsonb_build_object('rate', p_rate, 'effective_from', p_effective));
  return rid;
end $$;

create or replace function public.approve_rule(p_rule bigint)
returns void language plpgsql security definer set search_path = public as $$
declare r rule_versions; n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  select * into r from rule_versions where id = p_rule for update;
  if not found then raise exception 'Không tìm thấy phiên bản biểu phí %', p_rule; end if;
  if r.status <> 'DRAFT' then raise exception 'Chỉ duyệt được bản nháp'; end if;
  if r.maker = auth.uid() then raise exception 'Người duyệt (checker) phải khác người soạn (maker)'; end if;
  -- GOV-RULE-01: a change must not reshape data confirmed before its effective date.
  if r.effective_from <= jst_today() then
    raise exception 'GOV-RULE-01: ngày hiệu lực % đã đến hoặc đã qua – không duyệt hồi tố, hãy soạn bản nháp mới', r.effective_from;
  end if;
  select count(*) into n from rule_versions
  where status = 'APPROVED' and extract(year from effective_from) = extract(year from r.effective_from);
  if n >= 4 then raise exception 'GOV-RULE-01: đã có % lần thay đổi trong năm %, tối đa 4', n, extract(year from r.effective_from); end if;
  update rule_versions set status = 'APPROVED', checker = auth.uid(), approved_at = now() where id = p_rule;
  perform write_audit('APPROVE', 'rule_version', r.version_no, jsonb_build_object('status', 'DRAFT'),
    jsonb_build_object('status', 'APPROVED'));
end $$;

create or replace function public.rollback_rule(p_rule bigint, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare r rule_versions;
begin
  perform require_role(array['ROLE-RULE-ADMIN']);
  select * into r from rule_versions where id = p_rule for update;
  if not found then raise exception 'Không tìm thấy phiên bản biểu phí %', p_rule; end if;
  if r.status <> 'APPROVED' then raise exception 'Chỉ rollback được phiên bản đã duyệt'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do rollback'; end if;
  update rule_versions set status = 'ROLLED_BACK' where id = p_rule;
  perform write_audit('ROLLBACK', 'rule_version', r.version_no, jsonb_build_object('status', 'APPROVED'),
    jsonb_build_object('status', 'ROLLED_BACK'), p_reason);
end $$;

-- Regular rows: confirmed trades of the period (with adjustments recorded in the same period).
-- Delta rows (INC-EDGE-02): adjustments recorded in this period for trades of an EARLIER period, one
-- row per buyer and original period = incentive recomputed on the adjusted amount − incentive before
-- the adjustment, with the payment status and the rate version of the original period.
create or replace function public.run_incentive(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare period_start date; period_end date; rid bigint; rrate numeric; n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  if p_period is null or p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Kỳ không hợp lệ: nhập theo dạng YYYY-MM';
  end if;
  period_start := to_date(p_period || '-01', 'YYYY-MM-DD');
  period_end := (period_start + interval '1 month - 1 day')::date;
  if period_start > jst_today() then
    raise exception 'Kỳ % chưa bắt đầu (ngày nghiệp vụ hiện tại: %)', p_period, jst_today();
  end if;
  rid := rule_in_force(period_end);
  if rid is null then raise exception 'Không có phiên bản biểu phí hiệu lực cho kỳ %', p_period; end if;
  select rate into rrate from rule_versions where id = rid;
  delete from incentive_results where period = p_period;

  insert into incentive_results (period, participant_id, eligible_amount, on_time, rule_version_id, rate, amount, note)
  select p_period, p.participant_id, e.amt, p.paid_date is not null and p.paid_date <= p.due_date, rid, rrate,
         calc_incentive(e.amt, rrate, p.due_date, p.paid_date),
         'Hạn ' || p.due_date || ', trả ' || coalesce(p.paid_date::text, 'chưa trả')
  from payments p
  join lateral (
    select (coalesce(sum(t.amount), 0)
          + coalesce((select sum(d.delta_amount) from trade_deltas d join trades t2 on t2.id = d.trade_id
                      where t2.buyer_id = p.participant_id and t2.status = 'CONFIRMED'
                        and to_char(t2.biz_date, 'YYYY-MM') = p_period
                        and to_char(d.applied_biz_date, 'YYYY-MM') = p_period), 0))::bigint as amt
    from trades t where t.buyer_id = p.participant_id and t.status = 'CONFIRMED'
      and to_char(t.biz_date, 'YYYY-MM') = p_period) e on true
  where p.period = p_period and e.amt > 0;

  insert into incentive_results (period, participant_id, eligible_amount, on_time, rule_version_id, rate, amount, is_delta, note)
  select p_period, d.buyer_id, d.in_amt::bigint, coalesce(pp.paid_date <= pp.due_date, false), rv.id, rv.rate,
         coalesce(calc_incentive((b.base_amt + d.before_amt + d.in_amt)::bigint, rv.rate, pp.due_date, pp.paid_date)
                - calc_incentive((b.base_amt + d.before_amt)::bigint, rv.rate, pp.due_date, pp.paid_date), 0),
         true,
         'Chênh lệch từ kỳ ' || d.orig || case when rv.id is null then ' – kỳ gốc không có biểu phí hiệu lực'
                                              else ' – theo biểu phí ' || rv.version_no || ' của kỳ gốc' end
  from (
    select t.buyer_id, to_char(t.biz_date, 'YYYY-MM') as orig,
           coalesce(sum(td.delta_amount) filter (where to_char(td.applied_biz_date, 'YYYY-MM') < p_period), 0) as before_amt,
           coalesce(sum(td.delta_amount) filter (where to_char(td.applied_biz_date, 'YYYY-MM') = p_period), 0) as in_amt,
           count(*) filter (where to_char(td.applied_biz_date, 'YYYY-MM') = p_period) as in_cnt
    from trade_deltas td join trades t on t.id = td.trade_id
    where t.status = 'CONFIRMED' and to_char(t.biz_date, 'YYYY-MM') < p_period
      and to_char(td.applied_biz_date, 'YYYY-MM') <= p_period
    group by t.buyer_id, to_char(t.biz_date, 'YYYY-MM')
  ) d
  join (
    select t.buyer_id, to_char(t.biz_date, 'YYYY-MM') as orig, sum(t.amount) as base_amt
    from trades t
    where t.status = 'CONFIRMED' and to_char(t.biz_date, 'YYYY-MM') < p_period
    group by t.buyer_id, to_char(t.biz_date, 'YYYY-MM')
  ) b on b.buyer_id = d.buyer_id and b.orig = d.orig
  left join payments pp on pp.participant_id = d.buyer_id and pp.period = d.orig
  left join rule_versions rv
         on rv.id = rule_in_force((to_date(d.orig || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date)
  where d.in_cnt > 0;

  select count(*) into n from incentive_results where period = p_period;
  perform write_audit('RUN_INCENTIVE', 'incentive', p_period, null,
    jsonb_build_object('rule_version_id', rid, 'rate', rrate, 'rows', n));
  return n;
end $$;

-- =====================================================================================
-- 7. Guards on the remaining functions
-- =====================================================================================
create or replace function public.create_participant(
  p_code text, p_name text, p_kind text, p_phone text,
  p_cred_no text, p_valid_from date, p_valid_to date)
returns bigint language plpgsql security definer set search_path = public as $$
declare pid bigint; ctype text; v_code text := upper(trim(coalesce(p_code, '')));
begin
  perform require_role(array['ROLE-SETTLEMENT','ROLE-SYS-ADMIN','ROLE-INTAKE']);
  if v_code = '' or coalesce(trim(p_name), '') = '' or coalesce(trim(p_cred_no), '') = '' then
    raise exception 'Bắt buộc nhập mã, tên và số căn cứ tham gia';
  end if;
  if p_kind is null or p_kind not in ('WHOLESALER','NAKAOROSHI','BAIBAI','KAIDASHI') then
    raise exception 'Loại người tham gia không hợp lệ';
  end if;
  if p_valid_from is null or p_valid_to is null or p_valid_to < p_valid_from then
    raise exception 'Thời hạn hiệu lực không hợp lệ: ngày hết hạn phải từ ngày bắt đầu trở đi';
  end if;
  if exists (select 1 from participants p where p.code = v_code) then
    raise exception 'Mã người tham gia % đã tồn tại (trùng khóa nghiệp vụ)', v_code;
  end if;
  insert into participants (code, name, kind, phone)
  values (v_code, trim(p_name), p_kind, nullif(trim(coalesce(p_phone, '')), '')) returning id into pid;
  ctype := case p_kind when 'WHOLESALER' then 'MARKET_REG' when 'NAKAOROSHI' then 'PERMIT'
                       when 'BAIBAI' then 'APPROVAL' else 'SITE_REG' end;
  insert into credentials (participant_id, cred_type, cred_no, valid_from, valid_to)
  values (pid, ctype, trim(p_cred_no), p_valid_from, p_valid_to);
  perform write_audit('CREATE', 'participant', pid::text, null,
    jsonb_build_object('code', v_code, 'name', trim(p_name), 'kind', p_kind, 'cred_type', ctype, 'valid_to', p_valid_to));
  return pid;
end $$;

-- FIG-010 transitions: ACTIVE ⇄ SUSPENDED, ACTIVE → EXPIRED → REVIEW → ACTIVE.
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

-- Codes are numbered per business day; the advisory lock keeps two simultaneous entries from
-- computing the same number.
create or replace function public.create_lot(p_shipper text, p_item text, p_unit text, p_qty numeric)
returns bigint language plpgsql security definer set search_path = public as $$
declare lid bigint; d date := jst_today(); code text;
begin
  perform require_role(array['ROLE-INTAKE']);
  if is_locked(d) then raise exception 'BR-CLOSE-01: ngày nghiệp vụ % đã khóa, không nhận thêm lô', d; end if;
  if coalesce(trim(p_shipper), '') = '' or coalesce(trim(p_item), '') = '' then
    raise exception 'Bắt buộc nhập chủ hàng và mặt hàng';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Số lượng phải lớn hơn 0'; end if;
  perform pg_advisory_xact_lock(hashtext('lot_code:' || d::text));
  code := 'L' || to_char(d, 'YYMMDD') || '-' ||
          lpad(((select count(*) from lots where biz_date = d) + 1)::text, 3, '0');
  insert into lots (lot_code, biz_date, shipper, item, unit, initial_qty, available_qty)
  values (code, d, trim(p_shipper), trim(p_item), coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'thùng'), p_qty, p_qty)
  returning id into lid;
  perform write_audit('CREATE', 'lot', code, null,
    jsonb_build_object('shipper', trim(p_shipper), 'item', trim(p_item), 'qty', p_qty));
  return lid;
end $$;

-- FR-LOT-02 / CAP-HUMAN-01: result typed by a person; no automatic grading.
create or replace function public.inspect_lot(p_lot bigint, p_grade text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare old_row lots;
begin
  perform require_role(array['ROLE-JUDGE']);
  if coalesce(trim(p_grade), '') = '' then raise exception 'Bắt buộc chọn hạng thẩm định'; end if;
  select * into old_row from lots where id = p_lot for update;
  if not found then raise exception 'Không tìm thấy lô %', p_lot; end if;
  if old_row.status not in ('RECEIVED','INSPECTED') then
    raise exception 'Lô đã vào giao dịch: sửa kết quả thẩm định phải qua phiếu điều chỉnh (thao tác nhạy cảm)';
  end if;
  update lots set inspection_grade = trim(p_grade), inspection_note = p_note, inspected_by = auth.uid(),
         inspected_at = now(), status = 'INSPECTED' where id = p_lot;
  perform write_audit('INSPECT', 'lot', old_row.lot_code,
    jsonb_build_object('grade', old_row.inspection_grade, 'status', old_row.status),
    jsonb_build_object('grade', trim(p_grade), 'note', p_note, 'status', 'INSPECTED'));
end $$;

create or replace function public.publish_lot(p_lot bigint)
returns void language plpgsql security definer set search_path = public as $$
declare old_row lots;
begin
  perform require_role(array['ROLE-TRADE','ROLE-INTAKE']);
  select * into old_row from lots where id = p_lot for update;
  if not found then raise exception 'Không tìm thấy lô %', p_lot; end if;
  if old_row.status <> 'INSPECTED' then raise exception 'Chỉ công bố được lô đã thẩm định (下見済)'; end if;
  update lots set status = 'PUBLISHED' where id = p_lot;
  perform write_audit('PUBLISH', 'lot', old_row.lot_code, jsonb_build_object('status', old_row.status),
    jsonb_build_object('status', 'PUBLISHED'));
end $$;

-- FR-AITAI-02 / FR-PARTY-02 / BR-PERM-01 / BR-LOT-02: checks happen at confirmation time.
create or replace function public.confirm_trade(p_trade bigint)
returns void language plpgsql security definer set search_path = public as $$
declare t trades; l lots; why text;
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
  if l.available_qty < t.qty then
    raise exception 'Từ chối xác nhận – 数量不足: lô % còn %, yêu cầu %', l.lot_code, l.available_qty, t.qty;
  end if;
  update lots set available_qty = available_qty - t.qty, status = 'CONFIRMED' where id = l.id;
  update trades set status = 'CONFIRMED', confirmed_by = auth.uid(), confirmed_at = now() where id = p_trade;
  perform write_audit('CONFIRM', 'trade', t.trade_code, jsonb_build_object('status', 'PENDING', 'lot_available', l.available_qty),
    jsonb_build_object('status', 'CONFIRMED', 'lot_available', l.available_qty - t.qty));
end $$;

create or replace function public.create_trade(
  p_type text, p_lot bigint, p_buyer bigint, p_qty numeric, p_price integer, p_confirm boolean)
returns bigint language plpgsql security definer set search_path = public as $$
declare tid bigint; d date := jst_today(); code text; buyer_kind text;
begin
  perform require_role(array['ROLE-TRADE']);
  if p_type is null or p_type not in ('AITAI','SERI') then raise exception 'Loại giao dịch không hợp lệ'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Số lượng phải lớn hơn 0'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Đơn giá phải lớn hơn 0'; end if;
  if not exists (select 1 from lots where id = p_lot) then raise exception 'Không tìm thấy lô %', p_lot; end if;
  select kind into buyer_kind from participants where id = p_buyer;
  if not found then raise exception 'Không tìm thấy người mua %', p_buyer; end if;
  -- The wholesaler is the selling side of the market; the screen hid it, the database now refuses it too.
  if buyer_kind = 'WHOLESALER' then
    raise exception 'Đơn vị bán buôn (卸売業者) là bên bán, không thể là người mua';
  end if;
  perform pg_advisory_xact_lock(hashtext('trade_code:' || d::text));
  code := (case p_type when 'AITAI' then 'A' else 'S' end) || to_char(d, 'YYMMDD') || '-' ||
          lpad(((select count(*) from trades where biz_date = d) + 1)::text, 4, '0');
  insert into trades (trade_code, trade_type, biz_date, lot_id, buyer_id, qty, unit_price, result_time)
  values (code, p_type, d, p_lot, p_buyer, p_qty, p_price, case when p_type = 'SERI' then now() end)
  returning id into tid;
  perform write_audit('CREATE', 'trade', code, null,
    jsonb_build_object('type', p_type, 'lot_id', p_lot, 'buyer_id', p_buyer, 'qty', p_qty, 'unit_price', p_price));
  if p_confirm then perform confirm_trade(tid); end if;
  return tid;
end $$;

-- ---------- User admin (FR-IAM-02) ----------
create or replace function public.set_user_role(p_user uuid, p_role text, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare old_row profiles;
begin
  perform require_role(array['ROLE-SYS-ADMIN']);
  if p_user = auth.uid() then raise exception 'Không tự đổi quyền của chính mình'; end if;
  if p_role is null or p_role not in ('ROLE-INTAKE','ROLE-JUDGE','ROLE-TRADE','ROLE-DELIVERY',
                                      'ROLE-SETTLEMENT','ROLE-RULE-ADMIN','ROLE-SYS-ADMIN') then
    raise exception 'Vai trò không hợp lệ';
  end if;
  if p_active is null then raise exception 'Thiếu trạng thái hoạt động của tài khoản'; end if;
  select * into old_row from profiles where id = p_user for update;
  if not found then raise exception 'Không tìm thấy tài khoản'; end if;
  update profiles set role = p_role, active = p_active where id = p_user;
  perform write_audit('ROLE_CHANGE', 'profile', old_row.email,
    jsonb_build_object('role', old_row.role, 'active', old_row.active),
    jsonb_build_object('role', p_role, 'active', p_active));
end $$;

-- =====================================================================================
-- 8. Demo data reset
-- =====================================================================================
-- Rebuilds the mock data of migration 003 around one business day and pins the business date to it.
-- Same deterministic rules as 003, but every timestamp is written as JST wall-clock time: 003 wrote
-- `date + time` (no zone), which the database took as UTC, so 04:30 showed up as 13:30 on screen.
-- Everything entered since (trades, deliveries, adjustments, incentive results, audit rows) is deleted;
-- accounts (profiles) are kept. Callable with the service key only: scripts/reset-demo-data.mjs.
create or replace function public.demo_reset_data(p_today date default date '2026-12-25')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  today date := coalesce(p_today, date '2026-12-25');
  yr int := extract(year from coalesce(p_today, date '2026-12-25'))::int;
  jst constant text := 'Asia/Tokyo';
  d date;
  i int;
  doy int;
  is_seri boolean;
  v_lot bigint;
  buyers bigint[];
  b bigint;
  q numeric;
  price int;
  tcount int;
  tid bigint;
  summary jsonb;
  items text[] := array['Cá ngừ vây vàng (キハダ)','Cá thu (サバ)','Mực ống (スルメイカ)','Cá cam (ブリ)','Cá tráp đỏ (マダイ)','Cá mòi (イワシ)'];
  shippers text[] := array['Tàu Sakura-maru No.3','Tàu Hama-maru','Tàu Kaiyo-maru No.8','HTX đánh cá Sakurahama'];
begin
  -- TRUNCATE (not DELETE): the locked-day triggers would block deleting trades and lots.
  truncate table incentive_results, payments, delivery_completions, deliveries, trade_deltas, adjustments,
                 trades, lots, credentials, participants, rule_versions, business_days, audit_log
    restart identity;
  insert into app_settings (id, biz_date) values (1, today)
  on conflict (id) do update set biz_date = excluded.biz_date;

  -- Participants: 4 kinds, each with its own legal basis (FIG-004).
  insert into participants (code, name, kind, phone) values
    ('W01','Sakura Suisan (卸売業者)','WHOLESALER','0120-000-101'),
    ('W02','Hama Gyorui (卸売業者)','WHOLESALER','0120-000-102'),
    ('N01','Yamato Shoten (仲卸)','NAKAOROSHI','0120-000-201'),
    ('N02','Kaito Suisan (仲卸) – 許可 hết hạn','NAKAOROSHI','0120-000-202'),
    ('N03','Minato Uoichi (仲卸) – sắp hết hạn','NAKAOROSHI','0120-000-203'),
    ('B01','Siêu thị Sakurahama (売買参加者)','BAIBAI','0120-000-301'),
    ('B02','Nhà hàng Umi no Eki (売買参加者) – tạm dừng','BAIBAI','0120-000-302'),
    ('B03','Khách sạn Seaside (売買参加者)','BAIBAI','0120-000-303'),
    ('K01','Tanaka – bán lẻ (買出人)','KAIDASHI','0120-000-401'),
    ('K02','Suzuki – bán lẻ (買出人)','KAIDASHI','0120-000-402');

  insert into credentials (participant_id, cred_type, cred_no, valid_from, valid_to, status)
  select p.id, c.cred_type, c.cred_no, today - 400, today + c.days, c.status
  from participants p join (values
    ('W01','MARKET_REG','MR-2024-001', 900, 'ACTIVE'),
    ('W02','MARKET_REG','MR-2024-002', 900, 'ACTIVE'),
    ('N01','PERMIT','KY-2025-011', 300, 'ACTIVE'),
    ('N02','PERMIT','KY-2024-012', -1, 'ACTIVE'),      -- expired yesterday (status not yet updated)
    ('N03','PERMIT','KY-2025-013', 10, 'ACTIVE'),      -- expires in 10 days → warning (FR-PARTY-03)
    ('B01','APPROVAL','SN-2025-021', 250, 'ACTIVE'),
    ('B02','APPROVAL','SN-2025-022', 200, 'SUSPENDED'),
    ('B03','APPROVAL','SN-2025-023', 20, 'ACTIVE'),
    ('K01','SITE_REG','GT-2025-031', 180, 'ACTIVE'),
    ('K02','SITE_REG','GT-2025-032', 180, 'ACTIVE')
  ) as c(code, cred_type, cred_no, days, status) on c.code = p.code;

  select array_agg(p.id order by p.code) into buyers from participants p
  where p.code in ('N01','N03','B01','B03','K01','K02');

  -- 45 past business days (Sundays closed) + today.
  for d in select gs::date from generate_series(today - 45, today, interval '1 day') gs
           where extract(dow from gs) <> 0 loop
    doy := extract(doy from d)::int;
    tcount := 0;
    for i in 1..(case when d = today then 6 else 4 end) loop
      q := 40 + ((doy * 7 + i * 13) % 60);
      insert into lots (lot_code, biz_date, shipper, item, unit, initial_qty, available_qty, status,
                        inspection_grade, inspection_note, inspected_at)
      values ('L' || to_char(d,'YYMMDD') || '-' || lpad(i::text, 3, '0'), d,
              shippers[1 + (i % 4)], items[1 + ((doy + i) % 6)], 'thùng', q, q,
              case when d = today and i = 6 then 'RECEIVED' when d = today and i = 5 then 'INSPECTED' else 'PUBLISHED' end,
              case when d = today and i = 6 then null else (array['A','A','B','B','C'])[1 + (i % 5)] end,
              case when d = today and i = 6 then null else 'Thẩm định bằng mắt (目利き) – ghi bởi người đánh giá' end,
              case when d = today and i = 6 then null else (d + time '03:00') at time zone jst end)
      returning id into v_lot;

      -- Today keeps lots 5 and 6 untraded so the demo can inspect / trade them.
      continue when d = today and i >= 5;

      -- 2 trades per lot: ~90% 相対取引, せり for lot 4 of every 3rd day.
      is_seri := i = 4 and doy % 3 = 0;
      for b in select unnest(array[buyers[1 + ((doy + i) % 6)], buyers[1 + ((doy + i + 3) % 6)]]) loop
        tcount := tcount + 1;
        q := 5 + ((doy + tcount * 3) % 12);
        price := 1800 + ((doy * 31 + tcount * 97) % 2400);
        insert into trades (trade_code, trade_type, biz_date, lot_id, buyer_id, qty, unit_price, status,
                            confirmed_at, result_time)
        values ((case when is_seri then 'S' else 'A' end) || to_char(d,'YYMMDD') || '-' || lpad(tcount::text, 4, '0'),
                case when is_seri then 'SERI' else 'AITAI' end,
                d, v_lot, b, q, price,
                case when d = today and tcount = 7 then 'PENDING' else 'CONFIRMED' end,
                case when d = today and tcount = 7 then null else (d + time '04:30') at time zone jst end,
                case when is_seri then (d + time '06:30') at time zone jst end)
        returning id into tid;
        if not (d = today and tcount = 7) then
          update lots set available_qty = available_qty - q, status = 'CONFIRMED' where id = v_lot;
          -- Deliveries: older days fully delivered and completed; yesterday partial; today none.
          if d < today - 1 then
            insert into deliveries (trade_id, seq, qty, recorded_at) values (tid, 1, q, (d + time '07:00') at time zone jst);
            insert into delivery_completions (trade_id, completed_at) values (tid, (d + time '07:30') at time zone jst);
          elsif d = today - 1 and tcount % 2 = 1 then
            insert into deliveries (trade_id, seq, qty, recorded_at) values (tid, 1, floor(q / 2), (d + time '06:00') at time zone jst);
          end if;
        end if;
      end loop;
    end loop;

    -- Days before yesterday are closed (BR-CLOSE-01).
    if d < today - 1 then
      insert into business_days (biz_date, status, locked_at) values (d, 'LOCKED', (d + time '10:00') at time zone jst);
    else
      insert into business_days (biz_date, status) values (d, 'OPEN');
    end if;
  end loop;

  -- One delivery exception yesterday (FR-DEL-03).
  insert into deliveries (trade_id, seq, qty, exception_type, reason, recorded_at)
  select t.id, 2, 0, 'SHORT', 'Thiếu 1 thùng khi bốc xếp – chờ xác nhận với chủ hàng', (t.biz_date + time '06:40') at time zone jst
  from trades t where t.biz_date = today - 1 and t.status = 'CONFIRMED' order by t.id limit 1;

  -- Rule versions: one in force, one future draft (GOV-RULE-01).
  insert into rule_versions (version_no, rate, effective_from, status, note, approved_at) values
    ('R' || (yr - 1) || '.1', 0.0050, make_date(yr - 1, 1, 1), 'APPROVED',
     'Biểu phí 完納奨励金 0,50% – phiên bản đang áp dụng', (make_date(yr - 1, 1, 1) - 14 + time '10:00') at time zone jst),
    ('R' || (yr + 1) || '.1', 0.0060, make_date(yr + 1, 4, 1), 'DRAFT',
     'Đề xuất tăng lên 0,60% từ tháng 4 năm sau', null);

  -- Payments for last month and this month: due on the 10th of the following month.
  insert into payments (participant_id, period, due_date, paid_date)
  select p.id, to_char(m, 'YYYY-MM'), (date_trunc('month', m) + interval '1 month 9 days')::date,
         case when p.code = 'N01' and m < date_trunc('month', today::timestamp) then (date_trunc('month', m) + interval '1 month 12 days')::date  -- 3 days late → 0
              when m >= date_trunc('month', today::timestamp) then null                                                                          -- not due yet
              else (date_trunc('month', m) + interval '1 month 5 days')::date end
  from participants p
  cross join (values (date_trunc('month', today::timestamp) - interval '1 month'), (date_trunc('month', today::timestamp))) as mm(m)
  where p.code in ('N01','N03','B01','B03','K01','K02');

  summary := jsonb_build_object(
    'biz_date', today,
    'participants', (select count(*) from participants),
    'lots', (select count(*) from lots),
    'trades', (select count(*) from trades),
    'deliveries', (select count(*) from deliveries),
    'business_days', (select count(*) from business_days),
    'payments', (select count(*) from payments));
  -- The reset wipes the audit log with the data it described; this row says that it happened.
  insert into audit_log (action, entity, entity_id, after, reason)
  values ('DEMO_RESET', 'system', today::text, summary, 'Khôi phục bộ dữ liệu mẫu (môi trường demo)');
  return summary;
end $$;

-- =====================================================================================
-- Function privileges: nothing for anonymous callers, only the API's entry points for signed-in users
-- =====================================================================================
do $$
declare f record;
begin
  -- Trigger functions are left alone (they cannot be called directly anyway).
  for f in select p.oid::regprocedure as sig
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
             and pg_get_userbyid(p.proowner) = current_user
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

grant execute on function
  public.is_active_user(),                                   -- read policies
  public.jst_today(),                                        -- views, API
  public.eligibility_reason(bigint, date),                   -- v_participants
  public.calc_incentive(bigint, numeric, date, date),        -- test vectors screen
  public.rule_in_force(date),                                -- test vectors screen
  public.log_blocked_attempt(text, text, text),
  public.create_participant(text, text, text, text, text, date, date),
  public.set_credential_status(bigint, text, date, text),
  public.create_lot(text, text, text, numeric),
  public.inspect_lot(bigint, text, text),
  public.publish_lot(bigint),
  public.create_trade(text, bigint, bigint, numeric, integer, boolean),
  public.confirm_trade(bigint),
  public.cancel_trade(bigint, text),
  public.request_adjustment(bigint, text, text, numeric, integer),
  public.decide_adjustment(bigint, text, text),
  public.supplement_adjustment(bigint, text),
  public.record_delivery(bigint, numeric, text, text),
  public.complete_delivery(bigint),
  public.lock_day(date),
  public.unlock_day(date, text),
  public.open_next_day(),
  public.create_rule_draft(text, numeric, date, text),
  public.approve_rule(bigint),
  public.rollback_rule(bigint, text),
  public.run_incentive(text),
  public.set_user_role(uuid, text, boolean)
to authenticated;

-- Apply the corrected mock data now (removes the smoke-test records, fixes the seeded timestamps).
select public.demo_reset_data();

notify pgrst, 'reload schema';
