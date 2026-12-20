import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';

const mocks = vi.hoisted(() => ({
  queue: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), clear: vi.fn(), flush: vi.fn(), enqueue: vi.fn(), processNow: vi.fn(),
  session: null, user: null, context: null, workspaceProps: null,
}));
vi.mock('@/hooks/useOperatorSession', () => ({ useOperatorSession: () => mocks.session }));
vi.mock('@/hooks/useCollectionQueue', () => ({ useCollectionQueue: () => ({ stats: { pending: 0, processing: 0, error: 0 }, flushing: false,
  enqueue: mocks.enqueue, flush: mocks.flush, processNow: mocks.processNow, retryQueueErrors: vi.fn(),
}) }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.context }) }));
vi.mock('@/lib/operatorSessionService', () => ({ clearOperatorSession: mocks.clear, detachOperatorSession: vi.fn(), getDeviceId: () => 'device' }));
vi.mock('@/lib/replacementService', () => ({ getReplacementStationQueue: mocks.queue, STATION_PENDING_ALL_LIMIT: 5000,
  subscribeToReplacementCell: mocks.subscribe, unsubscribeFromReplacementCell: mocks.unsubscribe,
}));
vi.mock('@/lib/collectionEventDispatcher', () => ({ COLLECTION_EVENT_KINDS: { REPLACEMENT_STAGE: 'replacement_stage' }, dispatchCollectionEvent: vi.fn() }));
vi.mock('@/components/entry/OperationalLoginGate', () => ({ default: ({ children }) => children }));
vi.mock('@/components/replacement/ReplacementQueueWorkspace', () => ({ default: props => {
  mocks.workspaceProps = props;
  const { queue, loading } = props;
  return <section aria-label="Fila em teste">
    {loading && <p>Carregando fila</p>}{queue.available.map(row => <p key={row.id}>{row.name}</p>)}
    {queue.awaiting_release?.map(row => <p key={row.id}>{row.name}</p>)}
  </section>;
} }));
import ReplacementStationPage from './ReplacementStationPage';

