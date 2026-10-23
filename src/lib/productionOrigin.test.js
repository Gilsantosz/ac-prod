import { describe, expect, it } from 'vitest';
import { filterProductionOrigin, includesExternalProduction, productionOrigin, productionEntryOriginLabel } from './productionOrigin';

describe('origem de produção', () => {
  const rows = [
    { id: 'report', source: 'manual_daily_report', entry_mode: 'manual', is_manual: true },
    { id: 'manual', source: 'manual_untraceable_stage', entry_mode: 'manual_volume' },
    { id: 'scan', source: 'collection_fabric_v3', entry_mode: 'scan' },
    { id: 'csv', source: 'official_missing_csv', is_manual: true },
    { id: 'close', source: 'admin_production_confirmation', entry_mode: 'manual' },
  ];
  it('separa relatório, outras baixas, coleta e confirmações sem contar duas vezes', () => {
    expect(rows.map(productionOrigin)).toEqual(['manual_reports','manual','recorded','external','external']);
    expect(filterProductionOrigin(rows, 'manual_reports').map(r => r.id)).toEqual(['report']);
    expect(filterProductionOrigin(rows, 'external').map(r => r.id)).toEqual(['csv', 'close']);
    expect(filterProductionOrigin(rows, 'all')).toBe(rows);
    expect(filterProductionOrigin(rows, 'invalid')).toBe(rows);
  });
  it('não consulta CSV quando o recorte é exclusivo de relatórios manuais', () => {
    expect(includesExternalProduction('manual_reports')).toBe(false);
    expect(includesExternalProduction('manual')).toBe(false);
    expect(includesExternalProduction('recorded')).toBe(false);
    expect(includesExternalProduction('all')).toBe(true);
    expect(includesExternalProduction('external')).toBe(true);
    expect(productionEntryOriginLabel(rows[0])).toBe('Relatórios manuais');
  });
});
