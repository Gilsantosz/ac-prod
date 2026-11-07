import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';
import PieceDrawingPreview from '@/components/consultation/PieceDrawingPreview';

const mocks = vi.hoisted(() => ({ workspace: { context: null }, load: vi.fn(), pdf: vi.fn(), labels: vi.fn(), drawing: vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/orderConsultationService', () => ({ searchOrderConsultation: vi.fn(), loadOrderConsultation: mocks.load, listOngoingConsultationLots: async () => ({ options: [], has_more: false }) }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: mocks.pdf }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mocks.labels }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: () => Promise.resolve(false), requestConsultationReplacements: vi.fn(), MAX_CONSULTATION_REPLACEMENTS: 200 }));
vi.mock('@/lib/pieceLabelModel', () => ({ MAX_PIECE_LABELS: 200 }));
vi.mock('@/lib/consultationDrawingService', () => ({ loadConsultationPieceDrawing: mocks.drawing, CONSULTATION_DRAWING_CACHE: { staleTime: 600000, gcTime: 1800000 },
  consultationDrawingKey: (piece, sector) => ['consultation-piece-drawing', sector?.accountId, sector?.id, sector?.generation, piece?.id, piece?.pcp_import_batch_id, piece?.traceability_code, null] }));
const sectorId = '00000000-0000-4000-8000-000000000900';
const batchId = '00000000-0000-4000-8000-000000000700';
const orderId = '00000000-0000-4000-8000-000000000100';
const piece = (n, extra = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  traceability_code: String(n).padStart(8, '0'), piece_name: `Painel ${n}`, machining_code: '590821160100',
  length: 560, width: 169, thickness: 18, material: 'MDF Branco', color: 'Branco', quantity: 1,
  pcp_import_batch_id: batchId, is_active: true, route_steps: ['cut', 'cnc'], completed_steps: ['cut'], order_number: '143364', ...extra });
const snapshot = (count = 61, extra = {}) => ({ found: true, sector_id: sectorId, as_of: '2026-10-17T12:00:00Z',
  target: { kind: 'order', id: orderId, code: '143364', description: 'Pedido de teste' },
  rows: decorateConsultationPieces(Array.from({ length: count }, (_, i) => piece(i + 1, extra))) });
const vector = { width: 100, height: 80, rects: [[0, 0, 100, 1], [0, 0, 1, 80]] };
const clients = [];
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=order&id=${orderId}`]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
  mocks.load.mockReset().mockResolvedValue(snapshot());
  mocks.pdf.mockReset().mockResolvedValue({ records: 2, printed: false });
  mocks.labels.mockReset().mockResolvedValue({ records: 2, printed: true, warnings: [] });
  mocks.drawing.mockReset().mockResolvedValue({ label: { DESENHO_VETOR: vector }, warnings: [] });
});
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });

it('exports exactly the checked IDs across table pages and keeps zeroes', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByRole('checkbox', { name: 'Selecionar peça 00000001' }));
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  await user.click(screen.getByRole('checkbox', { name: 'Selecionar peça 00000052' }));
  await user.click(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.traceability_code)).toEqual(['00000001', '00000052']);
  expect(mocks.pdf.mock.calls[0][0].snapshot.target.description).toContain('somente as peças selecionadas');
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([piece(1).id, piece(52).id]);
  expect(mocks.labels.mock.calls[0][1]).toEqual({ start: 1, end: 2, print: true, feedOrientation: 'wide' });
});
it('detail drawing and print actions belong only to the viewed piece, not the checked set', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByRole('checkbox', { name: 'Selecionar peça 00000001' }));
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000005', exact: true }));
  const modal = within(screen.getByRole('dialog'));
  expect(await modal.findByRole('img', { name: 'Desenho real da peça importado no PCP' })).toBeInTheDocument();
  expect(mocks.drawing.mock.calls[0][0].id).toBe(piece(5).id);
  expect(modal.getAllByText('560 mm').length).toBeGreaterThan(0);
  expect(modal.getByText('Roteiro e situação')).toBeInTheDocument();
  const codes = within(modal.getByRole('region', { name: 'Códigos da peça' }));
  expect(codes.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000005' })).toBeInTheDocument();
  expect(codes.getByRole('img', { name: 'Código de barras de usinagem: 590821160100' })).toBeInTheDocument();
  expect(codes.queryByText('00000001')).not.toBeInTheDocument();
  expect(codes.getAllByRole('img')).toHaveLength(2);
  await user.click(modal.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([piece(5).id]);
  expect(mocks.labels.mock.calls[0][1]).toEqual({ start: 1, end: 1, print: true, feedOrientation: 'wide' });
  await user.click(modal.getByRole('button', { name: 'Relatório PDF da peça', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([piece(5).id]);
  await user.click(modal.getByRole('button', { name: 'Fechar detalhes', exact: true }));
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000006', exact: true }));
  const nextCodes = within(within(screen.getByRole('dialog')).getByRole('region', { name: 'Códigos da peça' }));
  expect(nextCodes.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000006' })).toBeInTheDocument();
  expect(nextCodes.queryByText('00000005')).not.toBeInTheDocument();
  expect(nextCodes.getAllByRole('img', { name: 'Código de barras de usinagem: 590821160100' })).toHaveLength(1);
});
it('clears selection on a changed filter instead of exporting a stale hidden item', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByRole('checkbox', { name: 'Selecionar peça 00000001' }));
  await user.selectOptions(screen.getByLabelText('Situação'), 'completed');
  expect(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true })).toBeDisabled();
  expect(screen.getByText('0 item(ns) selecionado(s)')).toBeInTheDocument();
});
it('does not silently truncate selections above the existing label limit', async () => {
  mocks.load.mockResolvedValue(snapshot(205));
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  expect(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true })).toBeEnabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Reduza a seleção para etiquetas');
  expect(mocks.labels).not.toHaveBeenCalled();
});
it('keeps replacement labeling in the audited workflow while allowing its PDF', async () => {
  mocks.load.mockResolvedValue(snapshot(1, { is_replacement: true }));
  const user = userEvent.setup(); renderPage();
  await user.selectOptions(await screen.findByLabelText('Composição'), 'replacement');
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000001', exact: true }));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getByRole('button', { name: 'Imprimir etiqueta', exact: true })).toBeDisabled();
  expect(modal.getByRole('button', { name: 'Relatório PDF da peça', exact: true })).toBeEnabled();
});
it('keeps drawing failure and print failure isolated from the rest of the dialog', async () => {
  mocks.drawing.mockRejectedValue(new Error('Desenho indisponível'));
  mocks.labels.mockRejectedValue(new Error('Confira as dimensões da peça'));
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByRole('button', { name: 'Ver detalhes da peça 00000001', exact: true }));
  const modal = within(screen.getByRole('dialog'));
  expect(await modal.findByRole('button', { name: 'Tentar carregar desenho novamente' })).toBeInTheDocument();
  expect(modal.getByRole('img', { name: 'Esquema proporcional com comprimento e largura' })).toBeInTheDocument();
  await user.click(modal.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
  expect(await modal.findByRole('alert')).toHaveTextContent('Confira as dimensões da peça');
  expect(modal.getByRole('button', { name: 'Relatório PDF da peça', exact: true })).toBeEnabled();
});
it('ignores a late drawing response after switching the previewed piece', async () => {
  let resolveFirst;
  mocks.drawing.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
    .mockResolvedValueOnce({ label: null, warnings: [] });
  const first = piece(1), second = piece(2), sector = mocks.workspace.context;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  const preview = piece => <QueryClientProvider client={client}><PieceDrawingPreview piece={piece} sector={sector} /></QueryClientProvider>;
  const view = render(preview(first));
  view.rerender(preview(second));
  await waitFor(() => expect(mocks.drawing).toHaveBeenCalledTimes(2));
  expect(mocks.drawing.mock.calls[0][2].aborted).toBe(true);
  resolveFirst({ label: { DESENHO_VETOR: vector }, warnings: [] });
  await waitFor(() => expect(screen.getByText(/Desenho técnico indisponível/)).toBeInTheDocument());
  expect(screen.queryByRole('img', { name: 'Desenho real da peça importado no PCP' })).not.toBeInTheDocument();
});
