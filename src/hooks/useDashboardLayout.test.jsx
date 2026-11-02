import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { mergeDashboardLayout, useDashboardLayout } from './useDashboardLayout';
import { base44 } from '@/lib/localDb';
vi.mock('@/lib/localDb', () => ({ base44: { auth: { me: vi.fn().mockResolvedValue({}), updateMe: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
beforeEach(() => { base44.auth.me.mockResolvedValue({}); });
const ids=['insights','hourly','cellChart','shiftChart'];
describe('organização persistida dos gráficos', () => {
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
