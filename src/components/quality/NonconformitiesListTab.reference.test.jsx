import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NonconformitiesListTab from './NonconformitiesListTab';

const services = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), close: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'manager', permission_version: 1 } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm', generation: 'one' } }) }));
vi.mock('@/lib/qualityService', async getOriginal => ({
  ...await getOriginal(),
  getNonconformities: services.get, saveQualityAction: services.save, closeNonconformity: services.close,
  NC_STATUS_LABELS: { open: { label: 'Aberta' }, action_plan: { label: 'Plano de Ação' }, verification: { label: 'Em Verificação' }, cancelled: { label: 'Cancelada' } },
  NC_DISPOSITION_LABELS: { rework: { label: 'Retrabalho' } },
}));
const actions = [{ id: 'act', action_type: 'corrective', what: 'Trocar broca', why: 'Desgaste da ferramenta', how: 'Conferir cinco peças', where_location: 'Furadeira 1', how_much: 25, who_owner_name: 'Ana', when_deadline: '2026-10-10', status: 'in_progress', created_at: '2026-10-03T12:00:00Z' }];
const nc = index => ({ id: `nc-${index}`, nc_code: `NC-${index}`, defect_name: 'Furo fora de medida', quantity: 1, severity: 'high', status: 'open', disposition: 'rework', cell_name: 'Furação', created_at: '2026-10-02T12:00:00Z', actions: index === 0 ? actions : [] });
function setup(props = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><MemoryRouter><NonconformitiesListTab userPermissions={{ manage_quality: true }} dateFrom="2026-10-01" dateTo="2026-10-31" cellName="Furação" {...props} /></MemoryRouter></QueryClientProvider>);
}
describe('NCs: filtros, paginação e 5W2H', () => {
  beforeEach(() => {
    services.get.mockReset().mockImplementation(({ offset = 0 }) => Promise.resolve({ nonconformities: Array.from({ length: offset ? 1 : 25 }, (_, index) => nc(index + offset)), count: 26 }));
  });
  it('consulta a segunda página no servidor e volta para a primeira ao filtrar', async () => {
    setup();
    const user = userEvent.setup();
    await screen.findByText('NC-0');
    await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
    await screen.findByText('NC-25');
    expect(services.get).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 25, offset: 25, cellName: 'Furação', dateFrom: '2026-10-01', dateTo: '2026-10-31' }));
    await user.click(screen.getByRole('button', { name: 'Abertas', exact: true }));
    await screen.findByText('NC-0');
    expect(services.get).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'open', offset: 0 }));
  });
  it('consulta o período Hoje quando o início tem hora e o fim é a data civil do mesmo dia', async () => {
    setup({ dateFrom: '2026-10-02T03:00:00.000Z', dateTo: '2026-10-02' });
    expect(await screen.findByText('NC-0')).toBeVisible();
    expect(services.get).toHaveBeenCalledWith(expect.objectContaining({ dateFrom: '2026-10-02T03:00:00.000Z', dateTo: '2026-10-02' }));
  });
  it('expande e mostra os sete campos do plano e seus marcos reais', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Detalhes da NC NC-0', exact: true }));
    for (const text of ['Trocar broca', 'Desgaste da ferramenta', 'Conferir cinco peças', 'Furadeira 1', 'Ana', 'Em andamento']) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar ação: Trocar broca' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Histórico (2)' }));
    expect(screen.getByText('Não conformidade registrada')).toBeInTheDocument();
    expect(screen.getByText('Ação corretiva criada: Trocar broca')).toBeInTheDocument();
    await waitFor(() => expect(services.save).not.toHaveBeenCalled());
  });
});

