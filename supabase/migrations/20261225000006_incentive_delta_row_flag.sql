-- run_incentive delta rows listed 9 target columns but selected 8 values (is_delta missing):
-- 'INSERT has more target columns than expressions'. Same function, with is_delta = true.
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
    select (coalesce(sum(t.amount), 0)
          + coalesce((select sum(d.delta_amount) from trade_deltas d join trades t2 on t2.id = d.trade_id
                      where t2.buyer_id = p.participant_id and to_char(t2.biz_date, 'YYYY-MM') = p_period
                        and to_char(d.applied_biz_date, 'YYYY-MM') = p_period), 0))::bigint as amt
    from trades t where t.buyer_id = p.participant_id and t.status = 'CONFIRMED'
      and to_char(t.biz_date, 'YYYY-MM') = p_period) e on true
  where p.period = p_period and e.amt > 0;

  -- Delta rows: adjustments approved in this period for trades of an earlier period (INC-EDGE-02).
  insert into incentive_results (period, participant_id, eligible_amount, on_time, rule_version_id, rate, amount, is_delta, note)
  select p_period, t.buyer_id, sum(d.delta_amount)::bigint, coalesce(bool_and(pp.paid_date <= pp.due_date), false), rid, rrate,
         sum(calc_incentive(abs(d.delta_amount)::bigint, rrate, pp.due_date, pp.paid_date) * sign(d.delta_amount))::bigint,
         true,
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
