import React from 'react';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ user: null, workspace: null, from: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mock.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mock.workspace }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mock.from } }));
vi.mock('@/lib/operationalAlertService', () => ({ runOperationalAlertDiagnostics: vi.fn(), resolveAlertManually: vi.fn() }));
vi.mock('@/lib/collectionService', () => ({ requestPieceReplacement: vi.fn() }));
import OperationalAlertsPanel from './OperationalAlertsPanel';
const alert = { id:'synthetic-alert', type:'stuck_pieces_group', metadata:{piece_id:'synthetic-piece'} };
const piece = { id:'synthetic-piece', traceability_code:'00000001', production_orders:{customer_trade_name:'Cliente sintético LSM'} };
let resolve;
let client;
const view = (onClose=vi.fn()) => <QueryClientProvider client={client}><MemoryRouter><OperationalAlertsPanel detailsOnly detailAlert={alert} onDetailClose={onClose}/></MemoryRouter></QueryClientProvider>;
beforeEach(() => {
  mock.user = {id:'same-account',permission_version:'permissions-one'};
  mock.workspace = { context:{id:'LSM',generation:1} };
  client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const delayed = new Promise(r => {resolve=r;});
  mock.from.mockImplementation(table => {
    const chain = new Proxy({}, { get(_target,key) {
      if (key === 'then') return (done,fail) => (table === 'production_pieces' ? delayed : Promise.resolve({data:[]})).then(done,fail);
      return () => chain;
    }});
    return chain;
  });
});
afterEach(() => { cleanup(); client.clear(); vi.clearAllMocks(); });
describe('alert details scope', () => {
  it.each(['permissions','sector','logout'])('closes selected details and ignores a delayed response after %s',async change => {
    const close = vi.fn();
    const page = render(view(close));
    await screen.findByRole('dialog');
    await waitFor(() => expect(mock.from).toHaveBeenCalledWith('production_pieces'));
    if (change === 'permissions') mock.user = {...mock.user,permission_version:'permissions-revoked'};
    if (change === 'sector') mock.workspace = {context:{id:'CS',generation:2}};
    if (change === 'logout') mock.user = null;
    page.rerender(view(close));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(async () => resolve({data:[piece]}));
    expect(screen.queryByText('Cliente sintético LSM')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(close).toHaveBeenCalled();
  });
  it('keeps details for unchanged validated scope and accepts the current response',async () => {
    render(view());
    await screen.findByRole('dialog');
    await act(async () => resolve({data:[piece]}));
    await screen.findByText('Cliente sintético LSM');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
