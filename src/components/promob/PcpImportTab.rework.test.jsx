import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createPcpImportSession } from '@/lib/pcpImportSession';
import PcpImportTab from './PcpImportTab';

const mock = vi.hoisted(() => ({ session: null, scope: null, pieces: vi.fn(), rpc: vi.fn(), counter: 0 }));
vi.mock('@/hooks/usePcpImportSession', async () => {
  const { useSyncExternalStore } = await import('react');
  return { usePcpImportSession: () => ({ session: mock.session, scope: mock.scope,
    state: useSyncExternalStore(mock.session.subscribe, mock.session.getSnapshot) }) };
});
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mock.rpc, from: () => ({ select: () => ({ in: mock.pieces }) }) } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => ({ enabled: true, context: { id: mock.scope?.sectorId, generation: mock.scope?.generation, accountId: mock.scope?.accountId } }) } }));
vi.mock('./PcpImagesPanel', () => ({ default: () => <div>Imagens PCP</div> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

let workers;
const row = code => Object.assign(Array(33).fill(''), { 0: 'PCP', 1: 'AMBIENTE', 2: 'CLIENTE', 5: '560', 6: '169', 7: '18', 11: 'PORTA',
  12: '1', 13: '000123.USI', 14: code, 24: code, 23: `${code}.PNG`, 25: '15921', 26: 'CORTAR-BORDEAR-EMBALAR', 28: '146390' });
const file = name => ({ name, size: 50, arrayBuffer: async () => new ArrayBuffer(50) });
const answer = (worker, rawRows) => act(async () => { worker.onmessage({ data: { rawRows } }); });
const choose = plan => fireEvent.change(screen.getByLabelText('Selecionar plano e imagens'), { target: { files: [plan] } });
const prepared = extra => ({ data: { suffix: 'AT1', number: 1, known: 2, in_production: 0, open: [], original_lots: [{ lot: '15921', closed: true, pieces: 900 }], ...extra }, error: null });
beforeEach(() => {
  workers = [];
  mock.session = createPcpImportSession(`rework-${++mock.counter}`, { persistence: { load: async () => null }, runExclusive: async (_, run) => run() });
  mock.session.set('restoring', false);
  mock.scope = { accountId: 'actor', sectorId: 'one', generation: 1 };
  mock.pieces.mockReset().mockResolvedValue({ data: [{ piece_uid: '00012345', pcp_import_batch_id: 'old' }, { piece_uid: '00012346', pcp_import_batch_id: 'old' }] });
  mock.rpc.mockReset().mockResolvedValue(prepared());
  vi.stubGlobal('Worker', class { postMessage = vi.fn(); terminate = vi.fn(); constructor() { workers.push(this); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const rows = () => [row('00012345'), row('00012346')];

it('oferece assistência quando o arquivo é de um lote já produzido e aproveita o mesmo arquivo', async () => {
  render(<PcpImportTab />);
  choose(file('15921.csv'));
  await waitFor(() => expect(workers).toHaveLength(1));
  await answer(workers[0], rows());
  expect(await screen.findByText('2 peças deste arquivo já existem no sistema')).toBeVisible();
  expect(mock.rpc).not.toHaveBeenCalled();

  const notice = screen.getByText('2 peças deste arquivo já existem no sistema').closest('section');
  fireEvent.click([...notice.querySelectorAll('button')].find(button => button.textContent === 'Assistência técnica'));
  await waitFor(() => expect(workers).toHaveLength(2));
  await answer(workers[1], rows());
  const order = await screen.findByRole('region', { name: 'Assistência técnica do lote 15921' });
  expect(order).toHaveTextContent('15921-AT1');
  expect(order).toHaveTextContent('Encerrado');
  expect(mock.rpc).toHaveBeenCalledWith('prepare_pcp_rework_v1', { p_kind: 'assistencia', p_lot: '15921', p_orders: ['146390'], p_codes: ['00012345', '00012346'] });
  const { preview } = mock.session.getSnapshot().fileItems[0];
  expect(preview).toMatchObject({ general_lot_code: '15921-AT1', valid_pieces: 2, rework: { suffix: 'AT1', original_lot: '15921' } });
  expect(preview.validRows.map(value => value.barcode)).toEqual(['00012345-AT1', '00012346-AT1']);
  expect(await screen.findByRole('button', { name: /Importar 1 Arquivo.*2 Peças/ })).toBeEnabled();
});

it('impede somente a peça que já está em outra assistência aberta', async () => {
  mock.rpc.mockResolvedValue(prepared({ suffix: 'AT2', open: [{ code: '00012345', lot: '15921-AT1' }] }));
  render(<PcpImportTab />);
  fireEvent.click(screen.getByRole('button', { name: 'Assistência técnica' }));
  choose(file('15921.csv'));
  await waitFor(() => expect(workers).toHaveLength(1));
  await answer(workers[0], rows());
  await waitFor(() => expect(mock.session.getSnapshot().fileItems[0]?.preview?.valid_pieces).toBe(1));
  expect(mock.session.getSnapshot().fileItems[0].preview.validRows[0].barcode).toBe('00012346-AT2');
  expect(mock.session.getSnapshot().fileItems[0].preview.errors[0].errors[0]).toContain('já está em andamento no lote 15921-AT1');
});

it('mostra o motivo quando o servidor recusa a ordem e não prepara nenhuma linha', async () => {
  mock.rpc.mockResolvedValue({ data: null, error: { message: 'Sem permissão para importar.' } });
  render(<PcpImportTab />);
  fireEvent.click(screen.getByRole('button', { name: 'Complemento' }));
  choose(file('15921.csv'));
  await waitFor(() => expect(workers).toHaveLength(1));
  await answer(workers[0], rows());
  await waitFor(() => expect(mock.session.getSnapshot().fileItems[0]?.error || JSON.stringify(mock.session.getSnapshot())).toMatch(/Não foi possível preparar o complemento/));
  expect(mock.session.getSnapshot().fileItems[0]?.preview).toBeFalsy();
});
