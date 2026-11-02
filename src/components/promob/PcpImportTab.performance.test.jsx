import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PcpImportTab from './PcpImportTab';

const mocks = vi.hoisted(() => ({ store: null, imagesStore: null, panel: vi.fn(), parse: vi.fn(), database: vi.fn(), copyWait: null }));
vi.mock('@/hooks/usePcpImportSession', async () => {
  const { useSyncExternalStore } = await import('react');
  return { usePcpImportSession: options => {
    const store = options?.imagesOnly ? mocks.imagesStore : mocks.store;
    return { session: store.session, scope: store.scope,
      state: useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot) };
  } };
});
vi.mock('./PcpImagesPanel', () => ({ default: props => {
  mocks.panel(props);
  return <div data-testid="images-panel" data-plan-preparing={String(Boolean(props.planPreparing))}
    data-preview={props.preview?.file_name || ''} data-image-count={props.images.length} />;
} }));
vi.mock('@/hooks/usePcpImageUiMatches', async () => {
  const { matchPcpImages } = await import('@/lib/pcpImageMatching.mjs');
  return { usePcpImageUiMatches: (rows, images, saved = [], { enabled = true, scopeKey } = {}) => ({ rows, images, saved, scopeKey,
    matches: matchPcpImages(enabled ? rows : [], enabled ? images : [], saved), ready: enabled, matching: false, error: '', progress: null, durationMs: 1 }) };
});
vi.mock('@/lib/pcpImageUiPreparation.mjs', async importOriginal => {
  const original = await importOriginal();
  return { ...original, copyPcpUiFiles: async (...args) => {
    if (mocks.copyWait) await mocks.copyWait;
    return original.copyPcpUiFiles(...args);
  } };
});
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => ({ enabled: false, context: null }) } }));
vi.mock('@/lib/pcpFileParserClient', () => ({ parsePcpImportFile: mocks.parse,
  assertPcpParsingActive: signal => { if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError'); },
  pcpParsingAborted: () => new DOMException('Cancelado', 'AbortError'), yieldPcpParsing: () => Promise.resolve() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.database } }));
