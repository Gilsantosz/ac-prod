import { describe, expect, it } from 'vitest';
import { descriptionDimensions, pieceProjectSpecification } from './pieceProjectSpecification.mjs';
describe('especificação da peça do PCP', () => {
  it('prioriza a coluna L e mantém decimais e a terceira medida como espessura', () => {
    const cells = Array(33).fill('');
    cells[10] = 'MDF OFF WHITE 2750X1850X6MM'; cells[11] = 'FUNDO 2500X986.5X6X986,5MM OFF WHITE';
    cells[15] = 'FUN01023A'; cells[16] = 'FUN01023B';
    expect(pieceProjectSpecification({ length: 986.5, width: 2500, thickness: 6 }, { raw_cells: cells })).toMatchObject({ length: 2500, width: 986.5, thickness: 6, dimensionSource: 'description', machiningSideA: 'FUN01023A', machiningSideB: 'FUN01023B' });
    expect(descriptionDimensions('TRAVESSA 47,5X1312X18X1312MM')).toEqual({ length: 47.5, width: 1312, thickness: 18 });
  });
  it('usa a descrição importada no cadastro e nunca a medida da chapa', () => {
    expect(pieceProjectSpecification({ piece_name: 'LATERAL 1030X380X15X380MM', material: 'MDF 2750X1850X6MM', length: 380, width: 1030, thickness: 6 })).toMatchObject({ length: 1030, width: 380, thickness: 15, dimensionSource: 'description' });
    expect(pieceProjectSpecification({ piece_name: 'FUNDO', material: 'MDF 2750X1850X6MM', length: 700, width: 500, thickness: 6 })).toMatchObject({ length: 700, width: 500, thickness: 6, dimensionSource: 'registered' });
  });
  it('não inventa dimensões para descrições ambíguas ou inválidas', () => {
    expect(descriptionDimensions('700X500X15 ou 800X500X15')).toBeNull();
    expect(descriptionDimensions('0X500X15')).toBeNull();
    expect(descriptionDimensions('MÓD. LAT01.000736792')).toBeNull();
  });
  it('não descarta uma quarta medida diferente nas descrições reais de fundo e base', () => {
    for (const [description, length, width, thickness] of [
      ['CN- FUNDO 381.5X6X6X692MM AMENDOLA RUSTICA', 692, 381.5, 6],
      ['CN- BASE 680X15X15X335MM AMENDOLA RUSTICA', 335, 680, 15],
    ]) {
      expect(descriptionDimensions(description)).toBeNull();
      expect(pieceProjectSpecification({ piece_name: description, length, width, thickness }))
        .toMatchObject({ length, width, thickness, dimensionSource: 'registered', ambiguousDescription: true });
    }
  });
  it('aceita somente repetições de eixos conhecidos após as três medidas da descrição', () => {
    expect(descriptionDimensions('PEÇA 700X500X15X500X700MM')).toEqual({ length: 700, width: 500, thickness: 15 });
    expect(descriptionDimensions('PEÇA 700X500X15X500X900MM')).toBeNull();
    expect(descriptionDimensions('PEÇA 700X500X15X0MM')).toBeNull();
  });
});
