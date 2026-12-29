-- Product A – Sakura fish wholesale market (LAB-2 prototype)
-- Schema + business rules. Requirement IDs refer to PRODUCT-A-RFP-JA-V1.0-RC7.

-- ---------- Helpers ----------
create or replace function public.jst_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Tokyo')::date $$;

-- ---------- Users / roles (TBL-ROLE-01) ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'ROLE-TRADE' check (role in (
    'ROLE-INTAKE','ROLE-JUDGE','ROLE-TRADE','ROLE-DELIVERY',
    'ROLE-SETTLEMENT','ROLE-RULE-ADMIN','ROLE-SYS-ADMIN')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Role is NOT taken from user metadata (a self sign-up could claim ROLE-SYS-ADMIN).
  -- New users start inactive; an admin (or the seed script with the service key) sets role/active.
  insert into public.profiles (id, email, full_name, role, active)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.email), 'ROLE-TRADE', false)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------- Audit (FR-AUDIT-01) ----------
create table public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_email text,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text
);

create or replace function public.write_audit(
  p_action text, p_entity text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (actor, actor_email, action, entity, entity_id, before, after, reason)
  values (auth.uid(), (select email from profiles where id = auth.uid()),
          p_action, p_entity, p_entity_id, p_before, p_after, p_reason);
end $$;

-- ---------- Participants & credentials (FR-PARTY-01..03, FIG-004, FIG-010, B.2) ----------
create table public.participants (
  id bigserial primary key,
  code text not null unique,
  name text not null,
  kind text not null check (kind in ('WHOLESALER','NAKAOROSHI','BAIBAI','KAIDASHI')),
  phone text,
  created_at timestamptz not null default now()
);

-- One basis per participant kind; 許可 (PERMIT) and 承認 (APPROVAL) are never merged (02-08).
create table public.credentials (
  id bigserial primary key,
  participant_id bigint not null references public.participants(id) on delete cascade,
  cred_type text not null check (cred_type in ('MARKET_REG','PERMIT','APPROVAL','SITE_REG')),
  cred_no text not null,
  valid_from date not null,
  valid_to date not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','SUSPENDED','EXPIRED','REVIEW')),
  updated_at timestamptz not null default now()
);

create or replace function public.check_credential_kind() returns trigger
language plpgsql as $$
declare k text;
begin
  select kind into k from participants where id = new.participant_id;
  if (k = 'WHOLESALER' and new.cred_type <> 'MARKET_REG')
     or (k = 'NAKAOROSHI' and new.cred_type <> 'PERMIT')
     or (k = 'BAIBAI' and new.cred_type <> 'APPROVAL')
     or (k = 'KAIDASHI' and new.cred_type <> 'SITE_REG') then
    raise exception 'Loại tư cách % không hợp lệ với loại người tham gia % (02-08: 許可 ≠ 承認)', new.cred_type, k;
  end if;
  return new;
end $$;

create trigger credentials_kind before insert or update on public.credentials
for each row execute function public.check_credential_kind();

-- BR-PERM-01: is the participant eligible on a given date? Returns null when OK, else the reason.
create or replace function public.eligibility_reason(p_participant bigint, p_date date)
returns text language sql stable as $$
  select case
    when c.id is null then 'Chưa có tư cách tham gia'
    when c.status = 'SUSPENDED' then c.cred_type || ' đang tạm dừng (一時停止)'
    when c.status = 'REVIEW' then c.cred_type || ' đang thẩm định lại (再審査)'
    when c.status = 'EXPIRED' or c.valid_to < p_date then c.cred_type || ' đã hết hạn (失効 ' || c.valid_to || ')'
    when c.valid_from > p_date then c.cred_type || ' chưa có hiệu lực (từ ' || c.valid_from || ')'
    else null end
  from (select 1) d
  left join lateral (
    select * from credentials where participant_id = p_participant
    order by valid_to desc limit 1) c on true
$$;

-- ---------- Business days (BR-CLOSE-01) ----------
create table public.business_days (
  biz_date date primary key,
  status text not null default 'OPEN' check (status in ('OPEN','LOCKED')),
  locked_by uuid,
  locked_at timestamptz
);

create or replace function public.is_locked(p_date date) returns boolean
language sql stable as $$
  select coalesce((select status = 'LOCKED' from business_days where biz_date = p_date), false)
$$;

-- ---------- Lots (FR-LOT-01..04, FIG-011) ----------
create table public.lots (
  id bigserial primary key,
  lot_code text not null unique,
  biz_date date not null default public.jst_today(),
  shipper text not null,
  item text not null,
  unit text not null default 'thùng',
  initial_qty numeric(12,2) not null check (initial_qty > 0),
  available_qty numeric(12,2) not null check (available_qty >= 0),  -- BR-LOT-02
  status text not null default 'RECEIVED' check (status in ('RECEIVED','INSPECTED','PUBLISHED','CONFIRMED','DELIVERED')),
  inspection_grade text,
  inspection_note text,
  inspected_by uuid,
  inspected_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------- Trades (FR-AITAI-*, FR-SERI-*, FIG-012) ----------
create table public.trades (
  id bigserial primary key,
  trade_code text not null unique,
  trade_type text not null check (trade_type in ('AITAI','SERI')),
  biz_date date not null default public.jst_today(),
  lot_id bigint not null references public.lots(id),
  buyer_id bigint not null references public.participants(id),
  qty numeric(12,2) not null check (qty > 0),
  unit_price integer not null check (unit_price > 0),
  amount bigint generated always as (round(qty * unit_price)) stored,
  status text not null default 'PENDING' check (status in ('PENDING','CONFIRMED','CANCELLED')),
  confirmed_by uuid,
  confirmed_at timestamptz,
  result_time timestamptz,           -- せり: time the floor result was fixed
  cancel_reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- FR-CORR-03 / BR-CLOSE-01: no direct change to a locked day.
create or replace function public.block_locked_day() returns trigger
language plpgsql as $$
declare d date;
begin
  d := case when tg_op = 'DELETE' then old.biz_date else new.biz_date end;
  -- Note: an audit row written here would be rolled back by the exception below,
  -- so the blocked attempt is logged by the API layer (log_blocked_attempt) instead.
  if public.is_locked(d) or (tg_op <> 'INSERT' and public.is_locked(old.biz_date)) then
    raise exception 'BR-CLOSE-01: ngày nghiệp vụ % đã khóa, chỉ được điều chỉnh qua phiếu FORM-CORR-01', d;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger trades_locked before insert or update or delete on public.trades
for each row execute function public.block_locked_day();
create trigger lots_locked before update or delete on public.lots
for each row execute function public.block_locked_day();

-- ---------- Adjustments (FR-CORR-01..02, FORM-CORR-01) ----------
create table public.adjustments (
  id bigserial primary key,
  trade_id bigint not null references public.trades(id),
  reason text not null,
  evidence text,
  new_qty numeric(12,2) check (new_qty > 0),
  new_unit_price integer check (new_unit_price > 0),
  status text not null default 'REQUESTED' check (status in ('REQUESTED','APPROVED','REJECTED','MORE_INFO')),
  requested_by uuid not null default auth.uid(),
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text
);

-- Reverse/delta records: the original trade row is never overwritten.
create table public.trade_deltas (
  id bigserial primary key,
  adjustment_id bigint not null references public.adjustments(id),
  trade_id bigint not null references public.trades(id),
  delta_qty numeric(12,2) not null,
  delta_amount bigint not null,
  applied_biz_date date not null default public.jst_today(),
  created_at timestamptz not null default now()
);

-- ---------- Deliveries (FR-DEL-01..05, FIG-014, FIG-029) ----------
create table public.deliveries (
  id bigserial primary key,
  trade_id bigint not null references public.trades(id),
  seq integer not null,
  qty numeric(12,2) not null check (qty >= 0),
  exception_type text check (exception_type in ('SHORT','OVER','RETURN','PARTIAL_CANCEL')),
  reason text,
  recorded_by uuid default auth.uid(),
  recorded_at timestamptz not null default now(),
  unique (trade_id, seq)
);

-- Completion is a separate record so a trade of a locked day can still be marked delivered.
create table public.delivery_completions (
  trade_id bigint primary key references public.trades(id),
  completed_by uuid default auth.uid(),
  completed_at timestamptz not null default now()
);

-- ---------- Rule versions & incentive (FR-INC-*, FR-RULE-01, GOV-RULE-01, BR-INC-01) ----------
create table public.rule_versions (
  id bigserial primary key,
  version_no text not null unique,
  rate numeric(6,4) not null check (rate > 0 and rate < 1),   -- 交付率
  effective_from date not null,
  status text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','ROLLED_BACK')),
  note text,
  maker uuid default auth.uid(),
  checker uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

-- Payments by buyer per month: input for 完納奨励金 (paid on or before due date → eligible).
create table public.payments (
  id bigserial primary key,
  participant_id bigint not null references public.participants(id),
  period text not null,          -- YYYY-MM
  due_date date not null,
  paid_date date,
  unique (participant_id, period)
);

create table public.incentive_results (
  id bigserial primary key,
  period text not null,
  participant_id bigint not null references public.participants(id),
  eligible_amount bigint not null,
  on_time boolean not null,
  rule_version_id bigint references public.rule_versions(id),
  rate numeric(6,4),
  amount bigint not null,
  is_delta boolean not null default false,
  note text,
  run_by uuid default auth.uid(),
  run_at timestamptz not null default now()
);

-- BR-INC-01: amount × rate × 110/100, round down to JPY, no grace period, overdue → 0.
create or replace function public.calc_incentive(p_eligible bigint, p_rate numeric, p_due date, p_paid date)
returns bigint language sql immutable as $$
  select case when p_paid is null or p_paid > p_due then 0
              else floor(p_eligible * p_rate * 110 / 100)::bigint end
$$;

-- Rule version in force on a date (latest approved with effective_from <= date).
create or replace function public.rule_in_force(p_date date) returns bigint
language sql stable as $$
  select id from rule_versions where status = 'APPROVED' and effective_from <= p_date
  order by effective_from desc, id desc limit 1
$$;

-- ---------- Views ----------
create or replace view public.v_participants with (security_invoker = true) as
select p.*, c.id as cred_id, c.cred_type, c.cred_no, c.valid_from, c.valid_to, c.status as cred_status,
       public.eligibility_reason(p.id, public.jst_today()) as ineligible_reason,
       c.valid_to - public.jst_today() as days_left
from public.participants p
left join lateral (select * from public.credentials where participant_id = p.id order by valid_to desc limit 1) c on true;

create or replace view public.v_trade_delivery with (security_invoker = true) as
select t.id as trade_id,
       t.qty + coalesce((select sum(delta_qty) from trade_deltas d where d.trade_id = t.id), 0) as final_qty,
       coalesce((select sum(qty) from deliveries dl where dl.trade_id = t.id and coalesce(dl.exception_type,'') not in ('RETURN','PARTIAL_CANCEL')), 0) as delivered_qty,
       (select count(*) from deliveries dl where dl.trade_id = t.id and dl.exception_type is not null) as exception_count,
       (select completed_at from delivery_completions c where c.trade_id = t.id) as completed_at
from trades t where t.status = 'CONFIRMED';
