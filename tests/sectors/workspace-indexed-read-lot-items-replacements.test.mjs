// Equivalência da migração 20261114230000: o que cada perfil enxerga em
// production_lot_items e replacement_orders (e nas seis tabelas que já usavam
// as views) é idêntico antes e depois. Usa os corpos reais de produção de
// ws_matches_in_sector, sector_can_read e sector_is_admin; só o contexto da
// requisição (papel, ator, setor escolhido) e a inferência de setor vêm de GUCs
// ou colunas de teste.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const migration = await read('supabase/migrations/20261114230000_workspace_indexed_read_lot_items_replacements_v1.sql');
const rollback = await read('supabase/rollbacks/20261114230000_workspace_indexed_read_lot_items_replacements_v1.sql');
const proofSource = await read('tests/sectors/fixtures/consultation-piece-workspace-proof-20261114.sql');
const db = new PGlite();
let checks = 0;
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };
const md5 = text => createHash('md5').update(text).digest('hex');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const S1 = id(1), S2 = id(2), ADMIN = id(10), U1 = id(11), U12 = id(12), INACTIVE = id(13), OTHER = id(14);
const SIX = ['production_entries', 'production_pieces', 'production_stage_readings', 'production_collection_events', 'production_lots', 'alert_logs'];
const TABLES = [...SIX, 'production_lot_items', 'replacement_orders'];

