import { describe, expect, it } from 'vitest';
import { replacementDisplayPiece, matchesReplacementSearch } from './replacementPieceModel';
const order = { general_lot_code: '15921', order_number: '146390', canonical_barcode: '10093116', original_piece: { traceability_code: '10093116', piece_code: 'ITEM-N', machining_code: 'FUN01023A', machining_side_a: 'FUN01023A', machining_side_b: 'FUN01023B', length: 2500, width: 986.5, thickness: 6, height: 986.5 }, replacement_piece: { id: 'new' } };
describe('dados reais e busca de reposição', () => {
  it('encontra nomes parciais sem acentos no posto e mantém o filtro só de nomes', () => {
    const named = { ...order, original_piece: { ...order.original_piece, piece_name: 'RÉGUA DE ACABAMENTO 500X80X18MM' } };
    expect(matchesReplacementSearch(named, 'name', 'regua')).toBe(true);
    expect(matchesReplacementSearch(named, 'name', ' régua de ')).toBe(true);
    expect(matchesReplacementSearch(named, 'all', 'regua')).toBe(true);
    expect(matchesReplacementSearch(named, 'name', '15921')).toBe(false);
    expect(matchesReplacementSearch(named, 'name', 'porta')).toBe(false);
  });
  it('separa usinagem e rastreabilidade e não confunde altura de chapa com espessura', () => {
    expect(replacementDisplayPiece(order)).toMatchObject({ traceability_code: '10093116', machining_code: 'FUN01023A', length: 2500, width: 986.5, thickness: 6 });
  });
  it('busca códigos completos e permite repetição de usinagem em peças diferentes', () => {
    expect(matchesReplacementSearch(order,'barcode','10093116')).toBe(true);
    expect(matchesReplacementSearch(order,'barcode','10093')).toBe(false);
    expect(matchesReplacementSearch(order,'machining','fun01023a')).toBe(true);
    expect(matchesReplacementSearch(order,'machining','FUN01023B')).toBe(true);
    expect(matchesReplacementSearch(order,'machining','ITEM-N')).toBe(false);
    expect(matchesReplacementSearch({ ...order, canonical_barcode: '10093117' },'machining','FUN01023A')).toBe(true);
    expect(matchesReplacementSearch(order,'lot','15921')).toBe(true);
    expect(matchesReplacementSearch(order,'order','146390')).toBe(true);
  });
  it('não apresenta o código de usinagem como rastreabilidade quando a peça não tem etiqueta', () => {
    expect(replacementDisplayPiece({ canonical_barcode: 'PAI01', original_piece: { piece_code: 'PAI01' } })).toMatchObject({ machining_code: '', traceability_code: '' });
  });
  it('usa a usinagem original mesmo quando piece_code da substituta contém sua etiqueta', () => {
    expect(replacementDisplayPiece({ ...order, replacement_piece: { piece_code: '10093116', traceability_code: '10093116.REP.172EF82A' } })).toMatchObject({ machining_code: 'FUN01023A', traceability_code: '10093116' });
  });
});
