import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
await db.exec("SET TIME ZONE 'America/Sao_Paulo'");
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sectorA = id(9001), sectorB = id(9002), actor = id(8001);
const read = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const migration = await read('20261123030000_shift_center_machine_context_layout.sql');
const summaryMigration = await read('20261123031000_shift_center_summary_single_scope.sql');
let checks = 0;
const eq = (actual, expected, note) => { assert.deepEqual(actual, expected, note); checks++; };
const value = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
const reject = async (sql, message) => { await assert.rejects(db.query(sql), message); checks++; };
const tables = {
  production_machines: 'name text,cell_name text,station_name text,active boolean default true',
  production_collection_events: 'machine_id uuid,cell_name text,date date,status text,result_status text,occurred_at timestamptz,created_at_client timestamptz,created_at timestamptz default now(),lot_id uuid,pcp_import_batch_id uuid,production_order_id uuid,piece_id uuid,lot_code text,general_lot_code text,order_number text,piece_code text',
  production_pieces: 'lot_id uuid,pcp_import_batch_id uuid,production_order_id uuid,general_lot_code text,lot_code text,order_number text,traceability_code text,piece_code text',
  production_lots: 'pcp_import_batch_id uuid,production_order_id uuid,general_lot_code text,lot_code text,order_number text',
  production_orders: 'order_number text,system_order_number text,order_code text',
  promob_import_batches: 'general_lot_code text,total_parts integer default 10,completed_parts integer default 2,pending_parts integer default 8,progress_percent numeric default 20,total_operations integer default 20,completed_operations integer default 4,customers_count integer default 1,created_at timestamptz default now(),status text default \'imported\',production_archived boolean default false,production_closed_at timestamptz',
  occurrences: 'machine_id uuid,cell text,reason text,started_at timestamptz,created_at timestamptz default now(),status text,occurrence_type text,date date,duration_minutes numeric,downtime numeric',
  replacement_orders: 'general_lot_code text,lot_code text,order_number text,customer_name text,origin_cell_name text,created_at timestamptz default now(),status text',
  quality_nonconformities: 'severity text,deadline timestamptz,status text',
  production_events: 'cell_name text,event_type text,created_at timestamptz default now()',
  production_entries: 'date date,downtime numeric',
};
try {
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA private; CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role',true) $$;
    CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$ BEGIN
      IF current_setting('test.sector',true) NOT IN ('${sectorA}','${sectorB}') THEN RAISE EXCEPTION 'SECTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END $$;
    CREATE TABLE public.profiles(id uuid primary key,dashboard_layout jsonb);
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY self_profile ON public.profiles FOR ALL TO authenticated USING(id=auth.uid()) WITH CHECK(id=auth.uid());
    GRANT SELECT,UPDATE ON public.profiles TO authenticated;
    INSERT INTO public.profiles VALUES('${actor}','{"order":["original-dashboard"]}'),('${id(8002)}','{}');
    SELECT set_config('test.actor','${actor}',false),set_config('test.role','authenticated',false),set_config('test.sector','${sectorA}',false);
  `);
  for (const [table, columns] of Object.entries(tables)) await db.exec(`
    CREATE TABLE public.${table}(id uuid primary key,sector_id uuid not null,${columns});
    ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
    CREATE POLICY visible ON public.${table} FOR SELECT TO authenticated USING(true);
    CREATE POLICY workspace_selected_read ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated
      USING(sector_id=nullif(current_setting('test.sector',true),'')::uuid);
    CREATE VIEW sector_workspace.${table} WITH(security_barrier=true) AS
      SELECT * FROM public.${table} WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
  `);
  await db.exec(`GRANT USAGE ON SCHEMA public,private,auth,sector_workspace TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace TO authenticated;
    INSERT INTO production_machines(id,sector_id,name,cell_name,active) VALUES
      ('${id(1)}','${sectorA}','Ativa','Corte',true),('${id(2)}','${sectorA}','Outra ativa','Bordo',true),
      ('${id(3)}','${sectorB}','Outro setor','Corte CS',true),('${id(4)}','${sectorA}','Desativada','Corte',false),
      ('${id(5)}','${sectorA}','Vínculo fora do setor','Corte',true);
    INSERT INTO promob_import_batches(id,sector_id,general_lot_code) VALUES('${id(2001)}','${sectorA}','GL-42'),('${id(2002)}','${sectorB}','SEGREDO-LOTE');
    INSERT INTO production_orders(id,sector_id,order_number) VALUES('${id(3001)}','${sectorA}','PED-123'),('${id(3002)}','${sectorB}','SEGREDO-PEDIDO');
    INSERT INTO production_lots(id,sector_id,pcp_import_batch_id,production_order_id,lot_code,order_number) VALUES
      ('${id(1001)}','${sectorA}','${id(2001)}','${id(3001)}','LOT-123','PED-123'),
      ('${id(1002)}','${sectorB}','${id(2002)}','${id(3002)}','SEGREDO','SEGREDO-PEDIDO');
    INSERT INTO production_pieces(id,sector_id,lot_id,pcp_import_batch_id,production_order_id,traceability_code) VALUES
      ('${id(4001)}','${sectorA}','${id(1001)}','${id(2001)}','${id(3001)}','PECA-99'),
      ('${id(4002)}','${sectorB}','${id(1002)}','${id(2002)}','${id(3002)}','SEGREDO-PECA');
    INSERT INTO production_collection_events(id,sector_id,machine_id,cell_name,date,status,result_status,occurred_at,lot_id,pcp_import_batch_id,production_order_id,piece_id)
    SELECT ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${sectorA}','${id(1)}','Corte',current_date,'synced','approved',current_date::timestamptz+n*interval '1 second','${id(1001)}','${id(2001)}','${id(3001)}','${id(4001)}' FROM generate_series(1,4000) n;
    INSERT INTO production_collection_events(id,sector_id,machine_id,cell_name,date,status,result_status,occurred_at,piece_id) VALUES
      ('${id(6001)}','${sectorA}','${id(1)}','Corte',current_date,'ignored','duplicated',current_date::timestamptz+interval '10 hours','${id(4001)}'),
      ('${id(6002)}','${sectorA}','${id(1)}','Corte',current_date,'ignored','rejected',current_date::timestamptz+interval '11 hours','${id(4002)}'),
      ('${id(6003)}','${sectorA}','${id(2)}','Bordo',current_date,'synced','approved',current_date::timestamptz+interval '1 second',null),
      ('${id(6004)}','${sectorB}','${id(3)}','Corte CS',current_date,'synced','approved',current_date::timestamptz+interval '10 hours','${id(4002)}'),
      ('${id(6005)}','${sectorA}','${id(5)}','Corte',current_date,'synced','approved',current_date::timestamptz+interval '10 hours','${id(4002)}');
    UPDATE production_collection_events SET lot_code='LEGADO-10',order_number='PED-LEGADO' WHERE id='${id(6003)}';
    INSERT INTO occurrences(id,sector_id,machine_id,cell,reason,started_at,status,occurrence_type,date) VALUES
      ('${id(7001)}','${sectorA}','${id(2)}','Bordo','Manutenção',now()-interval '15 minutes','open','downtime',current_date),
      ('${id(7002)}','${sectorB}','${id(3)}','Corte CS','Não visível',now(),'open','downtime',current_date);
    INSERT INTO production_events(id,sector_id,cell_name,event_type,created_at) VALUES
      ('${id(7101)}','${sectorA}','Corte','stage_advance',now()),('${id(7102)}','${sectorB}','Corte CS','stage_advance',now());
  `);
  await db.exec(await read('20261109030000_shift_center_summary_v1.sql'));
  await db.exec(migration);
  await db.exec('SET ROLE authenticated');
  const date = await value('SELECT current_date::text');
  const result = await value('SELECT public.get_shift_machine_status_v1($1::date)', [date]);
  eq(result.machines.map(row => row.name).sort(), ['Ativa','Outra ativa','Vínculo fora do setor'].sort(), 'somente máquinas ativas do setor');
  eq(result.events.length, 3, 'máquina com evento antigo sobrevive a mais de 3000 leituras de outra máquina');
  eq(result.events.find(row => row.machine_id === id(1)).general_lot_code, 'GL-42', 'resolve lote pelo vínculo da peça, mesmo sem textos no evento');
  eq(result.events.find(row => row.machine_id === id(1)).order_number, 'PED-123', 'resolve pedido e ignora rejeição mais recente');
  eq(result.events.find(row => row.machine_id === id(1)).piece_code, 'PECA-99', 'rastreabilidade da peça');
  eq(result.events.find(row => row.machine_id === id(2)).lot_code, 'LEGADO-10', 'preserva evento legado sem vínculo');
  eq(result.events.find(row => row.machine_id === id(5)).order_number, null, 'vínculo de outro setor não vaza pedido');
  eq(result.downtimes.map(row => row.reason), ['Manutenção'], 'paradas limitadas ao setor');
  eq(JSON.stringify(result).includes('SEGREDO'), false, 'nenhum campo de outro setor');
  const prior = await value('SELECT public.get_shift_machine_status_v1(current_date-1)');
  eq(prior.events.length, 0, 'não confunde atividade de outro dia');
  await reject('SELECT public.get_shift_machine_status_v1(current_date-367)', /SHIFT_MACHINE_INVALID_DATE/);
  await db.exec(`UPDATE profiles SET shift_center_layout='{"order":["machines","goals"]}' WHERE id='${actor}';
    UPDATE profiles SET shift_center_layout='{"order":["forbidden"]}' WHERE id='${id(8002)}';`);
  eq(await value(`SELECT dashboard_layout FROM profiles WHERE id='${actor}'`), { order: ['original-dashboard'] }, 'layout do Painel preservado');
  const baseline = await value('SELECT public.get_shift_center_summary_v1(current_date)');
  delete baseline.as_of;
  await db.exec('RESET ROLE');
  eq(await value(`SELECT shift_center_layout FROM profiles WHERE id='${id(8002)}'`), null, 'perfil de outra conta não alterado');
  await db.exec(summaryMigration);
  await db.exec(summaryMigration);
  await db.exec('SET ROLE authenticated');
  const optimized = await value('SELECT public.get_shift_center_summary_v1(current_date)'); delete optimized.as_of;
  eq(optimized, baseline, 'resumo idêntico com RLS simples e sem view redundante');
  await db.exec(`SELECT set_config('test.sector','${sectorB}',false)`);
  const other = await value('SELECT public.get_shift_center_summary_v1(current_date)');
  eq(other.lots.map(row => row.code), ['SEGREDO-LOTE'], 'resumo permanece isolado ao trocar setor');
  await db.exec(`SELECT set_config('test.actor','',false)`);
  await reject('SELECT public.get_shift_center_summary_v1(current_date)', /SHIFT_SUMMARY_AUTHENTICATED_ONLY/);
  await reject('SELECT public.get_shift_machine_status_v1(current_date)', /SHIFT_MACHINE_ACCESS_DENIED/);
  await db.exec('RESET ROLE');
  eq(await value("SELECT has_function_privilege('anon','public.get_shift_machine_status_v1(date)','execute')"), false, 'RPC indisponível ao anônimo');
  eq(await value("SELECT has_function_privilege('service_role','public.get_shift_center_summary_v1(date)','execute')"), false, 'resumo não executa com bypass de RLS');
  eq(await value("SELECT prosecdef FROM pg_proc WHERE oid='public.get_shift_machine_status_v1(date)'::regprocedure"), false, 'leitura permanece invoker');
  console.log(JSON.stringify({ checks, result: 'SHIFT_CENTER_CONTEXT_OK' }));
} finally { await db.close(); }
