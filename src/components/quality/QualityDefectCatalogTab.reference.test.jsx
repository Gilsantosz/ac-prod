import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QualityDefectCatalogTab, { nextDefectCode } from './QualityDefectCatalogTab';

const service = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/qualityService', () => ({
  getDefectCatalog: service.get, saveDefectInCatalog: service.save,
  SIX_M_CATEGORIES: ['Máquina', 'Método', 'Material', 'Mão de obra', 'Medição', 'Meio ambiente'],
}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin', permission_version: 1 } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm', generation: 'one' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const defects = [
  { id: 'a', code: 'DEF-003', name: 'Furação fora de medida', six_m_category: 'Máquina', default_severity: 'high', display_order: 3, active: true, description: 'Diâmetro fora de tolerância' },
  { id: 'b', code: 'DEF-099', name: 'MDF riscado', six_m_category: 'Material', default_severity: 'medium', display_order: 4, active: false },
];
function setup(manage = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><QualityDefectCatalogTab userPermissions={{ manage_quality: manage }} /></QueryClientProvider>);
}
describe('Catálogo 6M conectado', () => {
  beforeEach(() => { service.get.mockReset().mockResolvedValue(defects); service.save.mockReset().mockResolvedValue({ id: 'a' }); });
  it('sugere o próximo código depois do maior código existente, inclusive com lacunas', () => {
    expect(nextDefectCode(defects)).toBe('DEF-100');
  });
  it('filtra categoria e grava estado inativo e descrição pelo editor lateral', async () => {
    setup();
    const user = userEvent.setup();
    await screen.findByText('Furação fora de medida');
    await user.click(screen.getByRole('button', { name: 'Máquina 1' }));
    expect(screen.queryByText('MDF riscado')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Editar defeito Furação fora de medida' }));
    await user.click(screen.getByRole('switch', { name: 'Ativo no catálogo' }));
    const description = screen.getByLabelText('Descrição e orientação para identificação');
    await user.clear(description); await user.type(description, 'Conferir o diâmetro da broca.');
    await user.click(screen.getByRole('button', { name: 'Salvar Defeito' }));
    await waitFor(() => expect(service.save).toHaveBeenCalledTimes(1));
    expect(service.save.mock.calls[0][0]).toMatchObject({ id: 'a', active: false, description: 'Conferir o diâmetro da broca.' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Editar defeito' })).not.toBeInTheDocument());
  });
  it('preserva o editor após falha e impede envios concorrentes', async () => {
    let rejectSave;
    service.save.mockImplementation(() => new Promise((resolve, reject) => { rejectSave = reject; }));
    setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Editar defeito Furação fora de medida' }));
    await user.dblClick(screen.getByRole('button', { name: 'Salvar Defeito' }));
    expect(service.save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Salvando...' })).toBeDisabled();
    rejectSave({ code: '23505', message: 'duplicate' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Este código já está cadastrado');
    expect(screen.getByLabelText('Nome do Defeito *')).toHaveValue('Furação fora de medida');
  });
  it('mostra erro real de leitura e não oferece edição sem autorização', async () => {
    service.get.mockRejectedValue(new Error('Sem acesso ao catálogo'));
    setup(false);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem acesso ao catálogo');
    expect(screen.queryByRole('button', { name: 'Novo Defeito' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Editar defeito/ })).not.toBeInTheDocument();
  });
});

