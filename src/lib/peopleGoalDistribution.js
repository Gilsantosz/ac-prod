import { normalizeProductionUnit } from '@/lib/productionUnitRules';

/** Targets only. A shared production entry is never copied or divided into individual output. */
export function splitCollectiveGoal(target, metricUnit, participants = []) {
  const unit=normalizeProductionUnit(metricUnit,null);
  const unique=[...new Map(participants.filter(person=>person?.id).map(person=>[person.id,person])).values()].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const precision=unit==='meters'?1000:1;
  const amount=Number(target)*precision;
  if(target==null || !unit || !Number.isFinite(amount) || amount<0 || Math.abs(amount-Math.round(amount))>1e-7 || !unique.length)
    return {rows:[],complete:false,unassigned_target:target??null,issue:!unique.length?'Confirme os participantes deste turno antes de dividir a meta.':'A meta ou a unidade não permitem uma distribuição confirmada.'};
  const base=Math.floor(Math.round(amount)/unique.length),remainder=Math.round(amount)%unique.length;
  return {rows:unique.map((person,index)=>({employee_id:person.id,name:person.name,goal:(base+(index<remainder?1:0))/precision})),complete:true,unassigned_target:0,methodology:'equal-target/largest-remainder-v1'};
}
