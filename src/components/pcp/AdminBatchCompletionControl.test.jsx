import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mock = vi.hoisted(() => ({ preview: vi.fn(), confirm: vi.fn(), apply: vi.fn(), get: vi.fn(), stop: vi.fn(), refresh: vi.fn(), generation: 0 }));
vi.mock('@/lib/adminBatchCompletionService', async original => ({ ...await original(),
  previewAdminBatchCompletion: mock.preview, confirmAdminBatchCompletion: mock.confirm, applyAdminBatchCompletionChunk: mock.apply,
  getAdminBatchCompletion: mock.get, stopAdminBatchCompletion: mock.stop, refreshAfterAdminBatchCompletion: mock.refresh,
  assertAdminBatchCompletionScope: scope => { if (scope.generation !== mock.generation || scope.getActor()?.role !== 'admin') throw Object.assign(new Error('A conta ou o setor mudou'), { code: 'ADMIN_BATCH_SCOPE_CHANGED' }); },
}));
import AdminBatchCompletionControl from './AdminBatchCompletionControl';
const batch = { id: '11111111-1111-4111-8111-111111111111', general_lot_code: '15944', file_name: '15944.csv', status: 'processed' };
const user = { id: '22222222-2222-4222-8222-222222222222', role: 'admin', active: true };
const job = (state = 'preview', processed = 0) => ({ job_id: '33333333-3333-4333-8333-333333333333', batch: { id: batch.id, ...(state === 'completed' ? { production_closed_at: '2026-10-21T01:00:00Z' } : {}) },
 state, processed, total: 50, fingerprint: 'exact-fingerprint', confirmation_text: 'ENCERRAR 15944', summary: { total_roots: 40, total_pieces: 50, pending_steps: 120, pending_replacements: 10, blocked_pieces: 0, rework_pieces: 0, open_nonconformities: 0, can_apply: true, can_resume: true, errors: [] } });
