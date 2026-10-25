import test from 'node:test';
import assert from 'node:assert/strict';
import {finishTelegramSchedule} from '../../supabase/functions/_shared/telegramReportsCore.ts';
test('transient data errors retry without toggling the saved automation intent',async()=>{
 let patch;const client={from(){return{update(value){patch=value;return{eq(){return Promise.resolve({data:[],error:null});}};}};}};
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
 const schedule={id:'fixture',frequency:'daily',time_local:`${String((hour+23)%24).padStart(2,'0')}:00`,timezone:'America/Sao_Paulo',consecutive_failures:0,enabled:false};
 const before=Date.now();await finishTelegramSchedule(client,schedule,{status:'blocked',error:'REPORT_MANUAL_SOURCE_CHANGED'});
 assert.ok(!Object.hasOwn(patch,'enabled'),'a concurrent user pause is never overwritten');
 assert.ok(Date.parse(patch.next_run_at)>=before+9*60000 && Date.parse(patch.next_run_at)<=Date.now()+11*60000);
 assert.equal(patch.consecutive_failures,1);
 await finishTelegramSchedule(client,schedule,{status:'uncertain',error:'TELEGRAM_RESPONSE_UNKNOWN'});
 assert.ok(!Object.hasOwn(patch,'enabled'));assert.ok(Date.parse(patch.next_run_at)>Date.now()+60*60000,'unknown delivery is not blindly retried');
});
