import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PieceAssemblyPanel from './PieceAssemblyPanel';

const mocks = vi.hoisted(() => ({ order: vi.fn(), rows: [], scene: vi.fn() }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: false }) }));
vi.mock('@/lib/orderConsultationService', () => ({ loadPieceLabelSources: async () => mocks.rows, loadPieceOrder: mocks.order }));
vi.mock('@/lib/consultationDrawingService', () => ({ CONSULTATION_DRAWING_CACHE: {}, consultationDrawingKey: piece => ['drawing', piece.id, 0], loadConsultationPieceDrawing: async () => ({}) }));
vi.mock('@/lib/replacementPieceDrawingService', () => ({ loadReplacementPieceDrawing: async () => ({}) }));
vi.mock('@/lib/pieceAssemblyService', () => ({ assemblyWorkspace: async () => ({}) }));
vi.mock('@/lib/pieceTechnicalService', () => ({ technicalWorkspace: async () => null, loadPieceDrawingReferences: async () => ({ references: [] }) }));
vi.mock('./PieceSourceEvidence', () => ({ default: () => null }));
vi.mock('./PieceScene', () => ({ default: props => { mocks.scene(props); return <div data-testid="cena">{props.sidebarTop}</div>; } }));

const sector = { id: 'setor', accountId: 'conta', generation: 1 }, code = n => String(20000000 + n);
const make = (n, item, name, dims) => { const raw_cells = Array(34).fill(''); Object.assign(raw_cells, { 1: 'CLIENTE EXEMPLO - SALA', 5: String(dims[0]), 6: String(dims[1]), 7: String(dims[2]), 10: 'MDF BRANCO TX 2F', 11: name, 18: '0', 26: 'CORTAR-BORDEAR', 28: '77', 31: String(item) });
  return [{ id: `p${n}`, traceability_code: code(n), pcp_import_batch_id: 'b', production_order_id: 'o', piece_name: name, material: 'MDF BRANCO TX 2F', width: dims[0], height: dims[1], thickness: dims[2] }, { batch_id: 'b', barcode_normalized: code(n), row_number: n, raw_cells }]; };
const all = [make(1, 7, 'PAINEL GALLARDO LEGER 6MM 816X406X6', [816, 406, 6]), make(2, 7, 'PAINEL GALLARDO LEGER 15MM 816X406X15', [816, 406, 15]),
  make(3, 20, 'LATERAL ESQUERDA 820X500X15', [820, 500, 15]), make(4, 20, 'LATERAL DIREITA 820X500X15', [820, 500, 15]), make(5, 20, 'BASE INFERIOR 380X500X15', [380, 500, 15])];
const reply = list => ({ pieces: list.map(x => x[0]), rowByCode: new Map(list.map(x => [x[1].barcode_normalized, x[1]])), load: 'C9' });
const last = () => mocks.scene.mock.calls.at(-1)[0];
let client;
const mount = piece => render(<QueryClientProvider client={client}><PieceAssemblyPanel piece={piece} sector={sector} /></QueryClientProvider>);

beforeEach(() => { client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); mocks.scene.mockClear(); mocks.order.mockReset().mockImplementation(async () => reply(all)); mocks.rows = [all[0][1]]; });
afterEach(() => { cleanup(); client.clear(); });

