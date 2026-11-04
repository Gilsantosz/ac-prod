import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const batch = '00000000-0000-0000-0000-000000000001';
const otherBatch = '00000000-0000-0000-0000-000000000002';
const migration = '20261104140043_pcp_order_load_assignments.sql';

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
      $$ SELECT current_setting('test.edit', true) = 'yes' $$;
    CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql AS $$ SELECT 'viewer'::text $$;
    CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql AS
      $$ SELECT current_setting('test.consult', true) = 'yes' $$;
    CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY, sector_id uuid NOT NULL, status text, general_lot_code text);
    CREATE TABLE public.production_lots(pcp_import_batch_id uuid, sector_id uuid NOT NULL, order_number text);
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
    INSERT INTO public.production_lots VALUES ('${batch}', '${batch}', '000123'), ('${otherBatch}', '${otherBatch}', '000123');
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

  await db.exec(`RESET ROLE; DELETE FROM public.promob_import_batches WHERE id = '${batch}'`);
  assert.deepEqual((await read()).rows, []);
  await db.exec(await readFile(new URL(`../../supabase/rollbacks/${migration}`, import.meta.url), 'utf8'));
  console.log('PCP cargas: lote e pedido exatos, autorização, isolamento, atomicidade, reenvio e rollback verificados.');
} finally {
  await db.close();
}