const pending = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function mount(extra = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const context = { id: 'sector', generation: mock.generation, accountId: user.id };
  const Page = props => <QueryClientProvider client={client}><AdminBatchCompletionControl user={user} batch={batch} context={context} {...props} /></QueryClientProvider>;
  return { ...render(<Page {...extra} />), Page };
}
async function open() { fireEvent.click(screen.getByRole('button', { name: 'Encerrar produção do lote 15944' })); await screen.findByLabelText('Motivo do encerramento'); return screen.getByRole('dialog'); }
function fill(dialog, confirmation = 'ENCERRAR 15944') {
  fireEvent.change(within(dialog).getByLabelText('Motivo do encerramento'), { target: { value: 'Conferência física concluída' } });
  fireEvent.change(within(dialog).getByLabelText('Digite ENCERRAR 15944'), { target: { value: confirmation } });
}
beforeEach(() => {
  vi.clearAllMocks(); mock.generation++;
  mock.preview.mockResolvedValue(job()); mock.confirm.mockResolvedValue(job('applying'));
  mock.apply.mockImplementation(async current => job(current.processed === 25 ? 'completed' : 'applying', current.processed + 25));
  mock.get.mockResolvedValueOnce(null).mockResolvedValue(job('applying', 25)); mock.stop.mockResolvedValue(job('stopped', 25)); mock.refresh.mockResolvedValue(true);
});
it.each(['manager', 'operator'])('não mostra ação nem consulta prévia para %s', role => {
  mount({ user: { ...user, role } }); expect(screen.queryByRole('button')).not.toBeInTheDocument(); expect(mock.preview).not.toHaveBeenCalled();
});
it('mostra números reais da prévia e impede confirmação com frase divergente', async () => {
  mount(); const dialog = await open();
  expect(within(dialog).getByText('Etapas pendentes')).toBeVisible(); expect(within(dialog).getByText('120')).toBeVisible();
  fill(dialog, 'ENCERRAR 15945'); expect(within(dialog).getByRole('button', { name: 'Confirmar encerramento do lote' })).toBeDisabled();
  expect(mock.confirm).not.toHaveBeenCalled(); expect(mock.apply).not.toHaveBeenCalled();
});
it('confirma uma única vez, acompanha blocos e mantém falha de refresh separada da conclusão', async () => {
  const gate = pending(); mock.confirm.mockReturnValue(gate.promise); mock.refresh.mockResolvedValue(false);
  const onCompleted = vi.fn(); mount({ onCompleted }); const dialog = await open(); fill(dialog);
  const form = within(dialog).getByRole('button', { name: 'Confirmar encerramento do lote' }).closest('form');
  fireEvent.submit(form); fireEvent.submit(form); expect(mock.confirm).toHaveBeenCalledTimes(1);
  await act(async () => gate.resolve(job('applying')));
  await screen.findByText(/Produção encerrada\. O lote/);
  expect(mock.apply).toHaveBeenCalledTimes(2); await waitFor(() => expect(onCompleted).toHaveBeenCalledOnce());
  expect(screen.getByText(/indicadores precisam ser atualizados/)).toBeVisible();
});
it('continua o job autorizado depois de fechar a janela e sair da página', async () => {
  const gate = pending(), onCompleted = vi.fn(); mock.apply.mockImplementationOnce(() => gate.promise);
  const view = mount({ onCompleted }); const dialog = await open(); fill(dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar encerramento do lote' }));
  await waitFor(() => expect(mock.apply).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole('button', { name: 'Fechar e continuar em segundo plano' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); view.unmount();
  await act(async () => { gate.resolve(job('applying', 25)); });
  await waitFor(() => expect(mock.refresh).toHaveBeenCalledOnce());
  expect(mock.apply).toHaveBeenCalledTimes(2); expect(onCompleted).not.toHaveBeenCalled();
});
it('um job salvo applying só é retomado por clique e consulta o progresso durável', async () => {
  mock.preview.mockResolvedValue(job('applying', 25)); mount();
  fireEvent.click(screen.getByRole('button', { name: 'Encerrar produção do lote 15944' }));
  const resume = await screen.findByRole('button', { name: 'Consultar e retomar encerramento' });
  expect(mock.apply).not.toHaveBeenCalled(); expect(mock.get).toHaveBeenCalledOnce();
  fireEvent.click(resume); await screen.findByText(/Produção encerrada\. O lote/);
  expect(mock.get).toHaveBeenCalledTimes(2); expect(mock.apply).toHaveBeenCalledTimes(1);
  expect(mock.confirm).not.toHaveBeenCalled();
});
it('role alterado durante um bloco oculta ação e impede o próximo bloco', async () => {
  const gate = pending(); mock.apply.mockImplementationOnce(() => gate.promise);
  const { rerender, Page } = mount(); const dialog = await open(); fill(dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar encerramento do lote' }));
  await waitFor(() => expect(mock.apply).toHaveBeenCalledOnce());
  rerender(<Page user={{ ...user, role: 'manager' }} />);
  await act(async () => { gate.resolve(job('applying', 25)); });
  expect(mock.apply).toHaveBeenCalledOnce(); expect(mock.refresh).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Encerrar produção/ })).not.toBeInTheDocument();
});
it('erro desconhecido da confirmação permanece visível sem chamar aplicação ou mostrar conclusão', async () => {
  mock.confirm.mockRejectedValue(new Error('Estado mudou; gere nova prévia'));
  mount(); const dialog = await open(); fill(dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar encerramento do lote' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Estado mudou');
  expect(mock.apply).not.toHaveBeenCalled(); expect(screen.queryByText(/Produção encerrada\. O lote/)).not.toBeInTheDocument();
});

it('interrompe por clique explícito e permite nova prévia sem perder a confirmação parcial', async () => {
  mock.preview.mockResolvedValue(job('applying', 25)); mount();
  fireEvent.click(screen.getByRole('button', { name: 'Encerrar produção do lote 15944' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Interromper encerramento' }));
  expect(await screen.findByText(/Encerramento interrompido\. Os blocos/)).toBeVisible();
  expect(mock.stop).toHaveBeenCalledOnce(); expect(mock.apply).not.toHaveBeenCalled();
  mock.preview.mockResolvedValue(job());
  fireEvent.click(screen.getByRole('button', { name: 'Gerar nova prévia' }));
  expect(await screen.findByLabelText('Motivo do encerramento')).toBeVisible();
  expect(mock.confirm).not.toHaveBeenCalled();
});

it('lote concluído naturalmente usa status próprio e não oferece confirmação administrativa', async () => {
  mock.preview.mockResolvedValue({ state: 'already_completed', closed: true, job_id: null, batch: { id: batch.id, production_archived: true }, processed: 0, total: 0, summary: { can_apply: false, can_resume: false, errors: [] } });
  mount({ batch: { ...batch, production_archived: true } });
  fireEvent.click(screen.getByRole('button', { name: 'Ver conclusão do lote 15944' }));
  expect(await screen.findByText(/Não é necessário um encerramento administrativo/)).toBeVisible();
  expect(screen.queryByLabelText('Motivo do encerramento')).not.toBeInTheDocument();
  expect(mock.confirm).not.toHaveBeenCalled(); expect(mock.apply).not.toHaveBeenCalled();
});

it('prévia atual prevalece sobre flag archived antiga da linha do Histórico', async () => {
  const saved = job('applying', 25); saved.batch.production_archived = false;
  mock.preview.mockResolvedValue(saved); mount({ batch: { ...batch, production_archived: true } });
  fireEvent.click(screen.getByRole('button', { name: 'Ver conclusão do lote 15944' }));
  expect(await screen.findByRole('button', { name: 'Consultar e retomar encerramento' })).toBeVisible();
  expect(screen.queryByText(/Não é necessário um encerramento administrativo/)).not.toBeInTheDocument();
  expect(mock.apply).not.toHaveBeenCalled();
});

it('ao reabrir com encerramento em andamento no servidor, acompanha sozinho sem gravar nem pedir prévia', async () => {
  mock.get.mockReset().mockResolvedValueOnce(job('applying', 25)).mockResolvedValueOnce(job('completed', 50));
  const onCompleted = vi.fn(); mount({ onCompleted });
  fireEvent.click(screen.getByRole('button', { name: 'Encerrar produção do lote 15944' }));
  await screen.findByText(/Produção encerrada\. O lote/);
  expect(mock.preview).not.toHaveBeenCalled(); expect(mock.apply).not.toHaveBeenCalled(); expect(mock.confirm).not.toHaveBeenCalled();
  expect(mock.get).toHaveBeenCalledTimes(2); await waitFor(() => expect(onCompleted).toHaveBeenCalledOnce());
});
it('acompanhando o servidor, mostra interromper e não oferece pausa de bloco', async () => {
  const gate = pending();
  mock.get.mockReset().mockResolvedValueOnce(job('applying', 25)).mockReturnValueOnce(gate.promise);
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Encerrar produção do lote 15944' }));
  expect(await screen.findByRole('button', { name: 'Interromper encerramento' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Fechar e continuar em segundo plano' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Pausar após o bloco atual' })).not.toBeInTheDocument();
  expect(screen.getByText(/25 de 50 peças confirmadas/)).toBeVisible();
  await act(async () => gate.resolve(job('completed', 50)));
  await screen.findByText(/Produção encerrada\. O lote/); expect(mock.apply).not.toHaveBeenCalled();
});
it('mostra que o servidor está conferindo a prévia antes de gravar', async () => {
  const gate = pending(), checking = job('applying', 0); checking.summary.verify_pending = true;
  mock.get.mockReset().mockResolvedValueOnce(checking).mockReturnValueOnce(gate.promise);
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Encerrar produção do lote 15944' }));
  expect(await screen.findByText(/Conferindo no servidor se o lote continua igual à prévia/)).toBeVisible();
  expect(mock.apply).not.toHaveBeenCalled();
  await act(async () => gate.resolve(job('completed', 50)));
});
