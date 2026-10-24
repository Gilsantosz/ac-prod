import {describe,it,expect,vi} from 'vitest';
import {productionRetentionUntil} from '../../supabase/functions/_shared/productionRetention.mjs';
import {annualProductionRows,annualProductionReport} from './annualProductionHistory';
vi.mock('@/lib/supabaseClient',()=>({supabase:{}}));
const payload={version:1,year:2024,registered:[{date:'2024-02-01',cell:'Corte',produced:10,metric_unit:'sheets',source:'manual_daily_report',approval_status:'valid'}],external:[{date:'2024-02-01',hour:'09:00',cell:'Bordo',produced:12.5,pieces_quantity:2,edge_meters:12.5,metric_unit:'meters',source:'official_missing_csv',is_additive:true,unmeasured_pieces:1,measurement_complete:false}],cutting:[],warnings:[],archived_rows:2};
describe('retenção de 12 meses e relatório anual quantitativo',()=>{
 it('preserva hora UTC e limita 29 de fevereiro ao último dia do ano seguinte',()=>{expect(productionRetentionUntil('2024-02-29T12:30:45.123Z')).toBe('2025-02-28T12:30:45.123Z');expect(productionRetentionUntil('2026-10-24T23:00:00Z')).toBe('2027-10-24T23:00:00.000Z');expect(()=>productionRetentionUntil('invalida')).toThrow();});
 it('mantém unidades, origens e medições incompletas sem somar peças a metros',()=>{const r=annualProductionRows(payload);expect(r).toHaveLength(2);expect(r.find(x=>x.unit==='sheets').quantity).toBe(10);expect(r.find(x=>x.unit==='meters')).toMatchObject({quantity:12.5,unmeasured_pieces:1,source:'Conclusão por CSV oficial'});});
 it('gera o mesmo conjunto quantitativo para todos os formatos anuais',()=>{const report=annualProductionReport(payload);expect(report.period).toEqual({from:'2024-01-01',to:'2024-12-31'});expect(report.tables[0].rows).toEqual(annualProductionRows(payload));expect(report.metadata.archivedRows).toBe(2);expect(report.subtitle).toMatch(/etapas diferentes/);});
 it('rejeita ano divergente e nunca apresenta esse dado no relatório selecionado',()=>expect(()=>annualProductionRows({...payload,year:2025})).toThrow(/fora do ano/));
});
