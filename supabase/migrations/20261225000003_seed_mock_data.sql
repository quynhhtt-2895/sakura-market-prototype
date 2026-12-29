-- Mock data (fictional, Appendix C style). Dates are relative to "today" in JST so the demo stays current.
-- Includes the reading traps: expired 許可, suspended 承認, a locked day, partial deliveries, a late payment.

do $$
declare
  today date := public.jst_today();
  d date;
  i int;
  lot_id bigint;
  buyers bigint[];
  b bigint;
  q numeric;
  price int;
  tcount int;
  tid bigint;
  items text[] := array['Cá ngừ vây vàng (キハダ)','Cá thu (サバ)','Mực ống (スルメイカ)','Cá cam (ブリ)','Cá tráp đỏ (マダイ)','Cá mòi (イワシ)'];
  shippers text[] := array['Tàu Sakura-maru No.3','Tàu Hama-maru','Tàu Kaiyo-maru No.8','HTX đánh cá Sakurahama'];
begin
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

  select array_agg(id order by code) into buyers from participants where code in ('N01','N03','B01','B03','K01','K02');

  -- 45 past business days (Sundays closed) + today.
  for d in select gs::date from generate_series(today - 45, today, interval '1 day') gs
           where extract(dow from gs) <> 0 loop
    tcount := 0;
    for i in 1..(case when d = today then 6 else 4 end) loop
      q := 40 + ((extract(doy from d)::int * 7 + i * 13) % 60);
      insert into lots (lot_code, biz_date, shipper, item, unit, initial_qty, available_qty, status,
                        inspection_grade, inspection_note, inspected_at)
      values ('L' || to_char(d,'YYMMDD') || '-' || lpad(i::text, 3, '0'), d,
              shippers[1 + (i % 4)], items[1 + ((extract(doy from d)::int + i) % 6)], 'thùng', q, q,
              case when d = today and i = 6 then 'RECEIVED' when d = today and i = 5 then 'INSPECTED' else 'PUBLISHED' end,
              case when d = today and i = 6 then null else (array['A','A','B','B','C'])[1 + (i % 5)] end,
              case when d = today and i = 6 then null else 'Thẩm định bằng mắt (目利き) – ghi bởi người đánh giá' end,
              case when d = today and i = 6 then null else d + time '03:00' end)
      returning id into lot_id;

      -- Today keeps lots 5 and 6 untraded so the demo can inspect / trade them.
      continue when d = today and i >= 5;

      -- 2 trades per lot: ~90% 相対取引, せり for lot 4 of every 3rd day.
      for b in select unnest(array[buyers[1 + ((extract(doy from d)::int + i) % 6)],
                                   buyers[1 + ((extract(doy from d)::int + i + 3) % 6)]]) loop
        tcount := tcount + 1;
        q := 5 + ((extract(doy from d)::int + tcount * 3) % 12);
        price := 1800 + ((extract(doy from d)::int * 31 + tcount * 97) % 2400);
        insert into trades (trade_code, trade_type, biz_date, lot_id, buyer_id, qty, unit_price, status,
                            confirmed_at, result_time)
        values ((case when i = 4 and extract(doy from d)::int % 3 = 0 then 'S' else 'A' end)
                  || to_char(d,'YYMMDD') || '-' || lpad(tcount::text, 4, '0'),
                case when i = 4 and extract(doy from d)::int % 3 = 0 then 'SERI' else 'AITAI' end,
                d, lot_id, b, q, price,
                case when d = today and tcount = 7 then 'PENDING' else 'CONFIRMED' end,
                case when d = today and tcount = 7 then null else d + time '04:30' end,
                case when i = 4 and extract(doy from d)::int % 3 = 0 then d + time '06:30' end)
        returning id into tid;
        if not (d = today and tcount = 7) then
          update lots set available_qty = available_qty - q, status = 'CONFIRMED' where id = lot_id;
          -- Deliveries: older days fully delivered and completed; yesterday partial; today none.
          if d < today - 1 then
            insert into deliveries (trade_id, seq, qty, recorded_at) values (tid, 1, q, d + time '07:00');
            insert into delivery_completions (trade_id, completed_at) values (tid, d + time '07:30');
          elsif d = today - 1 and tcount % 2 = 1 then
            insert into deliveries (trade_id, seq, qty, recorded_at) values (tid, 1, floor(q / 2), d + time '06:00');
          end if;
        end if;
      end loop;
    end loop;

    -- Days before yesterday are closed (BR-CLOSE-01).
    if d < today - 1 then
      insert into business_days (biz_date, status, locked_at) values (d, 'LOCKED', d + time '10:00');
    else
      insert into business_days (biz_date, status) values (d, 'OPEN');
    end if;
  end loop;

  -- One delivery exception yesterday (FR-DEL-03).
  insert into deliveries (trade_id, seq, qty, exception_type, reason, recorded_at)
  select id, 2, 0, 'SHORT', 'Thiếu 1 thùng khi bốc xếp – chờ xác nhận với chủ hàng', biz_date + time '06:40'
  from trades where biz_date = today - 1 and status = 'CONFIRMED' order by id limit 1;

  -- Rule versions: one in force, one future draft (GOV-RULE-01).
  insert into rule_versions (version_no, rate, effective_from, status, note, approved_at) values
    ('R' || extract(year from today) - 1 || '.1', 0.0050, make_date(extract(year from today)::int - 1, 1, 1), 'APPROVED',
     'Biểu phí 完納奨励金 0,50% – phiên bản đang áp dụng', now()),
    ('R' || extract(year from today) + 1 || '.1', 0.0060, make_date(extract(year from today)::int + 1, 4, 1), 'DRAFT',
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
end $$;
