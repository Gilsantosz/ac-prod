import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatLabelsDialog from './ChatLabelsDialog';
import { isLabelsAction, isPieceAction, isVacationPlanHref } from './chatActions';

const mocks = vi.hoisted(() => ({ load: vi.fn(), labels: vi.fn(), can: vi.fn(), replace: vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-a', generation: 1 } }) }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultation: mocks.load }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mocks.labels }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: mocks.can, requestConsultationReplacements: mocks.replace, MAX_CONSULTATION_REPLACEMENTS: 200 }));
vi.mock('@/lib/orderConsultationModel.mjs', async (original) => ({ ...await original(), isConsultationTarget: () => true,
  filterConsultationRows: (snapshot, { status }) => snapshot.rows.filter((row) => status !== 'pending' || !row.done) }));

const rows = [{ id: 'p1', piece_name: 'Lateral', traceability_code: '00000001', done: true }, { id: 'p2', piece_name: 'Base', traceability_code: '00000002' }, { id: 'p3', piece_name: 'CSV', is_documented_missing: true }];
const mount = (request) => render(<QueryClientProvider client={new QueryClient()}><ChatLabelsDialog request={{ kind: 'lot', id: 'lot-1', ...request }} onClose={() => {}} /></QueryClientProvider>);
beforeEach(() => { mocks.load.mockResolvedValue({ found: true, sector_id: 'sector-a', target: {}, rows }); mocks.can.mockResolvedValue(true);
  mocks.labels.mockResolvedValue({ records: 1 }); mocks.replace.mockResolvedValue({ requested_count: 1, existing_count: 0 }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('gera etiquetas só das faltantes físicas selecionadas', async () => {
  mount({ missingOnly: true });
  await screen.findByText('1 selecionada(s) de 1. Até 200 etiquetas por arquivo.');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Baixar etiquetas/ })); });
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map((row) => row.id)).toEqual(['p2']);
  expect(mocks.labels.mock.calls[0][1]).toMatchObject({ start: 1, end: 1, print: false });
  expect(mocks.replace).not.toHaveBeenCalled();
});
it('reposição só grava depois do motivo e da confirmação', async () => {
  mount({ codes: ['00000001'] });
  fireEvent.click(await screen.findByRole('button', { name: /Enviar para reposição/ }));
  expect(screen.getByRole('button', { name: /Confirmar envio/ })).toBeDisabled();
  expect(mocks.replace).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Motivo da reposição'), { target: { value: 'Avaria' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Confirmar envio de 1/ })); });
  expect(mocks.replace).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lot', targetId: 'lot-1', pieceIds: ['p1'], reason: 'Avaria' }));
});
it('sem permissão não oferece reposição', async () => {
  mocks.can.mockResolvedValue(false); mount({});
  await screen.findByText(/selecionada\(s\) de 2/);
  expect(screen.queryByRole('button', { name: /Enviar para reposição/ })).toBeNull();
});
it('botões do agente com formato desconhecido são ignorados', () => {
  expect(isPieceAction({ action: 'open_piece_detail', pieceId: 'x' })).toBe(false);
  expect(isLabelsAction({ action: 'delete_all', kind: 'lot' })).toBe(false);
});
it('link de férias do agente só abre o gerador com filtros conhecidos', () => {
  expect(isVacationPlanHref('/ferias?tab=generator&from=2027-01-01&to=2027-07-31&gerar=1&cell=Embalagem&shift=2')).toBe(true);
  expect(isVacationPlanHref('/ferias?tab=generator&from=2027-01-01&to=2027-07-31&novo=ferias')).toBe(false);
  expect(isVacationPlanHref('//evil.example/ferias?tab=generator')).toBe(false);
});