const snapshot = (name = 'Peça disponível') => ({ success: true, available: [{ id: name, name }], awaiting_release: [], on_way: [], completed: [], summary: { available: 1 } });
const app = (strict = false) => strict ? <StrictMode><MemoryRouter><ReplacementStationPage /></MemoryRouter></StrictMode> : <MemoryRouter><ReplacementStationPage /></MemoryRouter>;
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }
beforeEach(() => {
  mocks.session = { token: 'session-a', selectedCellId: 'cell-a', selectedCellName: 'Corte', selectedMachineId: 'machine-a', selectedMachineName: 'Máquina A',
    operatorName: 'Operador A', registration: '001', shift: '1', cells: [], machines: [], logout: vi.fn(), setContext: vi.fn() };
  mocks.user = { id: 'account-a', permission_version: 1 };
  mocks.context = { id: 'sector-a', generation: 1 };
  mocks.workspaceProps = null;
  mocks.queue.mockReset().mockResolvedValue(snapshot());
  mocks.subscribe.mockReset().mockReturnValue({ id: 'channel' });
  mocks.unsubscribe.mockReset();
  mocks.clear.mockReset().mockResolvedValue(undefined);
  mocks.flush.mockReset();
  mocks.enqueue.mockReset();
  mocks.processNow.mockReset();
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('atualização e escopo da fila do posto', () => {
  it('exibe a fila após o ciclo de efeitos do StrictMode', async () => {
    render(app(true));
    expect(await screen.findByText('Peça disponível')).toBeInTheDocument();
    expect(mocks.queue).toHaveBeenCalled();
    expect(mocks.queue.mock.lastCall[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('destaca as solicitações pendentes mesmo quando também existe uma peça disponível', async () => {
    mocks.queue.mockResolvedValueOnce({ ...snapshot(), awaiting_release: [{ id: 'pending', name: 'Peça aguardando liberação' }], summary: { available: 1, awaiting_release: 759 } });
    render(app());
    expect(await screen.findByText('Peça aguardando liberação')).toBeInTheDocument();
    expect(screen.getByText('Solicitadas')).toBeInTheDocument();
    expect(screen.getByText('759')).toBeInTheDocument();
    expect(screen.getByText('Aguardando aprovação/liberação')).toBeInTheDocument();
  });

  it('coalesce atualização manual, reconexão e broadcast enquanto a leitura está pendente', async () => {
    let resolve;
    mocks.queue.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    render(app());
    await waitFor(() => expect(mocks.queue).toHaveBeenCalledOnce());
    fireEvent(window, new Event('online'));
    act(() => mocks.subscribe.mock.lastCall[0].onMessage({ payload: {} }));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar fila' }));
    expect(mocks.queue).toHaveBeenCalledOnce();
    await act(async () => resolve(snapshot()));
    expect(screen.getByText('Peça disponível')).toBeInTheDocument();
  });

  it('consulta a próxima página no servidor e não a redefine após os primeiros 300 ms', async () => {
    vi.useFakeTimers();
    render(app());
    await settle();
    expect(mocks.queue).toHaveBeenCalledOnce();
    expect(mocks.queue.mock.lastCall[1]).toMatchObject({ pendingLimit: 50, pendingOffset: 0, search: null, searchMode: 'all' });
    await act(async () => mocks.workspaceProps.onPendingPageChange(50));
    await settle();
    expect(mocks.queue.mock.lastCall[1].pendingOffset).toBe(50);
    await act(async () => vi.advanceTimersByTime(300));
    expect(mocks.queue).toHaveBeenCalledTimes(2);
    expect(mocks.workspaceProps.pendingOffset).toBe(50);
  });

  it('debounce a busca de toda a fila e reinicia a página sem remontar os campos de busca', async () => {
    vi.useFakeTimers();
    render(app());
    await settle();
    await act(async () => mocks.workspaceProps.onPendingPageChange(250));
    await settle();
    expect(mocks.queue.mock.lastCall[1].pendingOffset).toBe(250);
    await act(async () => mocks.workspaceProps.onSearchChange({ search: 'FUND', searchMode: 'name' }));
    await act(async () => vi.advanceTimersByTime(200));
    await act(async () => mocks.workspaceProps.onSearchChange({ search: 'FUNDO', searchMode: 'name' }));
    await act(async () => vi.advanceTimersByTime(299));
    expect(mocks.queue).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTime(1));
    expect(mocks.queue).toHaveBeenCalledTimes(3);
    expect(mocks.queue.mock.lastCall[1]).toMatchObject({ pendingOffset: 0, search: 'FUNDO', searchMode: 'name' });
    expect(mocks.workspaceProps.pendingOffset).toBe(0);
  });

  it('mostra todas as solicitações e filtra um lote inteiro no servidor', async () => {
    vi.useFakeTimers();
    render(app());
    await settle();
    await act(async () => mocks.workspaceProps.onPendingPageChange(100));
    await settle();
    await act(async () => mocks.workspaceProps.onPendingShowAllChange(true));
    await settle();
    expect(mocks.queue.mock.lastCall[1]).toMatchObject({ pendingLimit: 5000, pendingOffset: 0, search: null, searchMode: 'all' });
    expect(mocks.workspaceProps).toMatchObject({ pendingShowAll: true, pendingLimit: 5000, pendingOffset: 0 });
    await act(async () => mocks.workspaceProps.onPendingLotChange('16081'));
    await settle();
    expect(mocks.queue.mock.lastCall[1]).toMatchObject({ pendingLimit: 5000, pendingOffset: 0, search: '16081', searchMode: 'lot' });
    expect(mocks.workspaceProps.pendingLot).toBe('16081');
    // The typed text stays local while a lot is selected.
    await act(async () => mocks.workspaceProps.onSearchChange({ search: 'PORTA', searchMode: 'name' }));
    await act(async () => vi.advanceTimersByTime(300));
    expect(mocks.queue.mock.lastCall[1]).toMatchObject({ search: '16081', searchMode: 'lot' });
    await act(async () => mocks.workspaceProps.onPendingLotChange(null));
    await act(async () => mocks.workspaceProps.onPendingShowAllChange(false));
    await settle();
    expect(mocks.queue.mock.lastCall[1]).toMatchObject({ pendingLimit: 50, pendingOffset: 0, search: 'PORTA', searchMode: 'name' });
  });

  it.each(['célula', 'máquina', 'sessão', 'setor', 'usuário', 'permissões'])('descarta leitura e dados da %s anterior', async change => {
    let resolveOld;
    mocks.queue.mockResolvedValueOnce(snapshot('Peça antiga'));
    const mounted = render(app());
    expect(await screen.findByText('Peça antiga')).toBeInTheDocument();
    mocks.queue.mockImplementationOnce(() => new Promise(done => { resolveOld = done; }));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar fila' }));
    await waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(2));
    const oldSignal = mocks.queue.mock.lastCall[1].signal;
    mocks.queue.mockResolvedValueOnce(snapshot('Peça atual'));
    if (change === 'célula') mocks.session = { ...mocks.session, selectedCellId: 'cell-b', selectedCellName: 'Borda' };
    if (change === 'máquina') mocks.session = { ...mocks.session, selectedMachineId: 'machine-b' };
    if (change === 'sessão') mocks.session = { ...mocks.session, token: 'session-b' };
    if (change === 'setor') mocks.context = { id: 'sector-b', generation: 2 };
    if (change === 'usuário') mocks.user = { ...mocks.user, id: 'account-b' };
    if (change === 'permissões') mocks.user = { ...mocks.user, permission_version: 2 };
    mounted.rerender(app());
    expect(screen.queryByText('Peça antiga')).not.toBeInTheDocument();
    expect(oldSignal.aborted).toBe(true);
    expect(await screen.findByText('Peça atual')).toBeInTheDocument();
    await act(async () => resolveOld(snapshot('Resultado atrasado')));
    expect(screen.queryByText('Resultado atrasado')).not.toBeInTheDocument();
  });

  it('mostra falha persistente, mantém a última fila e recupera ao tentar novamente', async () => {
    render(app());
    expect(await screen.findByText('Peça disponível')).toBeInTheDocument();
    mocks.queue.mockRejectedValueOnce(new Error('Falha na consulta.'));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar fila' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha na consulta.');
    expect(screen.getByText('Peça disponível')).toBeInTheDocument();
    mocks.queue.mockResolvedValueOnce(snapshot('Peça recuperada'));
    fireEvent.click(screen.getByRole('button', { name: 'Tentar carregar fila novamente' }));
    expect(await screen.findByText('Peça recuperada')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('não apresenta falha inicial como fila vazia ou total zero confirmado', async () => {
    mocks.queue.mockRejectedValueOnce(new Error('Tempo limite da consulta no servidor.'));
    render(app());
    expect(await screen.findByRole('alert')).toHaveTextContent('Tempo limite da consulta no servidor.');
    expect(screen.queryByRole('region', { name: 'Fila em teste' })).not.toBeInTheDocument();
    expect(screen.getByText('Disponíveis agora').parentElement).toHaveTextContent('—');
  });

  it('recarrega após reconexão sem depender de broadcast', async () => {
    render(app());
    expect(await screen.findByText('Peça disponível')).toBeInTheDocument();
    mocks.queue.mockResolvedValueOnce(snapshot('Peça de outra estação'));
    fireEvent(window, new Event('online'));
    expect(await screen.findByText('Peça de outra estação')).toBeInTheDocument();
    expect(mocks.flush).toHaveBeenCalled();
  });

  it('usa fallback de 60 segundos somente com a página visível e online', async () => {
    vi.useFakeTimers();
    render(app());
    await settle();
    expect(mocks.queue).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTime(59_999));
    expect(mocks.queue).toHaveBeenCalledOnce();
    mocks.queue.mockResolvedValueOnce(snapshot('Fallback atualizado'));
    await act(async () => vi.advanceTimersByTime(1));
    expect(screen.getByText('Fallback atualizado')).toBeInTheDocument();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(mocks.queue).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(mocks.queue).toHaveBeenCalledTimes(2);
  });

  it('limita o tempo de leitura e permite uma nova tentativa', async () => {
    vi.useFakeTimers();
    mocks.queue.mockImplementationOnce(() => new Promise(() => {}));
    render(app());
    await settle();
    const signal = mocks.queue.mock.lastCall[1].signal;
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(signal.aborted).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent('Tempo limite');
    mocks.queue.mockResolvedValueOnce(snapshot('Fila após timeout'));
    fireEvent.click(screen.getByRole('button', { name: 'Tentar carregar fila novamente' }));
    await settle();
    expect(screen.getByText('Fila após timeout')).toBeInTheDocument();
  });

  it('libera o leitor assim que a baixa é confirmada, sem esperar a fila', async () => {
    mocks.enqueue.mockResolvedValue(undefined);
    mocks.processNow.mockResolvedValue({ success: true, message: 'Corte concluída.', result_status: 'approved' });
    render(app());
    expect(await screen.findByText('Peça disponível')).toBeInTheDocument();
    // Uma consulta que já estava em andamento antes da baixa ainda mostraria a peça lida.
    let resolveOld;
    let resolveNew;
    mocks.queue.mockImplementationOnce(() => new Promise(done => { resolveOld = done; }));
    mocks.queue.mockImplementationOnce(() => new Promise(done => { resolveNew = done; }));
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(2));

    const bar = () => mocks.workspaceProps.renderScanBar({ selected: null, rank: null, groupLabel: 'Disponíveis' }).props;
    await act(async () => bar().onChange({ target: { value: '12345678\n' } }));
    await settle();
    expect(mocks.processNow).toHaveBeenCalledOnce();
    expect(bar().lastResult).toMatchObject({ success: true, barcode: '12345678' });
    expect(bar().processing).toBe(false);
    expect(mocks.queue).toHaveBeenCalledTimes(2);

    await act(async () => resolveOld(snapshot('Fila de antes da baixa')));
    await waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(3));
    await act(async () => resolveNew(snapshot('Fila depois da baixa')));
    expect(await screen.findByText('Fila depois da baixa')).toBeInTheDocument();
  });

  it('avisa a peça que chegou, mas não repete a baixa feita na própria célula', async () => {
    const info = vi.spyOn(toast, 'info');
    render(app());
    await screen.findByText('Peça disponível');
    const { onMessage } = mocks.subscribe.mock.lastCall[0];
    mocks.queue.mockClear().mockResolvedValue(snapshot('Fila depois do aviso'));
    await act(async () => onMessage({ event: 'replacement_queue_updated', payload: { message: 'Corte concluida.' } }));
    expect(await screen.findByText('Fila depois do aviso')).toBeInTheDocument();
    expect(info).not.toHaveBeenCalled();
    await act(async () => onMessage({ event: 'replacement_available', payload: { message: 'Nova reposicao disponivel.' } }));
    // O banco manda o aviso sem acento; o posto mostra acentuado.
    expect(info).toHaveBeenCalledWith('Nova reposição disponível.');
    expect(mocks.queue).toHaveBeenCalledTimes(2);
    info.mockRestore();
  });

  it('cancela a consulta ao sair e não reage a um callback antigo do canal', async () => {
    let resolve;
    mocks.queue.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const mounted = render(app());
    await waitFor(() => expect(mocks.queue).toHaveBeenCalledOnce());
    const signal = mocks.queue.mock.lastCall[1].signal;
    const callback = mocks.subscribe.mock.lastCall[0].onMessage;
    mounted.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => { callback({ payload: {} }); resolve(snapshot('Tarde')); });
    expect(mocks.queue).toHaveBeenCalledOnce();
  });
});
