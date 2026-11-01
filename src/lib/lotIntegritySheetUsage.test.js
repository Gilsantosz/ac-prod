import { describe, expect, it } from 'vitest';
import { measureLotIntegritySheetUsage, mergeLotIntegritySheetUsage } from './lotIntegritySheetUsage.mjs';

const board = (patch = {}) => ({
  material: 'MDF Branco 2750x1850x18 MM', width: 2750, height: 925, thickness: 18, ...patch,
});

describe('chapas equivalentes das raízes do relatório de integridade', () => {
  it('mede área em mm² e equivalente fracionário sem arredondar para uma chapa física', () => {
    const usage = measureLotIntegritySheetUsage(board({ quantity: 99, length: 99_999 }));
    expect(usage).toEqual({
      material: 'MDF Branco 2750x1850x18 MM', materialType: 'MDF',
      sheetLengthMm: 2750, sheetWidthMm: 1850, sheetThicknessMm: 18,
      pieces: 1, areaKnownPieces: 1, areaM2: 2.54375,
      sheetKnownPieces: 1, sheetEquivalents: 0.5,
    });
  });

  it('aceita vírgulas decimais, multiplicação tipográfica, espaços e unidade sem diferenciar maiúsculas', () => {
    const usage = measureLotIntegritySheetUsage(board({
      material: '  M.D.F. Branco 2750,5 × 1850,25 × 18,5 mm  ',
      width: '925,125', height: '2750,5', thickness: '18,5',
    }));
    expect(usage).toMatchObject({ materialType: 'MDF', sheetLengthMm: 2750.5,
      sheetWidthMm: 1850.25, sheetThicknessMm: 18.5, pieces: 1, sheetKnownPieces: 1 });
    expect(usage.areaM2).toBeCloseTo(925.125 * 2750.5 / 1_000_000, 10);
    expect(usage.sheetEquivalents).toBeCloseTo(0.5, 10);
  });

  it('aceita cabimento com rotação e normaliza o formato da chapa', () => {
    const usage = measureLotIntegritySheetUsage(board({
      material: 'MDP Branco 1850 x 2750 x 18 Mm', width: 1850, height: 2750,
    }));
    expect(usage).toMatchObject({ materialType: 'MDP', sheetLengthMm: 2750,
      sheetWidthMm: 1850, sheetKnownPieces: 1, sheetEquivalents: 1 });
  });

  it.each([
    ['sem unidade', 'MDF Branco 2750x1850x18'],
    ['unidade diferente', 'MDF Branco 275x185x1.8 cm'],
    ['dois formatos', 'MDF Branco 2750x1850x18 MM / 2750x1840x6 MM'],
    ['quatro dimensões', 'MDF Branco 2750x1850x18x2 MM'],
    ['dimensão zero', 'MDF Branco 2750x0x18 MM'],
    ['dimensão negativa', 'MDF Branco -2750x1850x18 MM'],
    ['espessura negativa', 'MDF Branco 2750x1850x-18 MM'],
    ['zero com sinal', 'MDF Branco -0x1850x18 MM'],
    ['dimensão acima do limite', 'MDF Branco 100001x1850x18 MM'],
    ['formato ausente', 'MDF Branco'],
  ])('preserva a área mas deixa a base de chapas desconhecida: %s', (_, material) => {
    const usage = measureLotIntegritySheetUsage(board({ material }));
    expect(usage).toMatchObject({ pieces: 1, areaKnownPieces: 1, areaM2: 2.54375,
      sheetLengthMm: null, sheetWidthMm: null, sheetThicknessMm: null,
      sheetKnownPieces: 0, sheetEquivalents: 0 });
  });

  it.each([18.02, 18.021, 6])('não calcula chapas quando a espessura %s diverge da base', thickness => {
    expect(measureLotIntegritySheetUsage(board({ thickness }))).toMatchObject({
      pieces: 1, areaKnownPieces: 1, areaM2: 2.54375, sheetKnownPieces: 0, sheetEquivalents: 0,
    });
  });

  it('aceita espessura dentro da tolerância e recusa peça que não cabe mesmo com área menor', () => {
    expect(measureLotIntegritySheetUsage(board({ thickness: 18.019 })).sheetKnownPieces).toBe(1);
    const oversize = measureLotIntegritySheetUsage(board({ width: 2800, height: 100 }));
    expect(oversize).toMatchObject({ areaKnownPieces: 1, areaM2: 0.28,
      sheetKnownPieces: 0, sheetEquivalents: 0 });
  });

  it.each([
    { width: undefined }, { height: null }, { thickness: '' }, { width: 0 },
    { height: -10 }, { width: Infinity }, { height: 100_001 }, { material: '' },
  ])('mantém cobertura desconhecida quando faltam dimensões válidas: %j', patch => {
    expect(measureLotIntegritySheetUsage(board({ length: 2750, ...patch }))).toMatchObject({
      pieces: 1, areaKnownPieces: 0, areaM2: 0, sheetKnownPieces: 0, sheetEquivalents: 0,
    });
  });

  it('nunca substitui width ausente por length nem multiplica a quantidade agregada', () => {
    const usage = measureLotIntegritySheetUsage(board({ width: undefined, length: 2750, quantity: 99 }));
    expect(usage).toMatchObject({ pieces: 1, areaKnownPieces: 0, sheetKnownPieces: 0 });
  });

  it('soma a cobertura conhecida e mantém formatos e espessuras com denominadores separados', () => {
    const eighteen = measureLotIntegritySheetUsage(board());
    const six = measureLotIntegritySheetUsage(board({
      material: 'MDF Branco 2750x1840x6 MM', width: 2750, height: 1840, thickness: 6,
    }));
    const unknown = measureLotIntegritySheetUsage(board({ height: null }));
    const merged = mergeLotIntegritySheetUsage([eighteen, six, eighteen, unknown]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ pieces: 3, areaKnownPieces: 2, areaM2: 5.0875,
      sheetKnownPieces: 2, sheetEquivalents: 1, sheetWidthMm: 1850, sheetThicknessMm: 18 });
    expect(merged[1]).toMatchObject({ pieces: 1, areaKnownPieces: 1, areaM2: 5.06,
      sheetKnownPieces: 1, sheetEquivalents: 1, sheetWidthMm: 1840, sheetThicknessMm: 6 });
    expect(merged[0].sheetKnownPieces).toBeLessThan(merged[0].pieces);
  });

  it('usa material, formato e espessura na chave mesmo que as descrições de material coincidam', () => {
    const usage = measureLotIntegritySheetUsage(board());
    const result = mergeLotIntegritySheetUsage([
      usage, { ...usage, sheetLengthMm: 1850, sheetWidthMm: 2750 },
      { ...usage, sheetWidthMm: 1840 }, { ...usage, sheetThicknessMm: 6 },
      { ...usage, material: 'MDP Branco 2750x1850x18 MM' },
    ]);
    expect(result).toHaveLength(4);
    expect(result[0]).toMatchObject({ pieces: 2, sheetEquivalents: 1 });
  });

  it('produz cópias sem alterar entradas e preserva contagem desconhecida na mescla', () => {
    const usage = Object.freeze(measureLotIntegritySheetUsage(board()));
    const unknownCount = Object.freeze({ ...usage, pieces: null });
    const source = Object.freeze([usage, unknownCount, null, undefined]);
    const merged = mergeLotIntegritySheetUsage(source);
    expect(merged).toHaveLength(1);
    expect(merged[0]).not.toBe(usage);
    expect(merged[0]).toMatchObject({ pieces: null, areaKnownPieces: 2,
      areaM2: 5.0875, sheetKnownPieces: 2, sheetEquivalents: 1 });
    merged[0].areaM2 = 99;
    expect(usage.areaM2).toBe(2.54375);
    expect(mergeLotIntegritySheetUsage()).toEqual([]);
  });
});
