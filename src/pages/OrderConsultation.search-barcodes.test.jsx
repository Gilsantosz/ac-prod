import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OrderConsultation from './OrderConsultation';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
const mocks = vi.hoisted(() => ({ search: vi.fn(), load: vi.fn(), options: [] }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(900), generation: 1, name: 'LSM' };
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: sector }) }));
vi.mock('@/lib/orderConsultationService', () => ({ searchOrderConsultation: mocks.search, loadOrderConsultation: mocks.load,
  listOngoingConsultationLots: async () => ({ sector_id: sector.id, sector_generation: sector.generation, options: [], has_more: false }) }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: vi.fn() }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: vi.fn() }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: async () => false, requestConsultationReplacements: vi.fn(), MAX_CONSULTATION_REPLACEMENTS: 200 }));
const codes = ['10117444', '10117441', '10117442', '00001234'];
beforeEach(() => {
  mocks.options = codes.map((code, i) => ({ kind: 'piece', id: id(i + 1), code, traceability_code: code, label: 'Peça', context: 'Painel · Pedido 146641 · Usinagem A: PAI01031939A' }));
  mocks.search.mockReset().mockImplementation(async () => ({ sector_id: sector.id, options: mocks.options, has_more: false }));
  mocks.load.mockReset().mockImplementation(async target => ({ found: true, sector_id: sector.id, as_of: '2026-10-22T00:00:00Z',
    target: { ...target, code: mocks.options.find(row => row.id === target.id)?.code },
    rows: decorateConsultationPieces([{ id: target.id, traceability_code: mocks.options.find(row => row.id === target.id)?.code,
      piece_name: 'Painel', quantity: 1, is_active: true, route_steps: ['cut'], completed_steps: [] }]) }));
});
async function search() {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter><OrderConsultation /></MemoryRouter></QueryClientProvider>);
  await user.selectOptions(screen.getByLabelText('Consultar por'), 'barcode');
  await user.type(screen.getByLabelText('Número ou código'), 'PAI01031939A');
  await user.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
  return { user, results: within(await screen.findByRole('region', { name: 'Resultados da busca' })) };
}
it('keeps every piece number with its own barcode when several pieces share a machining program', async () => {
  const { results } = await search();
  expect(results.getAllByRole('button')).toHaveLength(4);
  for (const code of codes) {
    const barcode = results.getByRole('img', { name: `Código de barras da peça: ${code}` });
    expect(within(barcode.closest('button')).getByText(code)).toBeVisible();
  }
  expect(results.queryByRole('img', { name: /PAI01031939A/ })).not.toBeInTheDocument();
  expect(mocks.load).not.toHaveBeenCalled();
});
it('still selects the exact physical piece when clicking its barcode', async () => {
  const { user, results } = await search();
  await user.click(results.getByRole('img', { name: 'Código de barras da peça: 10117442' }));
  expect(mocks.load).toHaveBeenCalledWith({ kind: 'piece', id: id(3) }, sector.id, expect.anything());
  expect(await screen.findByRole('heading', { name: 'Peça 10117442' })).toBeVisible();
});
it('does not encode the machining fallback as a physical piece barcode', async () => {
  mocks.options = mocks.options.map((option, index) => index === 0 ? { ...option, code: 'PAI01031939A', traceability_code: null } : option);
  const { results } = await search();
  expect(results.getAllByRole('img')).toHaveLength(3);
  expect(results.queryByRole('img', { name: /PAI01031939A/ })).not.toBeInTheDocument();
});
it('searches pieces by measures across every lot, closed ones included, and pages the results', async () => {
  mocks.search.mockImplementation(async request => ({ sector_id: sector.id, options: mocks.options.slice(0, 2),
    has_more: !request.after, ...(!request.after ? { next_after: 20 } : {}) }));
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter><OrderConsultation /></MemoryRouter></QueryClientProvider>);
  await user.selectOptions(screen.getByLabelText('Consultar por'), 'piece');
  expect(screen.getByLabelText('Número ou código')).toHaveAttribute('placeholder', 'Medidas (450x96x15) ou descrição da peça');
  await user.type(screen.getByLabelText('Número ou código'), '450x96x15');
  await user.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
  const results = within(await screen.findByRole('region', { name: 'Resultados da busca' }));
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'piece', text: '450x96x15' }), sector.id, expect.anything());
  expect(results.getByText('Página 1 de peças encontradas')).toBeVisible();
  await user.click(results.getByRole('button', { name: 'Próximas peças' }));
  expect(mocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'piece', after: 20 }), sector.id, expect.anything());
  expect(await screen.findByText('Página 2 de peças encontradas')).toBeVisible();
  expect(mocks.load).not.toHaveBeenCalled();
});
