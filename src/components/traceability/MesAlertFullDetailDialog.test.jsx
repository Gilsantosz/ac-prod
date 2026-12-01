import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import MesAlertFullDetailDialog from './MesAlertFullDetailDialog';
import { CONSULTATION_PIECE_DIALOG_CLASS } from '@/components/consultation/ConsultationPieceDetailContent';

const mock = vi.hoisted(() => ({ workspace: { context: null }, auth: { user: null }, load: vi.fn(), pdf: vi.fn(), labels: vi.fn(), canReplace:vi.fn(), request:vi.fn(), invalidate:vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mock.workspace }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => mock.auth }));
vi.mock('@/lib/consultationReplacementService',()=>({canRequestConsultationReplacements:mock.canReplace,requestConsultationReplacements:mock.request}));
vi.mock('@/lib/externalPackagingInvalidation.mjs',()=>({invalidateExternalPackagingQueries:mock.invalidate}));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultation: mock.load }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: mock.pdf }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mock.labels }));
vi.mock('@/components/consultation/PieceDrawingPreview', () => ({ default: ({ piece }) => <section aria-label="Desenho da peça">Desenho {piece.traceability_code}</section> }));

const sectorId = '10000000-0000-4000-8000-000000000001';
const otherSector = '10000000-0000-4000-8000-000000000002';
const lotId = '20000000-0000-4000-8000-000000000001';
const otherLotId = '20000000-0000-4000-8000-000000000002';
const uuid = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const piece = (n = 1, extra = {}) => ({
  id: uuid(n), traceability_code: String(n).padStart(8, '0'), piece_name: `Painel ${n}`,
  machining_code: `MOD.${String(n).padStart(4, '0')}`, order_number: '146390', general_lot_code: '15921',
  material: 'MDF Branco', color: 'Branco', length: 500, width: 300, thickness: 18, quantity: 1,
  is_active: true, lot_id: lotId, route_steps: ['cut', 'edge'], completed_steps: ['cut'], ...extra,
});
const target = { kind: 'piece', id: uuid(1) };
const snapshot = (records = [piece()], requested = target, extra = {}) => ({
  found: true, sector_id: sectorId, as_of: '2026-10-28T16:00:00Z',
  target: { ...requested, code: requested.kind === 'piece' ? records[0]?.traceability_code : '146390', description: 'Detalhe do alerta' },
  rows: decorateConsultationPieces(records), ...extra,
});
let client;
function Location() { const location = useLocation(); return <output aria-label="Página atual">{location.pathname}</output>; }
function content(props) {
  return <QueryClientProvider client={client}><MemoryRouter initialEntries={['/alertas-mes']}><Location /><MesAlertFullDetailDialog {...props} /></MemoryRouter></QueryClientProvider>;
}
function mount(props = {}) { return render(content({ target, onClose: vi.fn(), ...props })); }
beforeEach(() => {
  mock.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
  mock.auth.user = { id: 'operator', permission_version: 1, active: true };
  mock.load.mockReset().mockResolvedValue(snapshot());
  mock.canReplace.mockReset().mockResolvedValue(true); mock.request.mockReset().mockResolvedValue({success:true,requested_count:1,existing_count:0,results:[{success:true}]}); mock.invalidate.mockReset().mockResolvedValue(true);
  mock.pdf.mockReset().mockResolvedValue({ records: 1, printed: false });
  mock.labels.mockReset().mockResolvedValue({ records: 1, printed: true });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => { client.clear(); });

describe('MES full details inside the alert page', () => {
  it('mostra a cor da cava no detalhe da peça, como na etiqueta', async () => {
    mock.load.mockResolvedValue(snapshot([piece(1, { material: 'MDF GIANDUIA TRAMA 2F 2750X1840X18MM', color: 'COR CAVA MINT' })]));
    mount();
    expect(await screen.findByRole('heading', { name: 'Detalhes da peça' })).toBeVisible();
    const facts = within(screen.getByRole('dialog'));
    expect(facts.getByText('Cor da cava').nextElementSibling).toHaveTextContent('MINT');
    expect(facts.getByText('Cor / padrão').nextElementSibling).toHaveTextContent('GIANDUIA TRAMA');
  });
  it('sem cor da cava cadastrada, o detalhe informa que não há', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: 'Detalhes da peça' })).toBeVisible();
    expect(within(screen.getByRole('dialog')).getByText('Cor da cava').nextElementSibling).toHaveTextContent('Não informada');
  });
  it('renders the shared validated piece detail without changing routes or creating consultation links', async () => {
    const close = vi.fn(); mount({ onClose: close });
    expect(await screen.findByRole('heading', { name: 'Detalhes da peça' })).toBeVisible();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Material informado' })).toBeVisible();
    expect(dialog.getByRole('heading', { name: 'Roteiro e situação' })).toBeVisible();
    expect(dialog.getByRole('region', { name: 'Desenho da peça' })).toHaveTextContent('Desenho 00000001');
    expect(dialog.getByRole('group', { name: 'Lote da peça' })).toHaveTextContent('15921');
    expect(dialog.getByRole('group', { name: 'Usinagem da peça' })).toHaveTextContent('MOD.0001');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Página atual')).toHaveTextContent('/alertas-mes');
    expect(mock.load).toHaveBeenCalledWith(target, sectorId, expect.any(AbortSignal));
    await userEvent.click(dialog.getByRole('button', { name: 'Voltar ao alerta' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('paginates groups, keeps replacements available and returns to the same group after viewing a piece', async () => {
    const group = { kind: 'lot', id: lotId };
    mock.load.mockResolvedValue(snapshot(Array.from({ length: 52 }, (_, i) => piece(i + 1, { is_replacement: i === 51 })), group));
    mount({ target: group, clientLotId: lotId });
    await screen.findByText('Página 1 de 2');
    expect(screen.getByRole('button', { name: /00000001 · Painel 1 Pedido/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /00000051 · Painel 51/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Próximas peças' }));
    await userEvent.click(screen.getByRole('button', { name: /00000052 · Painel 52 Pedido 146390 · Reposição/ }));
    expect(screen.getByRole('heading', { name: 'Detalhes da peça' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Imprimir etiqueta', exact: true })).toBeDisabled();
    expect(screen.getByText(/A etiqueta de reposição deve ser emitida/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Relatório PDF da peça' }));
    expect(mock.pdf.mock.lastCall[0].snapshot.rows.map(row => row.id)).toEqual([uuid(52)]);
    expect(mock.pdf.mock.lastCall[0].filters.population).toBe('replacement');
    await userEvent.click(screen.getByRole('button', { name: 'Voltar às peças do alerta' }));
    expect(screen.getByText('Página 2 de 2')).toBeVisible();
    expect(screen.getByLabelText('Página atual')).toHaveTextContent('/alertas-mes');
  });

  it('searches group records without loading another snapshot or drawing every piece', async () => {
    const group = { kind: 'order', id: lotId };
    mock.load.mockResolvedValue(snapshot([piece(1), piece(2), piece(3)], group));
    mount({ target: group });
    const search = await screen.findByLabelText('Buscar peça no detalhamento do alerta');
    expect(screen.queryByRole('region', { name: 'Desenho da peça' })).not.toBeInTheDocument();
    await userEvent.type(search, 'mod.0003');
    expect(await screen.findByRole('button', { name: /00000003 · Painel 3/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /00000001 · Painel 1/ })).not.toBeInTheDocument();
    expect(mock.load).toHaveBeenCalledOnce();
  });

  it('offers an explicit retry after a read error without leaving the alert', async () => {
    mock.load.mockRejectedValueOnce(new Error('Conexão indisponível'));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('Conexão indisponível');
    expect(mock.load).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByRole('heading', { name: 'Detalhes da peça' })).toBeVisible();
    expect(mock.load).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Página atual')).toHaveTextContent('/alertas-mes');
  });

  it('keeps the canonical production-closed notice and the way back to the alert', async () => {
    mock.load.mockResolvedValue({ found: false, sector_id: sectorId, production_closed: true });
    const close = vi.fn(); mount({ onClose: close });
    expect(await screen.findByText('A produção deste registro já foi encerrada. O histórico do alerta permanece disponível.')).toBeVisible();
    expect(screen.queryByTestId('piece-details-content')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Voltar ao alerta' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['sector', () => snapshot([piece()], target, { sector_id: otherSector })],
    ['target', () => snapshot([piece()], { kind: 'piece', id: uuid(2) })],
    ['piece identity', () => snapshot([piece(2)])],
    ['piece count', () => snapshot([piece(), piece(2)])],
    ['lot context', () => snapshot([piece(1, { lot_id: otherLotId })])],
  ])('rejects a mismatched %s snapshot before rendering its detail', async (_, invalid) => {
    mock.load.mockResolvedValue(invalid()); mount({ clientLotId: lotId });
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível confirmar os detalhes deste alerta no setor e pedido atuais.');
    expect(screen.queryByTestId('piece-details-content')).not.toBeInTheDocument();
    expect(screen.queryByText('MDF Branco')).not.toBeInTheDocument();
  });

  it('rejects a foreign lot target before requesting its records', async () => {
    mount({ target: { kind: 'lot', id: otherLotId }, clientLotId: lotId });
    expect(await screen.findByRole('alert')).toHaveTextContent('Este lote não pertence ao pedido do alerta aberto.');
    expect(mock.load).not.toHaveBeenCalled();
  });

  it('discards an old-sector response and only renders the new generation snapshot', async () => {
    let finishOld; let finishNew;
    mock.load.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve; }));
    const props = { target, onClose: vi.fn() };
    const view = render(content(props));
    await waitFor(() => expect(mock.load).toHaveBeenCalledOnce());
    const oldSignal = mock.load.mock.calls[0][2];
    mock.workspace.context = { id: otherSector, generation: 2, name: 'Outro setor' };
    view.rerender(content(props));
    await waitFor(() => expect(mock.load).toHaveBeenCalledTimes(2));
    expect(oldSignal.aborted).toBe(true);
    await act(async () => finishOld(snapshot([piece(1, { piece_name: 'DADO ANTIGO' })])));
    expect(screen.queryByText('DADO ANTIGO')).not.toBeInTheDocument();
    expect(screen.queryByTestId('piece-details-content')).not.toBeInTheDocument();
    await act(async () => finishNew(snapshot([piece(1, { piece_name: 'DADO DO SETOR ATUAL' })], target, { sector_id: otherSector })));
    expect(await screen.findByText('DADO DO SETOR ATUAL')).toBeVisible();
  });

  it('uses a new cache scope when permissions change and removes the previous detail immediately', async () => {
    const props = { target, onClose: vi.fn() };
    const view = render(content(props));
    await screen.findByRole('heading', { name: 'Detalhes da peça' });
    mock.load.mockImplementationOnce(() => new Promise(() => {}));
    mock.auth.user = { id: 'other-operator', permission_version: 2, active: true };
    view.rerender(content(props));
    await waitFor(() => expect(mock.load).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('piece-details-content')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Carregando detalhamento completo');
  });

  it('blocks reads for inactive users and cancels a pending read when the dialog unmounts', async () => {
    mock.auth.user.active = false;
    const props = { target, onClose: vi.fn() };
    const view = render(content(props));
    expect(screen.getByRole('alert')).toHaveTextContent('Selecione um setor autorizado');
    expect(mock.load).not.toHaveBeenCalled();
    mock.auth.user.active = true;
    mock.load.mockImplementationOnce(() => new Promise(() => {}));
    view.rerender(content(props));
    await waitFor(() => expect(mock.load).toHaveBeenCalledOnce());
    const signal = mock.load.mock.calls[0][2];
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('exports just the displayed original piece through the validated PDF and label functions', async () => {
    mount(); await screen.findByRole('heading', { name: 'Detalhes da peça' });
    await userEvent.click(screen.getByRole('button', { name: 'Relatório PDF da peça' }));
    expect(mock.pdf).toHaveBeenCalledWith(expect.objectContaining({ sector: mock.workspace.context, filters: { category: 'all', status: 'all', population: 'original' } }), { print: false });
    expect(mock.pdf.mock.lastCall[0].snapshot.rows.map(row => row.id)).toEqual([uuid(1)]);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir relatório da peça' }));
    expect(mock.pdf.mock.lastCall[1]).toEqual({ print: true });
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
    expect(mock.labels).toHaveBeenCalledWith(expect.objectContaining({ sector: mock.workspace.context }), { start: 1, end: 1, print: true, feedOrientation: 'wide' });
    expect(mock.labels.mock.lastCall[0].snapshot.rows.map(row => row.id)).toEqual([uuid(1)]);
    expect(await screen.findByRole('status')).toHaveTextContent('Etiqueta 105 × 90 mm');
  });

  it('blocks duplicate exports and recovers the actions after a generation error', async () => {
    let reject;
    mock.pdf.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    mount(); await screen.findByRole('heading', { name: 'Detalhes da peça' });
    const download = screen.getByRole('button', { name: 'Relatório PDF da peça' });
    await userEvent.dblClick(download);
    expect(mock.pdf).toHaveBeenCalledOnce();
    expect(download).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Imprimir etiqueta', exact: true })).toBeDisabled();
    await act(async () => reject(new Error('Não foi possível gerar o PDF')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gerar o PDF');
    expect(download).toBeEnabled();
  });
});


describe('opt-in actions in the reference piece modal',()=>{
  const reference=()=>({pieceDialogClassName:CONSULTATION_PIECE_DIALOG_CLASS});
  const openRequest=async()=>{await userEvent.click(await screen.findByRole('button',{name:'Enviar peça para reposição'}));return screen.getByRole('form',{name:'Confirmar reposição desta peça'});};
  it('keeps the legacy host unchanged and requests no replacement permission unless opted in',async()=>{
    mount();await screen.findByRole('heading',{name:'Detalhes da peça'});
    expect(mock.canReplace).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Enviar peça para reposição'})).not.toBeInTheDocument();
  });
  it('opens the canonical workflow only after confirmation and refreshes the snapshot after the server response',async()=>{
    mock.auth.user.role='admin';mount(reference());
    const form=await openRequest();expect(mock.request).not.toHaveBeenCalled();
    const reason=within(form).getByRole('textbox',{name:'Motivo da reposição'});await userEvent.clear(reason);
    expect(within(form).getByRole('button',{name:'Confirmar envio para reposição'})).toBeDisabled();
    await userEvent.type(reason,'Avaria conferida nesta peça');
    await userEvent.click(within(form).getByRole('button',{name:'Confirmar envio para reposição'}));
    expect(mock.request).toHaveBeenCalledExactlyOnceWith({sector:mock.workspace.context,kind:'piece',targetId:uuid(1),pieceIds:[uuid(1)],reason:'Avaria conferida nesta peça'});
    expect(await screen.findByRole('status')).toHaveTextContent('1 reposição(ões) solicitada(s). 0 já estava(m) em reposição');
    await waitFor(()=>expect(mock.load).toHaveBeenCalledTimes(2));expect(mock.invalidate).toHaveBeenCalledOnce();
  });
  it('coalesces repeated submits and suppresses a late response after the user changes',async()=>{
    let finish;mock.auth.user.role='admin';mock.request.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const props={...reference(),target,onClose:vi.fn()};const view=render(content(props));const form=await openRequest();
    fireEvent.submit(form);fireEvent.submit(form);expect(mock.request).toHaveBeenCalledOnce();
    expect(screen.getByRole('button',{name:'Fechar detalhes'})).toBeDisabled();
    await userEvent.click(screen.getByRole('link',{name:'Abrir na Rastreabilidade'}));expect(props.onClose).not.toHaveBeenCalled();expect(screen.getByLabelText('Página atual')).toHaveTextContent('/alertas-mes');
    mock.auth.user={id:'other-account',role:'admin',permission_version:2,active:true};view.rerender(content(props));
    await act(async()=>finish({success:true,requested_count:1,existing_count:0,results:[{success:true}]}));
    expect(screen.queryByText(/1 reposição\(ões\) solicitada/)).not.toBeInTheDocument();expect(mock.request).toHaveBeenCalledOnce();
  });
  it('does not retry an uncertain mutation and keeps exports fenced until a canonical read completes',async()=>{
    let finishRead;mock.auth.user.role='admin';mock.request.mockRejectedValueOnce(new Error('Resposta de reposição não confirmada'));
    mock.load.mockResolvedValueOnce(snapshot()).mockImplementationOnce(()=>new Promise(resolve=>{finishRead=resolve;}));
    mount(reference());const form=await openRequest();await userEvent.click(within(form).getByRole('button',{name:'Confirmar envio para reposição'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Resposta de reposição não confirmada');
    expect(screen.getByRole('button',{name:'Relatório PDF da peça'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Fechar detalhes'})).toBeEnabled();expect(mock.request).toHaveBeenCalledOnce();
    await act(async()=>finishRead(snapshot()));await waitFor(()=>expect(screen.getByRole('button',{name:'Relatório PDF da peça'})).toBeEnabled());
    expect(mock.request).toHaveBeenCalledOnce();
  });
  it('respects denied route and server permissions for replacement and traceability actions',async()=>{
    mock.auth.user={...mock.auth.user,role:'operator',permissions:{view_replacements:false,view_traceability:false}};mount(reference());
    await screen.findByRole('heading',{name:'Detalhes da peça'});
    expect(screen.queryByRole('button',{name:'Enviar peça para reposição'})).not.toBeInTheDocument();
    expect(screen.queryByRole('link',{name:'Abrir na Rastreabilidade'})).not.toBeInTheDocument();expect(mock.canReplace).not.toHaveBeenCalled();
  });
  it('keeps traceability navigation real and closes the host before following the current physical code',async()=>{
    mock.auth.user.role='admin';mock.canReplace.mockResolvedValue(false);const close=vi.fn();mount({...reference(),onClose:close});
    const link=await screen.findByRole('link',{name:'Abrir na Rastreabilidade'});expect(link).toHaveAttribute('href','/rastreabilidade?tab=search&q=00000001');
    await userEvent.click(link);expect(close).toHaveBeenCalledOnce();expect(screen.getByLabelText('Página atual')).toHaveTextContent('/rastreabilidade');expect(mock.request).not.toHaveBeenCalled();
  });
});
