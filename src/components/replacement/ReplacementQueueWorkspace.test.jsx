import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ context: vi.fn(), drawing: vi.fn() }));
vi.mock('@/lib/replacementCanonicalService', () => ({ getCanonicalReplacementOrder: mocks.context }));
vi.mock('@/lib/replacementPieceDrawingService', () => ({ loadReplacementPieceDrawing: mocks.drawing }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-lsm', generation: 1 } }) }));
vi.mock('@/components/replacement/ReplacementLabelPreviewModal', () => ({ default: () => <div>Impressão solicitada</div> }));
import ReplacementQueueWorkspace from './ReplacementQueueWorkspace';
const records = [0,1].map(n => ({ id: `o${n}`, replacement_order_id: `o${n}`, replacement_code: `REP-${n}`, canonical_barcode: `1009311${n+6}`, general_lot_code: '15921', order_number: '146390', status: 'released', current_step: 'edge', completed_steps: ['cut'], route_steps: ['cut','edge'], original_piece: { id: `p${n}`, traceability_code: `1009311${n+6}`, piece_code: 'FUN01.000232339', machining_side_a: 'SHARED_PROGRAM_A', machining_side_b: 'SHARED_PROGRAM_B', piece_name: `FUNDO ${n}`, length: 2500, width: 986.5, thickness: 6, material: 'MDF OFF WHITE 2750X1850X6MM' } }));
beforeEach(() => { cleanup(); mocks.context.mockImplementation(async id => records.find(row => row.id === id)); mocks.drawing.mockResolvedValue({ label: null, warnings: [] }); });
describe('ficha de reposição na própria página', () => {
  it('filtra pelo nome parcial sem acentos usando o seletor Nome da peça', async () => {
    const named = records.map((row,i) => ({ ...row, original_piece: { ...row.original_piece, piece_name: i === 0 ? 'RÉGUA DE ACABAMENTO' : 'PORTA' } }));
    mocks.context.mockImplementation(async id => named.find(row => row.id === id));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: named }} /></QueryClientProvider>);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Pesquisar reposição por'),'name');
    await user.type(screen.getByLabelText('Busca de peças para reposição'),'regua');
    expect(within(screen.getByRole('complementary')).getAllByRole('button')).toHaveLength(1);
    expect(await screen.findByRole('heading',{name:'RÉGUA DE ACABAMENTO',exact:true})).toBeInTheDocument();
    expect(within(screen.getByRole('complementary')).queryByText('PORTA')).not.toBeInTheDocument();
    client.clear();
  });
  it('mostra solicitações pendentes automaticamente quando ainda não há peças liberadas', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: [], awaiting_release: [{ ...records[0], status: 'requested' }], summary: { awaiting_release: 250 } }} /></QueryClientProvider>);
    expect(await screen.findByRole('heading', { name: 'FUNDO 0', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Solicitadas · aguardando liberação 1/ })).toHaveAttribute('aria-pressed','true');
    const notice = screen.getByText(/Estas peças já têm solicitação de reposição/);
    expect(notice).toHaveTextContent('aguardam aprovação/liberação para produzir');
    expect(notice).toHaveTextContent('Exibindo 1 de 250 solicitações');
    expect(screen.queryByRole('button', { name: /Aprovar|Liberar|Dar baixa/ })).not.toBeInTheDocument();
    client.clear();
  });
  it('mostra só a peça selecionada, avisa esquema não oficial e permite selecionar outra com a mesma usinagem', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: [{ ...records[0], pcp_order_load_code: '00424614' }, records[1]] }} /></QueryClientProvider>);
    const first = await screen.findByRole('heading', { name: 'FUNDO 0', exact: true });
    expect(first).toBeInTheDocument();
    expect(within(screen.getByRole('complementary')).getByRole('button', { name: /REP-0.*Carga 00424614/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Detalhes da peça de reposição' })).getByText('00424614')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('DESENHO NÃO OFICIAL')).toBeInTheDocument();
    expect(screen.getByText('6 mm')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Pesquisar reposição por'),'machining');
    await user.type(screen.getByLabelText('Busca de peças para reposição'),'SHARED_PROGRAM_A');
    expect(within(screen.getByRole('complementary')).getAllByRole('button')).toHaveLength(2);
    await user.click(within(screen.getByRole('complementary')).getByRole('button', { name: /REP-1/ }));
    expect(await screen.findByRole('heading',{name:'FUNDO 1',exact:true})).toBeInTheDocument();
    expect(screen.queryByRole('heading',{name:'FUNDO 0',exact:true})).not.toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'Imprimir etiqueta da peça'}));
    expect(screen.getByText('Impressão solicitada')).toBeInTheDocument();
    client.clear();
  });
  it('apresenta dimensões da coluna L e os programas A/P e B/Q da origem exata', async () => {
    const cells = Array(33).fill(''); cells[11] = 'FUNDO 2600X990X8X990MM'; cells[15] = 'FUN01023A'; cells[16] = 'FUN01023B';
    mocks.drawing.mockResolvedValue({ label: null, warnings: [], source: { raw_cells: cells } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: records }} /></QueryClientProvider>);
    expect(await screen.findByText('FUN01023A')).toBeInTheDocument();
    expect(screen.getByText('FUN01023B')).toBeInTheDocument();
    expect(screen.getByText('8 mm')).toBeInTheDocument();
    expect(screen.getByText(/Base: descrição do item/)).toBeInTheDocument();
    expect(screen.queryByText('6 mm')).not.toBeInTheDocument();
    client.clear();
  });

  it('permite navegar nas solicitações além da primeira página e mantém o total autorizado', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onPendingPageChange = vi.fn();
    const queue = { available: [], awaiting_release: [records[0]], summary: { awaiting_release: 759 },
      awaiting_release_page: { offset: 0, limit: 50, total: 759, has_more: true, search: null, search_mode: 'all' } };
    const view = render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={queue} pendingOffset={0} onPendingPageChange={onPendingPageChange} /></QueryClientProvider>);
    expect(await screen.findByRole('heading', { name: 'FUNDO 0', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Solicitadas · aguardando liberação 759/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/de 759 solicitações encontradas/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(onPendingPageChange).toHaveBeenLastCalledWith(50);
    const next = { ...queue, awaiting_release: [records[1]], awaiting_release_page: { ...queue.awaiting_release_page, offset: 50 } };
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={next} pendingOffset={50} onPendingPageChange={onPendingPageChange} /></QueryClientProvider>);
    expect(await screen.findByRole('heading', { name: 'FUNDO 1', exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'FUNDO 0', exact: true })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(onPendingPageChange).toHaveBeenLastCalledWith(0);
    const last = { ...next, awaiting_release_page: { ...next.awaiting_release_page, offset: 750, has_more: false } };
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={last} pendingOffset={750} onPendingPageChange={onPendingPageChange} /></QueryClientProvider>);
    expect(screen.getByRole('button', { name: 'Próxima' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeEnabled();
    const shrunk = { ...last, awaiting_release: [], awaiting_release_page: { ...last.awaiting_release_page, total: 700 } };
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={shrunk} pendingOffset={750} onPendingPageChange={onPendingPageChange} /></QueryClientProvider>);
    expect(screen.getByText(/Nenhuma solicitação nesta página. Volte à página anterior./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeEnabled();
    client.clear();
  });

  it('pesquisa todas as solicitações no servidor e não refiltra a página recebida', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onSearchChange = vi.fn();
    const queue = { available: [], awaiting_release: [records[0]], summary: { awaiting_release: 759 },
      awaiting_release_page: { offset: 0, limit: 50, total: 759, has_more: true, search: '', search_mode: 'all' } };
    const view = render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={queue} onSearchChange={onSearchChange} /></QueryClientProvider>);
    expect(await screen.findByRole('heading', { name: 'FUNDO 0', exact: true })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Busca de peças para reposição'), 'defeito oculto');
    expect(onSearchChange).toHaveBeenLastCalledWith({ search: 'defeito oculto', searchMode: 'all' });
    expect(screen.queryByRole('heading', { name: 'FUNDO 0', exact: true })).not.toBeInTheDocument();
    expect(screen.getByText('Carregando peças…')).toBeInTheDocument();
    const found = { ...queue, awaiting_release: [{ ...records[1], reason: 'defeito oculto' }],
      awaiting_release_page: { ...queue.awaiting_release_page, total: 1, has_more: false, search: 'defeito oculto' } };
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={found} onSearchChange={onSearchChange} /></QueryClientProvider>);
    // The server may match an authorized field such as the rejection reason.
    // Local filtering of the returned display fields would lose that match.
    expect(await screen.findByRole('heading', { name: 'FUNDO 1', exact: true })).toBeInTheDocument();
    expect(screen.getByText(/de 1 solicitações encontradas. Total da célula: 759/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Pesquisar reposição por'), 'name');
    expect(onSearchChange).toHaveBeenLastCalledWith({ search: 'defeito oculto', searchMode: 'name' });
    expect(screen.queryByRole('heading', { name: 'FUNDO 1', exact: true })).not.toBeInTheDocument();
    client.clear();
  });

  it('mantém o grupo solicitado quando a busca não encontra peças e bloqueia paginação durante carga', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queue = { available: [], awaiting_release: [], summary: { awaiting_release: 759 },
      awaiting_release_page: { offset: 0, limit: 50, total: 0, has_more: false, search: '', search_mode: 'all' } };
    const view = render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={queue} onPendingPageChange={vi.fn()} /></QueryClientProvider>);
    expect(screen.getByRole('button', { name: /Solicitadas · aguardando liberação 759/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Nenhuma peça corresponde à busca neste grupo.')).toBeInTheDocument();
    expect(screen.getByText(/Nenhuma solicitação encontrada nesta busca/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Próxima' })).toBeDisabled();
    const pending = { ...queue, awaiting_release: [records[0]], awaiting_release_page: { ...queue.awaiting_release_page, offset: 50, total: 759, has_more: true } };
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={pending} pendingOffset={50} loading onPendingPageChange={vi.fn()} /></QueryClientProvider>);
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Próxima' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Aprovar|Liberar|Dar baixa/ })).not.toBeInTheDocument();
    client.clear();
  });

  it('mostra cards dos lotes em ordem de prioridade, filtra o lote no servidor e oferece "Mostrar todas"', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onPendingLotChange = vi.fn(); const onPendingShowAllChange = vi.fn(); const onPendingPageChange = vi.fn();
    const rows = [['16081', 'PORTA A'], ['15990', 'FUNDO B'], ['16081', 'PORTA C'], ['16200', 'LATERAL D']].map(([lot, name], n) => ({
      ...records[0], id: `q${n}`, replacement_order_id: `q${n}`, replacement_code: `REP-Q${n}`, status: 'requested', general_lot_code: lot,
      original_piece: { ...records[0].original_piece, id: `qp${n}`, piece_name: name } }));
    const page = { offset: 0, limit: 50, total: 1241, has_more: true, search: '', search_mode: 'all' };
    const props = { pendingOffset: 0, pendingLimit: 50, onPendingLotChange, onPendingShowAllChange, onPendingPageChange };
    const view = render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: [], awaiting_release: rows, summary: { awaiting_release: 1241 }, awaiting_release_page: page }} {...props} /></QueryClientProvider>);
    const lots = screen.getByRole('group', { name: 'Lotes com peças para produzir' });
    expect(within(lots).getAllByRole('button').map(button => button.textContent)).toEqual(['Todos os lotes', '160812 peça(s)', '159901 peça(s)', '162001 peça(s)']);
    expect(screen.getByText(/Contagem nas 4 solicitações mais antigas carregadas/)).toBeInTheDocument();
    const aside = screen.getByRole('complementary');
    expect(within(aside).getAllByRole('button').map(button => button.textContent.match(/^\d+º/)[0])).toEqual(['1º', '2º', '3º', '4º']);
    await userEvent.selectOptions(screen.getByLabelText('Ordem de prioridade da fila'), 'lot');
    expect(within(aside).getAllByRole('button').map(button => button.textContent.match(/REP-Q\d/)[0])).toEqual(['REP-Q0', 'REP-Q2', 'REP-Q1', 'REP-Q3']);
    expect(within(aside).getByText('Lote 16081 · 2 peça(s)')).toBeInTheDocument();
    const nav = screen.getByRole('group', { name: 'Mais solicitações' });
    expect(nav).toHaveTextContent('Fim da lista: 1–4 de 1241 solicitações. Há mais peças para produzir.');
    await userEvent.click(within(nav).getByRole('button', { name: 'Próximas 50' }));
    expect(onPendingPageChange).toHaveBeenLastCalledWith(50);
    await userEvent.click(within(nav).getByRole('button', { name: 'Mostrar todas (1241)' }));
    expect(onPendingShowAllChange).toHaveBeenLastCalledWith(true);
    await userEvent.click(within(lots).getByRole('button', { name: 'Lote 16081: 2 peça(s)' }));
    expect(onPendingLotChange).toHaveBeenLastCalledWith('16081');
    // The server answers with every request of the lot (search mode "lot"); other lots stay as cards.
    const lotRows = [rows[0], rows[2], { ...rows[0], id: 'q9', replacement_order_id: 'q9', replacement_code: 'REP-Q9' }, { ...rows[3], general_lot_code: '160811' }];
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: [], awaiting_release: lotRows, summary: { awaiting_release: 1241 }, awaiting_release_page: { ...page, total: 4, has_more: false, search: '16081', search_mode: 'lot' } }} {...props} pendingLot="16081" /></QueryClientProvider>);
    expect(await screen.findByText(/3 peça\(s\) · Lote 16081/)).toBeInTheDocument();
    expect(within(screen.getByRole('complementary')).getAllByRole('button')).toHaveLength(3);
    expect(within(screen.getByRole('group', { name: 'Lotes com peças para produzir' })).getByRole('button', { name: 'Lote 16081: 2 peça(s)' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('group', { name: 'Lotes com peças para produzir' })).getByRole('button', { name: 'Lote 15990: 1 peça(s)' })).toBeInTheDocument();
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: [], awaiting_release: rows, summary: { awaiting_release: 1241 }, awaiting_release_page: { ...page, limit: 5000, total: 4, has_more: false } }} {...props} pendingLimit={5000} pendingShowAll /></QueryClientProvider>);
    expect(screen.getByText(/Exibindo todas as 4 solicitações encontradas/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Mostrar 50 por vez' })[0]);
    expect(onPendingShowAllChange).toHaveBeenLastCalledWith(false);
    client.clear();
  });

  it('filtra lote localmente nas peças disponíveis', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const available = records.map((row, n) => ({ ...row, general_lot_code: n ? '200' : '100' }));
    render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available }} /></QueryClientProvider>);
    expect(within(screen.getByRole('complementary')).getAllByRole('button')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Lote 200: 1 peça(s)' }));
    expect(within(screen.getByRole('complementary')).getAllByRole('button')).toHaveLength(1);
    expect(await screen.findByRole('heading', { name: 'FUNDO 1', exact: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Todos os lotes' }));
    expect(within(screen.getByRole('complementary')).getAllByRole('button')).toHaveLength(2);
    client.clear();
  });

  it('consulta novamente os detalhes quando muda o escopo operacional ou a versão de permissões', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queue = { available: [records[0]] };
    const view = render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={queue} detailScope="account-a:permissions-1" /></QueryClientProvider>);
    expect(await screen.findByRole('heading', { name: 'FUNDO 0', exact: true })).toBeInTheDocument();
    expect(mocks.context).toHaveBeenCalledTimes(1);
    let resolveFresh;
    mocks.context.mockImplementationOnce(() => new Promise(resolve => { resolveFresh = resolve; }));
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={queue} detailScope="account-a:permissions-2" /></QueryClientProvider>);
    expect(screen.getByText('Carregando dados da peça…')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'FUNDO 0', exact: true })).not.toBeInTheDocument();
    await act(async () => resolveFresh({ ...records[0], original_piece: { ...records[0].original_piece, piece_name: 'Ficha renovada' } }));
    expect(await screen.findByRole('heading', { name: 'Ficha renovada', exact: true })).toBeInTheDocument();
    expect(mocks.context).toHaveBeenCalledTimes(2);
    client.clear();
  });
});

