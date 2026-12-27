import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mock = vi.hoisted(() => ({ run: vi.fn(), download: vi.fn(), zip: vi.fn(() => new Blob(['zip'])), sheet: vi.fn(async () => new Blob(['png'])) }));
vi.mock('@/lib/drawingAuditService', () => ({
  DRAWING_AUDIT_SAMPLE: 3000,
  runDrawingAudit: mock.run,
  drawingAuditReportText: () => 'RELATORIO',
  drawingAuditZip: mock.zip,
  drawingAuditSheet: mock.sheet,
}));
vi.mock('@/lib/reportBranding', () => ({ downloadBlob: mock.download }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import PcpDrawingAuditPanel, { drawingAuditSummary } from './PcpDrawingAuditPanel';

const report = {
  reader: 'piece-drawing-2', processed: 10, cancelled: false,
  entries: [
    { key: 'leitura: candidate', n: 7, codes: [] },
    { key: 'leitura: candidate — Nenhuma marca de usinagem identificada no desenho.', n: 1, codes: [] },
    { key: 'leitura: unavailable — Proporção do desenho diverge das medidas do PCP.', n: 2, codes: ['500'] },
    { key: 'arquivo não baixado: permissão', n: 1, codes: ['9'] },
    { key: 'marcas: raster_center', n: 30, codes: [] },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
});

it('resume lidos, não lidos e os motivos que pedem olhar o desenho', () => {
  expect(drawingAuditSummary(report)).toEqual({ ok: 8, refused: 2, problems: [report.entries[2], report.entries[3]] });
});

it('roda a conferência escolhida e entrega relatório, prancha e .zip', async () => {
  mock.run.mockImplementation(async ({ mode, onProgress }) => { onProgress({ phase: 'desenhos', processed: 5, expected: 10, batchesDone: 1, batchesTotal: 2, elapsedMs: 4000 }); return { ...report, mode }; });
  render(<PcpDrawingAuditPanel sectorId="s1" sectorName="Marcenaria" />);
  fireEvent.click(screen.getByLabelText(/Todos os desenhos/));
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar conferência' }));
  expect(await screen.findByText('Resultado')).toBeVisible();
  expect(mock.run).toHaveBeenCalledWith(expect.objectContaining({ mode: 'all', signal: expect.any(AbortSignal) }));
  expect(screen.getByText('leitura: unavailable — Proporção do desenho diverge das medidas do PCP.')).toBeVisible();
  expect(screen.queryByText('marcas: raster_center')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Copiar relatório' }));
  await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('RELATORIO'));
  fireEvent.click(screen.getByRole('button', { name: 'Baixar tudo (.zip)' }));
  await waitFor(() => expect(mock.download).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^conferencia-desenhos-\d{12}\.zip$/)));
  fireEvent.click(screen.getByRole('button', { name: 'Baixar prancha (PNG)' }));
  await waitFor(() => expect(mock.download).toHaveBeenLastCalledWith(expect.any(Blob), expect.stringMatching(/\.png$/)));
  expect(mock.sheet).toHaveBeenCalledWith(expect.objectContaining({ mode: 'all' }), { sectorName: 'Marcenaria' });
});

it('parar cancela a conferência em andamento', async () => {
  let signal;
  mock.run.mockImplementation(options => new Promise(resolve => { signal = options.signal; signal.addEventListener('abort', () => resolve({ ...report, cancelled: true })); }));
  render(<PcpDrawingAuditPanel sectorId="s1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar conferência' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Parar' }));
  expect(signal.aborted).toBe(true);
  expect(await screen.findByText('Resultado (interrompida)')).toBeVisible();
});

it('trocar de setor descarta a conferência em andamento', async () => {
  let signal;
  mock.run.mockImplementation(options => new Promise(resolve => { signal = options.signal; signal.addEventListener('abort', () => resolve(report)); }));
  const { rerender } = render(<PcpDrawingAuditPanel sectorId="s1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar conferência' }));
  await screen.findByRole('button', { name: 'Parar' });
  rerender(<PcpDrawingAuditPanel sectorId="s2" />);
  expect(signal.aborted).toBe(true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Iniciar conferência' })).toBeVisible());
  expect(screen.queryByText('Resultado')).not.toBeInTheDocument();
});
