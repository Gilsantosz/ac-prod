import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PcpImagesPanel from './PcpImagesPanel';

const mocks = vi.hoisted(() => ({ load: vi.fn(), rows: vi.fn(), save: vi.fn(),
  scope: { id: 'LSM', accountId: 'actor', generation: 1 } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: vi.fn(() => { throw new Error('No CSV import or batch search is expected.'); }) } }));
vi.mock('@/lib/pcpDiagramClient', () => ({ inspectPcpDiagram: vi.fn(), cachedPcpDiagram: vi.fn() }));
vi.mock('@/lib/pcpImageService', () => ({ loadPcpImages: mocks.load, loadPcpImageRows: mocks.rows, savePcpImages: mocks.save }));
vi.mock('@/lib/pcpImagePreviewUrl', () => ({ pcpImagePreviewUrl: async () => 'blob:stored' }));
vi.mock('./PcpImageEdges', () => ({ default: () => null }));
vi.mock('@/hooks/usePcpImageUiMatches', () => ({ usePcpImageUiMatches: (rows, images) => ({
  ready: true, matching: false, error: '', matches: { matched: rows.length && images.length ? [{ key: 'PART.BMP', file: images[0], rows }] : [],
    unmatched: [], conflicts: [], rejected: [], missing: [], references: new Map([['PART.BMP', rows]]), linkedPieces: rows.length },
}) }));

const batch = { id: 'batch-a', general_lot_code: '15995', file_name: 'lote-15995.csv' };
const importedRows = [{ imageFileName: 'part.bmp', row_number: 1, raw_cells: ['saved CSV cells'] }];
const selectedImage = new File(['bitmap'], 'part.bmp', { type: 'image/bmp' });
const report = { saved: 1, unchanged: 0, failures: [] };
const asset = { file_key: 'PART.BMP', storage_path: 'batch-a/part.bmp' };
const props = { existingBatch: batch, busy: false, onBusyChange: vi.fn(), onImagesSaved: vi.fn() };
function uploadSession(initial = {}) {
  const state = { fileItems: [], importing: false, restoring: false, status: 'idle', ...initial };
  const session = { getSnapshot: () => state, set: vi.fn((key, value) => { state[key] = value; }), start: vi.fn().mockResolvedValue(), pause: vi.fn() };
  return { state, session, scope: { accountId: 'actor', sectorId: 'LSM', generation: 1 } };
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.load.mockResolvedValue([]); mocks.rows.mockResolvedValue(importedRows);
  URL.createObjectURL = vi.fn(() => 'blob:selected'); URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

it('binds the chosen history import and reuses stored rows without searching or importing a CSV', async () => {
  render(<PcpImagesPanel {...props} images={[selectedImage]} setImages={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar imagens neste lote' })).toBeEnabled());
  expect(mocks.rows).toHaveBeenCalledExactlyOnceWith('batch-a');
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith('batch-a');
  expect(screen.getByText(/lote-15995.csv/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Buscar lote' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Plano selecionado' })).not.toBeInTheDocument();
  expect(mocks.save).not.toHaveBeenCalled();
});

it('uploads images through the independent session, preserves the batch and refreshes assets without reloading CSV rows', async () => {
  const upload = uploadSession();
  mocks.load.mockResolvedValueOnce([]).mockResolvedValue([asset]);
  upload.session.start.mockImplementation(async (_scope, callbacks) => {
    upload.state.lastCompletion = { batches: [{ id: batch.id, imageReport: report }] };
    upload.state.fileItems = [];
    callbacks.onComplete(upload.state.lastCompletion);
  });
  function Harness() {
    const [images, setImages] = useState([selectedImage]);
    return <PcpImagesPanel {...props} images={images} setImages={setImages} imageUpload={upload} />;
  }
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar imagens neste lote' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Salvar imagens neste lote' }));
  view.rerender(<Harness />);
  await waitFor(() => expect(screen.getByText('1 salva(s) · 0 já existente(s) · 0 falha(s)')).toBeInTheDocument());
  expect(upload.session.set).toHaveBeenCalledWith('files', []);
  expect(upload.session.set).toHaveBeenCalledWith('fileItems', [expect.objectContaining({ id: 'batch-a',
    file: { name: 'Imagens do lote 15995' }, preview: { validRows: importedRows, committed: true, import_batch_id: 'batch-a' } })]);
  expect(upload.session.start).toHaveBeenCalledOnce();
  expect(mocks.rows).toHaveBeenCalledOnce(); expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Salvar imagens neste lote' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Buscar lote' })).not.toBeInTheDocument();
});

