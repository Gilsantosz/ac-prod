import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ workspace: { context: null }, load: vi.fn(), search: vi.fn(), pdf: vi.fn(), labels: vi.fn(),
  reconciliation: null, notify: null, applied: null, autoReconciliation: true, replacement: vi.fn(), readOnly: false }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultation: mocks.load, searchOrderConsultation: mocks.search, listOngoingConsultationLots: async () => ({ options: [], has_more: false }) }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: mocks.pdf }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mocks.labels }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: () => Promise.resolve(true), requestConsultationReplacements: mocks.replacement, MAX_CONSULTATION_REPLACEMENTS: 200 }));
vi.mock('@/components/consultation/PieceDrawingPreview', () => ({ default: () => <div>Desenho confirmado da peça</div> }));
vi.mock('@/components/consultation/ExternalPackagingPanel', async () => {
  const { useEffect } = await import('react');
  return { default: function MockExternalPackagingPanel({ onDataLoaded, onApplied, refreshToken, readOnly }) {
    mocks.readOnly = readOnly;
    useEffect(() => {
      mocks.notify = onDataLoaded; mocks.applied = onApplied;
      if (mocks.autoReconciliation) onDataLoaded(mocks.reconciliation);
    }, [onDataLoaded, onApplied, refreshToken]);
    return <section aria-label="Conciliação de teste" />;
  } };
});
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(900), generation: 1, name: 'LSM' };
const piece = n => ({ id: id(n), traceability_code: String(n).padStart(8, '0'), piece_name: `Painel ${n}`,
  quantity: 1, length: 700, width: 590, thickness: 15, is_active: true, route_steps: ['cut'], completed_steps: [], is_replacement: false });
const snapshot = (targetId = id(800), kind = 'general_lot') => ({ found: true, sector_id: sector.id, as_of: '2026-10-20T12:00:00Z',
  target: { kind, id: targetId, code: targetId === id(800) ? '15921' : '15926', description: 'PCP do lote' },
  rows: decorateConsultationPieces(Array.from({ length: 4 }, (_, n) => piece(n + 1))) });
const missing = () => ({ sector_id: sector.id, batch_id: id(800), latest: { state: 'completed' }, selection: {
  import_id: id(700), state: 'completed', file_name: 'faltantes.csv', missing_count: 2,
  conflict_count: 0, invalid_count: 0, missing_piece_ids: [id(1), id(3)], missing_root_piece_ids: [id(1), id(3)] } });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
