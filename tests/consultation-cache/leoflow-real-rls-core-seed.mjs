// Synthetic LOCAL read-scope fixture. Does not invoke or prove industrial writes.
import {createRealRlsDatabase} from './leoflow-real-rls-bootstrap.mjs';
export async function createRealRlsCoreFixture(){
 const bootstrap=await createRealRlsDatabase();const {db}=bootstrap;
 const id=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const actor=id(1),cohortActor=id(2),otherActor=id(3),inactiveActor=id(4),sector=id(5),otherSector=id(6),cell=id(7),otherCell=id(8),batch=id(9),otherBatch=id(10),order=id(11),otherOrder=id(12),lot=id(13),otherLot=id(14),piece=id(15),otherPiece=id(16);
 const owner=async()=>db.exec('RESET ROLE;RESET SESSION AUTHORIZATION');
 const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
 const scope=async(user=actor,selected=sector)=>{await owner();await db.exec('SET SESSION AUTHORIZATION authenticator;SET ROLE authenticated');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$2,false)",[user||'',JSON.stringify(selected?{'x-client-info':'acprod-workspace/1/'+selected}:{})]);};
 await db.query("INSERT INTO public.profiles(id,name,email,role,cell,permissions,active) VALUES($1,'Synthetic A1','a1@fixture.invalid','operator','CELL_A',$5,true),($2,'Synthetic A2','a2@fixture.invalid','operator','CELL_A',$5,true),($3,'Synthetic B','b@fixture.invalid','operator','CELL_B',$5,true),($4,'Inactive','inactive@fixture.invalid','operator','CELL_A',$5,false)",[actor,cohortActor,otherActor,inactiveActor,{view_order_consultation:true}]);
 await db.query("INSERT INTO public.sectors(id,name) VALUES($1,'Synthetic A'),($2,'Synthetic B')",[sector,otherSector]);
 await db.query("INSERT INTO public.cells(id,name) VALUES($1,'CELL_A'),($2,'CELL_B')",[cell,otherCell]);
 await db.query('INSERT INTO public.sector_cells(sector_id,cell_id) VALUES($1,$2),($3,$4)',[sector,cell,otherSector,otherCell]);
 await db.query('INSERT INTO public.sector_profiles(sector_id,profile_id) VALUES($1,$2),($1,$3),($4,$5),($1,$6)',[sector,actor,cohortActor,otherSector,otherActor,inactiveActor]);
 await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,status,file_name) VALUES($1,'000001','processed','synthetic-a.xml'),($2,'000002','processed','synthetic-b.xml')",[batch,otherBatch]);
 await db.query("INSERT INTO public.production_orders(id,order_code,order_number) VALUES($1,'000001','000001'),($2,'000002','000002')",[order,otherOrder]);
 await db.query("INSERT INTO public.production_lots(id,order_id,production_order_id,pcp_import_batch_id,lot_code,current_cell,current_stage) VALUES($1,$2,$2,$3,'000001.1','CELL_A','cut'),($4,$5,$5,$6,'000002.1','CELL_B','cut')",[lot,order,batch,otherLot,otherOrder,otherBatch]);
 await db.query("INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_name,quantity,is_active,lot_id,production_order_id,pcp_import_batch_id,route_steps,completed_steps) VALUES($1,'000000000000000000000000001','000000000000000000000000001','Synthetic A',1,true,$2,$3,$4,ARRAY['cut','edge','packaging'],ARRAY['cut']),($5,'000000000000000000000000002','000000000000000000000000002','Synthetic B',1,true,$6,$7,$8,ARRAY['cut','edge','packaging'],ARRAY['cut'])",[piece,lot,order,batch,otherPiece,otherLot,otherOrder,otherBatch]);
 for(const [rel,target,sec]of [['production_pieces',piece,sector],['production_lots',lot,sector],['production_orders',order,sector],['promob_import_batches',batch,sector],['production_pieces',otherPiece,otherSector],['production_lots',otherLot,otherSector],['production_orders',otherOrder,otherSector],['promob_import_batches',otherBatch,otherSector]])await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES($1,$2,$3,'request')",[rel,target,sec]);
 return {...bootstrap,owner,scope,value,actor,cohortActor,otherActor,inactiveActor,sector,otherSector,cell,otherCell,batch,otherBatch,order,otherOrder,lot,otherLot,piece,otherPiece,id,volume:2};
}
