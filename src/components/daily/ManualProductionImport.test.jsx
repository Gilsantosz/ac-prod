import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { newDailyReport } from '@/lib/manualDailyReport';
const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/manualReportImageText', () => ({ readManualReportImage: mocks.read }));
import ManualProductionImport from './ManualProductionImport';
import { ricardoReport, cristianoExcerpt, cristianoEvidenceReport, jaderGroupedAbsences } from '@/test/fixtures/manualProductionReport';
import { resolveManualImportPeople } from '@/lib/manualProductionImportPeople';
const base = () => newDailyReport('2026-10-21', [{ id: 'emb', name: 'Embalagem' }]);
beforeEach(() => {
  mocks.read.mockReset();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:synthetic-photo'), revokeObjectURL: vi.fn() }));
});
const roster = [
  { employee_id: 'osmani', operator_id: 'op-osmani', name: 'Osmani Silva Santos', registration: 'TEST-1', shift: '1º Turno', cell_name: 'ADM' },
  { employee_id: 'vanessa', operator_id: 'op-vanessa', name: 'Vanessa Targino Campos da Silva', registration: 'TEST-2', shift: '1º Turno', cell_name: 'Almoxarifado' },
];
it('looks up grouped names and sends registered identities from the source shift without editing the original message', async () => {
  const onResolvePeople = vi.fn(async analysis => resolveManualImportPeople(analysis, { people: roster, cells: [{ id: 'emb', name: 'Embalagem' }] }));
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 2, skipped: 0 } });
  await open({ onResolvePeople, onRegister });
  fireEvent.change(screen.getByLabelText('Mensagem de produção para importar'), { target: { value: jaderGroupedAbsences } });
  fireEvent.click(screen.getByRole('button', { name: 'Analisar mensagem' }));
  await waitFor(() => expect(screen.getByLabelText('Nome da ausência reconhecida 1')).toHaveValue(roster[0].name));
  expect(screen.getByLabelText('Nome da ausência reconhecida 2')).toHaveValue(roster[1].name);
  expect(screen.getByLabelText('Mensagem de produção para importar')).toHaveValue(jaderGroupedAbsences);
  expect(screen.getByLabelText('Célula da ausência reconhecida 1')).toHaveValue('Embalagem');
  expect(screen.getByText(/Matrícula TEST-1/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar produção reconhecida' }));
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-21', absences: [{ employee_id: 'osmani', operator_id: 'op-osmani', shift: '1º Turno' }, { employee_id: 'vanessa', shift: '1º Turno' }] });
});
it('keeps an ambiguous name editable and registers only after choosing its person', async () => {
  mocks.read.mockResolvedValue(jaderGroupedAbsences);
  const other = { ...roster[0], employee_id: 'other-osmani', operator_id: 'op-other', name: 'Osmani Outra Pessoa' };
  const onResolvePeople = vi.fn(async analysis => resolveManualImportPeople(analysis, { people: [...roster, other] }));
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 2, skipped: 0 } });
  await open({ onResolvePeople, onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'relatorio.png', { type: 'image/png' })] } });
  const choice = await screen.findByLabelText('Colaborador do cadastro 1');
  expect(onRegister).not.toHaveBeenCalled();
  fireEvent.change(choice, { target: { value: 'employee:other-osmani' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar produção reconhecida' }));
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0].absences[0]).toMatchObject({ employee_id: 'other-osmani', name: 'Osmani Outra Pessoa', personMatch: 'matched' });
});
it('automatically registers the grouped image after a unique roster lookup', async () => {
  mocks.read.mockResolvedValue(jaderGroupedAbsences);
  const onResolvePeople = vi.fn(async analysis => resolveManualImportPeople(analysis, { people: roster }));
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 2, skipped: 0 } });
  await open({ onResolvePeople, onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'relatorio.png', { type: 'image/png' })] } });
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0].absences.map(person => person.employee_id)).toEqual(['osmani', 'vanessa']);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
});
it('ignores a roster lookup completed after leaving the page', async () => {
  let done;
  const onResolvePeople = vi.fn(() => new Promise(resolve => { done = resolve; }));
  const onRegister = vi.fn();
  const view = await open({ onResolvePeople, onRegister });
  fireEvent.change(screen.getByLabelText('Mensagem de produção para importar'), { target: { value: jaderGroupedAbsences } });
  fireEvent.click(screen.getByRole('button', { name: 'Analisar mensagem' }));
  await waitFor(() => expect(onResolvePeople).toHaveBeenCalledTimes(1));
  const signal = onResolvePeople.mock.calls[0][1].signal;
  view.unmount(); expect(signal.aborted).toBe(true);
  done(onResolvePeople.mock.calls[0][0]);
  await Promise.resolve(); expect(onRegister).not.toHaveBeenCalled();
});
it('registers the exact evidence message from the action beside Analyze without scrolling through the review', async () => {
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 13, skipped: 0 } });
  await open({ onRegister });
  const actions = screen.getByRole('group', { name: 'Ações de importação da produção' });
  const button = within(actions).getByRole('button', { name: 'Registrar produção reconhecida' });
  expect(button).toBeDisabled();
  const text = screen.getByLabelText('Mensagem de produção para importar');
  fireEvent.change(text, { target: { value: cristianoEvidenceReport } });
  fireEvent.click(within(actions).getByRole('button', { name: 'Analisar mensagem' }));
  expect(text).toHaveValue(cristianoEvidenceReport);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getAllByLabelText(/Quantidade reconhecida \d+/)).toHaveLength(12);
  expect(screen.getByLabelText('Item reconhecido 9')).toHaveValue('ev_chapas');
  expect(screen.getByLabelText('Quantidade reconhecida 9')).toHaveValue(30);
  expect(screen.getByLabelText('Quantidade reconhecida 8')).toHaveValue(105);
  const review = screen.getByRole('region', { name: 'Conferir produção reconhecida' });
  expect(within(review).queryByRole('button', { name: 'Registrar produção reconhecida' })).not.toBeInTheDocument();
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-20', entries: expect.arrayContaining([expect.objectContaining({ rowKey: 'ev_chapas', value: '30', shift: '2º Turno' })]), absences: [], atrLots: '15944' });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
  expect(text).toHaveValue('');
});
it('automatically recognizes the evidence photo without creating a quantity from its Biesse 4 heading', async () => {
  mocks.read.mockResolvedValue(cristianoEvidenceReport);
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 13, skipped: 0 } });
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['synthetic'], 'relatorio.png', { type: 'image/png' })] } });
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0].entries).toHaveLength(12);
  expect(onRegister.mock.calls[0][0].entries.find(entry => entry.rowKey === 'ev_chapas')).toMatchObject({ value: '30', shift: '2º Turno' });
});
it('reviews the complete Ricardo message including section quantities, sobras, ATR lots and named absences', async () => {
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 24, skipped: 0 } });
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Mensagem de produção para importar'), { target: { value: ricardoReport } });
  fireEvent.click(screen.getByRole('button', { name: 'Analisar mensagem' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Data da produção reconhecida')).toHaveValue('2026-10-19');
  expect(screen.getAllByLabelText(/Quantidade reconhecida \d+/)).toHaveLength(20);
  expect(screen.getByLabelText('Nome da ausência reconhecida 1')).toHaveValue('Eliton');
  expect(screen.getByLabelText('Nome da ausência reconhecida 2')).toHaveValue('Adriano');
  expect(screen.getByLabelText('Nome da ausência reconhecida 3')).toHaveValue('Rodrigo');
  expect(screen.getByLabelText('Lotes em operação no ATR')).toHaveValue('15937 / 15940');
  fireEvent.click(screen.getByRole('button', { name: 'Registrar produção reconhecida' }));
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-19', entries: expect.any(Array), absences: [{ name: 'Eliton' }, { name: 'Adriano' }, { name: 'Rodrigo' }] });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
});
it('automatically registers the full report read from an image without treating section totals as another machine', async () => {
  mocks.read.mockResolvedValue(ricardoReport);
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 24, skipped: 0 } });
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['synthetic'], 'relatorio.png', { type: 'image/png' })] } });
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  const source = onRegister.mock.calls[0][0];
  expect(source.errors).toEqual([]);
  expect(source.entries).toHaveLength(20);
  expect(source.entries.filter(entry => entry.rowKey.endsWith('_sob'))).toHaveLength(3);
  expect(source.absences).toHaveLength(3);
});
async function open(props = {}) {
  const onApply = vi.fn();
  const view = render(<ManualProductionImport report={base()} sectorName="LSM" onApply={onApply} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Importar imagem ou mensagem' }));
  return { ...view, onApply };
}
it('accepts the pasted zero-absence report and resets for another import after saving', async () => {
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 2, skipped: 0 } });
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Mensagem de produção para importar'), { target: { value: cristianoExcerpt } });
  fireEvent.click(screen.getByRole('button', { name: 'Analisar mensagem' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Quantidade reconhecida 1')).toHaveValue(72);
  expect(screen.getByLabelText('Supervisor reconhecido · 2º Turno')).toHaveValue('Cristiano');
  const button = screen.getByRole('button', { name: 'Registrar produção reconhecida' });
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-19', absences: [], atrLots: '15940' });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
  expect(screen.getByLabelText('Mensagem de produção para importar')).toHaveValue('');
});
it('automatically registers a zero-absence image with its reported quantities and date', async () => {
  mocks.read.mockResolvedValue(cristianoExcerpt);
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 2, skipped: 0 } });
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['synthetic'], 'relatorio.png', { type: 'image/png' })] } });
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-19', entries: [{ rowKey: 'atr_sec', shift: '2º Turno', value: '72' }], absences: [] });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
});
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
it('automatically registers an image using its explicit date and shift and clears the importer on success', async () => {
  mocks.read.mockResolvedValue('Data: 19/10/2026 | 🔄 Turno: 1º\nSupervisor: Jader\nPeças embaladas: 1.747');
  const onRegister = vi.fn().mockResolvedValue({ importSummary: { registered: 1, skipped: 0 } });
  const { onApply } = await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-19', entries: [{ shift: '1º Turno', value: '1747' }] });
  expect(onApply).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
  expect(screen.getByLabelText('Mensagem de produção para importar')).toHaveValue('');
  expect(screen.queryByRole('region', { name: 'Conferir produção reconhecida' })).not.toBeInTheDocument();
});
it('keeps ambiguous image data for correction rather than silently choosing a date or shift', async () => {
  mocks.read.mockResolvedValue('Peças embaladas: 100');
  const onRegister = vi.fn().mockResolvedValue({});
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
  await screen.findByRole('region', { name: 'Conferir produção reconhecida' });
  expect(onRegister).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Registrar produção reconhecida' });
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Data da produção reconhecida'), { target: { value: '2026-10-19' } });
  fireEvent.change(screen.getByLabelText('Turno reconhecido 1'), { target: { value: '2º Turno' } });
  fireEvent.click(button);
  await waitFor(() => expect(onRegister).toHaveBeenCalledTimes(1));
  expect(onRegister.mock.calls[0][0]).toMatchObject({ date: '2026-10-19', entries: [{ shift: '2º Turno' }] });
});
it('retains recognized values after a save error so the registration can be retried', async () => {
  mocks.read.mockResolvedValue('Data: 21/10/2026 | Turno: 1º\nPeças embaladas: 20');
  const onRegister = vi.fn().mockRejectedValueOnce(new Error('Rede indisponível')).mockResolvedValue({ importSummary: { registered: 1, skipped: 0 } });
  await open({ onRegister });
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('Rede indisponível');
  expect(screen.getByLabelText('Quantidade reconhecida 1')).toHaveValue(20);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Registrar produção reconhecida' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Registrar produção reconhecida' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Pronto para outra imagem'));
});