let client;
function RouteControl() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate(`/consulta-pedidos?kind=order&id=${id(801)}`)}>Abrir outro pedido</button><button onClick={() => navigate(`/consulta-pedidos?kind=general_lot&id=${id(800)}`)}>Consultar sem atalho do PCP</button></>;
}
function renderPage(kind = 'general_lot', fromPcp = false) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=${kind}&id=${id(800)}${fromPcp ? '&source=pcp' : ''}`]}><RouteControl /><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
const startRefresh = async pending => {
  mocks.load.mockImplementationOnce(() => pending.promise);
  act(() => { void client.invalidateQueries({ queryKey: ['order-consultation'] }); });
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
};
beforeEach(() => {
  mocks.workspace.context = sector;
  mocks.load.mockReset().mockResolvedValue(snapshot());
  mocks.search.mockReset();
  mocks.pdf.mockReset().mockResolvedValue({ records: 2, printed: false });
  mocks.labels.mockReset().mockResolvedValue({ records: 2, printed: true, warnings: [] });
  mocks.replacement.mockReset().mockResolvedValue({ requested_count: 1, existing_count: 0 });
  mocks.reconciliation = missing(); mocks.autoReconciliation = true; mocks.notify = null; mocks.applied = null;
});
afterEach(() => { cleanup(); client?.clear(); });

it('selects all load orders across search pages and recalculates piece quantities for a subset', async () => {
  const code = '424682';
  mocks.search.mockResolvedValue({
    sector_id: sector.id, has_more: true, next_after: 20,
    options: [{ kind: 'lot', id: id(811), code, label: 'Carga', context: 'Pedido 147333' }],
  });
  mocks.load.mockResolvedValue({
    ...snapshot(code, 'load'),
    target: { kind: 'load', id: code, code, load_orders: ['147333', '147335', '147337'] },
    rows: decorateConsultationPieces([
      { ...piece(1), order_number: '147333', quantity: 4 },
      { ...piece(2), order_number: '147335', quantity: 7 },
      { ...piece(3), order_number: '147335', quantity: 2, is_replacement: true },
    ]),
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/consulta-pedidos']}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
  const user = userEvent.setup();
  await user.selectOptions(screen.getByLabelText('Consultar por'), 'load');
  await user.type(screen.getByLabelText('Número ou código'), code);
  await user.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
  await user.click(await screen.findByRole('button', { name: /Selecionar todos os pedidos da carga 424682/ }));
  const orders = within(await screen.findByRole('region', { name: 'Pedidos da carga' }));
  expect(orders.getByRole('status')).toHaveTextContent('3 de 3 pedidos selecionados · 11 peças originais · 2 reposições');
  expect(orders.getByRole('checkbox', { name: 'Pedido 147337' })).toBeChecked();
  await user.click(orders.getByRole('checkbox', { name: 'Pedido 147335' }));
  expect(orders.getByRole('status')).toHaveTextContent('2 de 3 pedidos selecionados · 4 peças originais');
  expect(screen.queryByLabelText('Selecionar peça 00000002')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(1)]);
  await user.click(orders.getByRole('button', { name: 'Limpar seleção de pedidos' }));
  expect(orders.getByRole('status')).toHaveTextContent('0 de 3 pedidos selecionados · 0 peças originais');
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeDisabled();
  await user.click(orders.getByRole('button', { name: 'Selecionar todos os pedidos', exact: true }));
  expect(orders.getByRole('status')).toHaveTextContent('3 de 3 pedidos selecionados · 11 peças originais');
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it('keeps selection, piece details and confirmed-snapshot documents available during a pending background read', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  const pending = deferred(); await startRefresh(pending);
  expect(screen.getByLabelText('Selecionar peça 00000003')).toBeEnabled();
  await user.click(screen.getByLabelText('Selecionar peça 00000003'));
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(1), id(3)]);
  expect(mocks.pdf.mock.calls[0][0].snapshot.as_of).toBe('2026-10-20T12:00:00Z');
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000003' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('Desenho confirmado da peça')).toBeInTheDocument();
  await user.click(dialog.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(3)]);
  await act(async () => pending.resolve(snapshot()));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  await user.click(dialog.getByRole('button', { name: 'Fechar detalhes' }));
  expect(screen.getByText('2 item(ns) selecionado(s)')).toBeInTheDocument();
});

it('opens the label dialog and navigates local pages while the same order is refreshing', async () => {
  const order = { ...snapshot(id(800), 'order'), rows: decorateConsultationPieces(Array.from({ length: 61 }, (_, n) => piece(n + 1))) };
  mocks.load.mockResolvedValue(order);
  const user = userEvent.setup(); renderPage('order');
  await screen.findByRole('button', { name: 'Etiquetas 105 × 90 mm' });
  const pending = deferred(); await startRefresh(pending);
  expect(screen.getByRole('button', { name: 'Próxima', exact: true })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  expect(screen.getByLabelText('Selecionar peça 00000051')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Etiquetas 105 × 90 mm' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('button', { name: 'Baixar etiquetas' })).toBeEnabled();
  await user.click(dialog.getByRole('button', { name: 'Baixar etiquetas' }));
  expect(mocks.labels.mock.calls[0][0].snapshot.target).toMatchObject({ kind: 'order', id: id(800) });
  await act(async () => pending.resolve(order));
});

it('does not clear missing-file selection or open piece details when manually refreshing the same target', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  const pending = deferred(); mocks.load.mockImplementationOnce(() => pending.promise);
  await user.click(screen.getByRole('button', { name: 'Atualizar', exact: true }));
  expect(screen.getByLabelText('Selecionar peça 00000001')).toBeChecked();
  expect(screen.getByLabelText('Mostrar na consulta')).toHaveValue('missing');
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000001' }));
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Imprimir relatório da peça' })).toBeEnabled();
  await act(async () => pending.resolve(snapshot()));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('retains confirmed rows and documents after a transient background-read failure', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  mocks.load.mockRejectedValueOnce(new Error('Falha temporária ao atualizar'));
  await act(async () => client.invalidateQueries({ queryKey: ['order-consultation'] }));
  expect(await screen.findByText('Falha temporária ao atualizar')).toBeInTheDocument();
  expect(screen.getByLabelText('Selecionar peça 00000001')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(1)]);
  expect(screen.getByText(/últimos dados completos confirmados/)).toBeInTheDocument();
});

it('waits for initial missing-file verification before showing or printing the default rows', async () => {
  mocks.autoReconciliation = false;
  const user = userEvent.setup(); renderPage();
  expect(await screen.findByRole('button', { name: 'Ver lote completo' })).toBeVisible();
  expect(screen.queryByLabelText('Selecionar peça 00000002')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Baixar PDF', exact: true })).not.toBeInTheDocument();
  act(() => mocks.notify(missing()));
  expect(await screen.findByLabelText('Selecionar peça 00000001')).toBeVisible();
  expect(screen.queryByLabelText('Selecionar peça 00000002')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(1), id(3)]);
});

it('blocks documents only after a confirmed mutation until a newer complete composition arrives', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  const pending = deferred(); mocks.load.mockImplementationOnce(() => pending.promise);
  act(() => mocks.applied());
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('Selecionar peça 00000003')).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeDisabled();
  await act(async () => pending.resolve({ ...snapshot(), as_of: '2026-10-20T13:00:00Z' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.as_of).toBe('2026-10-20T13:00:00Z');
});

it('keeps pending-mutation documents blocked when its authoritative refresh fails', async () => {
  renderPage(); await screen.findByLabelText('Selecionar peça 00000001');
  mocks.load.mockRejectedValueOnce(new Error('Falha temporária após alteração'));
  act(() => mocks.applied());
  await screen.findByText('Falha temporária após alteração');
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeDisabled();
  expect(screen.getByLabelText('Selecionar peça 00000001')).toBeEnabled();
});

it('keeps read-only selection usable during an applying CSV while preventing documents and new writes', async () => {
  mocks.reconciliation = { ...missing(), latest: { state: 'applying' } };
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeDisabled();
  expect(await screen.findByRole('button', { name: 'Enviar seleção para reposição' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000001' }));
  expect(within(screen.getByRole('dialog')).getByText('Desenho confirmado da peça')).toBeInTheDocument();
  expect(mocks.replacement).not.toHaveBeenCalled();
});

it('retains the confirmed missing-file view after a failed CSV read without claiming its verification succeeded', async () => {
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  act(() => mocks.notify(null));
  expect(screen.getByLabelText('Mostrar na consulta')).toHaveValue('missing');
  expect(screen.getByLabelText('Selecionar peça 00000001')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeDisabled();
  act(() => mocks.notify(missing()));
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeEnabled();
  expect(screen.getByLabelText('Selecionar peça 00000001')).toBeChecked();
});

it('never exposes previous-target rows or accepts a late reconciliation callback after navigation', async () => {
  const user = userEvent.setup(); renderPage();
  await screen.findByLabelText('Selecionar peça 00000001'); const oldNotify = mocks.notify;
  const pending = deferred(); mocks.load.mockImplementationOnce(() => pending.promise);
  await user.click(screen.getByRole('button', { name: 'Abrir outro pedido' }));
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  act(() => oldNotify(missing()));
  expect(screen.queryByRole('button', { name: 'Baixar PDF', exact: true })).not.toBeInTheDocument();
  await act(async () => pending.resolve(snapshot(id(801), 'order')));
  expect(await screen.findByRole('heading', { name: /Pedido 15926/ })).toBeInTheDocument();
  expect(screen.getByText('0 item(ns) selecionado(s)')).toBeInTheDocument();
});

it('does not enable actions for mismatched cached target metadata or an explicit access denial', async () => {
  mocks.load.mockResolvedValue(snapshot(id(801), 'order'));
  renderPage(); await waitFor(() => expect(mocks.load).toHaveBeenCalled());
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Baixar PDF', exact: true })).not.toBeInTheDocument();
  await act(async () => client.setQueryData(['order-consultation', sector.id, sector.generation, 'general_lot', id(800)], snapshot()));
  await screen.findByLabelText('Selecionar peça 00000001');
  mocks.load.mockRejectedValueOnce(new Error('Acesso não autorizado à Consulta de Lotes e Pedidos.'));
  await act(async () => client.invalidateQueries({ queryKey: ['order-consultation'] }));
  await waitFor(() => expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument());
});

it('captures a document before concurrent navigation and ignores its late feedback for the next target', async () => {
  const pendingExport = deferred(); mocks.pdf.mockImplementationOnce(() => pendingExport.promise);
  const user = userEvent.setup(); renderPage();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  await user.click(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true }));
  expect(screen.getByLabelText('Selecionar peça 00000003')).toBeEnabled();
  await user.click(screen.getByLabelText('Selecionar peça 00000003'));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(1)]);
  mocks.load.mockResolvedValueOnce(snapshot(id(801), 'order'));
  await user.click(screen.getByRole('button', { name: 'Abrir outro pedido' }));
  await screen.findByRole('heading', { name: /Pedido 15926/ });
  await act(async () => pendingExport.resolve({ records: 1, printed: false }));
  expect(screen.queryByText(/PDF A4 vertical com 1 registros selecionados/)).not.toBeInTheDocument();
});

it('opens retained closed production from PCP with documents and no production mutation', async () => {
  const closed=snapshot(); closed.target.production_closed=true; mocks.load.mockResolvedValue(closed);
  const user=userEvent.setup(); renderPage('general_lot',true);
  expect(await screen.findByRole('region',{name:'Consulta de produção encerrada'})).toBeVisible();
  expect(mocks.load).toHaveBeenCalledWith({kind:'general_lot',id:id(800),source:'pcp'},sector.id,expect.anything());
  expect(mocks.readOnly).toBe(true);
  expect(screen.getByRole('link',{name:'Voltar ao Histórico do PCP'})).toHaveAttribute('href','/pcp?tab=history&historySearch=15921');
  await user.click(screen.getByLabelText('Selecionar peça 00000001'));
  expect(screen.getByRole('button',{name:'Enviar seleção para reposição'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Relatório PDF da seleção',exact:true}));
  expect(mocks.pdf).toHaveBeenCalled(); expect(mocks.replacement).not.toHaveBeenCalled();
  // A historical cache entry must not appear as an open lot after normal navigation.
  mocks.load.mockResolvedValueOnce({found:false,sector_id:sector.id,production_closed:true,history_search:'15921'});
  await user.click(screen.getByRole('button',{name:'Consultar sem atalho do PCP'}));
  expect(await screen.findByRole('link',{name:'Abrir Histórico do PCP'})).toHaveAttribute('href','/pcp?tab=history&historySearch=15921');
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
});

it('opens an ordinary closed-lot lookup read-only, with pieces, documents and the PCP shortcut', async () => {
  const closed=snapshot(); closed.target.production_closed=true; mocks.load.mockResolvedValue(closed);
  const user=userEvent.setup(); renderPage();
  const notice=await screen.findByRole('region',{name:'Consulta de produção encerrada'});
  expect(notice).toHaveTextContent('Produção encerrada · somente consulta');
  expect(mocks.load).toHaveBeenCalledWith({kind:'general_lot',id:id(800)},sector.id,expect.anything());
  expect(screen.getByRole('link',{name:'Abrir no Histórico do PCP'})).toHaveAttribute('href','/pcp?tab=history&historySearch=15921');
  expect(mocks.readOnly).toBe(true);
  await user.click(screen.getByLabelText('Selecionar peça 00000001'));
  expect(screen.getByRole('button',{name:'Enviar seleção para reposição'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Relatório PDF da seleção',exact:true}));
  expect(mocks.pdf).toHaveBeenCalled(); expect(mocks.replacement).not.toHaveBeenCalled();
});

it('organizes cards accessibly, cancels without saving and restores the confirmed account/sector preference', async () => {
  localStorage.clear();
  mocks.workspace.context = { ...sector, accountId: id(999) };
  const user = userEvent.setup(); renderPage();
  const order = () => [...document.querySelectorAll('.consultation-summary-grid [data-card-id]')].map(node => node.dataset.cardId);
  await user.click(await screen.findByRole('button', { name: 'Organizar cards', exact: true }));
  let dialog = within(screen.getByRole('dialog', { name: 'Organizar cards da consulta' }));
  await user.click(dialog.getByRole('button', { name: 'Mover Dados a revisar para cima' }));
  await user.click(dialog.getByRole('button', { name: 'Cancelar', exact: true }));
  expect(order()).toEqual(['pieces', 'special', 'pending', 'review']);
  expect(localStorage.getItem(`leoflow:consultation-cards:v1:${id(999)}:${sector.id}`)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Organizar cards', exact: true }));
  dialog = within(screen.getByRole('dialog', { name: 'Organizar cards da consulta' }));
  await user.click(dialog.getByRole('button', { name: 'Mover Dados a revisar para cima' }));
  await user.click(dialog.getByRole('button', { name: 'Salvar organização', exact: true }));
  expect(order()).toEqual(['pieces', 'special', 'review', 'pending']);
  cleanup(); client.clear(); renderPage();
  await screen.findByRole('button', { name: 'Organizar cards', exact: true });
  expect(order()).toEqual(['pieces', 'special', 'review', 'pending']);
  localStorage.clear();
});

