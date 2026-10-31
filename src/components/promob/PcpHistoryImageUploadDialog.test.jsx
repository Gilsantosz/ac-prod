import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ upload: null, hook: vi.fn(), panel: vi.fn() }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: vi.fn() }));
vi.mock('@/hooks/usePcpImportSession', () => ({ usePcpImportSession: options => {
  mocks.hook(options);
  return mocks.upload;
} }));
vi.mock('./PcpImagesPanel', () => ({ default: props => {
  mocks.panel(props);
  return <div data-testid="existing-images"><span>Peças do lote {props.existingBatch.id}</span><span>{props.images.map(file => file.name).join(', ')}</span>
    <button onClick={() => props.onImagesSaved(props.existingBatch.id)}>Confirmar imagens</button>
  </div>;
} }));
import PcpHistoryImageUploadDialog from './PcpHistoryImageUploadDialog';

const batch = { id: 'batch-a', general_lot_code: '15995', file_name: '15995.csv', status: 'processed', total_parts: 100 };
const historyKey = ['pcp-history-images', 'sector-a', 'account-a', 3, 4, [['batch-a', 'processed', 100]]];
const otherHistoryKey = ['pcp-history-images', 'sector-b', 'account-a', 3, 5, [['batch-a', 'processed', 100]]];
const drawingKey = ['consultation-piece-drawing', 'account-a', 'sector-a', 4, 'piece-a', 'batch-a'];
const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const onClose = vi.fn();
  const element = () => <QueryClientProvider client={client}><PcpHistoryImageUploadDialog batch={batch} onClose={onClose} /></QueryClientProvider>;
  const view = render(element());
  return { ...view, client, onClose, rerenderDialog: () => view.rerender(element()) };
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.upload = {
    scope: { accountId: 'account-a', sectorId: 'sector-a', generation: 4 },
    state: { fileItems: [], images: [], importing: false, restoring: false, status: 'idle' },
    session: { set: vi.fn(), start: vi.fn(), pause: vi.fn() },
  };
});

it('usa somente a sessão de imagens e fixa o painel no lote do Histórico', () => {
  const { client, unmount } = mount();
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Carregar imagens do lote 15995');
  expect(screen.getByText(/CSV já importado/)).toBeInTheDocument();
  expect(mocks.hook).toHaveBeenCalledWith({ imagesOnly: true });
  expect(mocks.panel.mock.lastCall[0]).toMatchObject({ existingBatch: batch, imageUpload: mocks.upload, images: [] });
  expect(mocks.upload.session.set).not.toHaveBeenCalled();
  expect(mocks.upload.session.start).not.toHaveBeenCalled();
  unmount(); client.clear();
});

it('aguarda a restauração durável antes de disponibilizar outra seleção', () => {
  mocks.upload.state.restoring = true;
  const { client, unmount } = mount();
  expect(screen.getByText('Recuperando o envio de imagens')).toBeInTheDocument();
  expect(screen.queryByTestId('existing-images')).not.toBeInTheDocument();
  expect(mocks.panel).not.toHaveBeenCalled();
  unmount(); client.clear();
});

it.each(['paused', 'failed', 'running'])('preserva o envio %s de outro lote e impede sobrescrever sua seleção', status => {
  mocks.upload.state = { ...mocks.upload.state, status, importing: status === 'running',
    fileItems: [{ preview: { import_batch_id: 'batch-b' } }], images: [new File(['other'], 'outra.png')] };
  const { client, unmount } = mount();
  expect(screen.getByRole('status')).toHaveTextContent('outro lote');
  expect(screen.queryByTestId('existing-images')).not.toBeInTheDocument();
  expect(mocks.upload.session.set).not.toHaveBeenCalled();
  unmount(); client.clear();
});

it('recupera as imagens pendentes do mesmo lote para reenviar somente o necessário', async () => {
  const image = new File(['image'], 'desenho-a.png');
  mocks.upload.state = { ...mocks.upload.state, status: 'paused', fileItems: [{ preview: { import_batch_id: batch.id } }], images: [image] };
  const { client, unmount } = mount();
  expect(await screen.findByText('desenho-a.png')).toBeInTheDocument();
  expect(mocks.panel.mock.lastCall[0].images).toEqual([image]);
  expect(mocks.panel.mock.lastCall[0].imageUpload.session).toBe(mocks.upload.session);
  unmount(); client.clear();
});

it('o envio confirmado invalida a cobertura e os desenhos desse lote no contexto capturado', async () => {
  const { client, unmount } = mount();
  client.setQueryData(historyKey, [{ missing_images: 8 }]);
  client.setQueryData(drawingKey, { storage_path: 'old' });
  client.setQueryData(otherHistoryKey, [{ missing_images: 9 }]);
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar imagens' }));
  await waitFor(() => expect(client.getQueryState(historyKey).isInvalidated).toBe(true));
  expect(client.getQueryState(drawingKey).isInvalidated).toBe(true);
  expect(client.getQueryState(otherHistoryKey).isInvalidated).toBe(false);
  unmount(); client.clear();
});

it('a conclusão tardia mantém o contexto original mesmo após desmontar o modal', async () => {
  const { client, unmount } = mount();
  const complete = mocks.panel.mock.lastCall[0].onImagesSaved;
  client.setQueryData(historyKey, [{ missing_images: 8 }]);
  client.setQueryData(otherHistoryKey, [{ missing_images: 9 }]);
  unmount();
  mocks.upload.scope = { accountId: 'account-a', sectorId: 'sector-b', generation: 5 };
  await act(() => complete(batch.id));
  expect(client.getQueryState(historyKey).isInvalidated).toBe(true);
  expect(client.getQueryState(otherHistoryKey).isInvalidated).toBe(false);
  client.clear();
});

it('fechar o modal não apaga nem pausa o envio durável em andamento', () => {
  mocks.upload.state = { ...mocks.upload.state, importing: true, status: 'running', fileItems: [{ preview: { import_batch_id: batch.id } }] };
  const { client, onClose, unmount } = mount();
  expect(screen.getByText('O envio continua se você fechar esta janela.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Fechar', exact: true }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(mocks.upload.session.pause).not.toHaveBeenCalled();
  expect(mocks.upload.session.set).not.toHaveBeenCalled();
  unmount(); client.clear();
});
