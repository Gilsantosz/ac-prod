import assert from 'node:assert/strict';
import test from 'node:test';
import { personalReportSchedule, canReadRecipientReport } from '../../supabase/functions/_shared/recipientReportScope.mjs';
import { fetchReportDataForType } from '../../supabase/functions/send-scheduled-reports/reportFetcher.ts';
test('personal scope intersects every saved cell filter and never expands an empty intersection',()=>{
 const original={cell_filter:['Corte','Montagem'],filter_snapshot:{cells:['Montagem','Expedição'],shifts:['1º Turno']}};
 const personal=personalReportSchedule(original,{profile_id:'recipient',cells:['Corte','Montagem','Outra']});
 assert.deepEqual(personal.cell_filter,['Montagem']);assert.deepEqual(personal.filter_snapshot.cells,['Montagem']);
 assert.deepEqual(original.cell_filter,['Corte','Montagem']);
 assert.throws(()=>personalReportSchedule(original,{profile_id:'recipient',cells:['Outra']}),/REPORT_RECIPIENT_CELL_DENIED/);
 assert.throws(()=>personalReportSchedule(original,{profile_id:'recipient',cells:[]}),/REPORT_RECIPIENT_CELL_DENIED/);
 assert.equal(personalReportSchedule(original,{email:'explicit@example.invalid'}),original);
});
function database({failure=false}={}) {
 const calls=[];
 const client={from(table){const filters=[];let columns='';let range=[0,999];const q={select(v){columns=v;return q;},neq(){return q;},lt(){return q;},order(){return q;},eq(){return q;},in(field,values){filters.push({field,values});return q;},range(a,b){range=[a,b];return q;},then(resolve){calls.push({table,columns,filters,range});const source=table==='production_orders'?[{id:'order-fixture',delivery_date:'2020-01-01'}]:Array.from({length:1003},(_,i)=>({id:i,production_order_id:'order-fixture',current_cell:i<1001?'Corte LSM':'Corte CS',cell:i<1001?'Corte LSM':'Corte CS',production_lots:{current_cell:i<1001?'Corte LSM':'Corte CS'}}));const rows=source.filter(r=>filters.every(f=>f.values.includes(f.field==='production_lots.current_cell'?r.production_lots.current_cell:r[f.field]))).slice(range[0],range[1]+1);return resolve({data:rows,error:failure && range[0]>0?new Error('offline'):null});}};return q;}};
 return {client,calls};
}
test('email lot and shipping reports paginate all rows and apply recipient cells',async()=>{
 for(const type of ['traceability_pending','lots_delayed','packaging_pending','shipping_pending','executive_summary']){
  const {client,calls}=database();const data=await fetchReportDataForType(client,type,{cell_filter:['Corte LSM']});
  const rows=Array.isArray(data)?data:data.activeOccurrences;
  assert.equal(rows.length,1001);assert.equal(rows.some(r=>r.current_cell==='Corte CS'),false);
  assert.ok(calls.some(c=>c.range[0]===1000));assert.ok(calls.every(c=>c.filters.length));
 }
});
test('an incomplete later email page blocks report generation',async()=>{
 const {client}=database({failure:true});
 await assert.rejects(fetchReportDataForType(client,'traceability_pending',{cell_filter:['Corte LSM']}),/REPORT_QUERY_INCOMPLETE/);
});

test('a member can open only their own frozen report while current cell and sector access still allows it',()=>{
 const profile={id:'member',role:'operator',active:true,report_delivery_enabled:true,managed_cells:['Corte']};
 const run={report_snapshot:{filters:{cells:['Corte']}}};const deliveries=[{profile_id:'member'}];
 assert.equal(canReadRecipientReport(profile,run,deliveries,['Corte']),true);
 assert.equal(canReadRecipientReport(profile,run,[{profile_id:'other'}],['Corte']),false);
 assert.equal(canReadRecipientReport({...profile,managed_cells:['Outra']},run,deliveries,['Corte']),false);
 assert.equal(canReadRecipientReport(profile,run,deliveries,['Outra']),false);
 assert.equal(canReadRecipientReport({...profile,active:false},run,deliveries,['Corte']),false);
});
