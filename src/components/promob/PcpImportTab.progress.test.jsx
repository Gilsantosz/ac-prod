import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import PcpImportTab from './PcpImportTab';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), saveImages: vi.fn(), upload: vi.fn(), remove: vi.fn(), update: vi.fn() }));
const selectedImages = [{ name: 'A.png', size: 20 }, { name: 'B.png', size: 20 }];
vi.mock('./PcpImagesPanel', () => ({ default: ({ setImages, busy, preview }) => <div>
  <button disabled={busy} onClick={() => setImages(selectedImages)}>Selecionar imagens de teste</button>
  {preview?.image_upload_result && <div data-testid="image-result">{JSON.stringify(preview.image_upload_result)}</div>}
</div> }));
vi.mock('@/lib/pcpImageService', () => ({ savePcpImages: mocks.saveImages }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: table => table === 'production_pieces'
    ? { select: () => ({ in: async () => ({ data: [], error: null }) }) }
    : { update: mocks.update },
  rpc: mocks.rpc,
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
  storage: { from: () => ({ upload: mocks.upload, remove: mocks.remove }) },
} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const cells = (n, image) => Object.assign(Array(33).fill(''), {
  0: 'PCP', 1: 'AMBIENTE', 2: 'CLIENTE', 5: '560', 6: '169', 7: '18', 11: 'Painel', 12: String(n),
  13: `${n}.USI`, 23: image, 25: '15587', 26: 'CORTAR-BORDEAR-USINAR', 28: '143364',
});
function fixture(name = 'lote.csv', count = 2, imageNames = ['A.png', 'B.png']) {
  const data = new TextEncoder().encode(Array.from({ length: count }, (_, i) => cells(i + 1, imageNames[i % imageNames.length]).join(';')).join('\n')).buffer;
  return { name, size: data.byteLength, arrayBuffer: async () => data };
}
async function prepare(count = 2, imageNames) {
  const view = render(<PcpImportTab preselectedFile={fixture('lote.csv', count, imageNames)} clearPreselected={vi.fn()} />);
  const button = await screen.findByRole('button', { name: new RegExp(`Importar 1 Arquivo.*${count} Peças`) });
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar imagens de teste' }));
  toast.success.mockClear();
  return { ...view, button };
}
const result = (extra = {}) => ({ saved: 2, unchanged: 0, failures: [], conflicts: 0, unmatched: 0, rejected: 0, ...extra });
const progress = (extra = {}) => ({ phase: 'uploading', completed: 0, total: 2, saved: 0, unchanged: 0, failed: 0, ...extra });
beforeEach(() => {
  sectorRuntime.reset();
  mocks.rpc.mockReset().mockImplementation(async name => ({ data: name === 'create_pcp_import_batch' ? { id: 'batch' } : { pieces_created: 2 }, error: null }));
  mocks.upload.mockReset().mockResolvedValue({ error: null });
  mocks.remove.mockReset().mockResolvedValue({ error: null });
  mocks.update.mockReset().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });
  mocks.saveImages.mockReset().mockResolvedValue(result());
});
afterEach(cleanup);

it('shows separate image counters and phases while the confirmed CSV is already at 100%', async () => {
  const upload = deferred();
  let report;
  mocks.saveImages.mockImplementation((_id, _rows, _files, callback) => { report = callback; callback(progress()); return upload.promise; });
  const { button } = await prepare();
  fireEvent.click(button);
  await waitFor(() => expect(mocks.saveImages).toHaveBeenCalledOnce());
  expect(mocks.saveImages.mock.calls[0]).toEqual(['batch', expect.any(Array), selectedImages, expect.any(Function)]);
  expect(screen.getByRole('progressbar', { name: 'Progresso das peças' })).toHaveAttribute('aria-valuenow', '100');
  const imageBar = screen.getByRole('progressbar', { name: 'Progresso das imagens' });
  expect(imageBar).toHaveAttribute('aria-valuenow', '0');
  expect(screen.getByText('Produção confirmada. Processando imagens…')).toBeInTheDocument();
  act(() => report(progress({ phase: 'linking', currentFile: 'A.png', completed: 1, saved: 1 })));
  expect(screen.getByText('Imagens: 1 / 2 processadas')).toBeInTheDocument();
  expect(screen.getByText('Associando imagem ao lote: A.png')).toBeInTheDocument();
  expect(imageBar).toHaveAttribute('aria-valuenow', '50');
  act(() => report(progress({ phase: 'analyzing', currentFile: 'B.png', completed: 1, saved: 2 })));
  expect(imageBar).toHaveAttribute('aria-valuenow', '99');
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => { report(progress({ phase: 'completed', completed: 2, saved: 2 })); upload.resolve(result()); });
  expect(imageBar).toHaveAttribute('aria-valuenow', '100');
  expect(screen.getByText('Importação concluída')).toBeInTheDocument();
  expect(sectorRuntime.snapshot().writes).toBe(0);
});

