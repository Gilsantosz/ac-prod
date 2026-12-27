-- Esquema mínimo para testar 20261203160000_ws_ownership_orphans_v1.sql num Postgres
-- limpo (16 ou 17). Reproduz o que a limpeza usa: private.ws_ownership com os mesmos
-- índices e os 3 gatilhos de revisão de consulta (copiados de produção), ws_relations,
-- ws_edges, tabelas de origem com gatilho de posse simplificado (mesma lógica de
-- ON CONFLICT DO NOTHING de private.ws_guard_write) e o schema cron (pg_cron falso,
-- ver run.sh). Somente teste: nada daqui vai para produção.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end
$$;

create schema if not exists private;
create extension if not exists pg_cron;   -- falso, instalado por run.sh

create table private.ws_relations (relation_name text primary key, kind text not null);
create table private.ws_edges (
  relation_name text not null, column_name text not null, parent_relation text not null,
  primary key (relation_name, column_name, parent_relation));

create table private.ws_ownership (
  relation_name text not null,
  resource_id text not null,
  sector_id uuid not null,
  source text not null,
  created_at timestamptz not null default now(),
  primary key (relation_name, resource_id)
);
create index ws_ownership_sector_idx on private.ws_ownership (sector_id, relation_name, resource_id);
create index ws_ownership_alert_logs_ios_idx on private.ws_ownership (resource_id, relation_name) include (sector_id) where relation_name = 'alert_logs';
create index ws_ownership_lots_ios_idx on private.ws_ownership (resource_id, relation_name) include (sector_id) where relation_name = 'production_lots';
create index ws_ownership_pieces_cover_idx on private.ws_ownership (resource_id) include (sector_id) where relation_name = 'production_pieces';
create index ws_ownership_pieces_ios_idx on private.ws_ownership (resource_id, relation_name) include (sector_id) where relation_name = 'production_pieces';

-- Tabelas de origem (id uuid; colunas só onde há aresta ou regra de revisão).
create table public.alert_logs (id uuid primary key default gen_random_uuid(), signature text unique, message text, rule_id uuid);
create table public.production_orders (id uuid primary key default gen_random_uuid());
create table public.promob_import_batches (id uuid primary key default gen_random_uuid());
create table public.customer_covers (id uuid primary key default gen_random_uuid());
create table public.production_lots (id uuid primary key default gen_random_uuid(), production_order_id uuid, order_id uuid, pcp_import_batch_id uuid, customer_cover_id uuid);
create table public.production_pieces (id uuid primary key default gen_random_uuid(), lot_id uuid, production_order_id uuid, pcp_import_batch_id uuid, original_piece_id uuid);
create table public.production_events (id uuid primary key default gen_random_uuid(), lot_id uuid, piece_id uuid, production_order_id uuid);
create table public.production_tags (id uuid primary key default gen_random_uuid(), piece_id uuid, lot_id uuid, item_id uuid);
create table public.production_lot_items (id uuid primary key default gen_random_uuid(), lot_id uuid);
create table public.pcp_import_rows (id uuid primary key default gen_random_uuid(), batch_id uuid);
create table public.system_audit_logs (id uuid primary key default gen_random_uuid());
create table public.production_search_index (id uuid primary key default gen_random_uuid());
create table public.production_realtime_counters (id uuid primary key default gen_random_uuid(), lot_id uuid);
create table public.replacement_orders (id uuid primary key default gen_random_uuid());
create table public.production_stage_readings (id uuid primary key default gen_random_uuid(), lot_id uuid, piece_id uuid);
create table public.profiles (id uuid primary key default gen_random_uuid());
-- Filho em private (como collection_dashboard_batch_snapshots em produção): protege a posse do pai.
create table private.collection_dashboard_batch_snapshots (id uuid primary key default gen_random_uuid(), pcp_import_batch_id uuid);
-- Relação cuja tabela de origem não tem id uuid (nunca varrida) e uma visão.
create table public.legacy_counters (id bigint primary key);
create view public.v_customer_cover_summary as select id as pcp_import_batch_id from public.promob_import_batches;

insert into private.ws_relations (relation_name, kind) values
  ('alert_logs','r'),('production_orders','r'),('promob_import_batches','r'),('customer_covers','r'),
  ('production_lots','r'),('production_pieces','r'),('production_events','r'),('production_tags','r'),
  ('production_lot_items','r'),('pcp_import_rows','r'),('system_audit_logs','r'),('production_search_index','r'),
  ('production_realtime_counters','r'),('replacement_orders','r'),('production_stage_readings','r'),
  ('profiles','r'),('legacy_counters','r'),('v_customer_cover_summary','v'),('collection_dashboard_batch_snapshots','c');

