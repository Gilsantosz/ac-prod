import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanTvMode, { TV_LOTS_PER_PAGE, TV_PAGE_SECONDS } from '../KanbanTvMode';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-14T11:23:00')); });
afterEach(() => { vi.useRealTimers(); });

const lots = [
  ...Array.from({ length: 7 }, (_, i) => ({ id: `I${i}`, lot_code: `1484${i}`, current_stage: 'imported', status: 'in_progress', production_orders: { customer_name: `Cliente ${i}` }, created_at: '2026-12-14T10:00:00' })),
  { id: 'B1', lot_code: '148331', current_stage: 'cut', status: 'blocked', blocked_reason: 'Falta de chapa MDF', production_orders: { customer_name: 'Studio' }, created_at: '2026-12-14T10:00:00' },
  { id: 'F1', lot_code: '148300', current_stage: 'completed', status: 'completed', production_orders: { customer_name: 'Fim' }, created_at: '2026-12-14T10:00:00' },
];

describe('Modo TV do Kanban', () => {
  it('mostra relógio, indicadores, só as etapas com lotes e o que precisa de atenção', () => {
    render(<KanbanTvMode trace={{ lots: { data: lots, dataUpdatedAt: 1 } }} sectorName="LSM" onExit={vi.fn()} />);
    const tv = screen.getByRole('dialog', { name: 'Kanban em modo TV' });
    expect(within(tv).getByText('11:23')).toBeInTheDocument();
    expect(within(tv).getByText('Setor LSM · atualiza a cada 30 s')).toBeInTheDocument();
    const columns = within(screen.getByRole('region', { name: 'Etapas com lotes' }));
    expect(columns.getByText('Importado')).toBeInTheDocument();
    expect(columns.queryByText('Liberado')).not.toBeInTheDocument();
    expect(columns.getByText('página 1 de 2')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Precisa de atenção' })).getByText('Falta de chapa MDF')).toBeInTheDocument();
  });

  it('troca a página das colunas sozinho e sai com Esc', () => {
    const onExit = vi.fn();
    render(<KanbanTvMode trace={{ lots: { data: lots, dataUpdatedAt: 1 } }} onExit={onExit} />);
    const columns = within(screen.getByRole('region', { name: 'Etapas com lotes' }));
    expect(columns.getAllByText(/^1484\d$/)).toHaveLength(TV_LOTS_PER_PAGE);
    act(() => { vi.advanceTimersByTime(TV_PAGE_SECONDS * 1000); });
    expect(columns.getByText('página 2 de 2')).toBeInTheDocument();
    expect(columns.getAllByText(/^1484\d$/)).toHaveLength(2);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onExit).toHaveBeenCalled();
  });
});

describe('Modo TV: marca e tema', () => {
  it('usa a logo oficial e troca entre tema claro e escuro', () => {
    localStorage.setItem('theme', 'dark');
    render(<KanbanTvMode trace={{ lots: { data: lots, dataUpdatedAt: 1 } }} onExit={vi.fn()} />);
    const tv = screen.getByRole('dialog', { name: 'Kanban em modo TV' });
    expect(within(tv).getByRole('img', { name: 'Leo Madeiras' })).toBeInTheDocument();
    act(() => { within(tv).getByRole('button', { name: 'Ativar Modo Claro' }).click(); });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('theme')).toBe('light');
    act(() => { within(tv).getByRole('button', { name: 'Ativar Modo Escuro' }).click(); });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('Modo TV com muitas etapas ocupadas', () => {
  it('limita as colunas, tira Finalizado primeiro e avisa o que ficou de fora', () => {
    const stages = ['imported', 'released', 'cut', 'edge', 'drill', 'cnc', 'joinery', 'completed'];
    const many = stages.map((stage, i) => ({ id: `S${i}`, lot_code: `L${i}`, current_stage: stage, status: 'in_progress', created_at: '2026-12-14T10:00:00' }));
    render(<KanbanTvMode trace={{ lots: { data: many, dataUpdatedAt: 1 } }} onExit={vi.fn()} />);
    const columns = within(screen.getByRole('region', { name: 'Etapas com lotes' }));
    expect(columns.queryByText('Finalizado')).not.toBeInTheDocument();
    expect(columns.queryByText('Marcenaria')).not.toBeInTheDocument();
    expect(columns.getByText('Usinagem')).toBeInTheDocument();
    expect(screen.getByText('Mais 1 etapa com lotes aparece no quadro completo.')).toBeInTheDocument();
  });
});
