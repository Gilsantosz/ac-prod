import { describe, expect, it } from 'vitest';
import { buildCollectionPieceSearch } from './collectionPieceSearch';

describe('consulta de peças da Coleta', () => {
  it.each([
    ['lot', '26072640', { lot: '26072640' }],
    ['order', '143352', { order: '143352' }],
    ['name', ' lateral   direita ', { name: 'lateral direita' }],
    ['machining', 'LD700A', { machining: 'LD700A' }],
    ['traceability', '58024176', { traceability: '58024176' }],
  ])('procura por %s', (scope, text, filters) => {
    expect(buildCollectionPieceSearch({ scope, text })).toEqual({ query: '', filters });
  });

  it('entende medidas no campo próprio e em Tudo, sem confundir com código', () => {
    const measures = buildCollectionPieceSearch({ scope: 'measure_search', text: '700 x 350 x 18' });
    expect(measures.query).toBe(''); expect(measures.filters.measure_search).toBeTruthy();
    expect(buildCollectionPieceSearch({ scope: 'all', text: '700x350x18' }).filters).toHaveProperty('measure_search');
    expect(buildCollectionPieceSearch({ scope: 'all', text: '58024176' })).toEqual({ query: '58024176', filters: {} });
  });

  it('restringe ao lote em coleta, menos quando a busca já é por lote', () => {
    expect(buildCollectionPieceSearch({ scope: 'name', text: 'lateral', lot: '26072640' }).filters).toEqual({ name: 'lateral', lot: '26072640' });
    expect(buildCollectionPieceSearch({ scope: 'lot', text: '15587', lot: '26072640' }).filters).toEqual({ lot: '15587' });
  });

  it('orienta quando falta informação', () => {
    expect(() => buildCollectionPieceSearch({ scope: 'all', text: 'ab' })).toThrow('pelo menos 3 caracteres');
    expect(() => buildCollectionPieceSearch({ scope: 'measure_search', text: ' ' })).toThrow('Informe as medidas');
  });
});
