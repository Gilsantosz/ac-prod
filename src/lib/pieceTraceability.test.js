import { describe, expect, it } from 'vitest';
import { physicalPieceCode, physicalTraceabilityCode, replacementRouteState, stripReplacementSuffix, withPhysicalIdentity } from './pieceTraceability.mjs';

describe('código físico da peça em reposição', () => {
  it('tira o sufixo interno da reposição', () => {
    expect(stripReplacementSuffix('10236772.REP.D50B17F3')).toBe('10236772');
    expect(stripReplacementSuffix('106-REP-R01')).toBe('106');
    expect(stripReplacementSuffix('10236772')).toBe('10236772');
    expect(stripReplacementSuffix('')).toBeNull();
  });

  it('a reposição mostra o código e o código interno da original', () => {
    const piece = { is_replacement: true, traceability_code: '10236772.REP.D50B17F3', piece_code: '10236772',
      original_piece: { traceability_code: '10236772', piece_code: 'FUN01.000239202' } };
    expect(physicalTraceabilityCode(piece)).toBe('10236772');
    expect(physicalPieceCode(piece)).toBe('FUN01.000239202');
    expect(withPhysicalIdentity(piece)).toMatchObject({ traceability_code: '10236772', piece_code: 'FUN01.000239202', internal_traceability_code: '10236772.REP.D50B17F3' });
  });

  it('sem a original carregada, ainda chega ao código físico', () => {
    expect(physicalTraceabilityCode({ is_replacement: true, traceability_code: '10236772.REP.D50B17F3' })).toBe('10236772');
  });

  it('peça original não muda', () => {
    const piece = { traceability_code: '10236772', piece_code: 'FUN01.000239202' };
    expect(withPhysicalIdentity(piece)).toBe(piece);
    expect(replacementRouteState(piece)).toBeNull();
  });

  it('situação da reposição para o roteiro', () => {
    expect(replacementRouteState({ is_replacement: true, status: 'in_progress', replacement_status: 'in_production' })).toMatchObject({ done: false, label: 'Em reposição' });
    expect(replacementRouteState({ is_replacement: true, status: 'completed', replacement_status: 'replaced' })).toMatchObject({ done: true, label: 'Reposição concluída' });
    expect(replacementRouteState({ status: 'replacement_requested', replacement_status: 'requested' })).toMatchObject({ label: 'Reposição solicitada' });
  });
});
