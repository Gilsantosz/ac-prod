import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import SavedDailyReportView from './SavedDailyReportView';
const mocks = vi.hoisted(() => ({ exportReport: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/reports/reportEngine', () => ({ exportReport: mocks.exportReport }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
function savedSnapshot(pieceRealized = 120) {
  const pieces = { metric_unit: 'pieces', unitLabel: 'peças', realized: pieceRealized, target: 150, efficiencyTarget: pieceRealized / 150 * 100 };
  const meters = { metric_unit: 'meters', unitLabel: 'metros', realized: 25, target: 50, efficiencyTarget: 50 };
  return { reportId: 'saved-id', revision: 3, productiveDate: '2026-10-31', generatedAt: '2026-10-31T19:42:00Z', timezone: 'America/Sao_Paulo', sector: { id: 'lsm', name: 'LSM' }, period: { from: '2026-10-31', to: '2026-10-31' }, filters: { cells: [], shifts: ['1º Turno'] }, summary: { total: { downtime: 8 }, totalsByUnit: [pieces, meters], shifts: ['1º Turno'], byCell: [{ ...pieces, id: 'fura', cell: 'Furação', downtime: 8 }, { ...meters, id: 'bordo', cell: 'Bordo', downtime: 0 }], byCellShift: [{ ...pieces, id: 'fura-shift', cell: 'Furação', shift: '1º Turno', capacity: 200, downtime: 8 }, { ...meters, id: 'bordo-shift', cell: 'Bordo', shift: '1º Turno', capacity: 60, downtime: 0 }], matrixByCell: [{ ...pieces, cell: 'Furação', total: pieces, shifts: { '1º Turno': pieces } }, { ...meters, cell: 'Bordo', total: meters, shifts: { '1º Turno': meters } }] } };
}
function freeze(value) { Object.freeze(value); Object.values(value).forEach(item => { if (item && typeof item === 'object' && !Object.isFrozen(item)) freeze(item); }); return value; }
describe('saved daily report reference composition', () => {
  it('keeps units separate and preserves the frozen snapshot while exporting its original content', async () => {
    const snapshot = freeze(savedSnapshot(180)); const before = JSON.stringify(snapshot); const onOpenCurrent = vi.fn();
    render(<MemoryRouter><SavedDailyReportView snapshot={snapshot} onOpenCurrent={onOpenCurrent} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Resumo Diário · relatório salvo', exact: true })).toBeVisible();
    expect(screen.getByRole('table', { name: 'Produção salva por célula e turno' })).toHaveTextContent('Furação');
    fireEvent.change(screen.getByLabelText('Unidade do relatório salvo'), { target: { value: 'meters' } });
    expect(screen.getByRole('table', { name: 'Produção salva por célula e turno' })).toHaveTextContent('Bordo');
    expect(screen.getByRole('table', { name: 'Produção salva por célula e turno' })).not.toHaveTextContent('Furação');
    expect(document.querySelector('[data-kpi="Produção total"]')).toHaveTextContent('25');
    fireEvent.click(screen.getByRole('button', { name: 'Exportar relatório (PDF)' }));
    await waitFor(() => expect(mocks.exportReport).toHaveBeenCalledTimes(1));
    const [exported, format] = mocks.exportReport.mock.calls[0];
    expect(format).toBe('pdf');
    expect(exported.generatedAt).toBe(snapshot.generatedAt);
    const detail = exported.tables.find(table => table.id === 'daily-detail');
    expect(detail.columns.filter(column => column.pdf === true).map(column => column.key)).toEqual([
      'cell', 'shift', 'unitLabel', 'target', 'realized', 'attainment', 'downtime',
    ]);
    expect(detail.columns.find(column => column.key === 'realized')).toMatchObject({ label: 'Realizado', pdf: true });
    expect(detail.columns.find(column => column.key === 'unitLabel')).toMatchObject({ label: 'Unidade', pdf: true });
    expect(detail.rows.find(row => row.cell === 'Furação')).toMatchObject({ realized: 180, unitLabel: 'peças', shift: '1º Turno', attainment: 1.2 });
    expect(detail.columns.map(column => column.key)).toEqual([
      'cell', 'shift', 'unitLabel', 'capacity', 'target', 'realized', 'differenceTarget', 'attainment', 'scrap', 'good', 'downtime',
    ]);
    expect(exported.summary).toContainEqual(expect.objectContaining({ key: 'production-pieces', value: 180 }));
    expect(exported.tables.map(table => table.id)).toEqual(['daily-detail', 'daily-cells', 'daily-shifts', 'daily-units']);
    const excel = screen.getByRole('button', { name: 'Exportar dados (XLSX)' });
    await waitFor(() => expect(excel).not.toBeDisabled());
    fireEvent.click(excel);
    await waitFor(() => expect(mocks.exportReport).toHaveBeenCalledWith(exported, 'xlsx'));
    expect(JSON.stringify(snapshot)).toBe(before); expect(onOpenCurrent).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Ver dados atualizados deste período' })).toHaveAttribute('href', '/resumo-diario?date=2026-10-31&sector=lsm&shift=1%C2%BA+Turno');
  });
  it('preserves 25.25 meters and decimal targets while formatting percentages to one place', () => {
    const snapshot = savedSnapshot();
    const meters = { ...snapshot.summary.totalsByUnit[1], realized: 25.25, target: 50.75, efficiencyTarget: 25.25 / 50.75 * 100 };
    snapshot.summary.totalsByUnit[1] = meters;
    snapshot.summary.byCell[1] = { ...snapshot.summary.byCell[1], ...meters };
    snapshot.summary.byCellShift[1] = { ...snapshot.summary.byCellShift[1], ...meters };
    snapshot.summary.matrixByCell[1] = { ...snapshot.summary.matrixByCell[1], total: meters, shifts: { '1º Turno': meters } };
    snapshot.summary.total.downtime = 8.125;
    freeze(snapshot); const before = JSON.stringify(snapshot);
    render(<MemoryRouter><SavedDailyReportView snapshot={snapshot} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Unidade do relatório salvo'), { target: { value: 'meters' } });
    expect(document.querySelector('[data-kpi="Produção total"]')).toHaveTextContent('25,25');
    expect(document.querySelector('[data-kpi="Meta do dia"]')).toHaveTextContent('50,75');
    expect(document.querySelector('[data-kpi="Paradas totais"]')).toHaveTextContent('8,125');
    expect(document.querySelector('[data-kpi="Eficiência global"]')).toHaveTextContent('49,8%');
    const matrix = screen.getByRole('table', { name: 'Produção salva por célula e turno' });
    expect(matrix).toHaveTextContent('25,25'); expect(matrix).toHaveTextContent('50,75');
    expect(matrix).toHaveTextContent('49,8%');
    expect(JSON.stringify(snapshot)).toBe(before);
  });
  it('keeps shift totals unavailable for a legacy snapshot without a matrix and retains its saved cell totals', () => {
    const snapshot = savedSnapshot(); delete snapshot.summary.matrixByCell;
    freeze(snapshot); const before = JSON.stringify(snapshot);
    render(<MemoryRouter><SavedDailyReportView snapshot={snapshot} /></MemoryRouter>);
    const matrix = screen.getByRole('table', { name: 'Produção salva por célula e turno' });
    const totals = within(matrix.querySelector('tfoot')).getAllByRole('cell');
    expect(totals[0]).toHaveTextContent('—');
    expect(totals[1]).toHaveTextContent('120');
    expect(totals[2]).toHaveTextContent('150');
    expect(screen.getByRole('table', { name: 'Resumo por célula' })).toBeVisible();
    expect(screen.getByRole('table', { name: 'Resumo por célula' })).toHaveTextContent('Furação');
    expect(JSON.stringify(snapshot)).toBe(before);
  });
  it('does not invent a successful delivery, actor, deltas, chart or reason when they are absent', () => {
    render(<MemoryRouter><SavedDailyReportView snapshot={savedSnapshot()} deliveries={[{ telegram_parts: [{ index: 0, state: 'uncertain', text: 'Mensagem preservada' }] }]} /></MemoryRouter>);
    expect(screen.getByText('Aceite não confirmado')).toBeVisible();
    expect(screen.queryByText('Relatório enviado com sucesso')).not.toBeInTheDocument();
    expect(screen.getByText('Nenhum gráfico preservado neste envio.')).toBeVisible();
    expect(screen.getByText('Motivos das paradas não constam neste relatório salvo.')).toBeVisible();
    expect(screen.queryByText(/dia anterior/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Contexto do relatório salvo')).not.toHaveTextContent('Administrador');
  });
  it('shows success only for accepted parts and uses the preserved receipt timestamp', () => {
    render(<MemoryRouter><SavedDailyReportView snapshot={savedSnapshot()} deliveries={[{ id: 'delivery', status: 'sent', sent_at: '2026-10-31T19:43:00Z', destination_snapshot: { name: 'Destino de teste' }, telegram_parts: [{ index: 0, state: 'sent', kind: 'message', text: 'Mensagem preservada', messageId: 42 }] }]} /></MemoryRouter>);
    expect(screen.getByText('Relatório enviado com sucesso')).toBeVisible();
    expect(screen.getByText(/Entrega confirmada em/)).toHaveTextContent('31/10/2026');
    expect(screen.getByText('Mensagem · 42')).toBeVisible();
    const matrix = screen.getByRole('table', { name: 'Produção salva por célula e turno' });
    expect(within(matrix).getAllByRole('row')).toHaveLength(3);
  });
});
