import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ from: vi.fn(), download: vi.fn(), inspect: vi.fn(), abortSignal: vi.fn(), rows: [] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mock.from, storage: { from: () => ({ download: mock.download }) } } }));
vi.mock('./pcpImageService', () => ({ PCP_IMAGE_BUCKET: 'pcp-piece-images' }));
vi.mock('./pcpDiagramClient', () => ({ inspectPcpDrawing: mock.inspect }));
import { clearPieceDrawingCache, loadPieceLabelDrawings } from './pieceLabelDrawingService';

const file = new Blob(['private drawing']);
const asset = { id: 'asset', batch_id: 'batch', file_key: 'PIECE.BMP', storage_path: 'batch/private.bmp', diagram_analysis: { horizontal_axis: 'width' } };
const vector = { width: 100, height: 50, rects: [[0, 0, 80, 40]] };
const label = () => ({ ORIGEM_DESENHO: { batch_id: 'batch', file_key: 'PIECE.BMP', raw_cells: ['exact physical source'] } });
beforeEach(() => {
  vi.clearAllMocks(); clearPieceDrawingCache(); mock.rows = [{ ...asset }];
  mock.download.mockResolvedValue({ data: file, error: null });
  mock.inspect.mockResolvedValue({ vector, horizontal_axis: 'height' });
  mock.from.mockImplementation(() => {
    const query = { select: () => query, eq: () => query, in: () => query,
      abortSignal: signal => { mock.abortSignal(signal); return query; },
      then: resolve => Promise.resolve({ data: mock.rows, error: null }).then(resolve) };
    return query;
  });
});

describe('desenho oficial fora da thread da interface', () => {
  it('downloads each shared asset once and delegates vector analysis with the exact source and cancellation signal', async () => {
    const labels = [label(), label()], controller = new AbortController();
    expect(await loadPieceLabelDrawings(labels, () => {}, controller.signal)).toEqual({ warnings: [] });
    expect(mock.download).toHaveBeenCalledExactlyOnceWith('batch/private.bmp');
    expect(mock.inspect).toHaveBeenCalledExactlyOnceWith(file, [{ raw_cells: ['exact physical source'] }], { signal: controller.signal });
    expect(mock.abortSignal).toHaveBeenCalledWith(controller.signal);
    expect(labels.every(value => value.DESENHO_VETOR === vector && value.ORIENTACAO_DESENHO === 'width')).toBe(true);
  });
  it('preserves dimensional fallback and reports a drawing failure without manufacturing an official vector', async () => {
    mock.inspect.mockRejectedValue(new Error('Drawing worker failed'));
    const value = label(), result = await loadPieceLabelDrawings([value]);
    expect(result.warnings).toHaveLength(1);
    expect(value.DESENHO_VETOR).toBeUndefined();
  });
  it('does not start CPU processing after the originating detail closes during download', async () => {
    const controller = new AbortController();
    mock.download.mockImplementation(async () => { controller.abort(); return { data: file, error: null }; });
    const check = () => { if (controller.signal.aborted) throw new DOMException('Closed', 'AbortError'); };
    await expect(loadPieceLabelDrawings([label()], check, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock.inspect).not.toHaveBeenCalled();
  });
});

describe('reabrir o detalhe da peça', () => {
  it('reuses a finished vector for the same stored path and CSV row without downloading or vectorizing again', async () => {
    const first = label(); await loadPieceLabelDrawings([first]);
    const second = label(); await loadPieceLabelDrawings([second]);
    expect(mock.download).toHaveBeenCalledTimes(1);
    expect(mock.inspect).toHaveBeenCalledTimes(1);
    expect(second.DESENHO_VETOR).toEqual(vector);
    expect(mock.from).toHaveBeenCalledTimes(2);
    const other = label(); other.ORIGEM_DESENHO.raw_cells = ['another row'];
    await loadPieceLabelDrawings([other]);
    expect(mock.inspect).toHaveBeenCalledTimes(2);
  });
  it('does not cache a failed analysis', async () => {
    mock.inspect.mockRejectedValueOnce(new Error('fail'));
    await loadPieceLabelDrawings([label()]);
    const value = label(); await loadPieceLabelDrawings([value]);
    expect(mock.inspect).toHaveBeenCalledTimes(2);
    expect(value.DESENHO_VETOR).toEqual(vector);
  });
});
