-- Business operations. Tables are read-only for clients (RLS); every write goes through
-- one of these SECURITY DEFINER functions so role checks and business rules cannot be skipped.

-- ---------- Role guard (02-08 separation of duties) ----------
create or replace function public.require_role(p_roles text[]) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  select role into r from profiles where id = auth.uid() and active;
  if r is null then raise exception 'Chưa đăng nhập hoặc tài khoản bị khóa'; end if;
  if not (r = any(p_roles)) then
    raise exception 'Vai trò % không được phép thao tác này (cần: %)', r, array_to_string(p_roles, ', ');
  end if;
  return r;
end $$;

-- Called by the API after a BR-CLOSE-01 rejection (the trigger cannot log: its transaction rolls back).
create or replace function public.log_blocked_attempt(p_entity text, p_entity_id text, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform write_audit('BLOCKED_DIRECT_EDIT', p_entity, p_entity_id, null, null, p_detail);
end $$;

-- ---------- Participants ----------
create or replace function public.create_participant(
  p_code text, p_name text, p_kind text, p_phone text,
  p_cred_no text, p_valid_from date, p_valid_to date)
returns bigint language plpgsql security definer set search_path = public as $$
declare pid bigint; ctype text;
begin
  perform require_role(array['ROLE-SETTLEMENT','ROLE-SYS-ADMIN','ROLE-INTAKE']);
  insert into participants (code, name, kind, phone) values (p_code, p_name, p_kind, p_phone) returning id into pid;
  ctype := case p_kind when 'WHOLESALER' then 'MARKET_REG' when 'NAKAOROSHI' then 'PERMIT'
                       when 'BAIBAI' then 'APPROVAL' else 'SITE_REG' end;
  insert into credentials (participant_id, cred_type, cred_no, valid_from, valid_to)
  values (pid, ctype, p_cred_no, p_valid_from, p_valid_to);
  perform write_audit('CREATE', 'participant', pid::text, null,
    jsonb_build_object('code', p_code, 'name', p_name, 'kind', p_kind, 'cred_type', ctype, 'valid_to', p_valid_to));
  return pid;
end $$;

-- FIG-010 transitions: ACTIVE ⇄ SUSPENDED, ACTIVE → EXPIRED → REVIEW → ACTIVE.
create or replace function public.set_credential_status(p_cred bigint, p_status text, p_valid_to date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare old_row credentials;
begin
  perform require_role(array['ROLE-SETTLEMENT','ROLE-SYS-ADMIN']);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do'; end if;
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
  update credentials set status = p_status, valid_to = coalesce(p_valid_to, valid_to), updated_at = now()
  where id = p_cred;
  perform write_audit('STATUS_CHANGE', 'credential', p_cred::text, to_jsonb(old_row),
    (select to_jsonb(c) from credentials c where id = p_cred), p_reason);
end $$;

-- ---------- Lots ----------
create or replace function public.create_lot(p_shipper text, p_item text, p_unit text, p_qty numeric)
returns bigint language plpgsql security definer set search_path = public as $$
declare lid bigint; d date := jst_today(); code text;
begin
  perform require_role(array['ROLE-INTAKE']);
  if is_locked(d) then raise exception 'BR-CLOSE-01: ngày nghiệp vụ % đã khóa', d; end if;
  code := 'L' || to_char(d, 'YYMMDD') || '-' ||
          lpad(((select count(*) from lots where biz_date = d) + 1)::text, 3, '0');
  insert into lots (lot_code, biz_date, shipper, item, unit, initial_qty, available_qty)
  values (code, d, p_shipper, p_item, coalesce(nullif(p_unit, ''), 'thùng'), p_qty, p_qty) returning id into lid;
  perform write_audit('CREATE', 'lot', code, null,
    jsonb_build_object('shipper', p_shipper, 'item', p_item, 'qty', p_qty));
  return lid;
end $$;

-- FR-LOT-02 / CAP-HUMAN-01: result typed by a person; no automatic grading.
create or replace function public.inspect_lot(p_lot bigint, p_grade text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare old_row lots;
begin
  perform require_role(array['ROLE-JUDGE']);
  select * into old_row from lots where id = p_lot for update;
  if old_row.status not in ('RECEIVED','INSPECTED') then
    raise exception 'Lô đã vào giao dịch: sửa kết quả thẩm định phải qua phiếu điều chỉnh (thao tác nhạy cảm)';
  end if;
  update lots set inspection_grade = p_grade, inspection_note = p_note, inspected_by = auth.uid(),
         inspected_at = now(), status = 'INSPECTED' where id = p_lot;
  perform write_audit('INSPECT', 'lot', old_row.lot_code,
    jsonb_build_object('grade', old_row.inspection_grade, 'status', old_row.status),
    jsonb_build_object('grade', p_grade, 'note', p_note, 'status', 'INSPECTED'));
end $$;

create or replace function public.publish_lot(p_lot bigint)
returns void language plpgsql security definer set search_path = public as $$
declare old_row lots;
begin
  perform require_role(array['ROLE-TRADE','ROLE-INTAKE']);
  select * into old_row from lots where id = p_lot for update;
  if old_row.status <> 'INSPECTED' then raise exception 'Chỉ công bố được lô đã thẩm định (下見済)'; end if;
  update lots set status = 'PUBLISHED' where id = p_lot;
  perform write_audit('PUBLISH', 'lot', old_row.lot_code, jsonb_build_object('status', old_row.status),
    jsonb_build_object('status', 'PUBLISHED'));
end $$;

-- ---------- Trades ----------
-- FR-AITAI-02 / FR-PARTY-02 / BR-PERM-01 / BR-LOT-02: checks happen at confirmation time.
create or replace function public.confirm_trade(p_trade bigint)
returns void language plpgsql security definer set search_path = public as $$
declare t trades; l lots; why text;
begin
  perform require_role(array['ROLE-TRADE']);
  select * into t from trades where id = p_trade for update;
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
declare tid bigint; d date := jst_today(); code text;
begin
  perform require_role(array['ROLE-TRADE']);
  if p_type not in ('AITAI','SERI') then raise exception 'Loại giao dịch không hợp lệ'; end if;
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

-- FR-AITAI-03: cancel before lock, with reason; quantity goes back to the lot.
create or replace function public.cancel_trade(p_trade bigint, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare t trades;
begin
  perform require_role(array['ROLE-TRADE']);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do hủy'; end if;
  select * into t from trades where id = p_trade for update;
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

-- ---------- Adjustments (FR-CORR-01/02) ----------
create or replace function public.request_adjustment(
  p_trade bigint, p_reason text, p_evidence text, p_new_qty numeric, p_new_price integer)
returns bigint language plpgsql security definer set search_path = public as $$
declare aid bigint; t trades;
begin
  perform require_role(array['ROLE-TRADE','ROLE-SETTLEMENT','ROLE-DELIVERY']);
  select * into t from trades where id = p_trade;
  if t.status <> 'CONFIRMED' then raise exception 'Chỉ điều chỉnh giao dịch đã xác nhận'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do điều chỉnh'; end if;
  if p_new_qty is null and p_new_price is null then raise exception 'Nhập số lượng mới hoặc đơn giá mới'; end if;
  insert into adjustments (trade_id, reason, evidence, new_qty, new_unit_price)
  values (p_trade, p_reason, p_evidence, p_new_qty, p_new_price) returning id into aid;
  perform write_audit('REQUEST', 'adjustment', aid::text, null,
    jsonb_build_object('trade', t.trade_code, 'new_qty', p_new_qty, 'new_unit_price', p_new_price), p_reason);
  return aid;
end $$;

create or replace function public.decide_adjustment(p_adj bigint, p_decision text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a adjustments; t trades; cur_qty numeric; cur_amount bigint; new_q numeric; new_amount bigint;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  select * into a from adjustments where id = p_adj for update;
  if a.status not in ('REQUESTED','MORE_INFO') then raise exception 'Phiếu đã được xử lý'; end if;
  if a.requested_by = auth.uid() then raise exception 'Người duyệt phải khác người yêu cầu (02-08)'; end if;
  if p_decision not in ('APPROVED','REJECTED','MORE_INFO') then raise exception 'Quyết định không hợp lệ'; end if;
  update adjustments set status = p_decision, decided_by = auth.uid(), decided_at = now(), decision_note = p_note
  where id = p_adj;
  if p_decision = 'APPROVED' then
    select * into t from trades where id = a.trade_id;
    select t.qty + coalesce(sum(delta_qty), 0), t.amount + coalesce(sum(delta_amount), 0)
      into cur_qty, cur_amount from trade_deltas where trade_id = t.id;
    new_q := coalesce(a.new_qty, cur_qty);
    new_amount := round(new_q * coalesce(a.new_unit_price, t.unit_price));
    -- Original trade row stays untouched; only a delta record is added (FR-CORR-02).
    insert into trade_deltas (adjustment_id, trade_id, delta_qty, delta_amount)
    values (p_adj, t.id, new_q - cur_qty, new_amount - cur_amount);
  end if;
  perform write_audit(p_decision, 'adjustment', p_adj::text, jsonb_build_object('status', a.status),
    jsonb_build_object('status', p_decision), p_note);
end $$;

-- ---------- Deliveries (FR-DEL-01..05) ----------
create or replace function public.record_delivery(p_trade bigint, p_qty numeric, p_exception text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v v_trade_delivery; nseq int; code text;
begin
  perform require_role(array['ROLE-DELIVERY']);
  select * into v from v_trade_delivery where trade_id = p_trade;
  if not found then raise exception 'Chỉ giao hàng cho giao dịch đã xác nhận'; end if;
  if v.completed_at is not null then raise exception 'Giao dịch đã hoàn tất giao hàng'; end if;
  if nullif(p_exception, '') is not null and coalesce(trim(p_reason), '') = '' then
    raise exception 'Ngoại lệ bắt buộc có lý do (FR-DEL-03)';
  end if;
  if nullif(p_exception, '') is null and v.delivered_qty + p_qty > v.final_qty then
    raise exception 'Vượt số lượng giao dịch (còn %). Nếu thực tế giao thừa, chọn ngoại lệ OVER', v.final_qty - v.delivered_qty;
  end if;
  select coalesce(max(seq), 0) + 1 into nseq from deliveries where trade_id = p_trade;
  insert into deliveries (trade_id, seq, qty, exception_type, reason)
  values (p_trade, nseq, p_qty, nullif(p_exception, ''), p_reason);
  select trade_code into code from trades where id = p_trade;
  perform write_audit('DELIVER', 'trade', code, null,
    jsonb_build_object('seq', nseq, 'qty', p_qty, 'exception', p_exception), p_reason);
end $$;

-- BR-DEL-03: completion only when delivered quantity equals the settled quantity.
create or replace function public.complete_delivery(p_trade bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v v_trade_delivery; code text;
begin
  perform require_role(array['ROLE-DELIVERY']);
  select * into v from v_trade_delivery where trade_id = p_trade;
  if v.completed_at is not null then raise exception 'Đã hoàn tất trước đó'; end if;
  if v.delivered_qty <> v.final_qty then
    raise exception 'BR-DEL-03: đã giao % / % – chưa khớp số lượng quyết toán', v.delivered_qty, v.final_qty;
  end if;
  insert into delivery_completions (trade_id) values (p_trade);
  select trade_code into code from trades where id = p_trade;
  perform write_audit('DELIVERY_COMPLETE', 'trade', code, null, jsonb_build_object('qty', v.final_qty));
end $$;

-- ---------- Business day lock (FR-SETTLE-02) ----------
create or replace function public.lock_day(p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  if is_locked(p_date) then raise exception 'Ngày % đã khóa', p_date; end if;
  select count(*) into n from trades where biz_date = p_date and status = 'PENDING';
  if n > 0 then raise exception 'Còn % giao dịch chờ xác nhận trong ngày %: xác nhận hoặc hủy trước khi khóa', n, p_date; end if;
  insert into business_days (biz_date, status, locked_by, locked_at) values (p_date, 'LOCKED', auth.uid(), now())
  on conflict (biz_date) do update set status = 'LOCKED', locked_by = auth.uid(), locked_at = now();
  perform write_audit('LOCK_DAY', 'business_day', p_date::text, jsonb_build_object('status', 'OPEN'),
    jsonb_build_object('status', 'LOCKED'));
end $$;

-- ---------- Rule versions (GOV-RULE-01, FR-INC-02, FR-RULE-01) ----------
create or replace function public.create_rule_draft(p_version text, p_rate numeric, p_effective date, p_note text)
returns bigint language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  perform require_role(array['ROLE-RULE-ADMIN']);
  if p_effective <= jst_today() then raise exception 'Ngày hiệu lực phải ở tương lai'; end if;
  insert into rule_versions (version_no, rate, effective_from, note) values (p_version, p_rate, p_effective, p_note)
  returning id into rid;
  perform write_audit('CREATE_DRAFT', 'rule_version', p_version, null,
    jsonb_build_object('rate', p_rate, 'effective_from', p_effective));
  return rid;
end $$;

create or replace function public.approve_rule(p_rule bigint)
returns void language plpgsql security definer set search_path = public as $$
declare r rule_versions; n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  select * into r from rule_versions where id = p_rule for update;
  if r.status <> 'DRAFT' then raise exception 'Chỉ duyệt được bản nháp'; end if;
  if r.maker = auth.uid() then raise exception 'Người duyệt (checker) phải khác người soạn (maker)'; end if;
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
  if r.status <> 'APPROVED' then raise exception 'Chỉ rollback được phiên bản đã duyệt'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bắt buộc nhập lý do rollback'; end if;
  update rule_versions set status = 'ROLLED_BACK' where id = p_rule;
  perform write_audit('ROLLBACK', 'rule_version', r.version_no, jsonb_build_object('status', 'APPROVED'),
    jsonb_build_object('status', 'ROLLED_BACK'), p_reason);
end $$;

-- ---------- 完納奨励金 run (FR-INC-01, FR-INC-03) ----------
create or replace function public.run_incentive(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare period_end date := (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
        rid bigint; rrate numeric; n int;
begin
  perform require_role(array['ROLE-SETTLEMENT']);
  rid := rule_in_force(period_end);
  if rid is null then raise exception 'Không có phiên bản biểu phí hiệu lực cho kỳ %', p_period; end if;
  select rate into rrate from rule_versions where id = rid;
  delete from incentive_results where period = p_period;

  -- Regular rows: confirmed trades of the period (incl. deltas applied in the same period).
  insert into incentive_results (period, participant_id, eligible_amount, on_time, rule_version_id, rate, amount, note)
  select p_period, p.participant_id, e.amt, p.paid_date is not null and p.paid_date <= p.due_date, rid, rrate,
         calc_incentive(e.amt, rrate, p.due_date, p.paid_date),
         'Hạn ' || p.due_date || ', trả ' || coalesce(p.paid_date::text, 'chưa trả')
  from payments p
  join lateral (
    select coalesce(sum(t.amount), 0)
         + coalesce((select sum(d.delta_amount) from trade_deltas d join trades t2 on t2.id = d.trade_id
                     where t2.buyer_id = p.participant_id and to_char(t2.biz_date, 'YYYY-MM') = p_period
                       and to_char(d.applied_biz_date, 'YYYY-MM') = p_period), 0) as amt
    from trades t where t.buyer_id = p.participant_id and t.status = 'CONFIRMED'
      and to_char(t.biz_date, 'YYYY-MM') = p_period) e on true
  where p.period = p_period and e.amt > 0;

  -- Delta rows: adjustments approved in this period for trades of an earlier period (INC-EDGE-02).
  insert into incentive_results (period, participant_id, eligible_amount, on_time, rule_version_id, rate, amount, is_delta, note)
  select p_period, t.buyer_id, sum(d.delta_amount), coalesce(bool_and(pp.paid_date <= pp.due_date), false), rid, rrate,
         sum(calc_incentive(abs(d.delta_amount), rrate, pp.due_date, pp.paid_date) * sign(d.delta_amount))::bigint,
         'Chênh lệch từ kỳ ' || string_agg(distinct to_char(t.biz_date, 'YYYY-MM'), ', ')
  from trade_deltas d
  join trades t on t.id = d.trade_id
  left join payments pp on pp.participant_id = t.buyer_id and pp.period = to_char(t.biz_date, 'YYYY-MM')
  where to_char(d.applied_biz_date, 'YYYY-MM') = p_period and to_char(t.biz_date, 'YYYY-MM') < p_period
  group by t.buyer_id;

  select count(*) into n from incentive_results where period = p_period;
  perform write_audit('RUN_INCENTIVE', 'incentive', p_period, null,
    jsonb_build_object('rule_version_id', rid, 'rate', rrate, 'rows', n));
  return n;
end $$;

-- ---------- User admin (FR-IAM-02) ----------
create or replace function public.set_user_role(p_user uuid, p_role text, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare old_row profiles;
begin
  perform require_role(array['ROLE-SYS-ADMIN']);
  if p_user = auth.uid() then raise exception 'Không tự đổi quyền của chính mình'; end if;
  select * into old_row from profiles where id = p_user for update;
  update profiles set role = p_role, active = p_active where id = p_user;
  perform write_audit('ROLE_CHANGE', 'profile', old_row.email,
    jsonb_build_object('role', old_row.role, 'active', old_row.active),
    jsonb_build_object('role', p_role, 'active', p_active));
end $$;

-- ---------- RLS: read for signed-in users, no direct writes ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','audit_log','participants','credentials','business_days','lots','trades',
                           'adjustments','trade_deltas','deliveries','delivery_completions','rule_versions',
                           'payments','incentive_results']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_read', t);
  end loop;
end $$;

revoke execute on function public.write_audit(text, text, text, jsonb, jsonb, text) from public, anon, authenticated;