it('keeps image failures visible and never announces full success or changes a committed batch to error', async () => {
  mocks.saveImages.mockImplementation(async (_id, _rows, _files, report) => {
    report(progress({ phase: 'partial', completed: 2, saved: 1, failed: 1 }));
    return result({ saved: 1, failures: [{ name: 'B.png', message: 'upload indisponível' }] });
  });
  const { button } = await prepare();
  fireEvent.click(button);
  await screen.findByText('Importação concluída com pendências');
  expect(screen.getByRole('progressbar', { name: 'Progresso das imagens' })).toHaveAttribute('aria-valuenow', '50');
  expect(screen.getByText('1 salva(s) · 0 já existente(s) · 1 falha(s)')).toBeInTheDocument();
  expect(screen.getByTestId('image-result')).toHaveTextContent('upload indisponível');
  expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('imagens pendentes'));
  expect(toast.success).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(mocks.saveImages).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it('retains confirmed image counts if the upload operation rejects after partial progress', async () => {
  mocks.saveImages.mockImplementation(async (_id, _rows, _files, report) => {
    report(progress({ completed: 1, saved: 1 }));
    throw new Error('conexão interrompida');
  });
  const { button } = await prepare();
  fireEvent.click(button);
  await screen.findByText('Importação concluída com pendências');
  expect(screen.getByRole('alert')).toHaveTextContent('conexão interrompida');
  expect(screen.getByRole('progressbar', { name: 'Progresso das imagens' })).toHaveAttribute('aria-valuenow', '50');
  expect(screen.getByTestId('image-result')).toHaveTextContent('"saved":1');
  expect(mocks.update).not.toHaveBeenCalled();
  expect(sectorRuntime.snapshot().writes).toBe(0);
});

it('keeps a zero-match selection at zero and surfaces ignored files and repeated names', async () => {
  mocks.saveImages.mockImplementation(async (_id, _rows, _files, report) => {
    report(progress({ phase: 'partial', total: 0, conflicts: 1, rejected: 1, unmatched: 2 }));
    return result({ saved: 0, conflicts: 1, rejected: 1, unmatched: 2 });
  });
  const { button } = await prepare();
  fireEvent.click(button);
  await screen.findByText('Importação concluída com pendências');
  expect(screen.getByRole('progressbar', { name: 'Progresso das imagens' })).toHaveAttribute('aria-valuenow', '0');
  expect(screen.getByText('Nenhuma imagem correspondente para este arquivo.')).toBeInTheDocument();
  expect(screen.getByText('2 sem correspondência · 1 nomes repetidos · 1 ignoradas')).toBeInTheDocument();
});

it('holds the write lease through navigation/unmount and late progress, and starts no duplicate import', async () => {
  const upload = deferred();
  let report;
  mocks.saveImages.mockImplementation((_id, _rows, _files, callback) => { report = callback; return upload.promise; });
  const { button, unmount } = await prepare();
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  await waitFor(() => expect(mocks.saveImages).toHaveBeenCalledOnce());
  expect(sectorRuntime.snapshot().writes).toBe(1);
  unmount();
  expect(sectorRuntime.snapshot().writes).toBe(1);
  expect(() => report(progress({ completed: 1, saved: 1 }))).not.toThrow();
  await act(async () => upload.resolve(result()));
  expect(sectorRuntime.snapshot().writes).toBe(0);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it('reports CSV chunk failure without starting images or losing confirmed piece progress', async () => {
  let commits = 0;
  mocks.rpc.mockImplementation(async name => name === 'create_pcp_import_batch'
    ? { data: { id: 'batch' }, error: null }
    : (++commits === 1 ? { data: { pieces_created: 50 }, error: null } : { data: null, error: new Error('falha no segundo bloco') }));
  const { button } = await prepare(51);
  fireEvent.click(button);
  await screen.findByText('Importação interrompida');
  expect(screen.getByText('CSV / planilha: 50 / 51 peças confirmadas')).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: 'Progresso das peças' })).toHaveAttribute('aria-valuenow', '98');
  expect(mocks.saveImages).not.toHaveBeenCalled();
  expect(screen.getByText('Imagens não enviadas. Corrija a importação das peças para continuar')).toBeInTheDocument();
  expect(mocks.update).toHaveBeenCalledWith({ status: 'error', error_message: 'falha no segundo bloco' });
  expect(sectorRuntime.snapshot().writes).toBe(0);
});

it('does not send images after batch creation fails and still cleans the archived original', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: new Error('lote indisponível') });
  const { button } = await prepare();
  fireEvent.click(button);
  await screen.findByText('Importação interrompida');
  expect(mocks.remove).toHaveBeenCalledOnce();
  expect(mocks.saveImages).not.toHaveBeenCalled();
  expect(sectorRuntime.snapshot().writes).toBe(0);
});

it('warns instead of announcing success when every selected image is unmatched across the import', async () => {
  mocks.saveImages.mockImplementation(async (_id, _rows, _files, report) => {
    report(progress({ phase: 'no_matches', total: 0, unmatched: 2 }));
    return result({ saved: 0, unmatched: 2 });
  });
  const { button } = await prepare(2, ['OTHER.png']);
  fireEvent.click(button);
  await screen.findByText('Importação concluída com pendências');
  expect(screen.getByText('Nenhuma imagem enviada para este arquivo')).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: 'Progresso das imagens' })).toHaveAttribute('aria-valuenow', '0');
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('2 imagem(ns) sem correspondência nos arquivos selecionados'));
  expect(mocks.update).not.toHaveBeenCalled();
});

it('does not count images belonging to another selected CSV as globally unmatched', async () => {
  mocks.saveImages.mockImplementation(async (_id, _rows, _files, report) => {
    report(progress({ phase: 'completed', total: 1, completed: 1, saved: 1, unmatched: 1 }));
    return result({ saved: 1, unmatched: 1 });
  });
  const { container } = render(<PcpImportTab />);
  fireEvent.change(container.querySelector('input[type=file]'), { target: { files: [
    fixture('first.csv', 1, ['A.png']), fixture('second.csv', 1, ['B.png']),
  ] } });
  const button = await screen.findByRole('button', { name: /Importar 2 Arquivo.*2 Peças/ });
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar imagens de teste' }));
  toast.success.mockClear();
  fireEvent.click(button);
  await screen.findByText('Importação concluída');
  expect(mocks.saveImages).toHaveBeenCalledTimes(2);
  expect(toast.warning).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Importação concluída com sucesso'));
});
