import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { mergeDashboardLayout, useDashboardLayout } from './useDashboardLayout';
import { base44 } from '@/lib/localDb';
import { buildPanelGrid, gridById } from '@/lib/dashboardPanelLayout';
vi.mock('@/lib/localDb', () => ({ base44: { auth: { me: vi.fn().mockResolvedValue({}), updateMe: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
beforeEach(() => { base44.auth.me.mockResolvedValue({}); });
const ids=['insights','hourly','cellChart','shiftChart'];
const threeColumns = { normalWidth: 4, defaultHeight: 8, defaultHalfPanels: ids, defaultHidden: ['insights'] };
describe('organização persistida dos gráficos', () => {
  it('coloca um painel novo no topo de layouts salvos, uma única vez, sem mudar o resto', () => {
    const panelIds = ['trend', 'hourly', 'cellChart'];
    const options = { normalWidth: 3, defaultHalfPanels: ['hourly', 'cellChart'], presetVersion: 4, insertedPanels: [{ id: 'trend', version: 4, h: 8 }] };
    const saved = { order: ['cellChart', 'hourly'], hidden: ['trend'], sizes: { hourly: 'half', cellChart: 'full' }, gridPresetVersion: 3,
      grid: { cellChart: { x: 0, y: 0, w: 12, h: 10 }, hourly: { x: 0, y: 10, w: 3, h: 8 } } };
    const merged = mergeDashboardLayout(saved, panelIds, options);
    expect(merged.order).toEqual(['trend', 'cellChart', 'hourly']);
    expect(merged.hidden).toEqual([]);
    expect(merged.grid).toEqual({ trend: { x: 0, y: 0, w: 12, h: 8 }, cellChart: { x: 0, y: 8, w: 12, h: 10 }, hourly: { x: 0, y: 18, w: 3, h: 8 } });
    expect(merged.gridPresetVersion).toBe(4);
    // Depois de salvo, a escolha da pessoa vale: mover para baixo ou ocultar não volta atrás.
    const moved = { ...merged, hidden: ['trend'], grid: { ...merged.grid, trend: { x: 0, y: 30, w: 6, h: 8 } } };
    expect(mergeDashboardLayout(moved, panelIds, options)).toMatchObject({ hidden: ['trend'], grid: { trend: { x: 0, y: 30, w: 6, h: 8 } } });
    // Um layout legado inteiro no padrão continua adotando o preset (inclusive os ocultos padrão).
    const legacy = { ...options, legacyOrder: ['hourly', 'cellChart'], defaultHidden: ['cellChart'], defaultGrid: { trend: { x: 0, y: 0, w: 12, h: 8 } } };
    const legacySizes = { hourly: 'half', cellChart: 'half' };
    const adopted = mergeDashboardLayout({ order: ['hourly', 'cellChart'], hidden: [], sizes: legacySizes, grid: gridById(buildPanelGrid(['hourly', 'cellChart'], legacySizes)) },
      ['trend', 'hourly', 'cellChart'], { ...legacy, defaultHalfPanels: ['hourly', 'cellChart'] });
    expect(adopted.hidden).toEqual(['cellChart']);
    // Sem layout salvo, vale o padrão de quem chega.
    expect(mergeDashboardLayout(null, panelIds, options).order).toEqual(panelIds);
  });
  it('salva a Central em um campo independente, sem substituir o layout do Painel', async () => {
    const central = { profileField: 'shift_center_layout', initialGrid: { hourly: { x: 0, y: 0, w: 6, h: 8 } } };
    base44.auth.me.mockResolvedValue({ dashboard_layout: { order: [...ids].reverse(), hidden: ['hourly'] }, shift_center_layout: null });
    base44.auth.updateMe.mockResolvedValue({});
    const { result } = renderHook(() => useDashboardLayout(ids, central));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.configuration.order).toEqual(ids);
    expect(result.current.grid.hourly).toEqual({ x: 0, y: 0, w: 6, h: 8 });
    act(() => result.current.toggleHidden('hourly'));
    await waitFor(() => expect(result.current.saving).toBe(false));
    expect(Object.keys(base44.auth.updateMe.mock.lastCall[0])).toEqual(['shift_center_layout']);
    expect(base44.auth.updateMe.mock.lastCall[0].shift_center_layout.hidden).toEqual(['hourly']);
  });
  it('adota o novo preset inteiro somente quando todas as preferências eram o padrão legado', () => {
    const legacyOrder = ['hourly', 'cellChart', 'shiftChart', 'insights'];
    const sizes = { insights: 'full', hourly: 'half', cellChart: 'half', shiftChart: 'half' };
    const options = { ...threeColumns, presetVersion: 2, legacyOrder };
    const grid = gridById(buildPanelGrid(legacyOrder, sizes));
    const migrated = mergeDashboardLayout({ order: legacyOrder, hidden: [], sizes, grid }, ids, options);
    expect(migrated.order).toEqual(ids);
    expect(migrated.hidden).toEqual(['insights']);
    expect(migrated.grid.cellChart.w).toBe(4);
    const customOrder = [...legacyOrder].reverse();
    const customGrid = gridById(buildPanelGrid(customOrder, sizes));
    const customized = mergeDashboardLayout({ order: customOrder, hidden: [], sizes, grid: customGrid }, ids, options);
    expect(customized).toMatchObject({ order: customOrder, hidden: [], sizes });
  });
  it('migra apenas a grade exatamente gerada pelo padrão legado, mantendo ordem e escolhas explícitas', () => {
    const options = { ...threeColumns, presetVersion: 2 };
    const order = ['cellChart', 'hourly', 'insights', 'shiftChart'];
    const hidden = ['shiftChart'];
    const sizes = { insights: 'full', hourly: 'full', cellChart: 'half', shiftChart: 'half' };
    const grid = gridById(buildPanelGrid(order.filter(id => !hidden.includes(id)), sizes));
    const migrated = mergeDashboardLayout({ order, hidden, sizes, grid }, ids, options);
    expect(migrated).toMatchObject({ order, hidden, gridPresetVersion: 2 });
    expect(migrated.grid.cellChart.w).toBe(4);
    expect(migrated.sizes.hourly).toBe('full');
    expect(migrated.grid.hourly.w).toBe(12);
    const custom = { ...grid, hourly: { ...grid.hourly, w: 7, h: 15 } };
    expect(mergeDashboardLayout({ order, hidden, sizes, grid: custom }, ids, options).grid).toEqual(custom);
    expect(mergeDashboardLayout({ order, hidden, sizes, grid: custom }, ids, options).sizes).toEqual(sizes);
  });
  it('aplica defaults novos sem esconder painéis de um perfil legado e grava a largura normal correta', async () => {
    expect(mergeDashboardLayout(null, ids, threeColumns).hidden).toEqual(['insights']);
    expect(mergeDashboardLayout({ order: ids, hidden: [] }, ids, threeColumns).hidden).toEqual([]);
    base44.auth.updateMe.mockResolvedValue({});
    const { result } = renderHook(() => useDashboardLayout(ids, threeColumns));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(base44.auth.updateMe).not.toHaveBeenCalled();
    act(() => result.current.toggleSize('hourly'));
    await waitFor(() => expect(result.current.saving).toBe(false));
    expect(result.current.grid.hourly.w).toBe(12);
    act(() => result.current.toggleSize('hourly'));
    await waitFor(() => expect(result.current.saving).toBe(false));
    expect(base44.auth.updateMe.mock.lastCall[0].dashboard_layout.grid.hourly).toMatchObject({ w: 4, h: 8 });
  });
  it('migra o bloco antigo sem perder ordem, tamanho ou gráficos ocultos', () => {
    const layout=mergeDashboardLayout({order:['charts','dailyProduction'], hidden:['charts'],sizes:{charts:'full'}},ids);
    expect(layout.order).toEqual(['hourly','cellChart','shiftChart','insights']);
    expect(layout.hidden).toEqual(['hourly','cellChart','shiftChart']);
    expect(layout.sizes.hourly).toBe('full');
  });
  it('serializa edições rápidas para a última organização prevalecer', async () => {
    let resolve;
    base44.auth.updateMe.mockImplementationOnce(() => new Promise(r=>{resolve=r;})).mockResolvedValue({});
    const {result}=renderHook(()=>useDashboardLayout(ids));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    act(()=>result.current.toggleSize('hourly'));
    act(()=>result.current.toggleHidden('cellChart'));
    expect(base44.auth.updateMe).toHaveBeenCalledTimes(1);
    await act(async()=>resolve({}));
    await waitFor(()=>expect(result.current.saving).toBe(false));
    const last=base44.auth.updateMe.mock.lastCall[0].dashboard_layout;
    expect(last.sizes.hourly).toBe('full');
    expect(last.hidden).toContain('cellChart');
  });
  it('restaura o estado salvo quando a persistência falha', async () => {
    base44.auth.updateMe.mockRejectedValueOnce(new Error('offline'));
    const {result}=renderHook(()=>useDashboardLayout(ids));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    act(()=>result.current.toggleHidden('hourly'));
    await waitFor(()=>expect(result.current.hidden).toEqual([]));
  });
  it('não sobrescreve um layout que não pôde ser carregado', async () => {
    base44.auth.me.mockRejectedValueOnce(new Error('offline'));
    const {result}=renderHook(()=>useDashboardLayout(ids));
    await act(async()=>{});
    act(()=>result.current.toggleHidden('hourly'));
    expect(result.current.ready).toBe(false);
    expect(base44.auth.updateMe).not.toHaveBeenCalled();
  });
  it('mantém painéis ocultos na organização ao reordenar somente os visíveis', async () => {
    base44.auth.me.mockResolvedValue({ dashboard_layout: { order: ids, hidden: ['hourly'] } });
    base44.auth.updateMe.mockResolvedValue({});
    const {result}=renderHook(()=>useDashboardLayout(ids));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    expect(result.current.order).toEqual(['insights','cellChart','shiftChart']);
    act(()=>result.current.reorder(['shiftChart','insights','cellChart']));
    await waitFor(()=>expect(result.current.saving).toBe(false));
    const layout=base44.auth.updateMe.mock.lastCall[0].dashboard_layout;
    expect(layout.order).toEqual(['shiftChart','hourly','insights','cellChart']);
    expect(layout.hidden).toEqual(['hourly']);
  });
  it('persiste largura, altura e posição e recupera os mesmos valores após reabrir', async () => {
    base44.auth.me.mockResolvedValue({ dashboard_layout: { order: ids, hidden: ['shiftChart'], grid: { shiftChart: { x: 0, y: 20, w: 12, h: 10 } } } });
    base44.auth.updateMe.mockResolvedValue({});
    const { result, unmount } = renderHook(() => useDashboardLayout(ids));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.commitGrid([{ i: 'insights', x: 0, y: 0, w: 7, h: 14 }, { i: 'hourly', x: 7, y: 0, w: 5, h: 9 }, { i: 'cellChart', x: 0, y: 14, w: 12, h: 8 }]));
    await waitFor(() => expect(result.current.saving).toBe(false));
    const saved = base44.auth.updateMe.mock.lastCall[0].dashboard_layout;
    expect(saved.grid.hourly).toEqual({ x: 7, y: 0, w: 5, h: 9 });
    expect(saved.grid.shiftChart).toEqual({ x: 0, y: 20, w: 12, h: 10 });
    expect(saved.hidden).toEqual(['shiftChart']);
    unmount();
    base44.auth.me.mockResolvedValue({ dashboard_layout: saved });
    const reopened = renderHook(() => useDashboardLayout(ids));
    await waitFor(() => expect(reopened.result.current.ready).toBe(true));
    expect(reopened.result.current.grid).toEqual(saved.grid);
  });
  it('aplica uma configuração sem alterar posições ou alturas quando só muda a visibilidade', async () => {
    const original = { order: ids, hidden: [], sizes: { insights: 'full', hourly: 'half', cellChart: 'half', shiftChart: 'half' },
      grid: { insights: { x: 0, y: 0, w: 12, h: 14 }, hourly: { x: 2, y: 14, w: 5, h: 9 }, cellChart: { x: 7, y: 14, w: 5, h: 10 }, shiftChart: { x: 0, y: 24, w: 6, h: 11 } } };
    base44.auth.me.mockResolvedValue({ dashboard_layout: original });
    base44.auth.updateMe.mockResolvedValue({});
    const {result}=renderHook(()=>useDashboardLayout(ids));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    act(()=>result.current.configure({ ...result.current.configuration, hidden: ['shiftChart'] }));
    await waitFor(()=>expect(result.current.saving).toBe(false));
    expect(base44.auth.updateMe).toHaveBeenCalledTimes(1);
    expect(base44.auth.updateMe.mock.lastCall[0].dashboard_layout.grid).toEqual(original.grid);
    expect(result.current.configuration.order).toEqual(ids);
  });
  it('serializa salvar configuração com uma edição posterior do grid sem perder o rascunho salvo', async () => {
    let finish;
    base44.auth.updateMe.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue({});
    const {result}=renderHook(()=>useDashboardLayout(ids));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    act(()=>result.current.configure({ order: [...ids].reverse(), hidden: ['hourly'], sizes: { ...result.current.sizes, cellChart: 'full' } }));
    act(()=>result.current.toggleHidden('shiftChart'));
    expect(base44.auth.updateMe).toHaveBeenCalledTimes(1);
    await act(async()=>finish({}));
    await waitFor(()=>expect(result.current.saving).toBe(false));
    expect(base44.auth.updateMe).toHaveBeenCalledTimes(2);
    expect(base44.auth.updateMe.mock.lastCall[0].dashboard_layout).toMatchObject({order:[...ids].reverse(),hidden:['hourly','shiftChart'],sizes:{cellChart:'full'}});
  });
});

describe('trava opcional e layout padrão', () => {
  const saved = { order: ids, hidden: ['insights'], sizes: { hourly: 'full' }, grid: { hourly: { x: 0, y: 0, w: 12, h: 10 } } };
  it('travar salva o layout atual como padrão e bloqueia qualquer outra mudança até destravar', async () => {
    base44.auth.me.mockResolvedValue({ dashboard_layout: saved });
    base44.auth.updateMe.mockReset().mockResolvedValue({});
    const { result } = renderHook(() => useDashboardLayout(ids));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current).toMatchObject({ locked: false, standard: null });
    act(() => result.current.setLocked(true));
    await waitFor(() => expect(result.current.saving).toBe(false));
    const locked = base44.auth.updateMe.mock.lastCall[0].dashboard_layout;
    expect(locked.locked).toBe(true);
    expect(locked.standard).toMatchObject({ order: ids, hidden: ['insights'], grid: { hourly: { x: 0, y: 0, w: 12, h: 10 } } });
    expect(Number.isFinite(Date.parse(locked.standard.savedAt))).toBe(true);
    expect(locked.standard).not.toHaveProperty('locked');
    expect(locked.standard).not.toHaveProperty('standard');
    expect(result.current).toMatchObject({ locked: true, modified: false });
    // Arrastar, redimensionar, ocultar, reordenar, configurar e salvar/restaurar padrão ficam bloqueados.
    const writes = base44.auth.updateMe.mock.calls.length;
    act(() => {
      result.current.toggleHidden('hourly');
      result.current.toggleSize('cellChart');
      result.current.reorder(['shiftChart', 'cellChart', 'hourly']);
      result.current.commitGrid([{ i: 'hourly', x: 0, y: 0, w: 3, h: 6 }]);
      result.current.resetSize('hourly');
      result.current.configure({ order: ids, hidden: [], sizes: {} });
      result.current.saveStandard();
      result.current.restoreStandard();
    });
    expect(base44.auth.updateMe).toHaveBeenCalledTimes(writes);
    expect(result.current.hidden).toEqual(['insights']);
    act(() => result.current.setLocked(false));
    await waitFor(() => expect(result.current.saving).toBe(false));
    const unlocked = base44.auth.updateMe.mock.lastCall[0].dashboard_layout;
    expect(unlocked).not.toHaveProperty('locked');
    expect(unlocked.standard).toEqual(locked.standard);
    act(() => result.current.toggleHidden('hourly'));
    await waitFor(() => expect(result.current.saving).toBe(false));
    expect(base44.auth.updateMe.mock.lastCall[0].dashboard_layout.hidden).toEqual(['insights', 'hourly']);
  });
  it('continua travado ao reabrir e restaura o padrão depois de destravar', async () => {
    const standard = { ...saved, savedAt: '2026-12-14T13:32:00.000Z' };
    base44.auth.me.mockResolvedValue({ shift_center_layout: { ...saved, hidden: [], locked: true, standard } });
    base44.auth.updateMe.mockReset().mockResolvedValue({});
    const central = { profileField: 'shift_center_layout' };
    const { result } = renderHook(() => useDashboardLayout(ids, central));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current).toMatchObject({ locked: true, modified: true, standard: { savedAt: standard.savedAt } });
    act(() => result.current.toggleHidden('cellChart'));
    expect(base44.auth.updateMe).not.toHaveBeenCalled();
    act(() => result.current.setLocked(false));
    await waitFor(() => expect(result.current.saving).toBe(false));
    // Destravar não troca o padrão salvo anteriormente.
    expect(base44.auth.updateMe.mock.lastCall[0].shift_center_layout.standard.savedAt).toBe(standard.savedAt);
    act(() => result.current.restoreStandard());
    await waitFor(() => expect(result.current.saving).toBe(false));
    const restored = base44.auth.updateMe.mock.lastCall[0].shift_center_layout;
    expect(restored).toMatchObject({ order: ids, hidden: ['insights'], grid: { hourly: { x: 0, y: 0, w: 12, h: 10 } } });
    expect(restored).not.toHaveProperty('savedAt');
    expect(restored.standard.savedAt).toBe(standard.savedAt);
    expect(result.current.modified).toBe(false);
    act(() => result.current.toggleHidden('cellChart'));
    await waitFor(() => expect(result.current.modified).toBe(true));
  });
  it('ignora trava e padrão inválidos e mantém layouts antigos sem campos novos', () => {
    expect(mergeDashboardLayout(saved, ids)).not.toHaveProperty('locked');
    expect(mergeDashboardLayout(saved, ids)).not.toHaveProperty('standard');
    expect(mergeDashboardLayout({ ...saved, locked: 'sim', standard: 'padrão' }, ids)).not.toHaveProperty('locked');
    expect(mergeDashboardLayout({ ...saved, standard: ['x'] }, ids)).not.toHaveProperty('standard');
    const merged = mergeDashboardLayout({ ...saved, standard: { order: ['cellChart', 'desconhecido'], savedAt: 'ontem' } }, ids);
    expect(merged.standard.order).toEqual(['cellChart', 'insights', 'hourly', 'shiftChart']);
    expect(merged.standard.savedAt).toBeNull();
  });
});
