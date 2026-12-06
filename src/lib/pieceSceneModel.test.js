import { describe, expect, it } from 'vitest';
import { clipPlanes, dimensionGeometry, fitDistance, interpretMachiningText, isFaceView, isFacing, layerPositions, layerSpread, operationKey, operationTone, sandwichLayers, SCENE_VIEWS, viewDirection } from './pieceSceneModel.mjs';

describe('camadas do tamburato', () => {
  it('divide o tamburato de 42 mm em chapa, miolo e chapa', () => {
    expect(sandwichLayers({ piece_name: 'TAMBURATO 1195X42X650' }, [1195, 650, 42])).toEqual({ skin: 6, core: 30, thickness: 42 });
  });
  it('não divide a chapa de 6 mm, a pivotante de 30 mm nem peças comuns', () => {
    expect(sandwichLayers({ piece_name: 'CHAPA TAMBURATO 6MM' }, [1215, 670, 6])).toBeNull();
    expect(sandwichLayers({ piece_name: 'PIVOTANTE 2077X30X874' }, [2077, 874, 30])).toBeNull();
    expect(sandwichLayers({ piece_name: 'LATERAL ESQ' }, [730, 460, 15])).toBeNull();
    expect(sandwichLayers({ piece_name: 'TAMBURATO' }, [1195, 650, 36])).toBeNull();
    expect(sandwichLayers({ piece_name: 'TAMBURATO' }, null)).toBeNull();
  });
});

describe('usinagens', () => {
  it('só afirma passante ou cego quando a operação foi conferida', () => {
    expect(operationTone({ through: true }, true)).toEqual({ tone: 'through', label: 'Passante' });
    expect(operationTone({ through: false }, true)).toEqual({ tone: 'blind', label: 'Cego' });
    expect(operationTone({ through: true }, false)).toEqual({ tone: 'pending', label: 'Pendente' });
    expect(operationTone({}, false).tone).toBe('pending');
  });
  it('mantém a mesma chave para a linha e a marca', () => {
    expect(operationKey({ id: 'F1' })).toBe('F1');
    expect(operationKey({ type: 'hole', face: 'A', x: 8, y: 20 })).toBe(operationKey({ type: 'hole', face: 'A', x: 8, y: 20 }));
    expect(operationKey({ type: 'hole', face: 'A', x: 8, y: 20 })).not.toBe(operationKey({ type: 'hole', face: 'B', x: 8, y: 20 }));
  });
});

describe('câmera', () => {
  it('lista as sete vistas e reconhece vistas de face', () => {
    expect(SCENE_VIEWS.map(([key]) => key)).toEqual(['perspective', 'A', 'B', 'Y+', 'Y-', 'X-', 'X+']);
    expect(isFaceView('perspective')).toBe(false);
    expect(isFaceView('B')).toBe(true);
    expect(isFaceView('dimensions')).toBe(false);
    expect(viewDirection('A')).toEqual([0, 0, 1]);
    expect(viewDirection('nada')).toEqual(viewDirection('perspective'));
  });
  it('esconde a marca da face oposta à câmera', () => {
    expect(isFacing([0, 0, 1], [0, 0, 9], [0, 0, 100])).toBe(true);
    expect(isFacing([0, 0, -1], [0, 0, -9], [0, 0, 100])).toBe(false);
  });
  it('escala os planos de corte com a distância', () => {
    expect(clipPlanes(4000).near).toBeGreaterThan(clipPlanes(100).near);
    expect(clipPlanes(100).near).toBeGreaterThanOrEqual(.4);
    expect(clipPlanes(NaN).far).toBeGreaterThanOrEqual(5000);
  });
  it('afasta a câmera conforme a peça cresce', () => {
    const small = fitDistance({ halfWidth: 100, halfHeight: 50, aspect: 1.5 });
    const large = fitDistance({ halfWidth: 1000, halfHeight: 500, aspect: 1.5 });
    expect(large).toBeGreaterThan(small * 9);
    expect(fitDistance({ halfWidth: 100, halfHeight: 50, halfDepth: 20, aspect: 1.5 })).toBeCloseTo(small + 20, 5);
  });
  it('afasta as camadas em proporção à peça', () => {
    expect(layerSpread([100, 80, 18])).toBe(40);
    expect(layerSpread([1195, 650, 42])).toBeCloseTo(95.6, 1);
  });
});

describe('cotas e camadas do visualizador', () => {
  it('posiciona verso, miolo e frente e afasta só quando explode', () => {
    expect(layerPositions([1195, 650, 42], 0)).toEqual([-18, 0, 18]);
    const [back, core, front] = layerPositions([1195, 650, 42], 1);
    expect(core).toBe(0);
    expect(front).toBeCloseTo(18 + layerSpread([1195, 650, 42]), 6);
    expect(back).toBeCloseTo(-front, 6);
    expect(layerPositions([1195, 650, 42], 5)[2]).toBe(front);
  });
  it('desenha as três cotas na face A, no referencial da peça', () => {
    const { segments, labels, offset } = dimensionGeometry([350, 152, 15]);
    expect(segments).toHaveLength(13);
    expect(labels).toHaveLength(3);
    expect(offset).toBeCloseTo(350 * .07, 6);
    expect(labels[0][0]).toBeCloseTo(0, 6);
    expect(labels[0][2]).toBe(7.5);
    expect(labels[2][2]).toBe(0);
    for (const point of segments.flat()) expect(point.every(Number.isFinite)).toBe(true);
  });
});

describe('texto de usinagem (simulação)', () => {
  const targets = [
    { key: 'a', op: { type: 'hole', x: 8, y: 20, diameter: 5 } }, { key: 'b', op: { type: 'hole', x: 8, y: 100, diameter: 8 } },
    { key: 'c', op: { type: 'hole', x: 338, y: 20, diameter: 5 } }, { key: 'd', op: { type: 'hole', x: 338, y: 100, diameter: 8 } },
    { key: 'e', op: { type: 'slot', x: 100, y: 50 } },
  ];
  it('entende grandes passantes e pequenos cegos com diâmetro e profundidade', () => {
    const result = interpretMachiningText('furos grandes passantes Ø8; furos pequenos cegos Ø5 prof 12', targets);
    expect(result.patches).toEqual({ b: { through: true, diameter: 8 }, d: { through: true, diameter: 8 }, a: { through: false, diameter: 5, depth: 12 }, c: { through: false, diameter: 5, depth: 12 } });
    expect(result.hit).toBe(4);
    expect(result.patches.e).toBeUndefined();
  });
  it('filtra por lado e aceita vírgula decimal e face B', () => {
    const result = interpretMachiningText('furos da esquerda cegos diâmetro 4,5 face b', targets);
    expect(Object.keys(result.patches).sort()).toEqual(['a', 'b']);
    expect(result.patches.a).toEqual({ through: false, diameter: 4.5, face: 'B' });
  });
  it('ignora tamanho quando ainda não há diâmetros para comparar e não inventa valores', () => {
    const marks = [{ key: 'm1', op: { type: 'hole', x: 8, y: 20 } }, { key: 'm2', op: { type: 'hole', x: 330, y: 20 } }];
    const result = interpretMachiningText('furos grandes passantes', marks);
    expect(result.hit).toBe(0);
    expect(result.ignored).toHaveLength(1);
    expect(interpretMachiningText('olá', marks).hit).toBe(0);
    expect(interpretMachiningText('todos cegos', marks).patches.m1).toEqual({ through: false });
  });
});
