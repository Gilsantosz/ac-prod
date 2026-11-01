import assert from 'node:assert/strict';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
export async function createScaledRealRlsCoreFixture(){
 const requested=Number(process.env.LEOFLOW_LOCAL_CORE_PIECES||1000);assert.ok([1000,20000].includes(requested));
 const c=await createRealRlsCoreFixture();c.owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');await c.owner();
 await c.db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_name,quantity,is_active,lot_id,production_order_id,pcp_import_batch_id,route_steps,completed_steps)
 SELECT ('30000000-0000-4000-8000-'||lpad((100000+g)::text,12,'0'))::uuid,lpad((100000+g)::text,27,'0'),lpad((100000+g)::text,27,'0'),'Synthetic scale '||g,1,true,
 CASE WHEN g%2=0 THEN $2::uuid ELSE $3::uuid END,CASE WHEN g%2=0 THEN $4::uuid ELSE $5::uuid END,CASE WHEN g%2=0 THEN $6::uuid ELSE $7::uuid END,
 ARRAY['cut','edge','packaging'],ARRAY['cut'] FROM generate_series(1,$1::integer)g`,[requested-2,c.lot,c.otherLot,c.order,c.otherOrder,c.batch,c.otherBatch]);
 await c.db.query(`INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
 SELECT 'production_pieces',p.id::text,CASE WHEN p.lot_id=$1 THEN $2::uuid ELSE $3::uuid END,'request' FROM public.production_pieces p WHERE p.id NOT IN($4,$5)`,[c.lot,c.sector,c.otherSector,c.piece,c.otherPiece]);
 const count=Number(await c.value('SELECT count(*) FROM public.production_pieces'));assert.equal(count,requested);return{...c,volume:requested};
}
