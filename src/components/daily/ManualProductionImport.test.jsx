import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { newDailyReport } from '@/lib/manualDailyReport';
const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/manualReportImageText', () => ({ readManualReportImage: mocks.read }));
import ManualProductionImport from './ManualProductionImport';
const base = () => newDailyReport('2026-10-21', [{ id: 'emb', name: 'Embalagem' }]);
beforeEach(() => {
  mocks.read.mockReset();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:synthetic-photo'), revokeObjectURL: vi.fn() }));
});
async function open(props = {}) {
  const onApply = vi.fn();
  const view = render(<ManualProductionImport report={base()} sectorName="LSM" onApply={onApply} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Importar imagem ou mensagem' }));
  return { ...view, onApply };
}
it('reviews and corrects message quantities before filling the report', async () => {
  const { onApply } = await open();
  fireEvent.change(screen.getByLabelText('Mensagem de produção para importar'), { target: { value: 'Data: 21/10/2026\nPeças embaladas: 100 peças' } });
  fireEvent.click(screen.getByRole('button', { name: 'Analisar mensagem' }));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Quantidade reconhecida 1'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: /Preencher relatório com 1/ }));
  expect(onApply.mock.calls[0][0].rows.find(row => row.key === 'emb').values).toEqual({ '1º Turno': '120' });
  expect(screen.getByRole('status')).toHaveTextContent('Salvar / atualizar relatório');
});
it('loads a gallery photo into editable text and requires explicit review', async () => {
  mocks.read.mockResolvedValue('Turno: 2º\nPeças embaladas: 1.089 peças');
  const { onApply } = await open();
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['synthetic'], 'relatorio.png', { type: 'image/png' })] } });
  await screen.findByRole('region', { name: 'Conferir produção reconhecida' });
  expect(screen.getByLabelText('Mensagem de produção para importar')).toHaveValue('Turno: 2º\nPeças embaladas: 1.089 peças');
  expect(screen.getByLabelText('Quantidade reconhecida 1')).toHaveValue(1089);
  expect(screen.getByLabelText('Turno reconhecido 1')).toHaveValue('2º Turno');
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Preencher relatório com 1/ }));
  expect(onApply).toHaveBeenCalledTimes(1);
});
it('shows a recoverable image error and preserves a typed message', async () => {
  mocks.read.mockRejectedValue(new Error('Nenhum texto foi lido.'));
  await open();
  fireEvent.change(screen.getByLabelText('Mensagem de produção para importar'), { target: { value: 'Peças embaladas: 30' } });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'foto.jpg', { type: 'image/jpeg' })] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('Nenhum texto foi lido');
  expect(screen.getByLabelText('Mensagem de produção para importar')).toHaveValue('Peças embaladas: 30');
  expect(screen.getByRole('button', { name: 'Analisar mensagem' })).toBeEnabled();
});
it('rejects another date and clears the previous analysis after editing the message', async () => {
  await open();
  const text = screen.getByLabelText('Mensagem de produção para importar');
  fireEvent.change(text, { target: { value: 'Data: 20/10/2026\nPeças embaladas: 10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Analisar mensagem' }));
  expect(screen.getByRole('button', { name: /Preencher relatório com 1/ })).toBeDisabled();
  fireEvent.change(text, { target: { value: 'Peças embaladas: 11' } });
  expect(screen.queryByRole('region', { name: 'Conferir produção reconhecida' })).not.toBeInTheDocument();
});
it('does not apply an OCR result after unmount or change of workspace', async () => {
  let resolve;
  mocks.read.mockReturnValue(new Promise(done => { resolve = done; }));
  const { unmount, onApply } = await open();
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));
  const signal = mocks.read.mock.calls[0][1].signal;
  unmount(); expect(signal.aborted).toBe(true);
  resolve('Peças embaladas: 100');
  await Promise.resolve(); expect(onApply).not.toHaveBeenCalled();
});
