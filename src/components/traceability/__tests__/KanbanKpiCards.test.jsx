import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import KanbanKpiCards from '../KanbanKpiCards';

const kpis = { total: 64, active: 46, activePieces: 6650, pendingPieces: 6012, blocked: 1, late: 2, idle: 3, completed: 18 };

describe('indicadores do Kanban', () => {
  it('mostra os seis indicadores com proporção e legenda', () => {
    render(<KanbanKpiCards kpis={kpis} />);
    expect(screen.getByText('Lotes em produção')).toBeInTheDocument();
    expect(screen.getByText('de 64 no quadro · 72%')).toBeInTheDocument();
    expect(screen.getByText('6.012')).toBeInTheDocument();
    expect(screen.getByText('de 6.650 previstas · 10% feito')).toBeInTheDocument();
    expect(screen.getByText('28% do quadro concluído')).toBeInTheDocument();
  });

  it('usa Bloqueados, Atrasados e Parados como filtro do quadro', async () => {
    const onFilter = vi.fn();
    const { rerender } = render(<KanbanKpiCards kpis={kpis} filter="all" onFilter={onFilter} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /^Bloqueados: 1 lote/ }));
    expect(onFilter).toHaveBeenCalledWith('blocked');
    rerender(<KanbanKpiCards kpis={kpis} filter="blocked" onFilter={onFilter} />);
    const pressed = screen.getByRole('button', { name: /^Bloqueados/ });
    expect(pressed).toHaveAttribute('aria-pressed', 'true');
    expect(pressed).toHaveTextContent('Filtrando');
    await userEvent.setup().click(pressed);
    expect(onFilter).toHaveBeenLastCalledWith('all');
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('não mostra números antes da consulta terminar', () => {
    render(<KanbanKpiCards kpis={kpis} ready={false} unavailableCaption="Consultando lotes" />);
    expect(screen.getAllByText('—')).toHaveLength(6);
    expect(screen.getAllByText('Consultando lotes')).toHaveLength(6);
  });
});
