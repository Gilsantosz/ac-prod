import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Banco sintético: nenhum dado real. Prova que a migração
// 20261206150000_frontend_decision_guards_v1 tira do navegador as decisões
// de retrabalho e de status de lote.
const db = new PGlite();
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const admin = uid(1), operator = uid(2), viewer = uid(3), quality = uid(4), manager = uid(5);
const lot = uid(20), piece = uid(30), foreignPiece = uid(31);
let checks = 0;

const as = async (who, role = 'authenticated') => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role',$2,false)", [who || '', role]);
  await db.exec(`SET ROLE ${role}`);
};
const denied = async (sql, args, code) => {
  await assert.rejects(db.query(sql, args), (error) => String(error.message).includes(code));
  checks++;
};
const ok = async (sql, args) => { await db.query(sql, args); checks++; };

const migration = await readFile(new URL('../../supabase/migrations/20261206150000_frontend_decision_guards_v1.sql', import.meta.url), 'utf8');

await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA sector_workspace;
  GRANT USAGE ON SCHEMA auth, public, private, sector_workspace TO authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
  CREATE TABLE public.profiles(id uuid PRIMARY KEY, role text, active boolean, permissions jsonb DEFAULT '{}');
  CREATE VIEW sector_workspace.profiles AS SELECT * FROM public.profiles;
  CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS
    $$SELECT role FROM public.profiles WHERE id = auth.uid() AND active IS TRUE$$;
  CREATE FUNCTION public.has_permission(p text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$SELECT coalesce((SELECT role = 'admin' OR coalesce((permissions ->> p)::boolean, false) FROM public.profiles WHERE id = auth.uid() AND active), false)$$;
  CREATE FUNCTION public.can_manage_quality() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$SELECT public.get_my_role() IN ('admin','manager','supervisor','quality','quality_manager') OR public.has_permission('manage_quality')$$;
  CREATE TABLE public.production_pieces(id uuid PRIMARY KEY, status text, is_blocked boolean DEFAULT false, accessible boolean);
  CREATE FUNCTION public.can_access_production_piece(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$SELECT coalesce((SELECT accessible FROM public.production_pieces WHERE id = p), false)$$;
  -- Mesmo formato da definição em produção (DECLARE ... \\nBEGIN\\n ... sem checagem).
  CREATE FUNCTION public.create_rework_order(p_payload jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_piece_id uuid := (p_payload->>'piece_id')::uuid;
BEGIN
  -- Obter peça original
  UPDATE public.production_pieces SET status = 'rework', is_blocked = true WHERE id = v_piece_id;
  RETURN jsonb_build_object('success', true);
END;
$fn$;
  GRANT EXECUTE ON FUNCTION public.create_rework_order(jsonb) TO authenticated;

  CREATE TABLE public.cells(name text, active boolean);
  CREATE VIEW sector_workspace.cells AS SELECT * FROM public.cells;
  CREATE TABLE public.cell_access(profile_id uuid, cell text);
  CREATE FUNCTION public.profile_can_access_cell(p text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$SELECT public.get_my_role() = 'admin' OR EXISTS (SELECT 1 FROM public.cell_access WHERE profile_id = auth.uid() AND cell = p)$$;
  CREATE TABLE public.production_lots(id uuid PRIMARY KEY, lot_code text, status text, current_status text,
    current_stage text, blocked_reason text, priority int DEFAULT 0, customer_name text, updated_at timestamptz);
  ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;
  CREATE POLICY lots_read ON public.production_lots FOR SELECT TO authenticated USING (true);
  CREATE POLICY lots_update_admin_manager_operator ON public.production_lots FOR UPDATE TO authenticated
    USING (get_my_role() = ANY (ARRAY['admin','manager','operator']));
  GRANT SELECT, UPDATE ON public.production_lots TO authenticated;
  -- Caminho do servidor: função SECURITY DEFINER que já confere permissão.
  CREATE FUNCTION public.server_mark_lot(p uuid, s text) RETURNS void LANGUAGE sql SECURITY DEFINER AS
    $$UPDATE public.production_lots SET status = s WHERE id = p$$;
  GRANT EXECUTE ON FUNCTION public.server_mark_lot(uuid, text) TO authenticated;
`);
await db.query(`INSERT INTO public.profiles VALUES
  ($1,'admin',true,'{}'), ($2,'operator',true,'{"register_production":true}'),
  ($3,'viewer',true,'{}'), ($4,'quality_manager',true,'{}'), ($5,'manager',true,'{}')`, [admin, operator, viewer, quality, manager]);
await db.query('INSERT INTO public.production_pieces VALUES ($1,$2,false,true), ($3,$2,false,false)', [piece, 'planned', foreignPiece]);
await db.query("INSERT INTO public.production_lots(id, lot_code, status, current_stage) VALUES ($1,'L1','in_progress','Corte')", [lot]);
const packer = uid(6);
await db.query(`INSERT INTO public.profiles VALUES ($1,'operator',true,'{"manage_packaging":true,"register_production":true}')`, [packer]);
await db.query("INSERT INTO public.cells VALUES ('Embalagem', true), ('Expedição', true)");

// Antes da migração, um viewer bloqueia a peça (falha comprovada).
await as(viewer);
await ok('SELECT public.create_rework_order($1)', [{ piece_id: piece }]);
await db.exec('RESET ROLE');
await db.query("UPDATE public.production_pieces SET status = 'planned', is_blocked = false");

await db.exec(migration);
// Reaplicar é idempotente.
await db.exec(migration);
const guards = (await db.query("SELECT count(*)::int n FROM regexp_matches(pg_get_functiondef('public.create_rework_order(jsonb)'::regprocedure), 'rework_order_guard_v1', 'g')")).rows[0].n;
assert.equal(guards, 1); checks++;

// 1) Retrabalho
await as(viewer);
await denied('SELECT public.create_rework_order($1)', [{ piece_id: piece }], 'REWORK_PERMISSION_REQUIRED');
await as(operator);
await denied('SELECT public.create_rework_order($1)', [{ piece_id: piece }], 'REWORK_PERMISSION_REQUIRED');
await as(quality);
await denied('SELECT public.create_rework_order($1)', [{ piece_id: foreignPiece }], 'REWORK_OUTSIDE_SCOPE');
await ok('SELECT public.create_rework_order($1)', [{ piece_id: piece }]);
await as(null, 'service_role');
await ok('SELECT public.create_rework_order($1)', [{ piece_id: piece }]);

// 2) Lotes
await as(operator);
await denied("UPDATE public.production_lots SET status = 'shipped' WHERE id = $1", [lot], 'LOT_STATUS_PERMISSION_REQUIRED:manage_shipping');
await denied("UPDATE public.production_lots SET status = 'packed' WHERE id = $1", [lot], 'LOT_STATUS_PERMISSION_REQUIRED:manage_packaging');
await denied('UPDATE public.production_lots SET priority = 9 WHERE id = $1', [lot], 'LOT_FIELDS_SERVER_ONLY');
await denied("UPDATE public.production_lots SET customer_name = 'X' WHERE id = $1", [lot], 'LOT_FIELDS_SERVER_ONLY');
await ok("UPDATE public.production_lots SET current_stage = 'Borda', updated_at = now() WHERE id = $1", [lot]);
await ok("UPDATE public.production_lots SET status = 'blocked', blocked_reason = 'falta' WHERE id = $1", [lot]);
// Permissão de embalagem sem acesso à célula de embalagem não basta.
await as(packer);
await denied("UPDATE public.production_lots SET status = 'packed' WHERE id = $1", [lot], 'LOT_OUTSIDE_CELL_SCOPE');
await db.exec('RESET ROLE');
await db.query("INSERT INTO public.cell_access VALUES ($1, 'Embalagem')", [packer]);
await as(packer);
await ok("UPDATE public.production_lots SET status = 'packed' WHERE id = $1", [lot]);
await ok("UPDATE public.production_lots SET status = 'blocked' WHERE id = $1", [lot]);
await as(operator);
// A função do servidor (SECURITY DEFINER) não passa pela trava do cliente.
await ok("SELECT public.server_mark_lot($1, 'packed')", [lot]);
await as(manager);
await ok('UPDATE public.production_lots SET priority = 3 WHERE id = $1', [lot]);
await denied("UPDATE public.production_lots SET status = 'shipped' WHERE id = $1", [lot], 'LOT_STATUS_PERMISSION_REQUIRED:manage_shipping');
await as(admin);
await ok("UPDATE public.production_lots SET status = 'shipped', priority = 1 WHERE id = $1", [lot]);
await as(viewer);
const touched = await db.query("UPDATE public.production_lots SET status = 'cancelled' WHERE id = $1 RETURNING id", [lot]);
assert.equal(touched.rows.length, 0); checks++;

await db.exec('RESET ROLE');
const final = (await db.query('SELECT status, priority FROM public.production_lots WHERE id = $1', [lot])).rows[0];
assert.deepEqual(final, { status: 'shipped', priority: 1 }); checks++;
console.log(`frontend-decision-guards: ${checks} checks ok`);