it('never overwrites or resumes an unfinished image job for a different import from this dialog', async () => {
  const upload = uploadSession({ status: 'paused', fileItems: [{ preview: { import_batch_id: 'other-batch' } }] });
  render(<PcpImagesPanel {...props} images={[selectedImage]} setImages={vi.fn()} imageUpload={upload} />);
  expect(await screen.findByText(/Há um envio de imagens de outro lote/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Salvar imagens neste lote' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Retomar envio de imagens' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Limpar envio preservado' })).not.toBeInTheDocument();
  expect(upload.session.set).not.toHaveBeenCalled(); expect(upload.session.start).not.toHaveBeenCalled();
});

it('resumes the preserved job for this batch and keeps its partial report without rebuilding the import', async () => {
  const partial = { saved: 1, unchanged: 0, failures: [{ name: 'remaining.bmp', message: 'Envio interrompido' }] };
  const upload = uploadSession({ status: 'paused', fileItems: [{ preview: { import_batch_id: 'batch-a', image_upload_result: partial } }] });
  render(<PcpImagesPanel {...props} images={[selectedImage]} setImages={vi.fn()} imageUpload={upload} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retomar envio de imagens' })).toBeEnabled());
  expect(screen.getByText('1 salva(s) · 0 já existente(s) · 1 falha(s)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retomar envio de imagens' }));
  expect(upload.session.start).toHaveBeenCalledExactlyOnceWith(upload.scope, expect.objectContaining({ onImagesSaved: props.onImagesSaved }));
  expect(upload.session.set).not.toHaveBeenCalled();
});

it('ignores a previous batch completion after the history target changes', async () => {
  const upload = uploadSession(), setImages = vi.fn();
  const view = render(<PcpImagesPanel {...props} images={[selectedImage]} setImages={setImages} imageUpload={upload} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar imagens neste lote' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Salvar imagens neste lote' }));
  const callbacks = upload.session.start.mock.calls[0][1];
  view.rerender(<PcpImagesPanel {...props} existingBatch={{ ...batch, id: 'batch-b' }} images={[selectedImage]} setImages={setImages} imageUpload={upload} />);
  await waitFor(() => expect(mocks.load).toHaveBeenCalledWith('batch-b'));
  await act(async () => callbacks.onComplete({ batches: [{ id: 'batch-a', imageReport: report }] }));
  expect(setImages).not.toHaveBeenCalled();
  expect(mocks.load.mock.calls.filter(([id]) => id === 'batch-a')).toHaveLength(1);
});

it('does not let a late completion write to a closed history dialog', async () => {
  const upload = uploadSession(), setImages = vi.fn();
  const view = render(<PcpImagesPanel {...props} images={[selectedImage]} setImages={setImages} imageUpload={upload} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar imagens neste lote' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Salvar imagens neste lote' }));
  const callbacks = upload.session.start.mock.calls[0][1];
  view.unmount();
  await act(async () => callbacks.onComplete({ batches: [{ id: 'batch-a', imageReport: report }] }));
  expect(setImages).not.toHaveBeenCalled(); expect(mocks.load).toHaveBeenCalledOnce();
});


it('observes a background completion in a reopened dialog and refreshes only image assets', async () => {
  const upload = uploadSession({ importing: true, status: 'running', fileItems: [{ preview: { import_batch_id: 'batch-a' } }],
    importProgress: { imagePhase: 'upload', imagesUploaded: 0, imagesProcessed: 0, imagesTotal: 1 } });
  mocks.load.mockResolvedValueOnce([]).mockResolvedValue([asset]);
  function ReopenedDialog() {
    const [images, setImages] = useState([selectedImage]);
    return <PcpImagesPanel {...props} images={images} setImages={setImages} imageUpload={upload} />;
  }
  const view = render(<ReopenedDialog />);
  await waitFor(() => expect(mocks.rows).toHaveBeenCalledOnce());
  expect(screen.getByText('part.bmp')).toBeInTheDocument();
  upload.state.importing = false; upload.state.status = 'completed'; upload.state.fileItems = [];
  upload.state.lastCompletion = { id: 'completed-background-job', batches: [{ id: batch.id, imageReport: report }] };
  view.rerender(<ReopenedDialog />);
  await waitFor(() => expect(screen.queryByText('part.bmp')).not.toBeInTheDocument());
  expect(mocks.load).toHaveBeenCalledTimes(2); expect(mocks.rows).toHaveBeenCalledOnce();
  expect(screen.getByText('1 salva(s) · 0 já existente(s) · 0 falha(s)')).toBeInTheDocument();
  view.rerender(<ReopenedDialog />);
  expect(mocks.load).toHaveBeenCalledTimes(2);
});

it('uses the initial image read when this batch was already completed before opening the dialog', async () => {
  const upload = uploadSession({ status: 'completed', lastCompletion: { id: 'old-completion', batches: [{ id: batch.id, imageReport: report }] } });
  const setImages = vi.fn();
  const view = render(<PcpImagesPanel {...props} images={[]} setImages={setImages} imageUpload={upload} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Selecionar pasta' })).toBeEnabled());
  view.rerender(<PcpImagesPanel {...props} images={[]} setImages={setImages} imageUpload={upload} />);
  expect(mocks.load).toHaveBeenCalledOnce(); expect(mocks.rows).toHaveBeenCalledOnce();
  expect(setImages).not.toHaveBeenCalled();
});
