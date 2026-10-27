import { describe, expect, it } from 'vitest';
import { assertPiecePhoto, buildMobilePieceFilters, mobilePieceMeasures, parsePieceLabelText, mobilePhotoSearchPlan } from './mobilePieceRecognition.mjs';

describe('referências locais de etiqueta para consulta móvel', () => {
  it('uses legible ERP references and noisy printed headers without changing the identifier', () => {
    const label = parsePieceLabelText('Oliante: CLIENTE SINTETICO\náâmbiente: CLIENTE - SALATV\n2eça: PAINEL 338X175X15X175MM NOGUEIRA ASTI\nVMet.: MDF NOG ASTI EW 2F 2750X1850X15MM\nVMedidas:338.00X175.00X15.00 e\nID.ERP: 00127422 "+');
    expect(label.query).toBe('00127422');
    expect(label.fields).toMatchObject({ customer: 'CLIENTE SINTETICO', environment: 'CLIENTE - SALATV', name: 'PAINEL 338X175X15X175MM NOGUEIRA ASTI', material: 'MDF NOG ASTI EW 2F 2750X1850X15MM', length: '338.00', width: '175.00', thickness: '15.00' });
    expect(label.measureCandidates).not.toContain('2750x1850x15mm');
    const plan = mobilePhotoSearchPlan(label);
    expect(plan[0]).toEqual({ query: '00127422', filters: {} });
    expect(plan[1]).toEqual({ query: '', filters: { customer: 'CLIENTE SINTETICO', measure_search: '338.00x175.00x15.00mm' } });
    expect(plan.length).toBeLessThanOrEqual(4);
  });
  it.each(['Cliente: CLIENTE SINTETICO','Ambiente: SALA SINTETICA','Peça: PAINEL','Met.: MDF NOG ASTI','Medidas: 338x175x15'])('can start a bounded lookup from only %s', text => {
    const plan = mobilePhotoSearchPlan(parsePieceLabelText(text));
    expect(plan.length).toBeGreaterThan(0);
    expect(Object.keys(plan[0].filters).length).toBeGreaterThan(0);
    expect(plan[0].query).toBe('');
  });
  it('offers a legible piece description as a text cue even when its printed header is missing', () => {
    const reference = parsePieceLabelText('PAINEL NOGUEIRA ASTI');
    expect(reference.fields.name).toBeUndefined();
    expect(reference.hasReferences).toBe(true);
    expect(mobilePhotoSearchPlan(reference)).toEqual([{ query: 'PAINEL NOGUEIRA ASTI', filters: {} }]);
  });
  it('preserves the complete text identifiers and extracts only explicitly labeled data', () => {
    const value = parsePieceLabelText('Pedido: 00143364\nLote: 015783\nCliente: CLIENTE DE TESTE\nPeça: LATERAL ESQUERDA\nMaterial: MDF | Cor: CINZA FÓSSIL\nCor: CINZA FÓSSIL\nMedidas: 700 × 590,5 × 15 mm\nCódigo de Usinagem\nLAT00360661A\nCódigo de Rastreabilidade\n0010012989');
    expect(value.query).toBe('0010012989');
    expect(value.filters).toEqual({});
    expect(value.suggestedFilters).toMatchObject({ lot: '015783', order: '00143364', customer: 'CLIENTE DE TESTE', name: 'LATERAL ESQUERDA', material: 'MDF', color: 'CINZA FÓSSIL', length: '700', width: '590.5', thickness: '15', machining: 'LAT00360661A' });
  });
  it('treats unlabelled numeric or machining fragments as reviewable references, not physical identity', () => {
    const result = parsePieceLabelText('143364\nLAT00360661A\n10012989');
    expect(result.query).toBe(''); expect(result.filters).toEqual({});
    expect(result.unassignedCodes).toEqual(['143364', 'LAT00360661A', '10012989']);
  });
  it('does not manufacture dimensions, color or customer from a photo description or partial label', () => {
    const result = parsePieceLabelText('PAINEL BRANCO\n700 x 590 x 15\n01/01');
    expect(result.filters).toEqual({}); expect(result.hasReferences).toBe(true); expect(result.measureCandidates).toEqual(['700x590x15mm']);
    expect(result.fields.customer).toBeUndefined();
  });
  it('retains a partial labeled description without inventing missing fields or repairing OCR zero/O', () => {
    const result = parsePieceLabelText('Cliente: SILVA\nPeça: LATERAL\nRastreabilidade: 1OO12989');
    expect(result.query).toBe('1OO12989'); expect(result.filters).toEqual({}); expect(result.suggestedFilters).toEqual({ customer: 'SILVA', name: 'LATERAL' });
    expect(result.fields.lot).toBeUndefined();
  });
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/bmp'])('allows %s photos while enforcing size', type => {
    expect(() => assertPiecePhoto({ type, size: 100 })).not.toThrow();
  });
  it.each([{ type: 'image/svg+xml', size: 10 }, { type: 'image/jpeg', size: 0 }, { type: 'image/jpeg', size: 13 * 1024 * 1024 }])('rejects unsupported or oversized photos', file => {
    expect(() => assertPiecePhoto(file)).toThrow('12 MB');
  });
  it('combines exact typed dimensions and textual codes without removing leading zeros', () => {
    expect(buildMobilePieceFilters({ traceability: ' 00001234 ', width: '590,5', length: '700', thickness: '15', customer: 'CLIENTE' })).toEqual({ traceability: '00001234', width: 590.5, length: 700, thickness: 15, customer: 'CLIENTE' });
    expect(mobilePieceMeasures({ length: 700, width: 590.5, thickness: 15 })).toBe('700 × 590,5 × 15 mm');
  });
  it.each(['0', '-1', '1e3', '15mm', '1.200,5'])('rejects invalid manually entered measures %s', length => {
    expect(() => buildMobilePieceFilters({ length })).toThrow('medidas positivas');
  });
  it('refuses to silently truncate an extracted identity', () => {
    expect(() => buildMobilePieceFilters({ traceability: '0'.repeat(81) })).toThrow('sem cortar um identificador');
  });
  it('keeps OCR errors as optional suggestions instead of AND-filtering a complete barcode out of the result', () => {
    const parsed = parsePieceLabelText('Pedido: 143364\nLote: 15783\nCliente: NILT0N CAMP0S\nPeça: LATFRAL ESQUFRDA\nMaterial: MDF | Cor / cava: CINZA F0SSIL\nMedidas: 700 × 590 × 15 mm | Qtd: 1\nRastreabilidade: 0010012989');
    expect(parsed.query).toBe('0010012989'); expect(parsed.filters).toEqual({});
    expect(parsed.fields).toMatchObject({ material: 'MDF', color: 'CINZA F0SSIL', length: '700', width: '590', thickness: '15' });
    expect(parsed.suggestedFilters.customer).toBe('NILT0N CAMP0S'); expect(parsed.suggestedFilters.name).toBe('LATFRAL ESQUFRDA');
  });
  it('does not attribute two values below adjacent barcode headings to the wrong physical/code type', () => {
    const parsed = parsePieceLabelText('Código de Usinagem Código de Rastreabilidade\nLAT00360661A 0010012989\nPedido: 143364 Lote: 15783');
    expect(parsed.query).toBe(''); expect(parsed.fields.traceability).toBeUndefined(); expect(parsed.fields.machining).toBeUndefined();
    expect(parsed.unassignedCodes).toContain('LAT00360661A'); expect(parsed.unassignedCodes).toContain('0010012989'); expect(parsed.filters).toEqual({ order: '143364', lot: '15783' });
  });
  it('uses an individually labelled machining code as a candidate reference, preserving every character', () => {
    const parsed = parsePieceLabelText('Usinagem: LAT01.000728481\nCliente: CLIENTE MAL LIDO\nMedidas: 380 x 1030 x 15 mm | Qtd: 1');
    expect(parsed.query).toBe('LAT01.000728481'); expect(parsed.filters).toEqual({}); expect(parsed.suggestedFilters).toMatchObject({ customer: 'CLIENTE MAL LIDO', length: '380', width: '1030', thickness: '15' });
  });
  it('uses only the strongest available text reference when no complete code was read', () => {
    expect(parsePieceLabelText('Pedido: 143364\nLote: 15783\nCliente: CLIENTE TESTE\nPeça: LATERAL').filters).toEqual({ order: '143364', lot: '15783' });
    expect(parsePieceLabelText('Cliente: CLIENTE TESTE\nPeça: LATERAL\nMaterial: MDF').filters).toEqual({ customer: 'CLIENTE TESTE' });
  });
});

