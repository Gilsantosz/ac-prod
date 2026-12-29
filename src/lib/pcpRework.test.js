import { describe, expect, it } from 'vitest';
import { originalReworkCode, parseReworkCode, reworkCodeCandidates, reworkLoadRows, reworkPreview } from './pcpRework.mjs';
import { buildPieceLabelData } from './pieceLabelModel';
import { parseProductionScanCode, getProductionScanCodeError } from './productionScanCode';

describe('Assistência técnica e complemento', () => {
  it('separa o código original da ordem nova e deixa códigos comuns como estão', () => {
    expect(parseReworkCode('16250-AT1')).toEqual({ original: '16250', suffix: 'AT1', kind: 'assistencia' });
    expect(parseReworkCode('06090001-CP12')).toEqual({ original: '06090001', suffix: 'CP12', kind: 'complemento' });
    for (const code of ['16250', '16250-AT0', '16250-AT', 'MARCENARIA-16033-147418-TAMP18-00002704', '', null]) expect(parseReworkCode(code)).toBeNull();
    expect(originalReworkCode('06090001-AT1')).toBe('06090001');
    expect(originalReworkCode('06090001')).toBe('06090001');
  });

  it('só procura a peça refeita a partir de uma etiqueta de 8 dígitos', () => {
    expect(reworkCodeCandidates('06090001')).toHaveLength(18);
    expect(reworkCodeCandidates('06090001')).toEqual(expect.arrayContaining(['06090001-AT1', '06090001-CP9']));
    expect(reworkCodeCandidates('0609001')).toEqual([]);
    expect(reworkCodeCandidates('06090001-AT1')).toEqual([]);
  });

  it('só muda a identificação: desenho, usinagem e imagem continuam apontando para o original', () => {
    const row = { generalLotCode: '16250', clientLotCode: '16250', orderCode: '150100', barcode: '06090001', checkBarcode: '', pieceCode: '000123.USI', machiningCode: 'USINAGEM-A', imageName: '06090001.PNG' };
    const preview = { general_lot_code: '16250', lot_code: '16250', order_code: '150100', validRows: [row], groups: [{ generalLotCode: '16250', clientLotCode: '16250', orderCode: '150100', pieces: 1 }] };
    const result = reworkPreview(preview, { kind: 'assistencia', suffix: 'AT1' });
    expect(result.validRows[0]).toEqual({ ...row, generalLotCode: '16250-AT1', clientLotCode: '16250-AT1', orderCode: '150100-AT1', barcode: '06090001-AT1', checkBarcode: '' });
    expect(result).toMatchObject({ general_lot_code: '16250-AT1', rework: { kind: 'assistencia', suffix: 'AT1', original_lot: '16250' } });
    expect(result.groups[0]).toMatchObject({ orderCode: '150100-AT1', pieces: 1 });
    expect(row.barcode).toBe('06090001');
  });

  it('vincula a planilha de cargas original aos pedidos da ordem nova', () => {
    const rows = [{ lot: '16250', order: '150100', load: '004' }];
    expect(reworkLoadRows(rows, null)).toBe(rows);
    expect(reworkLoadRows(rows, { suffix: 'CP1' })).toEqual([{ lot: '16250-CP1', order: '150100-CP1', load: '004' }]);
  });

  it('aceita o código completo na coleta e continua recusando o que não é código de peça', () => {
    expect(parseProductionScanCode(' 06090001-at1\r')).toMatchObject({ value: '06090001-AT1', kind: 'rework', valid: true, complete: true });
    expect(getProductionScanCodeError('06090001-AT1')).toBeNull();
    expect(parseProductionScanCode('06090001')).toMatchObject({ value: '06090001', valid: true });
    expect(parseProductionScanCode('0609001-AT1').valid).toBe(false);
    expect(parseProductionScanCode('06090001-XX1').kind).not.toBe('rework');
  });

  it('imprime a etiqueta com o código original e o aviso da ordem', () => {
    const [label] = buildPieceLabelData({ generatedAt: new Date(), start: 1, total: 1, pieces: [{ id: '1', traceability_code: '06090001-AT1',
      pcp_import_batch_id: 'b', piece_name: 'PORTA', is_active: true, quantity: 1, length: 700, width: 590, thickness: 15, order_number: '150100-AT1', general_lot_code: '16250-AT1', route_steps: ['cut'], completed_steps: [] }] });
    expect(label.OBS).toBe('ASSISTÊNCIA TÉCNICA AT1');
    expect(JSON.stringify(label)).toContain('06090001');
    expect(JSON.stringify(label)).not.toContain('06090001-AT1');
  });
});