vi.mock('@/lib/pcpImageHistoryQuery', () => ({ notifyPcpImagesSaved: vi.fn() }));
vi.mock('@/lib/pcpImportNotifications', () => ({ notifyPcpImportComplete: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const initial = () => ({ files: [], images: [], fileItems: [], activeFileIndex: 0, importing: false, loading: false,
  restoring: false, status: 'draft', error: '', importProgress: {}, lastCompletion: null, preparationProgress: null });
function makeStore(overrides = {}) {
  let state = { ...initial(), ...overrides };
  const listeners = new Set();
  const store = { scope: { accountId: 'actor', sectorId: 'legacy', generation: 1 },
    getSnapshot: () => state,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    patch(values) { state = { ...state, ...values }; listeners.forEach(listener => listener()); },
  };
  store.session = { getSnapshot: store.getSnapshot,
    set(key, value) { store.patch({ [key]: typeof value === 'function' ? value(state[key]) : value }); },
    start: vi.fn(async () => {}), clear: vi.fn(async () => store.patch(initial())), pause: vi.fn() };
  return store;
}
const preview = extra => ({ file_name: 'draft.csv', validRows: [{ imageFileName: 'one.bmp' }], groups: [], errors: [],
  valid_pieces: 1, total_lines: 1, error_lines: 0, manual_joinery_lines: 0, lots_count: 1, covers_count: 1,
  general_lot_code: '15955', ...extra });
const file = name => new File(['metadata fixture'], name, { lastModified: 1 });
let queryClient;
function renderTab() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={queryClient}><PcpImportTab /></QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.copyWait = null; mocks.store = makeStore(); mocks.imagesStore = makeStore();
  mocks.parse.mockResolvedValue({ extension: 'csv', rawRows: [] });
  mocks.database.mockImplementation(() => { throw new Error('Unexpected database read during file selection'); });
});
afterEach(() => { cleanup(); queryClient?.clear(); });

it('keeps 1,000 selectable plan files available in pages of at most 20 instead of mounting the whole list', async () => {
  const files = Array.from({ length: 1000 }, (_, index) => file(`plan-${String(index).padStart(4, '0')}.csv`));
  mocks.store = makeStore({ files, fileItems: files.map(value => ({ file: value, preview: preview({ file_name: value.name }) })) });
  renderTab();
  expect(screen.getAllByRole('button', { name: /^Conferir plano / })).toHaveLength(20);
  expect(screen.getAllByRole('button', { name: /^Remover plano / })).toHaveLength(20);
  expect(screen.queryByRole('button', { name: 'Conferir plano plan-0020.csv' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /próximos planos/i }));
  expect(screen.getAllByRole('button', { name: /^Conferir plano / })).toHaveLength(20);
  expect(screen.getByRole('button', { name: 'Conferir plano plan-0020.csv' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Conferir plano plan-0000.csv' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Conferir plano plan-0020.csv' }));
  expect(mocks.store.getSnapshot().activeFileIndex).toBe(20);
  expect(mocks.panel.mock.calls.at(-1)[0].preview.file_name).toBe('plan-0020.csv');
  expect(mocks.database).not.toHaveBeenCalled(); expect(mocks.parse).not.toHaveBeenCalled();
});

it('does not mount closed CSV details and pages all 5,000 groups and 1,000 errors without losing access', async () => {
  const value = file('large-plan.csv');
  const groups = Array.from({ length: 5000 }, (_, index) => ({ clientLotCode: `ORDER-${index}`, customer: `CUSTOMER-${index}`, pieces: 1, validPieces: 1 }));
  const errors = Array.from({ length: 1000 }, (_, index) => ({ row_number: index + 1, errors: [`SOURCE-ERROR-${index}`] }));
  mocks.store = makeStore({ files: [value], fileItems: [{ file: value, preview: preview({ file_name: value.name, groups, errors, error_lines: errors.length }) }] });
  renderTab();
  expect(screen.queryByText('ORDER-0')).not.toBeInTheDocument(); expect(screen.queryByText(/SOURCE-ERROR-0$/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Pedidos, peças e validação do plano'));
  await waitFor(() => expect(screen.getAllByText(/^ORDER-/)).toHaveLength(50));
  expect(screen.getAllByText(/SOURCE-ERROR-\d+$/)).toHaveLength(20);
  expect(screen.queryByText('ORDER-50')).not.toBeInTheDocument(); expect(screen.queryByText(/SOURCE-ERROR-20$/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /próximos pedidos/i }));
  expect(screen.getByText('ORDER-50')).toBeVisible(); expect(screen.queryByText('ORDER-0')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /próximos erros/i }));
  expect(screen.getByText(/SOURCE-ERROR-20$/)).toBeVisible(); expect(screen.queryByText(/SOURCE-ERROR-0$/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Pedidos, peças e validação do plano'));
  await waitFor(() => expect(screen.queryByText('ORDER-50')).not.toBeInTheDocument());
  expect(mocks.store.getSnapshot().fileItems[0].preview.groups).toHaveLength(5000);
  expect(mocks.store.getSnapshot().fileItems[0].preview.errors).toHaveLength(1000);
});

it('gives immediate selection feedback for a non-iterable FileList and never starts upload while arranging metadata', async () => {
  let finishCopy;
  mocks.copyWait = new Promise(resolve => { finishCopy = resolve; });
  renderTab();
  const image = file('one.bmp');
  const list = { 0: image, length: 1 };
  fireEvent.change(screen.getByLabelText('Selecionar plano e imagens'), { target: { files: list } });
  expect(screen.getByRole('progressbar', { name: 'Preparando arquivos selecionados' })).toBeVisible();
  expect(mocks.store.session.start).not.toHaveBeenCalled(); expect(mocks.imagesStore.session.start).not.toHaveBeenCalled();
  expect(mocks.store.getSnapshot().images).toHaveLength(0);
  await act(async () => { finishCopy(); });
  await waitFor(() => expect(mocks.store.getSnapshot().images).toEqual([image]));
  expect(mocks.parse).not.toHaveBeenCalled(); expect(mocks.database).not.toHaveBeenCalled();
  expect(mocks.store.session.start).not.toHaveBeenCalled(); expect(mocks.imagesStore.session.start).not.toHaveBeenCalled();
});

it('marks images as waiting for the current CSV while an older preview is retained during parsing', async () => {
  const oldFile = file('old.csv'), newFile = file('new.csv'), image = file('new.bmp');
  const oldPreview = preview({ file_name: oldFile.name });
  mocks.store = makeStore({ files: [oldFile], fileItems: [{ file: oldFile, preview: oldPreview }] });
  let finishParse;
  mocks.parse.mockImplementationOnce(() => new Promise(resolve => { finishParse = resolve; }));
  renderTab();
  fireEvent.change(screen.getByLabelText('Selecionar plano e imagens'), { target: { files: { 0: newFile, 1: image, length: 2 } } });
  await waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
  const panel = screen.getByTestId('images-panel');
  expect(panel).toHaveAttribute('data-plan-preparing', 'true');
  expect(panel).toHaveAttribute('data-preview', 'old.csv');
  expect(mocks.store.session.start).not.toHaveBeenCalled(); expect(mocks.imagesStore.session.start).not.toHaveBeenCalled();
  await act(async () => { finishParse({ extension: 'csv', rawRows: [] }); });
  await waitFor(() => expect(panel).toHaveAttribute('data-plan-preparing', 'false'));
});

it('passes the original single-preview row snapshot for shared matching instead of allocating a flattened copy', async () => {
  const value = file('one.csv'), single = preview();
  mocks.store = makeStore({ files: [value], fileItems: [{ file: value, preview: single }] });
  renderTab();
  await waitFor(() => expect(mocks.panel.mock.calls.at(-1)[0].preparedMatches?.rows).toBe(single.validRows));
  await act(async () => { mocks.store.patch({ importProgress: { processed: 1 } }); });
  expect(mocks.panel.mock.calls.at(-1)[0].preparedMatches.rows).toBe(single.validRows);
});

it('keeps the combined two-CSV row snapshot stable when background progress only updates commit metadata', async () => {
  const files=[file('one.csv'),file('two.csv')], first=preview(), second=preview({validRows:[{imageFileName:'two.bmp'}]});
  mocks.store=makeStore({files,fileItems:[{file:files[0],preview:first},{file:files[1],preview:second}]});
  renderTab();
  const combined=mocks.panel.mock.calls.at(-1)[0].preparedMatches.rows;
  expect(combined).toEqual([...first.validRows,...second.validRows]);
  await act(async()=>{mocks.store.patch({fileItems:[{file:files[0],preview:{...first,committed:true,processed_rows:1}},{file:files[1],preview:{...second,processed_rows:1}}],importProgress:{phase:'images',imagesProcessed:1}});});
  expect(mocks.panel.mock.calls.at(-1)[0].preparedMatches.rows).toBe(combined);
});

it('shows confirmed image uploads and B1 reviews separately while the next CSV is importing',()=>{
  mocks.store=makeStore({importing:true,importProgress:{phase:'pieces',backgroundImages:true,imagePhase:'analysis',imagesUploaded:10,imagesAnalyzed:3,imagesProcessed:3,imagesTotal:10,imagesCurrentFileName:'one.csv',currentFileName:'two.csv',processed:150,total:1000,currentFileIndex:2,totalFiles:2}});
  renderTab();
  expect(screen.getByRole('progressbar',{name:'Importando peças'})).toBeVisible();
  expect(screen.getByRole('progressbar',{name:'Conferindo bordos das imagens'})).toBeVisible();
  expect(screen.getByText(/10 \/ 10 imagens enviadas · 3 \/ 10 bordos conferidos/)).toBeVisible();
});

it.each(['completed', 'paused', 'failed'])('keeps the confirmation step for a %s import without starting a new write', status => {
  const value = file('finished.csv');
  mocks.store = makeStore({ status, files: [value], fileItems: [{ file: value, preview: preview({ committed: status === 'completed' }) }] });
  renderTab();
  const step = screen.getByRole('list', { name: 'Etapas da importação' }).querySelector('[aria-current="step"]');
  expect(step).toHaveTextContent('Confirmar importação');
  if (status === 'completed') expect(step).toHaveTextContent('Concluída com confirmação');
  if (status === 'paused') expect(step).toHaveTextContent('retome para continuar');
  if (status === 'failed') expect(step).toHaveTextContent('Confira o erro');
  expect(mocks.store.session.start).not.toHaveBeenCalled();
});

it('does not label a new uncommitted preview complete using the previous completion state', () => {
  const value = file('new-plan.csv');
  mocks.store = makeStore({ status: 'completed', lastCompletion: { batches: [{ id: 'old-batch' }] }, files: [value], fileItems: [{ file: value, preview: preview({ committed: false }) }] });
  renderTab();
  const step = screen.getByRole('list', { name: 'Etapas da importação' }).querySelector('[aria-current="step"]');
  expect(step).toHaveTextContent('Conferir a prévia');
  expect(screen.queryByText('Concluída com confirmação da importação')).not.toBeInTheDocument();
  expect(mocks.store.session.start).not.toHaveBeenCalled();
});