await db.exec(`
CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE anon;
CREATE SCHEMA private; CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA private, auth, public TO authenticated, service_role;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.role', true), '') $$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.selected', true), '')::uuid $$;
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.actor', true), '')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, active boolean, role text);
CREATE TABLE public.sectors(id uuid PRIMARY KEY, active boolean);
CREATE TABLE public.sector_profiles(profile_id uuid, sector_id uuid);
CREATE TABLE public.sector_cells(cell_id uuid, sector_id uuid);
CREATE TABLE public.sector_operators(operator_id uuid, sector_id uuid);
CREATE TABLE private.ws_ownership(relation_name text NOT NULL, resource_id text NOT NULL, sector_id uuid, PRIMARY KEY (relation_name, resource_id));
CREATE INDEX ws_ownership_sector_idx ON private.ws_ownership(sector_id, relation_name, resource_id);
-- Inferência de setor das linhas sem posse: coluna de teste lida pelo JSON da linha.
CREATE FUNCTION private.ws_infer_sector(p_relation text, p_row jsonb) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(p_row->>'infer_sector', '')::uuid $$;
-- Corpos de produção (14/11/2026).
CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
  SELECT coalesce((SELECT p.active IS TRUE AND p.role='admin'
    FROM public.profiles p WHERE p.id=(SELECT private.file_job_actor_v1())),false);
$function$;
CREATE FUNCTION private.sector_can_read(p_sector_id uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
DECLARE actor_id uuid; actor_active boolean; actor_role text;
BEGIN
  SELECT p.id,p.active,p.role INTO actor_id,actor_active,actor_role
  FROM public.profiles p WHERE p.id=private.file_job_actor_v1();
  IF actor_id IS NULL THEN RETURN false; END IF;
  IF actor_active IS TRUE AND actor_role='admin' THEN RETURN true; END IF;
  IF actor_active IS NOT TRUE THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.sector_profiles grant_row
    JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
    WHERE grant_row.profile_id=actor_id AND s.id=p_sector_id
  );
END;
$function$;
CREATE FUNCTION private.ws_matches_in_sector(selected uuid, p_relation text, p_row jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
DECLARE assigned uuid;
BEGIN
 IF selected IS NULL AND (auth.role()='service_role' OR auth.role() IS NULL AND private.file_job_actor_v1() IS NULL) THEN RETURN true; END IF;
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   IF private.file_job_actor_v1() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=private.file_job_actor_v1() AND active IS TRUE) THEN RETURN false; END IF;
   IF selected IS NULL AND private.sector_is_admin() THEN RETURN true; END IF;
 END IF;
 IF p_relation='profiles' THEN
   RETURN p_row->>'id'=private.file_job_actor_v1()::text OR p_row->>'role'='admin' OR EXISTS(
     SELECT 1 FROM public.sector_profiles WHERE profile_id::text=p_row->>'id'
       AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='cells' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_cells WHERE cell_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='operators' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_operators WHERE operator_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 END IF;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=p_relation AND resource_id=p_row->>'id';
 IF p_relation='shipment_scans' AND assigned IS NULL THEN RETURN false; END IF;
 IF p_relation='workday_calendar' AND assigned IS NULL AND nullif(btrim(p_row->>'cell'),'') IS NULL
    AND nullif(p_row->>'sector_id','') IS NULL THEN
   RETURN auth.role()='service_role' OR EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id));
 END IF;
 assigned:=coalesce(assigned,private.ws_infer_sector(p_relation,p_row));
 RETURN assigned IS NOT NULL AND (selected IS NULL OR assigned=selected)
   AND (auth.role()='service_role' OR private.sector_can_read(assigned));
END; $function$;
INSERT INTO public.profiles VALUES ('${ADMIN}', true, 'admin'), ('${U1}', true, 'operator'), ('${U12}', true, 'supervisor'), ('${INACTIVE}', false, 'admin');
INSERT INTO public.sectors VALUES ('${S1}', true), ('${S2}', true);
INSERT INTO public.sector_profiles VALUES ('${U1}', '${S1}'), ('${U12}', '${S1}'), ('${U12}', '${S2}'), ('${INACTIVE}', '${S1}');
`);
// As oito tabelas: posse em S1, posse em S2, posse sem setor, sem posse inferida em S1/S2, sem posse e sem inferência.
let n = 100;
for (const table of TABLES) {
  await db.exec(`CREATE TABLE public.${table}(id uuid PRIMARY KEY, infer_sector uuid);
    ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
    CREATE POLICY fixture_read ON public.${table} FOR SELECT TO authenticated USING (true);
    GRANT SELECT ON public.${table} TO authenticated, service_role;`);
  for (const [owner, infer] of [[S1, null], [S2, null], ['none', null], [null, S1], [null, S2], [null, null], [S1, S2]]) {
    const row = id(n++);
    await db.query(`INSERT INTO public.${table} VALUES ($1, $2)`, [row, infer]);
    if (owner) await db.query('INSERT INTO private.ws_ownership VALUES ($1, $2, $3)', [table, row, owner === 'none' ? null : owner]);
  }
}
// Estado de produção: views das seis tabelas e políticas atuais (rollback), mais a prova real.
await db.exec(rollback.replace(/DO \$current\$[\s\S]*?END \$current\$;\n/, '').replace(/DO \$state\$[\s\S]*?END \$state\$;\n/, '').replace(/DO \$proof\$[\s\S]*?END \$proof\$;\n/, '')
  .replace('ALTER POLICY workspace_selected_read ON public.production_lot_items USING (', 'CREATE POLICY workspace_selected_read ON public.production_lot_items AS RESTRICTIVE FOR SELECT TO authenticated USING (')
  .replace('ALTER POLICY workspace_selected_read ON public.replacement_orders USING (', 'CREATE POLICY workspace_selected_read ON public.replacement_orders AS RESTRICTIVE FOR SELECT TO authenticated USING ('));
await db.exec(`GRANT SELECT ON private.ws_authorized_ownership_v2, private.ws_authorized_unowned_v2 TO authenticated, service_role;
  REVOKE ALL ON private.ws_authorized_ownership_v2, private.ws_authorized_unowned_v2 FROM PUBLIC;`);
for (const table of SIX) await db.exec(`CREATE POLICY workspace_selected_read ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated USING (
  (EXISTS ( SELECT 1 FROM private.ws_authorized_ownership_v2 a WHERE ((a.relation_name = '${table}'::text) AND (a.resource_id = (${table}.id)::text))))
  OR (EXISTS ( SELECT 1 FROM private.ws_authorized_unowned_v2 u WHERE ((u.relation_name = '${table}'::text) AND (u.resource_id = ${table}.id)))))`);