describe('Posto de Reposição: ficha e coleta na própria página', () => {
  it('usa o grupo dos indicadores, mostra a coleta acima da ficha e a ficha completa sem modal', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const scanBar = ({ selected, rank }) => <p>Coleta: {selected ? `${selected.replacement_code} · ${rank}º` : 'sem peça'}</p>;
    const view = render(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: records, completed: [] }} stationLayout group="available" renderScanBar={scanBar} autoReprintReason="Reimpressão no Posto de Reposição" /></QueryClientProvider>);
    expect(screen.getByText('Coleta: REP-0 · 1º')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Grupos da fila de reposição' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'FUNDO 0', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Informações de corte' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Desenho da peça' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Roteiro e situação' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Visualização da peça' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Detalhes e 3D/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: /REP-1/ }));
    expect(screen.getByText('Coleta: REP-1 · 2º')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'FUNDO 1', exact: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    expect(screen.getByText('Impressão solicitada')).toBeInTheDocument();
    view.rerender(<QueryClientProvider client={client}><ReplacementQueueWorkspace queue={{ available: records, completed: [] }} stationLayout group="completed" renderScanBar={scanBar} /></QueryClientProvider>);
    expect(screen.getByText('Coleta: sem peça')).toBeInTheDocument();
    expect(screen.getByText('Nenhuma peça corresponde à busca neste grupo.')).toBeInTheDocument();
    client.clear();
  });
});
