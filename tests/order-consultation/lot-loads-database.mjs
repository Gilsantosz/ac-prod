import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// PostgreSQL isolado (PGlite) para get_consultation_lot_loads_v1: regra de carga
// fechada pelo roteiro de produção do CSV, RLS do chamador, escopo do setor,
// validação de entrada e rollback. Nenhum banco externo ou dado real é usado.
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const migration = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const extract = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `definição ${start} encontrada`);
  return source.slice(from, to + end.length);
};
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log(`PASS ${name}`); };
const as = async (profile, sector) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.headers',$2,false)",
    [profile ? id(profile) : '', JSON.stringify(sector ? { 'x-client-info': `acprod-workspace/1/${id(sector)}` } : {})]);
  await db.exec('SET ROLE authenticated');
};
const loads = async batches => (await db.query('SELECT * FROM public.get_consultation_lot_loads_v1($1::uuid[])', [batches.map(id)])).rows;
const rejects = async (fn, code) => {
  await assert.rejects(fn, error => error?.code === code || String(error?.message).includes(code));
};
let piece = 1000;
const addOrder = async (batch, order, load, lot, pieces, { sector = 900 } = {}) => {
  if (load) await db.query('INSERT INTO public.pcp_order_load_assignments VALUES($1,$2,$3)', [id(batch), order, load]);
  await db.query('INSERT INTO public.production_lots VALUES($1,$2,$3,$4)', [id(lot), id(batch), id(sector), order]);
  for (const item of pieces) {
    await db.query('INSERT INTO public.production_pieces VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id(piece++), id(lot), id(sector),
      item.active ?? true, item.status ?? 'planned', item.replacement ?? null, item.route, item.done ?? [], item.blocked ?? false]);
  }
};

