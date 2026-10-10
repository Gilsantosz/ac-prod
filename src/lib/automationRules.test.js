import { describe, expect, it } from 'vitest';
import { automationRuleToDb, normalizeAutomationRule, evaluateEntry, describeRule } from './automationRules';
const legacy={id:'existing-rule',name:'Aviso de Queda de Produtividade',trigger_type:'efficiency_drop',threshold:'10',condition:'drop',action_type:'alert',active:true};
describe('automation database compatibility',()=>{
  it('evaluates the actual legacy drop rule with a measured previous comparison',()=>{
    expect(evaluateEntry([legacy],{cell:'Corte',produced:80,target:100,previousEfficiency:95})).toEqual([expect.objectContaining({rule:expect.objectContaining({metric:'efficiency_drop',operator:'gte',action:'alert'}),value:15})]);
    expect(describeRule(legacy)).toBe('Queda de eficiência (pontos percentuais) maior ou igual a 10');
  });
  it('does not invent a baseline or alert without explicit comparable goals',()=>{
    for(const entry of [{produced:1,target:100},{produced:1,target:0,previousEfficiency:90},{produced:91,target:100,previousEfficiency:100}])expect(evaluateEntry([legacy],entry)).toEqual([]);
  });
  it('roundtrips configured metric/operator/cell/action through existing DB columns',()=>{
    const form={name:'Parada acima de 30',metric:'downtime',operator:'gt',threshold:30,cell:'Bordo',action:'alert',occurrenceReason:'Manutenção',active:true};
    const row=automationRuleToDb(form);
    expect(Object.keys(row).sort()).toEqual(['action_type','active','condition','name','threshold','trigger_type']);
    expect(normalizeAutomationRule(row)).toEqual(expect.objectContaining(form));
    expect(evaluateEntry([row],{cell:'Corte',downtime:40})).toEqual([]);
    expect(evaluateEntry([row],{cell:'Bordo',downtime:40})).toHaveLength(1);
    expect(automationRuleToDb({active:false})).toEqual({active:false});
  });
  it('never interprets an unknown metric or invalid threshold as zero',()=>{
    expect(evaluateEntry([{active:true,trigger_type:'unknown',condition:'lt',threshold:10}],{})).toEqual([]);
    expect(evaluateEntry([{active:true,metric:'produced',operator:'gt',threshold:'oops'}],{produced:10})).toEqual([]);
  });
});