insert into private.ws_edges (relation_name, column_name, parent_relation) values
  ('production_pieces','lot_id','production_lots'),('production_events','lot_id','production_lots'),
  ('production_tags','lot_id','production_lots'),('production_lot_items','lot_id','production_lots'),
  ('production_stage_readings','lot_id','production_lots'),('production_realtime_counters','lot_id','production_lots'),
  ('production_lots','production_order_id','production_orders'),('production_lots','order_id','production_orders'),
  ('production_pieces','production_order_id','production_orders'),('production_events','production_order_id','production_orders'),
  ('production_tags','piece_id','production_pieces'),('production_events','piece_id','production_pieces'),
  ('production_pieces','original_piece_id','production_pieces'),('production_stage_readings','piece_id','production_pieces'),
  ('production_lots','pcp_import_batch_id','promob_import_batches'),('pcp_import_rows','batch_id','promob_import_batches'),
  ('production_pieces','pcp_import_batch_id','promob_import_batches'),
  ('v_customer_cover_summary','pcp_import_batch_id','promob_import_batches'),
  ('collection_dashboard_batch_snapshots','pcp_import_batch_id','promob_import_batches'),
  ('production_lots','customer_cover_id','customer_covers'),
  ('production_tags','item_id','production_lot_items'),
  ('alert_logs','rule_id','automation_rules');

-- Setor do "pedido" nos testes: set_config('test.sector', '<uuid>', false).
-- Gatilho de posse: mesma forma do final de private.ws_guard_write (grava a posse do
-- id ANTES de o INSERT ... ON CONFLICT decidir entre inserir e atualizar).
create function private.ws_guard_write() returns trigger
language plpgsql security definer set search_path = pg_catalog as $fn$
declare v_sector uuid := nullif(current_setting('test.sector', true), '')::uuid;
begin
  if tg_op = 'DELETE' then return old; end if;
  if v_sector is not null and tg_table_name <> 'profiles' then
    insert into private.ws_ownership (relation_name, resource_id, sector_id, source)
    values (tg_table_name, new.id::text, v_sector, 'request') on conflict do nothing;
  end if;
  return new;
