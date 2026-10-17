import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const check = async (name, test) => { await test(); checks++; console.log(`PASS ${name}`); };
const q = (sql, args = []) => db.query(sql, args);
const value = async (sql, args = []) => (await q(sql, args)).rows[0]?.value;
const scalar = (name, args = []) => value(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as value`, args);
const context = async (actor = 1, sector = 900) => {
  await db.exec('reset role');
  await q("select set_config('test.actor',$1,false),set_config('test.sector',$2,false)", [actor ? id(actor) : '', sector ? id(sector) : '']);
  await db.exec('set role authenticated');
};
const add = async (batch, { sector = 900, order = batch + 1000, path = `original/${batch}.csv`, images = 1, history = false } = {}) => {
  await db.exec('reset role');
  await q('insert into production_orders values($1,$2,\'imported\',now()) on conflict do nothing', [id(order), id(sector)]);
  await q("insert into promob_import_batches(id,sector_id,general_lot_code,file_name,status,generated_op_id,raw_xml_storage_path) values($1,$2,$3,$3,'processed',$4,$5)", [id(batch), id(sector), String(batch), id(order), path]);
  await q("insert into production_lots(id,sector_id,pcp_import_batch_id,order_id,status,current_status) values($1,$2,$3,$4,'imported','imported')", [id(batch + 2000), id(sector), id(batch), id(order)]);
  await q("insert into production_pieces(id,sector_id,pcp_import_batch_id,lot_id,production_order_id,status,is_active) values($1,$2,$3,$4,$5,'created',true)", [id(batch + 3000), id(sector), id(batch), id(batch + 2000), id(order)]);
  await q("insert into storage.objects(id,bucket_id,name,owner_id) values($1,'productive-backups',$2,$3) on conflict(bucket_id,name) do nothing", [id(batch + 4000), path, id(1)]);
  for (let i = 0; i < images; i++) {
    const imagePath = `${id(batch)}/image-${i}.bmp`;
    await q("insert into storage.objects(id,bucket_id,name,owner_id) values($1,'pcp-piece-images',$2,$3)", [id(batch * 10000 + i), imagePath, id(1)]);
    await q('insert into pcp_piece_images values($1,$2,$3)', [id(batch * 10000 + i), id(batch), imagePath]);
  }
  // Real ON DELETE shapes for import/lot/order descendants, all synthetic.
  for (const table of ['pcp_import_rows', 'pcp_import_chunks', 'pcp_import_manifests', 'pcp_import_logs', 'promob_import_differences', 'customer_covers'])
    await q(`insert into ${table}(id,batch_id) values($1,$2)`, [id(batch + 7000), id(batch)]);
  await q('insert into production_routes(id,lot_id) values($1,$2)', [id(batch + 7000), id(batch + 2000)]);
  await q('insert into production_order_items(id,production_order_id,lot_id) values($1,$2,$3)', [id(batch + 7000), id(order), id(batch + 2000)]);
  await q("insert into production_lot_items(id,lot_id,status) values($1,$2,'created')", [id(batch + 7000), id(batch + 2000)]);
  await q('insert into production_tags(id,lot_id,piece_id,active) values($1,$2,$3,true)', [id(batch + 7000), id(batch + 2000), id(batch + 3000)]);
  await q('insert into production_realtime_counters values($1)', [id(batch + 2000)]);
  await q('insert into backup_files(id,import_batch_id,lot_id,order_id,storage_path) values($1,$2,$3,$4,$5)', [id(batch + 7000), id(batch), id(batch + 2000), id(order), path]);
  await q("insert into production_events(id,piece_id,lot_id,production_order_id,event_type) values($1,$2,$3,$4,'note')", [id(batch + 7000), id(batch + 3000), id(batch + 2000), id(order)]);
  await q('insert into production_search_index values($1),($2),($3)', [id(batch + 3000), id(batch + 2000), id(order)]);
  if (history) await q('insert into production_stage_readings values($1,$2,$3,$4)', [id(batch + 5000), id(batch + 3000), id(batch + 2000), id(order)]);
  await context();
};
const count = table => value(`select count(*)::int as value from ${table}`);
const removeFiles = async files => {
  for (const f of files) await q('delete from storage.objects where bucket_id=$1 and name=$2', [f.bucket_id, f.storage_path]);
  return scalar('public.confirm_pcp_storage_cleanup', [files.map(f => f.id)]);
};
try {
  await db.exec(`
  create role anon;create role authenticated;create role service_role;
  create schema auth;create schema private;create schema storage;create schema sector_workspace;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
  create table public.profiles(id uuid primary key,role text,active boolean);
  insert into public.profiles values('${id(1)}','admin',true),('${id(2)}','manager',true),('${id(3)}','operator',true),('${id(4)}','admin',false);
  create function public.get_my_role() returns text language sql stable security definer as $$select role from public.profiles where id=auth.uid()$$;
  create function private.ws_requested_sector() returns uuid language plpgsql stable security definer as $$
  declare selected uuid:=nullif(current_setting('test.sector',true),'')::uuid;
  begin
   if selected is not null and (auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and active) or (auth.uid()='${id(2)}' and selected<>'${id(900)}')) then raise exception 'WORKSPACE_ACCESS_DENIED' using errcode='42501';end if;
   return selected;
  end;$$;
  create function private.ws_matches_in_sector(selected uuid,relation_name text,row_data jsonb) returns boolean language sql stable as $$select selected is not null and row_data->>'sector_id'=selected::text$$;
  create table public.production_orders(id uuid primary key,sector_id uuid,status text,updated_at timestamptz);
  create table public.promob_import_batches(id uuid primary key,sector_id uuid,general_lot_code text,file_name text,status text,generated_op_id uuid references production_orders on delete set null,notes text,raw_xml_storage_path text,raw_json_storage_path text,original_storage_path text,manifest_storage_path text);
  create table public.production_lots(id uuid primary key,sector_id uuid,pcp_import_batch_id uuid references promob_import_batches on delete set null,order_id uuid references production_orders on delete cascade,production_order_id uuid references production_orders on delete cascade,status text,current_status text,updated_at timestamptz,legal_hold boolean default false,detail_archived_at timestamptz);
  create table public.production_pieces(id uuid primary key,sector_id uuid,pcp_import_batch_id uuid references promob_import_batches on delete set null,lot_id uuid references production_lots on delete set null,production_order_id uuid references production_orders on delete set null,status text,is_active boolean,updated_at timestamptz);
  create table public.production_stage_readings(id uuid primary key,piece_id uuid references production_pieces on delete set null,lot_id uuid references production_lots on delete restrict,production_order_id uuid references production_orders on delete set null);
  create table public.production_collection_events(id uuid primary key,piece_id uuid,lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid);
  create table public.production_entries(id uuid primary key,lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid,order_id uuid);
  create table public.production_events(id uuid primary key,piece_id uuid,lot_id uuid,production_order_id uuid,event_type text);
  create table public.quality_nonconformities(id uuid primary key,piece_id uuid,lot_id uuid,production_order_id uuid);
  create table public.occurrences(id uuid primary key,piece_id uuid,lot_id uuid,production_order_id uuid,order_id uuid);
  create table public.production_search_index(entity_id uuid);
  create table public.backup_files(id uuid primary key,import_batch_id uuid,lot_id uuid,order_id uuid,storage_path text,expires_at timestamptz);
  create table public.production_lot_items(id uuid primary key,lot_id uuid references production_lots on delete cascade,status text,updated_at timestamptz);
  create table public.production_tags(id uuid primary key,lot_id uuid references production_lots on delete cascade,piece_id uuid references production_pieces on delete cascade,active boolean,updated_at timestamptz);
  create table public.production_realtime_counters(lot_id uuid references production_lots on delete cascade);
  create table public.pcp_piece_images(id uuid primary key,batch_id uuid references promob_import_batches on delete cascade,storage_path text unique);
  create table storage.objects(id uuid primary key,bucket_id text,name text,owner_id text,unique(bucket_id,name));
  alter table storage.objects enable row level security;
  create policy ordinary_read on storage.objects for select to authenticated using(exists(select 1 from public.promob_import_batches b where b.id::text=split_part(name,'/',1)) or bucket_id='productive-backups');
  create policy old_admin_remove on storage.objects for delete to authenticated using(bucket_id='productive-backups' and public.get_my_role()='admin');
  create policy upload_image on storage.objects for insert to authenticated with check(public.get_my_role()='admin');
  create view sector_workspace.profiles as select * from public.profiles where id=auth.uid();
  -- Exact live retention function/trigger captured read-only on 17 October 2026.
  CREATE OR REPLACE FUNCTION public.prevent_backup_early_deletion()
   RETURNS trigger
   LANGUAGE plpgsql
   SECURITY DEFINER
   SET search_path TO 'pg_catalog', 'public', 'extensions'
  AS $function$
  DECLARE
    caller_role text;
  BEGIN
    SELECT role INTO caller_role FROM sector_workspace.profiles WHERE id = auth.uid() LIMIT 1;
    IF caller_role IS DISTINCT FROM 'admin' AND OLD.expires_at > now() THEN
      RAISE EXCEPTION 'Backup não pode ser excluído antes de %.
        Apenas administradores podem forçar exclusão antecipada.',
        to_char(OLD.expires_at, 'DD/MM/YYYY');
    END IF;
    RETURN OLD;
  END;
  $function$;
  CREATE TRIGGER trg_backup_files_no_early_delete BEFORE DELETE ON public.backup_files FOR EACH ROW EXECUTE FUNCTION prevent_backup_early_deletion();
  grant usage on schema public,auth,storage,private,sector_workspace to authenticated,anon;
  grant select on public.profiles,public.promob_import_batches to authenticated;
  grant select,insert,delete on storage.objects to authenticated;
  `);
  for (const table of ['promob_import_batches', 'production_lots', 'production_pieces', 'production_orders']) {
    await db.exec(`create view sector_workspace.${table} as select * from public.${table} r where private.ws_matches_in_sector(private.ws_requested_sector(),'${table}',to_jsonb(r));`);
  }
  for (const table of ['production_stage_readings', 'production_collection_events', 'production_entries', 'production_events']) await db.exec(`create view sector_workspace.${table} as select * from public.${table};`);
  for (const table of ['pcp_import_rows', 'pcp_import_chunks', 'pcp_import_manifests', 'pcp_import_logs', 'promob_import_differences', 'customer_covers'])
    await db.exec(`create table ${table}(id uuid primary key,batch_id uuid references promob_import_batches(id) on delete cascade)`);
  await db.exec('create table production_routes(id uuid primary key,lot_id uuid references production_lots(id) on delete cascade);create table production_order_items(id uuid primary key,production_order_id uuid references production_orders(id) on delete cascade,lot_id uuid references production_lots(id) on delete set null)');
  await db.exec(await readFile('tests/pcp-deletion/fixtures/delete-before.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261017172500_pcp_deletion_storage_manifest.sql', 'utf8'));
  await check('Migration compiles and private records RPC cannot bypass wrapper', async () => {
    assert.equal(await value("select has_function_privilege('authenticated','private.delete_pcp_batch_records_v1(uuid)','execute') as value"), false);
    assert.equal(await value("select has_function_privilege('anon','public.delete_promob_import_batch(uuid)','execute') as value"), false);
    await context();await assert.rejects(q('select * from private.pcp_storage_cleanup_files'), /permission denied/);
  });
  await add(10, { images: 121 });
  await check('Hard delete atomically preserves 122 exact cleanup identities after metadata cascade', async () => {
    const result = await scalar('public.delete_promob_import_batch', [id(10)]);
    assert.equal(result.mode, 'hard_deleted');assert.equal(result.cleanup_queued, 122);
    await db.exec('reset role');assert.equal(await count('public.pcp_piece_images'), 0);assert.equal(await count('storage.objects'), 122);await context();
    await db.exec('reset role');
    for (const table of ['promob_import_batches', 'production_orders', 'production_lots', 'production_pieces', 'pcp_piece_images', 'pcp_import_rows', 'pcp_import_chunks', 'pcp_import_manifests', 'pcp_import_logs', 'promob_import_differences', 'customer_covers', 'backup_files', 'production_lot_items', 'production_tags', 'production_routes', 'production_order_items', 'production_realtime_counters', 'production_search_index', 'production_events'])
      assert.equal(await count(table), 0, `${table} must actually be empty after the sole synthetic import is hard-deleted`);
    await context();
    const pending = (await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(10)])).rows;
    assert.equal(pending.length, 100);assert(pending.every(f => f.batch_id === id(10)));
  });
  await check('Wrong workspace and unauthorized/inactive users cannot list or retry cleanup', async () => {
    await context(1, 901);assert.equal((await q('select * from public.list_pcp_storage_cleanup()')).rows.length, 0);
    for (const actor of [3, 4, null]) { await context(actor);await assert.rejects(q('select * from public.list_pcp_storage_cleanup()'), /administradores/); }
    await context(2, 901);await assert.rejects(q('select * from public.list_pcp_storage_cleanup()'), /WORKSPACE_ACCESS_DENIED/);
    await context(1, null);await assert.rejects(q('select * from public.list_pcp_storage_cleanup()'), /Selecione/);await context();
  });
  await check('No-op/denied Storage response remains pending; acknowledgement cannot fake deletion', async () => {
    const pending = (await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(10)])).rows;
    assert.equal(await scalar('public.confirm_pcp_storage_cleanup', [[pending[0].id]]), 1);
    await context(1, 901);await assert.rejects(scalar('public.confirm_pcp_storage_cleanup', [[pending[0].id]]), /fora do setor/);await context();
  });
  await check('Storage API equivalent authorized deletion resumes in bounded pages and is idempotent', async () => {
    let removed = 0;
    for (;;) { const files = (await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(10)])).rows;if (!files.length) break;assert.equal(await removeFiles(files), 0);removed += files.length; }
    assert.equal(removed, 122);
    assert.equal((await scalar('public.delete_promob_import_batch', [id(10)])).mode, 'hard_deleted');
    await db.exec('reset role');assert.equal(await count('storage.objects'), 0);await context();
    await assert.rejects(q("insert into storage.objects values($1,'pcp-piece-images',$2,$3)", [id(9910), `${id(10)}/late.bmp`, id(1)]), /row-level security/);
  });
  await add(20, { history: true });
  await check('Historical batch is cancelled; scans, pieces, original and images survive, no queue', async () => {
    const result = await scalar('public.delete_promob_import_batch', [id(20)]);assert.equal(result.mode, 'cancelled_preserving_history');
    assert.equal((await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(20)])).rows.length, 0);
    await db.exec('reset role');assert.equal(await count('production_stage_readings'), 1);assert.equal(await count('pcp_piece_images'), 1);assert.equal(await count('storage.objects'), 2);
    assert.equal(await value('select is_active as value from production_pieces where id=$1', [id(3020)]), false);await context();
  });
  await add(30, { path: 'shared.csv' });await add(31, { path: 'shared.csv' });
  await check('Shared original is retained; same image filename in another UUID remains untouched', async () => {
    const result = await scalar('public.delete_promob_import_batch', [id(30)]);assert.equal(result.preserved_shared_files, 1);assert.equal(result.cleanup_queued, 1);
    const files = (await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(30)])).rows;assert.equal(await removeFiles(files), 0);
    assert.equal(await value("select count(*)::int as value from storage.objects where name='shared.csv'"), 1);
    assert.equal(await value('select count(*)::int as value from storage.objects where name=$1', [`${id(31)}/image-0.bmp`]), 1);
  });
  await add(40);await add(41, { order: 1040 });
  await check('Shared order fails closed instead of sweeping another batch', async () => {
    await assert.rejects(scalar('public.delete_promob_import_batch', [id(40)]), /compartilhados/);
    assert.equal(await value('select count(*)::int as value from promob_import_batches where id=any($1)', [[id(40), id(41)]]), 2);
  });
  await add(50, { sector: 901 });
  await check('Out-of-workspace target is rejected before files or metadata mutate', async () => {
    await assert.rejects(scalar('public.delete_promob_import_batch', [id(50)]), /não encontrada/);
    await context(1, 901);assert.equal((await scalar('public.delete_promob_import_batch', [id(50)])).mode, 'hard_deleted');await context();
  });
  await add(60);
  await check('A database failure rolls back both record deletion and queue; original stays intact', async () => {
    await db.exec(`reset role;create function public.test_reject_delete() returns trigger language plpgsql as $$begin if old.id='${id(2060)}' then raise exception 'SYNTHETIC_FK_BLOCKER';end if;return old;end;$$;create trigger test_delete_failure before delete on production_lots for each row execute function test_reject_delete();`);
    await context();await assert.rejects(scalar('public.delete_promob_import_batch', [id(60)]), /SYNTHETIC_FK_BLOCKER/);
    assert.equal(await value('select count(*)::int as value from promob_import_batches where id=$1', [id(60)]), 1);
    assert.equal((await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(60)])).rows.length, 0);
    await db.exec('reset role');assert.equal(await value('select count(*)::int as value from pcp_piece_images where batch_id=$1', [id(60)]), 1);await context();
  });
  await add(70);
  await check('Object identity replacement is protected even against pre-existing broad admin DELETE', async () => {
    await scalar('public.delete_promob_import_batch', [id(70)]);
    const files = (await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(70)])).rows;
    const original = files.find(f => f.bucket_id === 'productive-backups');
    await db.exec('reset role');await q('update storage.objects set id=$1 where bucket_id=$2 and name=$3', [id(999999), original.bucket_id, original.storage_path]);await context();
    assert.equal(await removeFiles([original]), 1);
    await assert.rejects(q('insert into storage.objects values($1,$2,$3,$4)', [id(999998), original.bucket_id, original.storage_path, id(1)]), /row-level security/);
    await db.exec('reset role');await assert.rejects(q('insert into backup_files(id,storage_path) values($1,$2)', [id(999997), original.storage_path]), /reservado/);await context();
  });
  await add(80);await add(81);
  await check('Mixed backup bindings fail closed before deleting another order’s file metadata', async () => {
    await db.exec('reset role');await q('insert into backup_files(id,import_batch_id,order_id,storage_path) values($1,$2,$3,$4)', [id(998080), id(80), id(1081), 'original/80.csv']);await context();
    await assert.rejects(scalar('public.delete_promob_import_batch', [id(80)]), /Backup com vínculos compartilhados/);
    assert.equal((await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(80)])).rows.length, 0);
  });
  await add(90);
  await check('Unlinked images under the exact batch prefix are captured without sweeping a sibling prefix', async () => {
    await q("insert into storage.objects values($1,'pcp-piece-images',$2,$3)", [id(998090), `${id(90)}/unlinked.bmp`, id(1)]);
    const result = await scalar('public.delete_promob_import_batch', [id(90)]);assert.equal(result.cleanup_queued, 3);
  });
  await add(100);
  await check('A child assigned to another sector blocks the entire deletion', async () => {
    await db.exec('reset role');await q('update production_pieces set sector_id=$1 where pcp_import_batch_id=$2', [id(901), id(100)]);await context();
    await assert.rejects(scalar('public.delete_promob_import_batch', [id(100)]), /fora do setor/);
  });
  await add(110);
  await check('Legal hold blocks deletion without a manifest or storage mutation', async () => {
    await db.exec('reset role');await q('update production_lots set legal_hold=true where pcp_import_batch_id=$1', [id(110)]);await context();
    await assert.rejects(scalar('public.delete_promob_import_batch', [id(110)]), /retenção legal/);
    assert.equal((await q('select * from public.list_pcp_storage_cleanup($1,100)', [id(110)])).rows.length, 0);
  });
  await add(120);await add(121);
  await check('Mixed quality/occurrence/note bindings cannot erase another lot’s issue', async () => {
    for (const table of ['quality_nonconformities', 'occurrences', 'production_events']) {
      await db.exec('reset role');
      await q(`insert into ${table}(id,piece_id,production_order_id${table === 'production_events' ? ',event_type' : ''}) values($1,$2,$3${table === 'production_events' ? ",'note'" : ''})`, [id(991200), id(3121), id(1120)]);await context();
      await assert.rejects(scalar('public.delete_promob_import_batch', [id(120)]), /Registro auxiliar com vínculos compartilhados/);
      await db.exec('reset role');await q(`delete from ${table} where id=$1`, [id(991200)]);await context();
    }
  });
  await add(130);await add(131);
  await check('Actual DELETE guard catches a mixed legacy record appearing after preflight', async () => {
    await db.exec('reset role');
    await q('insert into quality_nonconformities(id,piece_id,production_order_id) values($1,$2,$3)', [id(991300), id(3130), id(1130)]);
    await db.exec(`create function public.test_late_mixed_issue() returns trigger language plpgsql as $$begin
      if old.id='${id(991300)}' then insert into public.occurrences(id,piece_id,order_id) values('${id(991301)}','${id(3131)}','${id(1130)}');end if;return old;end;$$;
      create trigger z_test_late_issue before delete on quality_nonconformities for each row execute function public.test_late_mixed_issue();`);
    await context();await assert.rejects(scalar('public.delete_promob_import_batch', [id(130)]), /Registro auxiliar fora do lote PCP/);
    assert.equal(await value('select count(*)::int as value from promob_import_batches where id=$1', [id(130)]), 1);
    await db.exec('reset role');assert.equal(await count('private.pcp_delete_call_scope'), 0);
    assert.equal(await value('select count(*)::int as value from occurrences where id=$1', [id(991301)]), 0);await context();
  });
  await check('Call-scope authority is inaccessible and does not persist after successful or failed calls', async () => {
    await assert.rejects(q('select * from private.pcp_delete_call_scope'), /permission denied/);
    await assert.rejects(q('insert into private.pcp_delete_call_scope values(txid_current(),$1,$2,$2,$2)', [id(999), []]), /permission denied/);
    await db.exec('reset role');assert.equal(await count('private.pcp_delete_call_scope'), 0);
    assert.equal(await value("select proconfig @> array['lock_timeout=2s'] as value from pg_proc where oid='public.delete_promob_import_batch(uuid)'::regprocedure"), true);
  });
  await add(150);
  await check('Manager cannot delete an unexpired backup; all rows, files and private state roll back', async () => {
    await db.exec('reset role');await q("update backup_files set expires_at=now()+interval '4 years' where import_batch_id=$1", [id(150)]);
    const tables = ['promob_import_batches', 'production_orders', 'production_lots', 'production_pieces', 'pcp_piece_images', 'pcp_import_rows', 'pcp_import_chunks', 'pcp_import_manifests', 'pcp_import_logs', 'promob_import_differences', 'customer_covers', 'backup_files', 'production_lot_items', 'production_tags', 'production_routes', 'production_order_items', 'production_realtime_counters', 'production_search_index', 'production_events', 'storage.objects', 'private.pcp_batch_deletions', 'private.pcp_storage_cleanup_files', 'private.pcp_delete_call_scope'];
    const snapshot = async () => {
      await db.exec('reset role');
      return Promise.all(tables.map(table => value(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]') as value from ${table} t`)));
    };
    const before = await snapshot();await context(2);
    await assert.rejects(scalar('public.delete_promob_import_batch', [id(150)]), /Backup não pode ser excluído antes de/);
    assert.deepEqual(await snapshot(), before);await context();
  });
  await check('Existing administrator override can hard-delete the same unexpired backup', async () => {
    const result = await scalar('public.delete_promob_import_batch', [id(150)]);
    assert.equal(result.mode, 'hard_deleted');assert.equal(result.cleanup_queued, 2);
    assert.equal(await value('select count(*)::int as value from promob_import_batches where id=$1', [id(150)]), 0);
    await db.exec('reset role');assert.equal(await value('select count(*)::int as value from backup_files where import_batch_id=$1', [id(150)]), 0);await context();
  });
  await add(151);
  await check('Manager retains ordinary deletion access after backup retention expires', async () => {
    await db.exec('reset role');await q("update backup_files set expires_at=now()-interval '1 day' where import_batch_id=$1", [id(151)]);await context(2);
    assert.equal((await scalar('public.delete_promob_import_batch', [id(151)])).mode, 'hard_deleted');await context();
  });
  console.log(`PCP deletion database: ${checks} checks passed (isolated PostgreSQL only)`);
} finally { await db.close(); }
