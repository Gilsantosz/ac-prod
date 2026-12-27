import { describe, expect, it } from 'vitest';
import { withPieceSpecs } from './collectionPieceSpecs';

describe('withPieceSpecs', () => {
  const canonical = { id: 'p1', width: 720, height: 550, thickness: 18, material: 'MDF BRANCO TX 18MM', status: 'active', piece_name: 'Lateral' };

  it('preenche medidas e material que a leitura não traz', () => {
    const read = { id: 'p1', piece_uid: '97720001', status: 'approved', piece_name: '' };
    expect(withPieceSpecs(read, canonical)).toEqual({
      id: 'p1', piece_uid: '97720001', status: 'approved', piece_name: 'Lateral',
      width: 720, height: 550, thickness: 18, material: 'MDF BRANCO TX 18MM',
    });
  });

  it('não troca o que a leitura já tem nem a situação da peça', () => {
    const read = { id: 'p1', status: 'rejected', width: 700 };
    const filled = withPieceSpecs(read, canonical);
    expect(filled.width).toBe(700);
    expect(filled.status).toBe('rejected');
  });

  it('devolve a própria peça quando não há cadastro carregado', () => {
    const read = { id: 'p1' };
    expect(withPieceSpecs(read, null)).toBe(read);
    expect(withPieceSpecs(null, canonical)).toBeNull();
  });
});