describe('módulo montado na tela da peça', () => {
  it('só busca o pedido depois do clique e destaca a peça aberta no móvel', async () => {
    const user = userEvent.setup(); mount(all[0][0]);
    const button = await screen.findByRole('button', { name: 'Módulo montado' });
    expect(mocks.order).not.toHaveBeenCalled();
    await user.click(button);
    expect(await screen.findByText('CLIENTE EXEMPLO - SALA · pedido 77 · carga C9')).toBeTruthy();
    expect(mocks.order).toHaveBeenCalledTimes(1);
    expect(last().parts).toHaveLength(5);
    expect(last().selectedId).toBe('p1');
    // Trocar de vista usa o que já foi lido.
    await user.click(screen.getByRole('button', { name: 'Ambiente' })); await user.click(screen.getByRole('button', { name: 'Módulo explodido' }));
    expect(mocks.order).toHaveBeenCalledTimes(1);
  });

  it('Produto montado junta a moldura com a chapa lisa e explode', async () => {
    const user = userEvent.setup(); mount(all[0][0]);
    await user.click(await screen.findByRole('button', { name: 'Produto montado' }));
    expect(await screen.findByText(/Produto pronto com 816 × 406 mm e 21 mm de espessura/)).toBeTruthy();
    expect(screen.getByText(/Vira um produto só, com 2 peças do item 7/)).toBeTruthy();
    expect(last().parts.map(part => part.piece.id)).toEqual(['p2', 'p1']);
    await user.click(screen.getByRole('button', { name: 'Explodir' }));
    expect(screen.getByText(/Separação das peças · 220 mm/)).toBeTruthy();
  });

  it('com uma etiqueta só do produto, diz o que falta em vez de "Produto pronto"', async () => {
    mocks.order.mockImplementation(async () => reply([all[0], ...all.slice(2)]));
    const user = userEvent.setup(); mount(all[0][0]);
    await user.click(await screen.findByRole('button', { name: 'Produto montado' }));
    expect(await screen.findByText('Produto incompleto: falta no pedido a chapa lisa de trás. O que não tem etiqueta aparece só como ilustração.')).toBeTruthy();
    expect(screen.queryByText(/Produto pronto/)).toBeNull();
    // Sem giro da montagem: o visualizador já põe em pé a peça que está sozinha.
    expect(last().parts).toHaveLength(1); expect(last().parts[0]).toMatchObject({ position: [0, 0, 0], rotation: [0, 0, 0] });
  });

  it('prateleira comum não oferece Produto montado; sem caixa, explica em vez de inventar', async () => {
    const [lonely, row] = make(9, 90, 'PRATELEIRA MOVEL 600X300X15', [600, 300, 15]); mocks.rows = [row]; mocks.order.mockImplementation(async () => reply([...all.slice(2), [lonely, row]]));
    const user = userEvent.setup(); mount(lonely);
    await user.click(await screen.findByRole('button', { name: 'Módulo montado' }));
    expect(await screen.findByText(/não tem uma caixa/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Produto montado' })).toBeNull();
    expect(last().parts).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Ambiente' }));
    expect(await screen.findByText(/1 módulo deste pedido/)).toBeTruthy();
    expect(last().parts.map(part => part.piece.id)).toContain('p9');
  });

  it('pedido sem nenhum móvel: avisa no módulo e no ambiente, sem "0 módulos"', async () => {
    const [door, row] = make(9, 90, 'PAINEL PTA 736X630X18', [736, 630, 18]), side = make(10, 91, 'LATERAL DIREITA 634X463X15', [634, 463, 15]), base = make(11, 92, 'BASE INFERIOR 739X463X15', [739, 463, 15]);
    mocks.rows = [row]; mocks.order.mockImplementation(async () => reply([[door, row], side, base]));
    const user = userEvent.setup(); mount(door);
    await user.click(await screen.findByRole('button', { name: 'Módulo montado' }));
    expect(await screen.findByText(/Nenhum móvel foi reconhecido neste pedido/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Ambiente' }));
    expect(screen.getByText(/Nenhum móvel foi reconhecido neste pedido/)).toBeTruthy();
    expect(screen.queryByText(/0 módulos/)).toBeNull();
    expect(last().parts).toHaveLength(1);
  });

  it('erro da consulta aparece e a peça continua na tela', async () => {
    mocks.order.mockRejectedValue(new Error('Pedido com mais de 800 peças; a montagem não é exibida.'));
    const user = userEvent.setup(); mount(all[0][0]);
    await user.click(await screen.findByRole('button', { name: 'Módulo montado' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/mais de 800 peças/));
    expect(last().parts).toHaveLength(1);
  });
});