end $fn$;
do $$
declare r record;
begin
  for r in select relation_name from private.ws_relations
            where to_regclass('public.' || relation_name) is not null
              and (select relkind from pg_class where oid = to_regclass('public.' || relation_name)) = 'r'
              and relation_name <> 'legacy_counters' loop
    execute format('create trigger ws_sector_write_guard before insert or update or delete on public.%I
                    for each row execute function private.ws_guard_write()', r.relation_name);
  end loop;
end $$;

-- Revisão de consulta: funções e gatilhos copiados de produção (03/12/2026).
create table private.consultation_paging_config_v2 (id boolean primary key default true check (id), enabled boolean not null default false);
insert into private.consultation_paging_config_v2 values (true, true);
create table private.consultation_revision_deltas_v2 (
  kind text not null, target_id uuid not null, txid bigint not null default txid_current(),
  primary key (kind, target_id, txid));
create function private.consultation_paging_enabled_v2() returns boolean language sql stable security definer set search_path to 'pg_catalog' as $fn$
  select coalesce((select enabled from private.consultation_paging_config_v2 where id), false) $fn$;
create function private.bump_consultation_revision_v2(p_kind text, p_id uuid) returns void language sql security definer set search_path to 'pg_catalog' as $fn$
  insert into private.consultation_revision_deltas_v2(kind, target_id) select p_kind, p_id where p_id is not null on conflict (kind, target_id, txid) do nothing $fn$;
create function private.consultation_scope_keys_v2(p_row jsonb, p_relation text)
returns table(kind text, target_id uuid) language plpgsql security definer set search_path to 'pg_catalog' as $fn$
DECLARE lot uuid; ord uuid; batch uuid; related record; piece uuid;
BEGIN
 IF p_row IS NULL THEN RETURN; END IF;
 IF p_relation IN('profiles','sector_profiles','sector_cells','cells','sectors','sector_access_config') THEN
  RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
 END IF;
 IF p_relation='ws_ownership' THEN
  IF p_row->>'relation_name' IN('profiles','cells','operators') THEN
   RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
  END IF;
  IF p_row->>'relation_name'='production_pieces' THEN
   SELECT to_jsonb(p) INTO p_row FROM public.production_pieces p WHERE p.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_pieces';
  ELSIF p_row->>'relation_name'='production_lots' THEN
   SELECT to_jsonb(l) INTO p_row FROM public.production_lots l WHERE l.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_lots';
  ELSIF p_row->>'relation_name'='production_orders' THEN
   SELECT to_jsonb(o) INTO p_row FROM public.production_orders o WHERE o.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_orders';
  ELSIF p_row->>'relation_name'='promob_import_batches' THEN
   SELECT to_jsonb(b) INTO p_row FROM public.promob_import_batches b WHERE b.id=(p_row->>'resource_id')::uuid;
   p_relation:='promob_import_batches';
  ELSE RETURN; END IF;
 END IF;
 IF p_relation='production_orders' THEN
  ord:=(p_row->>'id')::uuid;
  RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
  FOR related IN SELECT l.id,l.pcp_import_batch_id FROM public.production_lots l
   WHERE l.production_order_id=ord OR l.order_id=ord ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'general_lot'::text,related.pcp_import_batch_id::uuid WHERE related.pcp_import_batch_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 IF p_relation IN('promob_import_batches','external_packaging_imports') THEN
  batch:=CASE WHEN p_relation='promob_import_batches' THEN (p_row->>'id')::uuid ELSE (p_row->>'batch_id')::uuid END;
  RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
  FOR related IN SELECT l.id,coalesce(l.production_order_id,l.order_id) order_id FROM public.production_lots l
   WHERE l.pcp_import_batch_id=batch ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'order'::text,related.order_id::uuid WHERE related.order_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 lot:=CASE WHEN p_relation='production_lots' THEN (p_row->>'id')::uuid ELSE (p_row->>'lot_id')::uuid END;
 ord:=coalesce((p_row->>'production_order_id')::uuid,(p_row->>'order_id')::uuid);
 batch:=(p_row->>'pcp_import_batch_id')::uuid;
 piece:=(p_row->>'piece_id')::uuid;
 IF lot IS NULL AND piece IS NOT NULL THEN
  SELECT p.lot_id,coalesce(ord,p.production_order_id),coalesce(batch,p.pcp_import_batch_id) INTO lot,ord,batch
  FROM public.production_pieces p WHERE p.id=piece;
 END IF;
 IF lot IS NOT NULL THEN
  SELECT l.production_order_id,l.order_id,l.pcp_import_batch_id INTO related FROM public.production_lots l WHERE l.id=lot;
  IF FOUND THEN ord:=coalesce(ord,related.production_order_id,related.order_id);batch:=coalesce(batch,related.pcp_import_batch_id); END IF;
 END IF;
 RETURN QUERY SELECT 'lot'::text,lot::uuid WHERE lot IS NOT NULL;
 RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
 RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
END $fn$;
create function private.track_consultation_revision_v2() returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $fn$
DECLARE rows_sql text; key record;
BEGIN
 IF NOT private.consultation_paging_enabled_v2() THEN RETURN NULL; END IF;
 rows_sql:=CASE TG_OP WHEN 'INSERT' THEN 'SELECT to_jsonb(n) data FROM consultation_new_rows n'
 WHEN 'DELETE' THEN 'SELECT to_jsonb(o) data FROM consultation_old_rows o'
 ELSE 'SELECT to_jsonb(o) data FROM consultation_old_rows o UNION ALL SELECT to_jsonb(n) data FROM consultation_new_rows n' END;
 FOR key IN EXECUTE 'SELECT DISTINCT k.kind,k.target_id FROM ('||rows_sql||') bodies
  CROSS JOIN LATERAL private.consultation_scope_keys_v2(bodies.data,$1) k WHERE k.target_id IS NOT NULL ORDER BY k.kind,k.target_id'
 USING TG_TABLE_NAME LOOP
  PERFORM private.bump_consultation_revision_v2(key.kind,key.target_id);
 END LOOP;
 RETURN NULL;
END $fn$;
create trigger consultation_revision_delete_v2 after delete on private.ws_ownership referencing old table as consultation_old_rows for each statement execute function private.track_consultation_revision_v2();
create trigger consultation_revision_insert_v2 after insert on private.ws_ownership referencing new table as consultation_new_rows for each statement execute function private.track_consultation_revision_v2();
create trigger consultation_revision_update_v2 after update on private.ws_ownership referencing old table as consultation_old_rows new table as consultation_new_rows for each statement execute function private.track_consultation_revision_v2();

alter table private.ws_ownership set (autovacuum_vacuum_scale_factor = 0.01);
