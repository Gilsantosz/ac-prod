import { describe, expect, it } from 'vitest';
import { pieceLabelDescription, pieceLabelMaterialLines } from './pieceLabelPresentation.mjs';

const data = { PECA: 'FRENTE GIANDUIA TRAMA 560X169X18', MATERIAL: 'MDF', COR: 'GIANDUIA TRAMA', CAVA: 'GIANDUIA TRAMA',
  MATERIA_PRIMA: 'MDF GIANDUIA TRAMA 2F 2750X1840X18MM', MEDIDAS_MM: { C: 560, L: 169, E: 18 } };

describe('Informações sem redundância na etiqueta', () => {
  it('prints matching color/cava once and retains only the distinct board information', () => {
    expect(pieceLabelMaterialLines(data)).toEqual({ lines: ['Material: MDF | Cor / cava: GIANDUIA TRAMA'], stock: 'Chapa: 2.750 × 1.840 × 18 mm | 2F' });
  });
  it('keeps different cava, board finishes and unrecognized source details', () => {
    const material = pieceLabelMaterialLines({ ...data, CAVA: 'PRETO', MATERIA_PRIMA: 'MDF BRANCO 2F 2750X1840X18MM especial' });
    expect(material.lines).toContain('Cor da cava: PRETO');
    expect(material.stock).toBe('Matéria-prima: MDF BRANCO 2F 2750X1840X18MM especial');
    expect(pieceLabelMaterialLines({ ...data, COR: 'OUTRA COR' }).stock).toContain(data.MATERIA_PRIMA);
  });
  it('does not repeat a raw material that equals the already printed material', () => {
    expect(pieceLabelMaterialLines({ ...data, CAVA: 'Não informada', MATERIA_PRIMA: 'MDF' })).toEqual({ lines: ['Material: MDF | Cor: GIANDUIA TRAMA'], stock: '' });
  });
  it('removes only exact color/material words and dimensions already printed in dedicated fields', () => {
    expect(pieceLabelDescription(data)).toBe('FRENTE');
    expect(pieceLabelDescription({ ...data, PECA: 'FRENTE MDF (169 × 560 × 18 mm)' })).toBe('FRENTE');
    expect(pieceLabelDescription({ ...data, PECA: 'FRENTE 560X169' })).toBe('FRENTE');
    expect(pieceLabelDescription({ ...data, PECA: 'FRENTE 560,5X169X18', MEDIDAS_MM: { C: 560.5, L: 169, E: 18 } })).toBe('FRENTE');
  });
  it('preserves dimensions that differ, extra source dimensions and embedded identifiers', () => {
    for (const PECA of ['FRENTE 560X169X15', 'FRENTE 560X169X18X5', 'REF560X169X18', 'FRENTE GIANDUIA TRAMA2', 'REF-MDF-01']) {
      expect(pieceLabelDescription({ ...data, PECA })).toBe(PECA);
    }
  });
  it('keeps the original description if removing duplicated fields would empty it', () => {
    expect(pieceLabelDescription({ ...data, PECA: 'MDF GIANDUIA TRAMA 560X169X18' })).toBe('MDF GIANDUIA TRAMA 560X169X18');
  });
  it('does not mutate the complete source data used by the QR', () => {
    const original = JSON.stringify(data);
    pieceLabelDescription(data); pieceLabelMaterialLines(data);
    expect(JSON.stringify(data)).toBe(original);
  });
});
