import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const batch = '00000000-0000-0000-0000-000000000001';
const otherBatch = '00000000-0000-0000-0000-000000000002';
const migration = '20261104140043_pcp_order_load_assignments.sql';
const operationalMigration = '20261104184727_pcp_loads_in_operational_views.sql';
const piece = '00000000-0000-0000-0000-000000000011';
const foreignPiece = '00000000-0000-0000-0000-000000000012';
const lot = '00000000-0000-0000-0000-000000000021';
const foreignLot = '00000000-0000-0000-0000-000000000022';

try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE service_role;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE SCHEMA private;
    CREATE SCHEMA sector_workspace;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
      $$ SELECT '00000000-0000-0000-0000-000000000003'::uuid $$;
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql AS
      $$ SELECT nullif(current_setting('test.sector', true), '')::uuid $$;
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql AS
      $$ SELECT CASE WHEN $1 = 'view_traceability' THEN current_setting('test.trace', true) = 'yes'
        ELSE current_setting('test.edit', true) = 'yes' END $$;
    CREATE FUNCTION private.ws_matches_in_sector(uuid, text, jsonb) RETURNS boolean LANGUAGE sql AS
      $$ SELECT $1::text = $3->>'sector_id' $$;
    CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql AS $$ SELECT 'viewer'::text $$;
    CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql AS
      $$ SELECT current_setting('test.consult', true) = 'yes' $$;
    CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY, sector_id uuid NOT NULL, status text, general_lot_code text);
    CREATE TABLE public.production_lots(id uuid PRIMARY KEY, pcp_import_batch_id uuid, sector_id uuid NOT NULL, order_number text);
    CREATE TABLE public.production_pieces(id uuid PRIMARY KEY, lot_id uuid, pcp_import_batch_id uuid, sector_id uuid NOT NULL, order_number text);
    CREATE TABLE public.pcp_import_logs(import_file_id uuid, user_id uuid, action text, message text, severity text, metadata_json jsonb);
    CREATE VIEW sector_workspace.promob_import_batches AS
      SELECT * FROM public.promob_import_batches WHERE sector_id = private.ws_requested_sector();
    CREATE VIEW sector_workspace.production_lots AS
      SELECT * FROM public.production_lots WHERE sector_id = private.ws_requested_sector();
    GRANT USAGE ON SCHEMA sector_workspace, private TO authenticated;
    GRANT SELECT ON sector_workspace.production_lots TO authenticated;
    INSERT INTO public.promob_import_batches VALUES
      ('${batch}', '${batch}', 'completed', '15995'),
      ('${otherBatch}', '${otherBatch}', 'completed', '15995');
    INSERT INTO public.production_lots VALUES
      ('${lot}', '${batch}', '${batch}', '000123'),
      ('${foreignLot}', '${otherBatch}', '${otherBatch}', '000123');
    INSERT INTO public.production_pieces VALUES
      ('${piece}', '${lot}', '${batch}', '${batch}', '000123'),
      ('${foreignPiece}', '${foreignLot}', '${otherBatch}', '${otherBatch}', '000123');

    CREATE FUNCTION private.validate_replacement_operator_session_v2(text,text,boolean) RETURNS jsonb LANGUAGE sql
      AS $$ SELECT jsonb_build_object('success', $1='valid' AND $2='bound-device') $$;
    CREATE FUNCTION public.get_replacement_station_queue_v2(text,text) RETURNS jsonb LANGUAGE sql AS $$
      SELECT jsonb_build_object('success', true, 'available', jsonb_build_array(
        jsonb_build_object('original_piece', jsonb_build_object('id', '${piece}')),
        jsonb_build_object('original_piece', jsonb_build_object('id', '${foreignPiece}'))
      ))
    $$;
    CREATE FUNCTION public.get_replacement_station_queue_v4(p_session_token text,p_device_id text,integer,integer,text,text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE v_access jsonb; v_result jsonb;
    BEGIN
      v_access := private.validate_replacement_operator_session_v2(p_session_token,p_device_id,true);
      IF v_access->>'success' <> 'true' THEN RETURN v_access; END IF;
      v_result := public.get_replacement_station_queue_v2(p_session_token,p_device_id);
      RETURN v_result || jsonb_build_object(
        'awaiting_release_page', jsonb_build_object(
          'limit', 50
    )
  );
END
    $$;

    CREATE FUNCTION public.get_replacement_order_context_impl(uuid) RETURNS jsonb LANGUAGE sql AS $$
      SELECT jsonb_build_object('original_piece', jsonb_build_object('id', $1))
    $$;
    CREATE FUNCTION public.get_replacement_order_context(p_order_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE v_origin_cell text;
    BEGIN
      IF current_setting('test.replace', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION 'REPLACEMENT_VIEW_PERMISSION_REQUIRED' USING errcode='42501';
      END IF;
      IF current_setting('test.cell', true) IS DISTINCT FROM 'yes' THEN
        RAISE EXCEPTION 'REPLACEMENT_OUTSIDE_CELL_SCOPE' USING errcode='42501';
      END IF;
      return public.get_replacement_order_context_impl(p_order_id);
    END
    $$;
    REVOKE ALL ON FUNCTION public.get_replacement_station_queue_v4(text,text,integer,integer,text,text),
      public.get_replacement_order_context(uuid), public.get_replacement_order_context_impl(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.get_replacement_station_queue_v4(text,text,integer,integer,text,text),
      public.get_replacement_order_context(uuid) TO postgres, service_role, authenticated;
  `);
  await db.exec(await readFile(new URL(`../../supabase/migrations/${migration}`, import.meta.url), 'utf8'));
  const apply = (target, lot, rows) => db.query('SELECT public.apply_pcp_load_workbook_v1($1, $2, $3::jsonb) AS count', [target, lot, JSON.stringify(rows)]);
  const read = () => db.query('SELECT batch_id, order_number, load_code FROM public.pcp_order_load_assignments');
  await db.exec(`SET ROLE authenticated; SET test.sector = '${batch}'; SET test.edit = 'yes'; SET test.consult = 'yes'`);

  await assert.rejects(apply(otherBatch, '15995', [{ order: '000123', load: '004' }]), error => error.code === '42501');
  await assert.rejects(apply(batch, '15996', [{ order: '000123', load: '004' }]), error => error.code === '22023');
  await assert.rejects(apply(batch, '15995', [{ order: '000123', load: '004' }, { order: '000999', load: '005' }]), error => error.code === '22023');
  assert.deepEqual((await read()).rows, []);

  assert.equal((await apply(batch, '15995', [{ order: '000123', load: '004' }])).rows[0].count, 1);
  assert.equal((await apply(batch, '15995', [{ order: '000123', load: '004' }])).rows[0].count, 0);
  assert.deepEqual((await read()).rows, [{ batch_id: batch, order_number: '000123', load_code: '004' }]);

  await db.exec(`SET test.sector = '${otherBatch}'`);
  assert.deepEqual((await read()).rows, []);
  await db.exec(`SET test.sector = '${batch}'; SET test.edit = 'no'; SET test.consult = 'no'`);
  assert.deepEqual((await read()).rows, []);
  await assert.rejects(apply(batch, '15995', [{ order: '000123', load: '005' }]), error => error.code === '42501');
  await assert.rejects(db.exec("UPDATE public.pcp_order_load_assignments SET load_code = '005'"), error => error.code === '42501');

  await db.exec('RESET ROLE');
  await db.exec(await readFile(new URL(`../../supabase/migrations/${operationalMigration}`, import.meta.url), 'utf8'));
  await db.exec(`SET ROLE authenticated; SET test.trace = 'yes'`);
  assert.deepEqual((await read()).rows, [{ batch_id: batch, order_number: '000123', load_code: '004' }]);
  await db.exec(`SET test.sector = '${otherBatch}'`);
  assert.deepEqual((await read()).rows, []);
  await db.exec(`SET test.sector = '${batch}'; SET test.trace = 'no'; SET test.replace = 'yes'; SET test.cell = 'yes'`);
  assert.deepEqual((await read()).rows, []);

  const queue = async (token, device) => (await db.query("SELECT public.get_replacement_station_queue_v4($1,$2,50,0,NULL,'all') AS result", [token, device])).rows[0].result;
  assert.deepEqual(await queue('valid', 'wrong-device'), { success: false });
  const visible = await queue('valid', 'bound-device');
  assert.equal(visible.available[0].pcp_order_load_code, '004');
  assert.equal(visible.available[1].pcp_order_load_code, undefined);
  assert.deepEqual(visible.awaiting_release_page, { limit: 50 });
  const context = async id => (await db.query('SELECT public.get_replacement_order_context($1) AS result', [id])).rows[0].result;
  assert.equal((await context(piece)).pcp_order_load_code, '004');
  assert.equal((await context(foreignPiece)).pcp_order_load_code, undefined);
  await db.exec("SET test.cell = 'no'");
  await assert.rejects(context(piece), error => error.code === '42501');
  await assert.rejects(db.query('SELECT private.replacement_piece_pcp_load_v1($1, $2)', [piece, batch]), error => error.code === '42501');

  await db.exec('RESET ROLE');
  await db.exec(await readFile(new URL(`../../supabase/rollbacks/${operationalMigration}`, import.meta.url), 'utf8'));
  assert.equal((await queue('valid', 'bound-device')).available[0].pcp_order_load_code, undefined);
  await db.exec(`DELETE FROM public.promob_import_batches WHERE id = '${batch}'`);
  assert.deepEqual((await read()).rows, []);
  await db.exec(await readFile(new URL(`../../supabase/rollbacks/${migration}`, import.meta.url), 'utf8'));
  console.log('PCP cargas: lote e pedido exatos, autorização, isolamento, atomicidade, reenvio e rollback verificados.');
} finally {
  await db.close();
}