await db.exec(proofSource);
const catalog = async () => (await db.query(`SELECT set_config('search_path','pg_catalog',true),
  md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass)) owned, md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass)) unowned,
  (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polname='workspace_selected_read' AND polrelid='public.production_lot_items'::regclass) li,
  (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polname='workspace_selected_read' AND polrelid='public.replacement_orders'::regclass) ro,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_piece_workspace_proven_v2()'::regprocedure) proof`)).rows[0];
await db.exec('BEGIN');
const prod = await catalog();
await db.exec('COMMIT');
same({ owned: prod.owned, unowned: prod.unowned, li: prod.li, ro: prod.ro, proof: prod.proof },
  { owned: '8efa08ac8e8859a4cfe16c69e08c3bd7', unowned: '6f3e3c496d3cd6bf1d89d2953c283bf7', li: '1baad9fd81516864766210fc727e849f', ro: '6b3fe6267dfef082db8a16734c88bf6e', proof: '9834e57a4042c8b2b21f9da882cc4389' },
  'estado inicial idêntico ao de produção (md5 de views, políticas e prova)');

const scenarios = [];
for (const role of [null, 'authenticated', 'service_role'])
  for (const actor of [null, ADMIN, U1, U12, INACTIVE, OTHER])
    for (const selected of [null, S1, S2])
      scenarios.push({ role, actor, selected });
const snapshot = async ({ role, actor, selected }) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('test.role',$1,false), set_config('test.actor',$2,false), set_config('test.selected',$3,false)", [role || '', actor || '', selected || '']);
  await db.exec('SET ROLE authenticated');
  const out = {};
  for (const table of TABLES) out[table] = (await db.query(`SELECT id FROM public.${table} ORDER BY id`)).rows.map(r => r.id);
  await db.exec('RESET ROLE');
  return out;
};
const before = [];
for (const s of scenarios) before.push(await snapshot(s));
assert.ok(new Set(before.map(b => JSON.stringify(b))).size >= 4, "cenários distintos"); checks += 1;

await db.exec(migration);
await db.exec('BEGIN');
const applied = await catalog();
await db.exec('COMMIT');
console.log(JSON.stringify({ applied }));
for (const [i, s] of scenarios.entries()) same(await snapshot(s), before[i], `mesma visibilidade: ${JSON.stringify(s)}`);
const proof = (await db.query("SELECT prosrc FROM pg_proc WHERE oid='private.consultation_piece_workspace_proven_v2()'::regprocedure")).rows[0].prosrc;
same(md5(proof.replace(applied.owned, prod.owned).replace(applied.unowned, prod.unowned)), prod.proof, 'na prova só as duas constantes das views mudaram');
assert.ok(proof.includes(applied.owned) && proof.includes(applied.unowned), 'prova reconhece as novas views'); checks += 1;
const policy = (await db.query("SELECT pg_get_expr(polqual,polrelid) q, polpermissive, polcmd, polroles::regrole[]::text r FROM pg_policy WHERE polname='workspace_selected_read' AND polrelid='public.production_lot_items'::regclass")).rows[0];
same([policy.polpermissive, policy.polcmd, policy.r], [false, 'r', '{authenticated}'], 'política continua RESTRICTIVE, SELECT, authenticated');
assert.match(policy.q, /ws_authorized_ownership_v2/); checks += 1;

await db.exec(migration);
await db.exec('BEGIN');
same(await catalog(), applied, 'reaplicação idempotente');
await db.exec('COMMIT');
await db.exec(rollback);
await db.exec('BEGIN');
const restored = await catalog();
await db.exec('COMMIT');
same({ ...restored, search_path: undefined }, { ...prod, search_path: undefined }, 'rollback restaura views, políticas e prova de produção');
for (const [i, s] of scenarios.entries()) if (i % 5 === 0) same(await snapshot(s), before[i], 'rollback mantém visibilidade');

// Estado divergente: recusa sem alterar nada.
await db.exec("ALTER POLICY workspace_selected_read ON public.replacement_orders USING (true)");
await assert.rejects(db.exec(migration), /WORKSPACE_INDEXED_READ_SOURCE_DRIFT/); checks += 1;
await db.exec('ROLLBACK');

console.log(JSON.stringify({ status: 'PASS', checks, scenarios: scenarios.length, engine: 'PGlite PostgreSQL', synthetic: true }));
await db.close();
