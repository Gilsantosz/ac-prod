// Extend the existing synthetic authorization fixture with captured production
// column shapes. The canonical current PCP function is executed verbatim; Auth,
// ownership enrollment and customer-cover generation remain explicit test seams.
import { read, value } from '../admin-batch-completion/setup.mjs';
import { readdir } from 'node:fs/promises';
const quote = name => `"${name.replaceAll('"','""')}"`;
export async function installPcpSchema(db) {
 const dependency=await read('tests/import-deletion/fixtures/dependency-schema.sql');
 const relevant=new Set(['pcp_import_rows','production_pieces','production_orders','production_lots','production_lot_items','production_tags','promob_import_batches','production_events','pcp_import_logs']);
 await db.exec('CREATE SCHEMA durable_fixture_compat');
 for(const match of dependency.matchAll(/CREATE TABLE "public"\."([^"]+)"\([\s\S]*?\);/g)) {
  const table=match[1];if(!relevant.has(table))continue;
  await db.exec(match[0].replace(`"public"."${table}"`,`durable_fixture_compat.${quote(table)}`));
  if(!await value(db,'SELECT to_regclass($1)',[`public.${table}`])) await db.exec(`CREATE TABLE public.${quote(table)}(LIKE durable_fixture_compat.${quote(table)} INCLUDING ALL)`);
  const columns=(await db.query('SELECT attname,format_type(atttypid,atttypmod) type FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped',[`durable_fixture_compat.${table}`])).rows;
  for(const col of columns)await db.exec(`ALTER TABLE public.${quote(table)} ADD COLUMN IF NOT EXISTS ${quote(col.attname)} ${col.type}`);
  if(columns.some(c=>c.attname==='id'))await db.exec(`ALTER TABLE public.${quote(table)} ALTER COLUMN id SET DEFAULT gen_random_uuid()`);
 }
 await db.exec('CREATE UNIQUE INDEX durable_test_order_code ON production_orders(order_code);CREATE UNIQUE INDEX durable_test_piece_uid ON production_pieces(piece_uid);CREATE UNIQUE INDEX IF NOT EXISTS durable_test_source_row ON pcp_import_rows(batch_id,row_number)');
 await db.exec(`CREATE FUNCTION private.durable_test_enroll() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES(TG_TABLE_NAME,NEW.id,private.ws_requested_sector()) ON CONFLICT DO NOTHING;RETURN NEW;END$$;
 CREATE FUNCTION public.create_customer_covers_for_batch(uuid) RETURNS void LANGUAGE sql AS $$SELECT$$;`);
 for(const table of ['production_orders','production_lots','production_pieces','production_lot_items','pcp_import_rows','promob_import_batches']) {
  const columns=(await db.query('SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum',[`public.${table}`])).rows.map(r=>r.attname);
  const exists=await value(db,'SELECT to_regclass($1)',[`sector_workspace.${table}`]);
  const old=exists?(await db.query('SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum',[`sector_workspace.${table}`])).rows.map(r=>r.attname):[];
  const projection=[...old,...columns.filter(c=>!old.includes(c))].map(c=>'r.'+quote(c)).join(',');
  await db.exec(`CREATE OR REPLACE VIEW sector_workspace.${quote(table)} WITH(security_invoker=true) AS SELECT ${projection} FROM public.${quote(table)} r WHERE private.ws_matches_in_sector(private.ws_requested_sector(),'${table}',to_jsonb(r));GRANT SELECT ON sector_workspace.${quote(table)} TO authenticated`);
  await db.exec(`CREATE TRIGGER durable_test_enroll AFTER INSERT ON public.${quote(table)} FOR EACH ROW EXECUTE FUNCTION private.durable_test_enroll()`);
 }
 await db.exec(await read('tests/pcp-machining/fixtures/route-before.sql'));
 const names=await readdir(new URL('../../supabase/migrations/',import.meta.url));
 const machining=await read('supabase/migrations/'+names.find(n=>n.endsWith('_pcp_machining_columns_pq.sql')));
 await db.exec(machining.slice(machining.indexOf('CREATE OR REPLACE FUNCTION private.pcp_machining_payload_v1'),machining.indexOf('CREATE TABLE')));
}
