import { describe, expect, it } from 'vitest';
import { newDailyReport } from './manualDailyReport';
import { applyManualProductionImport, automaticManualImportIssue, importedQuantity, parseManualProductionSource } from './manualProductionImport';
const report = () => newDailyReport('2026-10-21', [{ id: 'emb', name: 'Embalagem' }, { id: 'corte', name: 'Corte' }]);
const parse = text => parseManualProductionSource(text, { rows: report().rows, shift: '2º Turno', sectorName: 'LSM' });
const message = `📊 *RELATÓRIO DE PRODUÇÃO*
📅 Data: 21/10/2026
🔄 Turno: 1º
👤 Supervisor: Jader
🔄 Turno: 2º 👤 Supervisor: Gil
📦 *EMBALAGEM — PRODUÇÃO DO DIA*
▪️ *Peças embaladas*
  1º Turno: 2.279 pçs
  2º Turno: 1.089 pçs
  Total: 3.368 pçs
▪️ *Leo Mob embalado*
  2º Turno: 586 un
  Total: 586 un
🔴 *ABSENTEÍSMO*
▪️ Embalagem: 1 afastamento — PESSOA DE TESTE
📋 *Total: 1 ocorrência*
1 afastamento`;
describe('manual production source import', () => {
  it('distinguishes shift-list bullets from a negative standalone production amount', () => {
    const source = parse('Data: 21/10/2026\nPeças embaladas\n- 1º Turno: 100 un\n- 2º Turno: 20 un\nTotal: 120 un');
    expect(source.errors).toEqual([]);
    expect(automaticManualImportIssue(source, report())).toBe('');
    expect(applyManualProductionImport(report(), source).rows.find(row => row.key === 'emb').total).toBe('120');
  });
  it.each(['-15', '- 15', '−15', '–15', '—15'])('does not turn a standalone signed quantity %s into positive production', value => {
    const source = parse(`Data: 21/10/2026 | Turno: 1º\nCapas fechadas:\n${value} un`);
    expect(source.errors[0]).toContain('negativa');
    expect(automaticManualImportIssue(source, report())).toContain('negativa');
    expect(() => applyManualProductionImport(report(), source)).toThrow('negativa');
    expect(source.entries).toEqual([]);
  });
  it.each(['un', 'un.', 'und', 'UNID.', 'unidades', 'capas', 'volumes', 'volume', 'vol.', 'VOLS'])('accepts the operator report Capas fechadas: 15 %s as fifteen volumes', suffix => {
    const source = parse(`Data: 21/10/2026 | Turno: 1º\n✅ Capas fechadas: 15 ${suffix}`);
    expect(source.entries).toHaveLength(1);
    expect(source.entries[0]).toMatchObject({ rowKey: 'emb_capas', value: '15', shift: '1º Turno' });
    expect(automaticManualImportIssue(source, report())).toBe('');
    expect(applyManualProductionImport(report(), source).rows.find(row => row.key === 'emb_capas')).toMatchObject({ total: '15', values: { '1º Turno': '15' } });
  });
  it('reads closed covers typed in volumes on a report still saved in covers, but never as another item unit', () => {
    const old = report(); old.rows = old.rows.map(row => row.key === 'emb_capas' ? { ...row, unit: 'covers' } : row);
    const typed = parse('Data: 21/10/2026 | Turno: 1º\nCapas fechadas: 12 volumes');
    expect(applyManualProductionImport(old, typed).rows.find(row => row.key === 'emb_capas').total).toBe('12');
    const total = parse('Data: 21/10/2026\nCapas fechadas\n1º Turno: 15 volumes\n2º Turno: 10 capas\nTotal: 25 volumes');
    expect(total.errors).toEqual([]);
    const wrong = parse('Data: 21/10/2026 | Turno: 1º\nPeças embaladas: 12 volumes');
    expect(() => applyManualProductionImport(report(), wrong)).toThrow('unidade');
  });
  it('reads a quantity on the next line of its identified product without guessing another item', () => {
    const source = parse('Data: 21/10/2026 | Turno: 1º\nCapas fechadas:\n15 un\nLeo Mob embalado:\n20 un.');
    expect(source.entries.map(({ rowKey, value }) => [rowKey, value])).toEqual([['emb_capas', '15'], ['emb_leomob', '20']]);
    expect(() => applyManualProductionImport(report(), source)).not.toThrow();
  });
  it('reads common count and meter abbreviations using each identified item unit', () => {
    const source = parse('Data: 21/10/2026 | Turno: 1º\nPeças embaladas: 1.747 UN\nSeccionadora\nBiesse 1: 10 und.\nColadeira\nHomag 1: 1.234,50 mts.');
    const next = applyManualProductionImport(report(), source);
    expect(next.rows.find(row => row.key === 'emb').values['1º Turno']).toBe('1747');
    expect(next.rows.find(row => row.key === 's1').values['1º Turno']).toBe('10');
    expect(next.rows.find(row => row.key === 'c_homag1').values['1º Turno']).toBe('1234.5');
  });
  it('keeps incompatible measures and fractional products blocked despite accepting generic count units', () => {
    expect(() => applyManualProductionImport(report(), parse('Capas fechadas: 15 metros'))).toThrow('unidade');
    expect(() => applyManualProductionImport(report(), parse('Coladeira\nHomag 1: 15 un'))).toThrow('unidade');
    expect(() => applyManualProductionImport(report(), parse('Peças embaladas: 15 chapas'))).toThrow('unidade');
    expect(() => applyManualProductionImport(report(), parse('Capas fechadas: 15,5 un'))).toThrow('quantidade');
  });
  it('recognizes the exact combined date/shift header shown by the operator', () => {
    const source = parse('📊 *RELATÓRIO DE PRODUÇÃO*\n📅 Data: 19/10/2026 | 🔄 Turno: 1º\n👤 Supervisor: Jader\n📦 *EMBALAGEM*\n▪ Peças embaladas: 1.747');
    expect(source.errors).toEqual([]);
    expect(source.date).toBe('2026-10-19');
    expect(source.entries).toMatchObject([{ rowKey: 'emb', value: '1747', shift: '1º Turno', shiftExplicit: true }]);
    expect(source.supervisors).toEqual({ '1º Turno': 'Jader' });
    expect(automaticManualImportIssue(source, report())).toBe('');
  });
  it('accepts inline metadata with ISO dates and checks leap days without accepting trailing garbage', () => {
    expect(parse('Data: 2026-10-19 | Turno: 2º | Supervisor: Gil\nPeças embaladas: 15').errors).toEqual([]);
    expect(parse('Data: 29/02/2024 | Turno: 1º\nPeças embaladas: 15').date).toBe('2024-02-29');
    expect(parse('Data: 29/02/2026 | Turno: 1º\nPeças embaladas: 15').errors[0]).toContain('inválida');
    expect(parse('Data: 19/10/2026 lixo | Turno: 1º\nPeças embaladas: 15').errors[0]).toContain('inválida');
  });
  it('requires source date and explicit shifts for automatic image registration', () => {
    expect(automaticManualImportIssue(parse('Turno: 1º\nPeças embaladas: 10'), report())).toContain('data');
    expect(automaticManualImportIssue(parse('Data: 21/10/2026\nPeças embaladas: 10'), report())).toContain('turno');
    expect(automaticManualImportIssue(parse('Data: 21/10/2026\nPeças embaladas\n1º Turno: 10 peças\n2º Turno: 20 peças\nTotal: 30 peças'), report())).toBe('');
    expect(automaticManualImportIssue(parse('Data: 21/10/2026 | Turno: 1º\nProduto desconhecido: 10 peças'), report())).toContain('item');
  });
  it('reads the two-shift message without double counting totals or absence occurrences', () => {
    const source = parse(message);
    expect(source.errors).toEqual([]);
    expect(source.date).toBe('2026-10-21');
    expect(source.supervisors).toEqual({ '1º Turno': 'Jader', '2º Turno': 'Gil' });
    expect(source.entries.map(({ rowKey, shift, value }) => [rowKey, shift, value])).toEqual([
      ['emb', '1º Turno', '2279'], ['emb', '2º Turno', '1089'], ['emb_leomob', '2º Turno', '586'],
    ]);
    const next = applyManualProductionImport(report(), source);
    expect(next.rows.find(row => row.key === 'emb')).toMatchObject({ total: '3368', values: { '1º Turno': '2279', '2º Turno': '1089' } });
    expect(next.absences).toMatchObject([{ name: 'PESSOA DE TESTE', type: 'afastamento', cell_name: 'Embalagem' }]);
    expect(automaticManualImportIssue(source, report())).toContain('ausências');
    const current = report(); current.supervisors['1º Turno'] = 'Responsável histórico';
    source.entries[0].selected = false;
    expect(applyManualProductionImport(current, source).supervisors['1º Turno']).toBe('Responsável histórico');
  });
  it('preserves other shifts and fields when replacing one reviewed quantity and can be applied twice without addition', () => {
    const current = report();
    Object.assign(current.rows.find(row => row.key === 'emb'), { total: '100', values: { '1º Turno': '80', '2º Turno': '20' } });
    current.notes = 'Preservar'; current.absences = [{ name: 'Pessoa em edição', reason: '' }];
    const source = parse('Peças embaladas: 50 peças');
    const next = applyManualProductionImport(current, source);
    expect(next.rows.find(row => row.key === 'emb')).toMatchObject({ total: '130', values: { '1º Turno': '80', '2º Turno': '50' } });
    expect(next.absences).toEqual(current.absences); expect(next.notes).toBe('Preservar');
    expect(applyManualProductionImport(next, source)).toEqual(next);
    expect(current.rows.find(row => row.key === 'emb').total).toBe('100');
  });
  it('keeps a machine number in a heading and parses decimal meters and sheets in separate sections', () => {
    const source = parse('Coladeira\nHomag 1\n2º Turno: 1.234,50 metros\nSeccionadora\nBiesse 1\n2º Turno: 25 chapas');
    expect(source.entries.map(({ rowKey, value }) => [rowKey, value])).toEqual([['c_homag1', '1234.5'], ['s1', '25']]);
    expect(() => applyManualProductionImport(report(), source)).not.toThrow();
  });
  it('requires an explicit shift for a total without shift distribution', () => {
    const source = parse('Peças embaladas\nTotal: 100 peças');
    expect(source.entries).toMatchObject([{ rowKey: 'emb', shift: '', value: '100' }]);
    expect(() => applyManualProductionImport(report(), source)).toThrow('item e o turno');
    source.entries[0].shift = '2º Turno';
    expect(applyManualProductionImport(report(), source).rows.find(row => row.key === 'emb').values).toEqual({ '2º Turno': '100' });
  });
  it('rejects mismatching totals instead of importing partial OCR as a correct total', () => {
    const source = parse('Peças embaladas\n1º Turno: 100 peças\n2º Turno: 20 peças\nTotal: 150 peças');
    expect(source.errors[0]).toContain('difere');
    expect(() => applyManualProductionImport(report(), source)).toThrow('difere');
  });
  it('requires review for an unknown item and rejects duplicate targets until one is deselected', () => {
    const source = parse('Produto desconhecido: 10 peças\nPeças embaladas: 20 peças');
    expect(source.entries[0].rowKey).toBe('');
    expect(() => applyManualProductionImport(report(), source)).toThrow('Escolha o item');
    source.entries[0].rowKey = 'emb';
    expect(() => applyManualProductionImport(report(), source)).toThrow('mais de uma linha');
    source.entries[0].selected = false;
    expect(applyManualProductionImport(report(), source).rows.find(row => row.key === 'emb').total).toBe('20');
  });
  it('does not interchange meters, pieces, sheets, or fractional pieces', () => {
    expect(() => applyManualProductionImport(report(), parse('Peças embaladas: 12 metros'))).toThrow('unidade');
    expect(() => applyManualProductionImport(report(), parse('Peças embaladas: 12,5 peças'))).toThrow('quantidade');
  });
  it('validates source date and sector and does not apply to another report date', () => {
    expect(parse('Data: 31/02/2026\nPeças embaladas: 12').errors[0]).toContain('inválida');
    expect(parse('Data: 30/99/2026\nPeças embaladas: 12').errors[0]).toContain('inválida');
    expect(parse('Setor: CS\nPeças embaladas: 12').errors[0]).toContain('setor');
    expect(() => applyManualProductionImport(report(), parse('Data: 20/10/2026\nPeças embaladas: 12'))).toThrow('mesma data');
    expect(parse('Data: 2026-10-21\nPeças embaladas: 12').date).toBe('2026-10-21');
    expect(parse('Peças embaladas: -10 peças').errors[0]).toContain('negativa');
    expect(parse('Turno: 4\nPeças embaladas: 10').errors[0]).toContain('turno');
  });
  it('accepts zero but does not silently truncate an oversized message', () => {
    expect(parse('Peças embaladas: 0 peças').entries[0].value).toBe('0');
    expect(() => parse('a'.repeat(24001))).toThrow('24.000');
    expect(importedQuantity('2.279')).toBe(2279); expect(importedQuantity('1.234,50')).toBe(1234.5);
    expect(importedQuantity('2 279')).toBe(2279); expect(importedQuantity('10 20 30')).toBeNaN();
    expect(parse('Peças embaladas: 10 20 30 peças').errors[0]).toContain('inválida');
  });
});

