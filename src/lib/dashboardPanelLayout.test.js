import { describe, expect, it } from 'vitest';
import { buildPanelGrid, normalizePanelGrid, resizePanelWithKey } from './dashboardPanelLayout';

describe('limites e compatibilidade do layout do Painel', () => {
  it('migra as larguras antigas sem sobrepor os blocos', () => {
    expect(buildPanelGrid(['a', 'b', 'c'], { a: 'half', b: 'half' }).map(({ i, x, y, w }) => ({ i, x, y, w }))).toEqual([
      { i: 'a', x: 0, y: 0, w: 6 }, { i: 'b', x: 6, y: 0, w: 6 }, { i: 'c', x: 0, y: 11, w: 12 },
    ]);
  });
  it('ignora dados inválidos e limita tamanhos e posições ao espaço permitido', () => {
    expect(normalizePanelGrid({ a: { x: -2, y: -1, w: 50, h: 0 }, b: { x: 0, y: 0, w: NaN, h: 10 }, unknown: { x: 0, y: 0, w: 3, h: 8 } }, ['a', 'b'])).toEqual({ a: { x: 0, y: 0, w: 12, h: 5 } });
  });
  it('mantém a borda oposta fixa ao ajustar o canto superior esquerdo', () => {
    const layout = [{ i: 'a', x: 4, y: 10, w: 6, h: 10 }];
    const horizontal = resizePanelWithKey(layout, 'a', 'nw', 'ArrowLeft');
    expect(horizontal[0]).toMatchObject({ x: 3, w: 7, y: 10, h: 10 });
    expect(resizePanelWithKey(horizontal, 'a', 'nw', 'ArrowUp')[0]).toMatchObject({ x: 3, w: 7, y: 9, h: 11 });
    expect(layout[0]).toEqual({ i: 'a', x: 4, y: 10, w: 6, h: 10 });
  });
  it('preserva o tamanho ao reordenar e resolve colisões de posições salvas', () => {
    const saved = { a: { x: 0, y: 0, w: 8, h: 15 }, b: { x: 0, y: 0, w: 4, h: 8 } };
    expect(buildPanelGrid(['a', 'b'], {}, saved)[1]).toMatchObject({ x: 8, y: 0, w: 4, h: 8 });
    expect(buildPanelGrid(['b', 'a'], {}, saved, true)[0]).toMatchObject({ i: 'b', x: 0, y: 0, w: 4, h: 8 });
  });
  it('oferece três colunas somente quando solicitado e conserva geometrias salvas', () => {
    const ids = ['a', 'b', 'c'];
    const sizes = { a: 'half', b: 'half', c: 'half' };
    const options = { normalWidth: 4, defaultHeight: 8 };
    expect(buildPanelGrid(ids, sizes, {}, false, options).map(({ x, y, w, h }) => ({ x, y, w, h }))).toEqual([
      { x: 0, y: 0, w: 4, h: 8 }, { x: 4, y: 0, w: 4, h: 8 }, { x: 8, y: 0, w: 4, h: 8 },
    ]);
    const saved = { a: { x: 0, y: 0, w: 6, h: 13 }, b: { x: 6, y: 0, w: 6, h: 9 } };
    expect(buildPanelGrid(ids, sizes, saved, false, options).slice(0, 2)).toMatchObject([{ w: 6, h: 13 }, { w: 6, h: 9 }]);
    expect(buildPanelGrid(ids, sizes)[0].w).toBe(6);
  });
});