try {
  const paging = await migration('20261030024837_leoflow_consultation_paging_v2.sql');
  const routeViews = await migration('20261109223504_consultation_route_views_v1.sql');
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA auth, private TO authenticated, anon;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, role text, active boolean, permissions jsonb);
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY self_read ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid());
    GRANT SELECT ON public.profiles TO authenticated;
    INSERT INTO public.profiles VALUES
      ('${id(1)}','viewer',true,'{"view_order_consultation":true}'),
      ('${id(2)}','operator',true,'{"view_order_consultation":false,"view_traceability":false}');
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    DECLARE marker text; selected uuid;
    BEGIN
      marker := coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info','');
      IF marker = '' THEN RETURN NULL; END IF;
      selected := substring(marker FROM 20)::uuid;
      IF auth.uid() IS NULL OR selected NOT IN ('${id(900)}','${id(901)}') THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
      RETURN selected;
    END $$;
    GRANT EXECUTE ON FUNCTION private.ws_requested_sector() TO authenticated;
    CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY, sector_id uuid);
    CREATE TABLE public.pcp_order_load_assignments(batch_id uuid, order_number text, load_code text, PRIMARY KEY (batch_id, order_number));
    CREATE TABLE public.production_lots(id uuid PRIMARY KEY, pcp_import_batch_id uuid, sector_id uuid, order_number text);
    CREATE TABLE public.production_pieces(id uuid PRIMARY KEY, lot_id uuid, sector_id uuid, is_active boolean, status text,
      replacement_status text, route_steps text[], completed_steps text[], is_blocked boolean);
    ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.pcp_order_load_assignments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.promob_import_batches, public.pcp_order_load_assignments, public.production_lots, public.production_pieces TO authenticated;
    CREATE POLICY readable ON public.promob_import_batches FOR SELECT TO authenticated USING (true);
    CREATE POLICY readable ON public.production_lots FOR SELECT TO authenticated USING (true);
    CREATE POLICY readable ON public.production_pieces FOR SELECT TO authenticated USING (true);
    CREATE POLICY workspace_selected_read ON public.promob_import_batches AS RESTRICTIVE FOR SELECT TO authenticated USING (sector_id = private.ws_requested_sector());
    CREATE POLICY workspace_selected_read ON public.production_lots AS RESTRICTIVE FOR SELECT TO authenticated USING (sector_id = private.ws_requested_sector());
    CREATE POLICY workspace_selected_read ON public.production_pieces AS RESTRICTIVE FOR SELECT TO authenticated USING (sector_id = private.ws_requested_sector());
  `);
  await db.exec(await migration('20261015155356_order_consultation_page_access.sql'));
  await db.exec(`CREATE POLICY loads_read ON public.pcp_order_load_assignments FOR SELECT TO authenticated USING (
    (SELECT public.can_view_order_consultation()) AND EXISTS (SELECT 1 FROM public.production_lots lot
      WHERE lot.pcp_import_batch_id = pcp_order_load_assignments.batch_id AND lot.order_number = pcp_order_load_assignments.order_number))`);
  await db.exec(extract(paging, 'CREATE FUNCTION private.consultation_fold_v2', '$f$;'));
  await db.exec(extract(paging, 'CREATE FUNCTION private.consultation_step_v2', '$f$;'));
  await db.exec(extract(routeViews, 'CREATE OR REPLACE FUNCTION private.consultation_route_state_v1', '$route$;'));
  await db.exec('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO authenticated');

  await db.query('INSERT INTO public.promob_import_batches VALUES($1,$2),($3,$4),($5,$6)', [id(100), id(900), id(101), id(901), id(102), id(900)]);
  const done = ['Corte', 'Borda', 'Usinagem'];
  // Carga A: rótulos do CSV em português; Separação/Embalagem pendentes não seguram.
  await addOrder(100, 'P1', 'A-1', 1, [{ route: [...done, 'Separação', 'Embalagem'], done: ['cut', 'edge', 'cnc'] }]);
  await addOrder(100, 'P2', 'A-1', 2, [{ route: ['cut', 'cnc'], done: ['cut', 'cnc'] }, { route: ['cut'], done: [], status: 'cancelado' },
    { route: ['cut'], done: [], active: false }]);
  // 424799: uma peça ainda sem Borda.
  await addOrder(100, 'P3', '424799', 3, [{ route: ['cut', 'edge'], done: ['cut'] }, { route: ['cut'], done: ['cut'] }]);
  // 4247800: roteiro concluído, mas com reposição aberta ou bloqueio.
  await addOrder(100, 'P4', '4247800', 4, [{ route: ['cut'], done: ['cut'], status: 'replacement_requested' }]);
  await addOrder(100, 'P5', '4247800', 5, [{ route: ['cut'], done: ['cut'], blocked: true }]);
  await addOrder(100, 'P6', '4247800', 6, [{ route: ['cut'], done: ['cut'], replacement: 'in_production' }]);
  // Roteiro concluído, peça rejeitada com reposição só solicitada.
  await addOrder(100, 'P10', 'REPOSICAO', 12, [{ route: ['cut', 'edge'], done: ['cut', 'edge'], status: 'rejected', replacement: 'requested' }]);
  // Sem etapa produtiva no roteiro: não fecha sozinha.
  await addOrder(100, 'P7', 'SEM-ROTEIRO', 7, [{ route: ['separation', 'packaging'], done: ['separation', 'packaging'] }]);
  // Pedido sem peças: nunca fecha a carga.
  await addOrder(100, 'P8', 'MISTA', 8, [{ route: ['cut'], done: ['cut'] }]);
  await addOrder(100, 'P9', 'MISTA', 9, []);
  // Outro setor e lote sem planilha de cargas.
  await addOrder(101, 'Q1', 'OUTRO-SETOR', 10, [{ route: ['cut'], done: ['cut'] }], { sector: 901 });
  await addOrder(102, 'R1', null, 11, [{ route: ['cut'], done: [] }]);

  const before = (await db.query('SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual FROM pg_policies ORDER BY 1,2,3')).rows;
  await db.exec(await migration('20261128150000_consultation_lot_loads_v1.sql'));

  await check('migração cria só uma leitura invoker estável, sem mexer em RLS', async () => {
    const [fn] = (await db.query(`SELECT prosecdef, provolatile, proconfig,
      has_function_privilege('anon', oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', oid, 'EXECUTE') AS auth
      FROM pg_proc WHERE oid = 'public.get_consultation_lot_loads_v1(uuid[])'::regprocedure`)).rows;
    assert.deepEqual(fn, { prosecdef: false, provolatile: 's', proconfig: ['search_path=pg_catalog'], anon: false, auth: true });
    assert.deepEqual((await db.query('SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual FROM pg_policies ORDER BY 1,2,3')).rows, before);
  });

  await check('carga fecha pelo roteiro de produção do CSV, sem Separação e Embalagem', async () => {
    await as(1, 900);
    const result = Object.fromEntries((await loads([100, 102])).map(row => [row.load_code, row]));
    assert.deepEqual(Object.keys(result).sort(), ['4247800', '424799', 'A-1', 'MISTA', 'REPOSICAO', 'SEM-ROTEIRO']);
    assert.deepEqual(result['A-1'], { batch_id: id(100), load_code: 'A-1', order_count: 2, completed_orders: 2, piece_count: 2, pending_pieces: 0, closed: true });
    assert.deepEqual(result['424799'], { batch_id: id(100), load_code: '424799', order_count: 1, completed_orders: 0, piece_count: 2, pending_pieces: 1, closed: false });
  });

  await check('reposição aberta, bloqueio, roteiro sem produção e pedido sem peças seguram a carga', async () => {
    const result = Object.fromEntries((await loads([100])).map(row => [row.load_code, row]));
    assert.deepEqual([result['4247800'].completed_orders, result['4247800'].pending_pieces, result['4247800'].closed], [0, 3, false]);
    assert.deepEqual([result['SEM-ROTEIRO'].pending_pieces, result['SEM-ROTEIRO'].closed], [1, false]);
    assert.deepEqual([result.MISTA.order_count, result.MISTA.completed_orders, result.MISTA.pending_pieces, result.MISTA.closed], [2, 1, 0, false]);
  });

  await check('reposição só solicitada (requested) também segura a carga após a migração complementar', async () => {
    const reposicao = async () => (await loads([100])).find(row => row.load_code === 'REPOSICAO');
    // Na v1 a peça rejeitada com roteiro concluído deixava a carga fechar.
    assert.equal((await reposicao()).closed, true);
    await db.exec('RESET ROLE');
    await db.exec(await migration('20261128170000_consultation_lot_loads_requested_replacement_v1.sql'));
    const [fn] = (await db.query(`SELECT prosecdef, proconfig, has_function_privilege('anon', oid, 'EXECUTE') AS anon,
      has_function_privilege('authenticated', oid, 'EXECUTE') AS auth FROM pg_proc WHERE oid = 'public.get_consultation_lot_loads_v1(uuid[])'::regprocedure`)).rows;
    assert.deepEqual(fn, { prosecdef: false, proconfig: ['search_path=pg_catalog'], anon: false, auth: true });
    await as(1, 900);
    assert.deepEqual(await reposicao(), { batch_id: id(100), load_code: 'REPOSICAO', order_count: 1, completed_orders: 0, piece_count: 1, pending_pieces: 1, closed: false });
  });

  await check('o setor selecionado limita os lotes visíveis', async () => {
    assert.deepEqual(await loads([101]), []);
    await as(1, 901);
    assert.deepEqual((await loads([100, 101])).map(row => row.load_code), ['OUTRO-SETOR']);
  });

  await check('sem permissão da Consulta ou sem setor o acesso é negado', async () => {
    await as(2, 900);
    await rejects(() => loads([100]), '42501');
    await as(1, null);
    await rejects(() => loads([100]), '42501');
  });

  await check('lista de lotes é validada no servidor', async () => {
    await as(1, 900);
    await rejects(() => db.query("SELECT * FROM public.get_consultation_lot_loads_v1('{}'::uuid[])"), '22023');
    await rejects(() => db.query('SELECT * FROM public.get_consultation_lot_loads_v1(NULL)'), '22023');
    await rejects(() => db.query(`SELECT * FROM public.get_consultation_lot_loads_v1(ARRAY['${id(100)}',NULL]::uuid[])`), '22023');
    await rejects(() => loads(Array.from({ length: 32 }, (_, i) => 100 + i)), '22023');
  });

  await check('rollbacks voltam à v1 e removem a função; as migrações podem ser reaplicadas', async () => {
    const rollback = name => readFile(new URL(`../../supabase/rollbacks/${name}`, import.meta.url), 'utf8');
    await db.exec('RESET ROLE');
    await db.exec(await rollback('20261128170000_consultation_lot_loads_requested_replacement_v1.sql'));
    await as(1, 900);
    assert.equal((await loads([100])).find(row => row.load_code === 'REPOSICAO').closed, true);
    await db.exec('RESET ROLE');
    await db.exec(await rollback('20261128150000_consultation_lot_loads_v1.sql'));
    assert.equal((await db.query("SELECT to_regprocedure('public.get_consultation_lot_loads_v1(uuid[])') AS fn")).rows[0].fn, null);
    await db.exec(await migration('20261128150000_consultation_lot_loads_v1.sql'));
    await db.exec(await migration('20261128170000_consultation_lot_loads_requested_replacement_v1.sql'));
    await as(1, 900);
    const result = await loads([100]);
    assert.equal(result.length, 6);
    assert.equal(result.find(row => row.load_code === 'REPOSICAO').closed, false);
  });

  console.log(`${checks} lot load database checks passed. No external database was used.`);
} finally {
  await db.close();
}
