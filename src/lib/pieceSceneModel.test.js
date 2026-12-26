import { describe, expect, it } from 'vitest';
import { standsUp } from './pieceIdentity.mjs';
import { clipPlanes, dimensionGeometry, fitDistance, interpretMachiningText, isFaceView, isFacing, layerSpread, operationKey, operationTone, SCENE_VIEWS, edgeName, perspectiveDirection, sceneViews, clearArea, viewDirection } from './pieceSceneModel.mjs';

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

describe('cotas do visualizador', () => {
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

describe('porta e frente em pé', () => {
  it('o topo é a ponta do comprimento (F) e as vistas seguem o que se vê', () => {
    expect(sceneViews(false)).toBe(SCENE_VIEWS);
    expect(sceneViews(true).map(([key, label]) => `${label}=${key}`)).toEqual(['3D=perspective', 'Face A=A', 'Face B=B', 'Topo=X+', 'Base=X-', 'Esq.=Y+', 'Dir.=Y-']);
    expect([edgeName('X+', true), edgeName('X+', false), edgeName('X-', true), edgeName('Y+', true)]).toEqual(['topo superior', 'topo direito', 'topo inferior', 'topo esquerdo']);
  });
  it('só porta, frente e painel ripado ficam em pé; a câmera olha de cima, do lado do corte', () => {
    expect([{ front: true, product: 'porta-giro' }, { product: 'ripado' }, { product: 'paileo-edit' }, { front: false, product: 'lateral' }, null].map(standsUp)).toEqual([true, true, true, false, false]);
    for (const back of [true, false]) { const [x, , z] = perspectiveDirection(true, back); expect(x).toBeGreaterThan(0); expect(Math.sign(z)).toBe(back ? -1 : 1); }
  });
});

it('a peça cabe entre as barras e a legenda', () => {
  expect(clearArea(500)).toEqual({ scale: 1, shift: 0 });
  expect(clearArea(500, 110, 40)).toEqual({ scale: 500 / 350, shift: 35 });
  // Quadro baixo demais: não encolhe a peça até sumir.
  expect(clearArea(200, 110, 60)).toEqual({ scale: 200 / 90, shift: 0 });
  expect(clearArea(0, 10, 10)).toEqual({ scale: 1, shift: 0 });
});
