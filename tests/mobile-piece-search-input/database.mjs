import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const read = file => fs.readFile(new URL(file, import.meta.url), 'utf8');
const contract = JSON.parse(await read('./contract.json'));
const previousContract = JSON.parse(await read('../mobile-piece-search/fixtures/contract.json'));
const auth = JSON.parse(await read('../mobile-piece-search/fixtures/auth-sources.json'));
const migration = await read(`../../supabase/migrations/${contract.migration}`);
const rollback = await read(`../../supabase/rollbacks/${contract.migration}`);
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = id(1), admin = id(2), inactive = id(3), noPage = id(4), A = id(900), B = id(901);
const order = id(200), lot = id(100), batch = id(300), target = id(1000);
let checks = 0;
const eq = (actual, expected, name) => { assert.deepEqual(actual, expected, name); checks++; };
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const select = async (who = actor, sector = A, role = 'authenticated', claimRole = role) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",
    [who ?? '', claimRole ?? '', JSON.stringify(sector ? { 'x-client-info': `acprod-workspace/1/${sector}` } : {})]);
  if (role) await db.exec(`SET ROLE ${role}`);
};
const query = async (q = '', filters = {}, limit = 20, offset = 0) => scalar('SELECT public.search_mobile_pieces_v1($1,$2::jsonb,$3,$4)', [q, JSON.stringify(filters), limit, offset]);
const reject = async (fn, code, label) => {
  await db.exec('BEGIN'); let error;
  try { await fn(); } catch (e) { error = e; }
  await db.exec('ROLLBACK'); eq(error?.code, code, label);
};
const inner = text => text.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
const snapshot = () => scalar("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p");
const catalog = () => scalar("SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname='public'");
const metadata = () => scalar("SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure");
const piece = async (n, overrides = {}) => {
  const data = { id:id(n), piece_uid:`UID-${n}`, traceability_code:`0000${n}`, piece_code:'ITEM-A', piece_name:'FR DE GAV SORRENTO LINEAR', description:'Frente gaveta', material:'MDF Gianduia Trama', color:'GIANDUIA TRAMA', length:560, width:169, height:null, thickness:18, machining_side_a:'LAT_ESQ_560', machining_side_b:'LAT_DIR_169', machining_code:'LAT_ESQ_560', lot_id:lot, production_order_id:order, pcp_import_batch_id:batch, general_lot_code:null, order_number:null, customer_name:null, status:'completed', current_stage:'completed', route_steps:['cut','edge','packaging'], completed_steps:['cut',null,'edge','packaging'], is_replacement:false, is_active:false, fixture_sector:A, fixture_cell:'A', ...overrides };
  const keys = Object.keys(data);
  await db.query(`INSERT INTO public.production_pieces(${keys.join(',')}) VALUES(${keys.map((_,i)=>`$${i+1}`).join(',')})`, Object.values(data));
};
try {
  eq(crypto.createHash('sha256').update(migration).digest('hex'), contract.migration_sha256, 'frozen migration');
  eq(crypto.createHash('sha256').update(rollback).digest('hex'), contract.rollback_sha256, 'frozen rollback');
  await db.exec(await read('../mobile-piece-search/fixtures/schema.sql'));
  for (const f of auth) await db.exec(f.definition);
  for (const table of ['production_pieces','production_lots','production_orders','promob_import_batches']) await db.exec(`CREATE POLICY cell_read ON public.${table} FOR SELECT TO authenticated USING(private.fixture_cell_visible(fixture_cell)); CREATE POLICY sector_read ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated USING(fixture_sector=private.ws_requested_sector())`);
  await db.query('INSERT INTO public.sectors VALUES($1,true),($2,true)', [A,B]);
  await db.query(`INSERT INTO public.profiles VALUES($1,'viewer',true,'{"view_order_consultation":true}',ARRAY['A']),($2,'admin',true,'{}',ARRAY[]::text[]),($3,'viewer',false,'{"view_order_consultation":true}',ARRAY['A']),($4,'viewer',true,'{"view_order_consultation":false}',ARRAY['A'])`, [actor,admin,inactive,noPage]);
  await db.query('INSERT INTO public.sector_profiles VALUES($1,$2),($1,$3)', [actor,A,B]);
  await db.query("INSERT INTO public.production_orders VALUES($1,'PED-123','123','CLIENT-555','SYS-998','NILTON DE OLIVEIRA CAMPOS','NILTON MOVEIS','NILTON LTDA',$2,'A')", [order,A]);
  await db.query("INSERT INTO public.production_lots VALUES($1,'FILHO-001','15944',NULL,NULL,$2,NULL,$3,$4,'A')", [lot,order,batch,A]);
  await db.query("INSERT INTO public.promob_import_batches VALUES($1,'15944',true,'2026-10-22T12:00:00Z',$2,'A')", [batch,A]);
  await piece(1000);
  await piece(1001,{traceability_code:'FOREIGN-0001',fixture_sector:B});
  await piece(1002,{traceability_code:'HIDDEN-0001',fixture_cell:'B'});
  await piece(1003,{traceability_code:'A_%/Z',piece_name:'literal identity'});
  await piece(1004,{traceability_code:'CLIENTE:',piece_name:'label-looking identifier'});
  await piece(1006,{piece_code:'FUN2.500X986,5X6',traceability_code:'MACH-LIKE-MEASURES'});
  await piece(1010,{piece_uid:'ACTUAL-SHAPED-DIMENSIONS',traceability_code:'REAL-SHAPED-CODE',length:2500,width:986.5,thickness:6});
  await piece(1005,{traceability_code:'OTHER-CODE',piece_code:'FUN01.000232339',piece_name:'UNRELATED BLUE ADJECTIVE',color:'AZUL',material:'MDF Azul',length:900,width:400,thickness:15,machining_side_a:'PROGRAM_OTHER',machining_side_b:null,machining_code:'PROGRAM_OTHER'});
  await db.exec(await read(`../../supabase/migrations/${previousContract.migration}`));
  await select();
  // These are the failing, real-shaped inputs. No fixture name/description
  // repeats the dimensions, so numeric matches cannot be accidental name hits.
  for (const [q,f] of [['560×169×18 mm',{}],['Cliente: NILTON CAMPOS | Peça: FR GAV',{}],['',{customer:'NILTON CAMPOS'}],['',{name:'FR GAV',machining:'LAT_ESQ_560 LAT_DIR_169'}]]) eq((await query(q,f)).rows.length,0,'baseline reproduces contiguous-phrase/dimension/heading failure');
  const stableInputs = [['00001000',{}],['UID-1000',{}],['uid-1000',{}],['000010',{}],['A_%/Z',{}],['CLIENTE:',{}],['FR',{}],['NILTON',{}],['PED-123',{}],['LAT_ESQ_560',{}],['',{length:560,width:169,thickness:18}],['',{length:169,width:560,thickness:18}],['00001000',{customer:'wrong'}],['FOREIGN-0001',{}],['HIDDEN-0001',{}]];
  // Minimum free-query length remains enforced; FR is an intentional invalid input.
  stableInputs.splice(stableInputs.findIndex(([q])=>q==='FR'),1);
  const stable = [];
  for (const [q,f] of stableInputs) stable.push(await query(q,f));
  await db.exec('RESET ROLE'); const facts = await snapshot(), policies = await catalog(), meta = await metadata();
  await db.exec(migration);
  eq(await metadata(),meta,'every public function metadata/ACL/config byte preserved');
  eq(await snapshot(),facts,'no production facts changed'); eq(await catalog(),policies,'no policies changed');
  eq(await scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure"),contract.body_md5,'new exact public body');
  eq(await scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.mobile_piece_search_terms_v1(text)'::regprocedure"),contract.helper_body_md5,'new exact parsing helper');
  await db.exec(migration); eq(await metadata(),meta,'idempotent reapply preserves public metadata');
  await select();
  for (let i=0;i<stableInputs.length;i++) eq(await query(...stableInputs[i]),stable[i],'existing exact/code/RLS/numeric outputs remain JSON identical');
  for (const q of ['560×169×18 mm','560x169x18','560 X 169 X 18MM','560,00×169,0×18,00 mm','Cliente: NILTON CAMPOS | Peça: FR GAV','FR GAV; NILTON CAMPOS','Medidas: 560×169×18 mm | Cor: GIANDUIA']) {
    const r=await query(q); eq(r.rows.some(p=>p.id===target),true,`new text query matches ${q}`); eq(r.match_kind,'candidates','descriptive cues never exact'); eq(r.exact_piece_id,null,'descriptive cues never identify physical unit');
  }
  for (const filters of [{customer:'NILTON CAMPOS'},{customer:'Cliente: NILTON CAMPOS'},{name:'FR GAV',machining:'LAT_ESQ_560 LAT_DIR_169'},{color:'GIANDUIA TRAMA',material:'MDF TRAMA'},{lot:'15944',order:'PED-123',customer:'NILTON CAMPOS',length:169,width:560,thickness:18}]) eq((await query('',filters)).rows.some(p=>p.id===target),true,'multiword tokens intersect inside the intended field');
  for (const [q,f] of [['NILTON WRONGADJECTIVE',{}],['',{customer:'NILTON WRONGADJECTIVE'}],['',{name:'FR GAV',customer:'WRONG'}],['',{machining:'LAT_ESQ_560 WRONG'}],['',{length:560,width:169,thickness:19}],['',{traceability:'00001000 WRONG'}]]) eq((await query(q,f)).rows,[],'contradictions and unknown adjectives are not discarded');
  eq((await query('2.500 × 986,5 × 6 mm')).rows.map(p=>p.id),[id(1010)],'formatted real-shaped registered measures find the intended candidate');
  eq((await query('',{machining:'FUN2.500X986,5X6'})).rows.map(p=>p.id),[id(1006)],'measurement-looking item code remains a literal program cue');
  eq((await query('',{machining:'FUN01.000232339'})).rows.map(p=>p.id),[id(1005)],'Usinagem / Item filter searches registered item code too');
  eq((await query('',{machining:'FUN01.000232339'})).rows[0].matched_fields,['piece_code'],'item evidence remains explicit in matching fields');
  eq((await query('FUN01.000232339')).match_kind,'candidates','item code alone never becomes physical identity');
  eq((await query('00001000',{customer:'NILTON CAMPOS'})).exact_piece_id,target,'strong literal can coexist with a multiword parent constraint');
  eq((await query('Rastreio: 00001000')).rows.map(p=>p.id),[target],'labeled barcode can be a useful candidate');
  eq((await query('Rastreio: 00001000')).match_kind,'candidates','removing label syntax never fabricates exact identity evidence');
  eq((await query('00001000 | UNKNOWN')).rows,[],'a physical token mixed with contradictory free text does not drop the contradiction');
  for (const q of ['Medidas:','Cliente:','Código de Rastreabilidade:',' / | ; ']) await reject(()=>query(q),'22023','no-value headings never fetch whole catalog');
  await reject(()=>query('',{customer:'Cliente:'}),'22023','no-value structured filter never silently disappears');
  await reject(()=>query('FR GAV',{},31),'22023','page bound unchanged');
  await reject(()=>query('a b c d e f g h i j k l m'),'22023','meaningful token bound unchanged');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('2.500 × 986,5 × 6 mm')"),['2500','986.5','6'],'pt-BR formatted dimensions become numeric text cues only in dimensional context');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('FUN2.500X986,5X6 | Medidas: 2.500X986,5X6')"),['FUN2.500X986,5X6','2500','986.5','6'],'exact measurement span does not replace equal text inside a program');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('10,0 × 110,01 × 6 mm')"),['10','110.01','6'],'numeric token normalization never replaces a substring of another number');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('Medidas: 1.000x1.000,01x10,0 mm | 2.000x2.000,02x20,0mm')"),['1000','1000.01','10','2000','2000.02','20'],'multiple independent measurement spans keep each full number');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('110,01')"),['110,01'],'plain numeric code punctuation remains literal outside dimensions');
  await reject(()=>scalar('SELECT private.mobile_piece_search_terms_v1($1)',['x'.repeat(121)]),'22023','direct helper input has a hard bound too');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('2.500MM')"),['2500'],'mm-only formatted measure has dimensional context');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('2.500')"),['2.500'],'ambiguous plain dotted value is not rewritten');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('PED-2.500 | Medidas: 2.500×986,50×6,0 mm')"),['PED-2.500','2500','986.5','6'],'dimension normalization does not rewrite a neighboring identifier');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1(NULL)"),[],'helper NULL input harmless');
  eq(await scalar("SELECT private.mobile_piece_search_terms_v1('00001000 UID-0001 A_%/Z')"),['00001000','UID-0001','A_%','Z'],'human tokenizer never strips leading zeros');
  for (const [who,sector,role,claim] of [[inactive,A],[noPage,A],[actor,null],[null,A],[actor,id(999)],[actor,A,'service_role','authenticated'],[actor,A,null,'authenticated']]) { await select(who,sector,role,claim); await reject(()=>query('NILTON'),'42501','current actor/role/scope guards remain mandatory'); }
  await select(actor,B); eq((await query('FOREIGN-0001')).exact_piece_id,id(1001),'sector switch re-evaluates current scope');
  await select(admin); eq((await query('HIDDEN-0001')).exact_piece_id,id(1002),'admin uses current real cell privileges');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.production_orders SET fixture_cell='B' WHERE id=$1",[order]);
  await select(); eq((await query('NILTON CAMPOS')).rows,[],'hidden parent cannot create free text match');
  eq((await query('',{customer:'NILTON CAMPOS'})).rows,[],'hidden parent cannot create structured token match');
  eq((await query('00001000')).rows[0].customer_name,null,'hidden parent does not disclose metadata');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.production_orders SET fixture_cell='A' WHERE id=$1",[order]);
  const afterRead = await snapshot(); eq(afterRead,facts,'all query paths leave facts unchanged');
  for (const alter of ["GRANT EXECUTE ON FUNCTION public.search_mobile_pieces_v1(text,jsonb,integer,integer) TO service_role",(await scalar("SELECT pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure)")).replace('DECLARE\n','DECLARE\n-- drift\n')]) {
    await db.exec('BEGIN'); await db.exec(alter); let error; try { await db.exec(inner(migration)); } catch(e){ error=e; } eq(error?.message?.startsWith('MOBILE_SEARCH_TERMS_'),true,'reapply fails closed on public body/ACL drift'); await db.exec('ROLLBACK');
  }
  await db.exec('BEGIN; GRANT EXECUTE ON FUNCTION private.mobile_piece_search_terms_v1(text) TO foreign_grantee');
  let rollbackError; try { await db.exec(inner(rollback)); } catch(e){ rollbackError=e; } eq(rollbackError?.message,'MOBILE_SEARCH_TERMS_HELPER_DRIFT','rollback refuses foreign helper grantee'); await db.exec('ROLLBACK');
  await db.exec(rollback); eq(await scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure"),contract.previous_body_md5,'rollback restores exact deployed baseline body'); eq(await metadata(),meta,'rollback preserves every original metadata field'); eq(await scalar("SELECT to_regprocedure('private.mobile_piece_search_terms_v1(text)')"),null,'rollback removes only new helper');
  await db.exec(rollback); eq(await snapshot(),facts,'idempotent rollback never changes facts');
  await db.exec('BEGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT EXECUTE ON FUNCTIONS TO foreign_grantee'); let defaultError; try { await db.exec(inner(migration)); } catch(e){defaultError=e;} eq(defaultError?.message,'MOBILE_SEARCH_TERMS_HELPER_DRIFT','unexpected default privilege aborts install'); await db.exec('ROLLBACK');
  eq(await scalar("SELECT to_regprocedure('private.mobile_piece_search_terms_v1(text)')"),null,'atomic install failure leaves no helper');
  console.log(JSON.stringify({passed:true,checks,baselineFailuresReproduced:4,exactJsonComparisons:stableInputs.length,actualAuthBodies:true,invokerRlsFixture:true,noRemote:true}));
} catch(e) { console.error(JSON.stringify({passed:false,checks,code:e.code,message:e.message,where:e.where,stack:e.stack})); process.exitCode=1; }
finally { await db.close(); }
