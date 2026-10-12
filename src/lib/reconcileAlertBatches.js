export async function reconcileAlertBatches(client,alerts,activeSignatures,assertScope=()=>{},rulesVersion) {
 const result={success:true,detected_count:0,resolved_count:0,normalized_count:0};
 const batched=alerts.length>50;
 for(let start=0;start<Math.max(alerts.length,1);start+=50){
  assertScope();
  const args={p_alerts:alerts.slice(start,start+50),p_active_signatures:activeSignatures};
  if(batched)args.p_complete=start+50>=alerts.length;
  if(rulesVersion){args.p_complete=start+50>=alerts.length;args.p_rules_version=rulesVersion;}
  const {data,error}=await client.rpc(rulesVersion?'reconcile_mes_alert_config_batch_v1':batched?'reconcile_mes_alert_batch_v1':'reconcile_mes_alerts',args);
  assertScope();
  if(error)throw error;
  if(data?.success!==true)throw new Error('O servidor não confirmou a reconciliação dos alertas.');
  for(const field of ['detected_count','resolved_count','normalized_count'])result[field]+=Number(data[field] || 0);
 }
 return result;
}
