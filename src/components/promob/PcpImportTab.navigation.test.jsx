import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PcpImportTab from './PcpImportTab';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), batch: null, notify: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'route-test-actor' } }) }));
vi.mock('@/lib/pcpImportPersistence', () => ({ pcpImportPersistence: { load: async () => null, savePayload: async () => {}, saveCheckpoint: async () => {}, clear: async () => {} } }));
vi.mock('@/lib/pcpImportLock', () => ({ withPcpImportLock: async (_, operation) => operation() }));
vi.mock('@/lib/pcpImageHistoryQuery', () => ({ notifyPcpImagesSaved: mocks.notify }));
vi.mock('@/lib/pcpImageService', () => ({ loadPcpImages: async () => [], loadPcpImageRows: async () => [], savePcpImages: vi.fn(), PCP_IMAGE_BUCKET: 'pcp-piece-images' }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  rpc: mocks.rpc, auth: { getUser: async () => ({ data: { user: { id: 'route-test-actor' } } }) },
  from: table => table === 'production_pieces' ? { select: () => ({ in: async () => ({ data: [] }) }) }
    : { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: mocks.batch }) },
  storage: { from: () => ({ upload: async () => ({ error: null }) }) },
} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
afterEach(cleanup);

it('navegar durante um bloco mantém a importação e a volta recupera progresso sem nova criação', async () => {
  const csv = Array.from({ length: 120 }, (_, i) => Object.assign(Array(33).fill(''), {
    0: 'PCP', 1: 'AMBIENTE', 2: 'CLIENTE', 5: '560', 6: '169', 7: '18', 11: 'Painel edi',
    12: String(i + 1), 13: '000123.USI', 25: '15921', 26: 'CORTAR-BORDEAR-USINAR', 28: '146390',
  }).join(';')).join('\n');
  const file = { name: 'navigation.csv', size: csv.length, arrayBuffer: async () => new TextEncoder().encode(csv).buffer };
  const pending = [];
  mocks.rpc.mockImplementation((name, args) => {
    if (name === 'create_pcp_import_batch') {
      mocks.batch = { id: 'route-batch', status: 'parsed', raw_xml_storage_path: args.p_file.raw_xml_storage_path };
      return Promise.resolve({ data: { id: 'route-batch' } });
    }
    return new Promise(resolve => pending.push(() => resolve({ data: { success: true, batch_id: 'route-batch', finalized: args.p_finalize, rows_imported: args.p_rows.at(-1).row_number } })));
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = props => <QueryClientProvider client={client}><PcpImportTab {...props} /></QueryClientProvider>;
  const first = render(tree({ preselectedFile: file, clearPreselected: vi.fn() }));
  const importButton = await screen.findByRole('button', { name: /Importar 1 Arquivo.*120 Peças/ });
  await waitFor(() => expect(importButton).toBeEnabled());
  fireEvent.click(importButton);
  await waitFor(() => expect(pending).toHaveLength(1));
  first.unmount(); // navigation away: the route owns no runner cancellation.
  pending[0]();
  await waitFor(() => expect(pending).toHaveLength(2));
  const second = render(tree({}));
  expect(await screen.findByText(/50 \/ 120 peças/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Importando para Produção...' })).toBeDisabled();
  pending[1](); await waitFor(() => expect(pending).toHaveLength(3));
  pending[2]();
  await screen.findByText('Importado');
  expect(mocks.rpc.mock.calls.filter(([name]) => name === 'create_pcp_import_batch')).toHaveLength(1);
  expect(mocks.rpc.mock.calls.filter(([name]) => name === 'commit_pcp_import').map(([, args]) => args.p_rows.length)).toEqual([50, 50, 20]);
  expect(screen.queryByText('Importando para Produção...')).not.toBeInTheDocument();
  second.unmount(); client.clear();
});

