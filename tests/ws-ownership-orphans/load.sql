-- Carga em escala de produção (medida em 03/12/2026): 1,57 milhão de posses, 858 mil
-- órfãs. Uso: psql -v scale=1 -f load.sql  (scale=0.01 para teste rápido).
-- Posse órfã: id sorteado que nunca existiu na tabela de origem; datas espalhadas em
-- 60 dias, e uma parte recente (menos de 3 dias) para exercitar a idade mínima.
\if :{?scale}
\else
  \set scale 1
\endif
set session_replication_role = replica;   -- carga: sem gatilhos de posse nem de revisão
set client_min_messages = warning;

create temp table sector (n int, id uuid);
insert into sector values (0, 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d'), (1, '7d2ed5aa-5d21-4c7c-9f50-0e1b8f1a0001'), (2, '7d2ed5aa-5d21-4c7c-9f50-0e1b8f1a0002');

-- relação, vivas (linhas na tabela de origem), órfãs
create temp table plan (rel text, live int, orphan int);
insert into plan select rel, ceil(live * :scale)::int, ceil(orphan * :scale)::int from (values
  ('alert_logs', 19421, 677428),
  ('production_search_index', 1118, 50963),
  ('production_events', 101087, 23792),
  ('pcp_import_rows', 92683, 20578),
  ('production_pieces', 92716, 20430),
  ('production_tags', 92716, 20430),
  ('production_lot_items', 92707, 20428),
  ('production_realtime_counters', 243, 7337),
  ('production_orders', 1122, 4556),
  ('production_stage_readings', 8380, 3364),
  ('production_lots', 1122, 294),
  ('customer_covers', 437, 107),
  ('promob_import_batches', 42, 15),
  ('system_audit_logs', 102113, 0),
  ('replacement_orders', 21153, 5)) v(rel, live, orphan);

-- Recursos vivos (com id), na ordem em que os pais vêm antes dos filhos.
insert into public.promob_import_batches (id) select gen_random_uuid() from generate_series(1, (select live from plan where rel = 'promob_import_batches'));
insert into public.customer_covers (id) select gen_random_uuid() from generate_series(1, (select live from plan where rel = 'customer_covers'));
insert into public.production_orders (id) select gen_random_uuid() from generate_series(1, (select live from plan where rel = 'production_orders'));
insert into public.production_lots (id, production_order_id, order_id, pcp_import_batch_id, customer_cover_id)
  select gen_random_uuid(), o.a[1 + g % cardinality(o.a)], o.a[1 + (g + 1) % cardinality(o.a)], b.a[1 + g % cardinality(b.a)], c.a[1 + g % cardinality(c.a)]
    from generate_series(1, (select live from plan where rel = 'production_lots')) g,
         (select array_agg(id) a from public.production_orders) o,
         (select array_agg(id) a from public.promob_import_batches) b,
         (select array_agg(id) a from public.customer_covers) c;
insert into public.production_pieces (id, lot_id, production_order_id, pcp_import_batch_id)
  select gen_random_uuid(), l.a[1 + g % cardinality(l.a)], o.a[1 + g % cardinality(o.a)], b.a[1 + g % cardinality(b.a)]
    from generate_series(1, (select live from plan where rel = 'production_pieces')) g,
         (select array_agg(id) a from public.production_lots) l,
         (select array_agg(id) a from public.production_orders) o,
         (select array_agg(id) a from public.promob_import_batches) b;
insert into public.production_lot_items (id, lot_id)
  select gen_random_uuid(), l.a[1 + g % cardinality(l.a)]
    from generate_series(1, (select live from plan where rel = 'production_lot_items')) g, (select array_agg(id) a from public.production_lots) l;
insert into public.production_tags (id, piece_id, lot_id, item_id)
  select gen_random_uuid(), p.a[1 + g % cardinality(p.a)], l.a[1 + g % cardinality(l.a)], i.a[1 + g % cardinality(i.a)]
    from generate_series(1, (select live from plan where rel = 'production_tags')) g,
         (select array_agg(id) a from public.production_pieces) p,
         (select array_agg(id) a from public.production_lots) l,
         (select array_agg(id) a from public.production_lot_items) i;
insert into public.production_events (id, lot_id, piece_id, production_order_id)
  select gen_random_uuid(), l.a[1 + g % cardinality(l.a)], p.a[1 + g % cardinality(p.a)], o.a[1 + g % cardinality(o.a)]
    from generate_series(1, (select live from plan where rel = 'production_events')) g,
         (select array_agg(id) a from public.production_lots) l,
         (select array_agg(id) a from public.production_pieces) p,
         (select array_agg(id) a from public.production_orders) o;
insert into public.pcp_import_rows (id, batch_id)
  select gen_random_uuid(), b.a[1 + g % cardinality(b.a)]
    from generate_series(1, (select live from plan where rel = 'pcp_import_rows')) g, (select array_agg(id) a from public.promob_import_batches) b;
insert into public.production_stage_readings (id, lot_id, piece_id)
  select gen_random_uuid(), l.a[1 + g % cardinality(l.a)], p.a[1 + g % cardinality(p.a)]
    from generate_series(1, (select live from plan where rel = 'production_stage_readings')) g,
         (select array_agg(id) a from public.production_lots) l, (select array_agg(id) a from public.production_pieces) p;
insert into public.production_realtime_counters (id, lot_id)
  select gen_random_uuid(), l.a[1 + g % cardinality(l.a)] from generate_series(1, (select live from plan where rel = 'production_realtime_counters')) g, (select array_agg(id) a from public.production_lots) l;
insert into public.alert_logs (id, signature) select gen_random_uuid(), 'sig-' || g from generate_series(1, (select live from plan where rel = 'alert_logs')) g;
insert into public.production_search_index (id) select gen_random_uuid() from generate_series(1, (select live from plan where rel = 'production_search_index'));
insert into public.system_audit_logs (id) select gen_random_uuid() from generate_series(1, (select live from plan where rel = 'system_audit_logs'));
insert into public.replacement_orders (id) select gen_random_uuid() from generate_series(1, (select live from plan where rel = 'replacement_orders'));

-- Posse dos recursos vivos (antigas: 5 a 60 dias).
do $$
declare r record;
begin
  for r in select p.rel from plan p where p.live > 0 loop
    execute format($q$insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
      select %L, t.id::text, (select id from sector where n = (abs(hashtext(t.id::text)) %% 3)),
             case when random() < 0.05 then 'linked' else 'request' end,
             now() - interval '5 days' - random() * interval '55 days'
        from public.%I t$q$, r.rel, r.rel);
  end loop;
end $$;

-- Posse órfã: 85% com mais de 3 dias, 15% recente.
do $$
declare r record;
begin
  for r in select p.rel, p.orphan from plan p where p.orphan > 0 loop
    execute format($q$insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
      select %L, gen_random_uuid()::text, (select id from sector where n = (g %% 3)),
             case when random() < 0.05 then 'linked' else 'request' end,
             case when random() < 0.85 then now() - interval '3 days 1 hour' - random() * interval '57 days'
                  else now() - random() * interval '2 days 23 hours' end
        from generate_series(1, %s) g$q$, r.rel, r.orphan);
  end loop;
end $$;

set session_replication_role = origin;
analyze;
select relation_name, count(*) total from private.ws_ownership group by 1 order by 2 desc limit 5;
select pg_size_pretty(pg_total_relation_size('private.ws_ownership')) as tamanho_ws_ownership, (select count(*) from private.ws_ownership) as linhas;
