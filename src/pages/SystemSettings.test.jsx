import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import SystemSettings from './SystemSettings';
import { loadSystemSettings, saveSystemSettings } from '@/lib/systemSettingsService';

const auth = vi.hoisted(() => ({ user: { id: 'admin-1', role: 'admin' }, isLoadingAuth: false }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/lib/systemSettingsService', () => ({ loadSystemSettings: vi.fn(), saveSystemSettings: vi.fn(), DEFAULT_SYSTEM_SETTINGS: { default_timeout_minutes: 30, warning_seconds: 60, collection_exit_minutes: 30 } }));
vi.mock('@/pages/SystemLogs',()=>({default:()=> <p>Conteúdo de auditoria do sistema</p>}));
vi.mock('@/pages/DownloadsBackups',()=>({default:()=> <p>Conteúdo dos backups e Drive</p>}));
vi.mock('@/pages/IntegrityLogs',()=>({default:()=> <p>Conteúdo dos logs de integridade</p>}));

const initial = {
  default_timeout_minutes: 30,
  warning_seconds: 60,
  role_timeouts: { operator: 10 },
  cell_timeouts: {},
  sectors: [],
  version: 4,
  cell_catalog: [{ id: 'cell-1', name: 'Corte', active: true }, { id: 'cell-2', name: 'Borda', active: true }],
};

describe('Configurações do sistema', () => {
  beforeEach(() => {
    auth.user = { id: 'admin-1', role: 'admin' };
    auth.isLoadingAuth = false;
    loadSystemSettings.mockResolvedValue(structuredClone(initial));
    saveSystemSettings.mockImplementation(async (payload) => ({ ...payload, version: 5 }));
  });

  it('bloqueia acesso direto de gestor e não carrega configurações administrativas', () => {
    auth.user = { role: 'manager', permissions: { manage_users: true, manage_system_settings: true, view_integrity_logs:false } };
    renderWithProviders(<SystemSettings />);
    expect(screen.getByRole('heading', { name: 'Acesso restrito' })).toBeInTheDocument();
    expect(loadSystemSettings).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Salvar configurações' })).not.toBeInTheDocument();
  });

  it('abre os logs diretamente nas Configurações sem carregar sessões ou backups em segundo plano',async()=>{
    renderWithProviders(<SystemSettings />, {initialEntries:['/configuracoes?tab=system-logs']});
    expect(await screen.findByText('Conteúdo de auditoria do sistema')).toBeVisible();
    expect(screen.queryByText('Conteúdo dos backups e Drive')).toBeNull();
    expect(loadSystemSettings).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('tab',{name:'Backups & Drive'}));
    expect(await screen.findByText('Conteúdo dos backups e Drive')).toBeVisible();
    expect(loadSystemSettings).not.toHaveBeenCalled();
  });

  it('mantém somente a aba autorizada para leitores de integridade mesmo com link administrativo',async()=>{
    auth.user={id:'supervisor',role:'supervisor',permissions:{view_integrity_logs:true}};
    renderWithProviders(<SystemSettings />, {initialEntries:['/configuracoes?tab=backups']});
    expect(await screen.findByText('Conteúdo dos logs de integridade')).toBeVisible();
    expect(screen.queryByRole('tab',{name:'Acessos e sessões'})).toBeNull();
    expect(screen.queryByRole('tab',{name:'Backups & Drive'})).toBeNull();
    expect(screen.queryByRole('tab',{name:'Logs do Sistema'})).toBeNull();
    expect(loadSystemSettings).not.toHaveBeenCalled();
  });

  it('preserva alterações não salvas em sessões ao consultar os logs',async()=>{
    renderWithProviders(<SystemSettings />);
    const timeout=await screen.findByLabelText('Tempo sem atividade em minutos');
    await userEvent.clear(timeout);await userEvent.type(timeout,'45');
    await userEvent.click(screen.getByRole('tab',{name:'Logs do Sistema'}));
    await screen.findByText('Conteúdo de auditoria do sistema');
    await userEvent.click(screen.getByRole('tab',{name:'Acessos e sessões'}));
    expect(screen.getByLabelText('Tempo sem atividade em minutos')).toHaveValue(45);
    expect(loadSystemSettings).toHaveBeenCalledTimes(1);
    expect(saveSystemSettings).not.toHaveBeenCalled();
  });

  it('salva tempo padrão e remove regra em branco para restaurar a herança', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SystemSettings />);
    const timeout = await screen.findByLabelText('Tempo sem atividade em minutos');
    await user.clear(timeout);
    await user.type(timeout, '45');
    await user.click(screen.getByRole('tab', { name: 'Por perfil' }));
    await user.clear(screen.getByLabelText('Operador / Usuário'));
    await user.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(saveSystemSettings).toHaveBeenCalledWith(expect.objectContaining({ default_timeout_minutes: 45, role_timeouts: {}, version: 4 })));
    expect(await screen.findByText(/Configurações salvas/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar configurações' })).toBeDisabled();
  });

  it('restaura apenas os valores gerais no rascunho e grava somente ao salvar', async () => {
    loadSystemSettings.mockResolvedValueOnce({ ...initial, default_timeout_minutes: 45, warning_seconds: 90 });
    renderWithProviders(<SystemSettings />);
    expect(await screen.findByLabelText('Tempo sem atividade em minutos')).toHaveValue(45);
    await userEvent.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
    expect(screen.getByLabelText('Tempo sem atividade em minutos')).toHaveValue(30);
    expect(saveSystemSettings).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(saveSystemSettings).toHaveBeenCalledTimes(1));
    expect(saveSystemSettings).toHaveBeenCalledWith(expect.objectContaining({
      default_timeout_minutes: 30, warning_seconds: 60, role_timeouts: { operator: 10 }, version: 4,
    }));
  });

  it('define por quanto tempo o operador pode sair da Coleta, aceita 0 e recusa fora do limite', async () => {
    loadSystemSettings.mockResolvedValueOnce({ ...initial, collection_exit_minutes: 30 });
    renderWithProviders(<SystemSettings />);
    const exit = await screen.findByLabelText('Tempo fora da Coleta em minutos');
    expect(exit).toHaveValue(30);
    await userEvent.clear(exit);
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    expect(screen.getByRole('alert')).toHaveTextContent('de 0 a 480 minutos');
    await userEvent.type(exit, '481');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    expect(screen.getByRole('alert')).toHaveTextContent('de 0 a 480 minutos');
    expect(saveSystemSettings).not.toHaveBeenCalled();
    await userEvent.clear(exit);
    await userEvent.type(exit, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(saveSystemSettings).toHaveBeenCalledWith(expect.objectContaining({ collection_exit_minutes: 0 })));
  });

  it('não mostra nem envia a saída da Coleta enquanto o banco não tiver o campo', async () => {
    renderWithProviders(<SystemSettings />);
    const timeout = await screen.findByLabelText('Tempo sem atividade em minutos');
    expect(screen.queryByLabelText('Tempo fora da Coleta em minutos')).toBeNull();
    await userEvent.clear(timeout);
    await userEvent.type(timeout, '20');
    await userEvent.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(saveSystemSettings).toHaveBeenCalledTimes(1));
    expect(saveSystemSettings.mock.calls[0][0]).not.toHaveProperty('collection_exit_minutes');
  });

  it('mantém a edição após conflito de versão e permite recarregar explicitamente', async () => {
    const user = userEvent.setup();
    saveSystemSettings.mockRejectedValueOnce(Object.assign(new Error('Conflito de versão'), { code: '40001' }));
    renderWithProviders(<SystemSettings />);
    const timeout = await screen.findByLabelText('Tempo sem atividade em minutos');
    await user.clear(timeout);
    await user.type(timeout, '15');
    await user.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Outro administrador alterou');
    expect(timeout).toHaveValue(15);
    expect(loadSystemSettings).toHaveBeenCalledTimes(1);
    loadSystemSettings.mockResolvedValueOnce({ ...initial, default_timeout_minutes: 20, version: 5 });
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.getByLabelText('Tempo sem atividade em minutos')).toHaveValue(20));
  });

  it('associa células a setores sem duplicar a mesma célula em outro setor', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SystemSettings />);
    await screen.findByLabelText('Tempo sem atividade em minutos');
    await user.click(screen.getByRole('tab', { name: 'Setores' }));
    await user.click(screen.getByRole('button', { name: 'Adicionar setor' }));
    await user.type(screen.getByLabelText('Nome do setor 1'), 'LSM');
    await user.click(screen.getByRole('checkbox', { name: 'Corte' }));
    await user.type(screen.getByLabelText('Tempo do setor 1'), '25');
    await user.click(screen.getByRole('button', { name: 'Adicionar setor' }));
    await user.type(screen.getByLabelText('Nome do setor 2'), 'CS');
    expect(screen.getByRole('checkbox', { name: 'Corte Já pertence a LSM' })).toBeDisabled();
    await user.click(screen.getAllByRole('checkbox', { name: 'Borda' })[1]);
    await user.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(saveSystemSettings).toHaveBeenCalledWith(expect.objectContaining({ sectors: [
      expect.objectContaining({ name: 'LSM', cell_ids: ['cell-1'], timeout_minutes: 25 }),
      expect.objectContaining({ name: 'CS', cell_ids: ['cell-2'], timeout_minutes: null }),
    ] })));
  });

  it('valida regras de outras abas antes de salvar e mantém a edição inválida visível', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SystemSettings />);
    await screen.findByLabelText('Tempo sem atividade em minutos');
    await user.click(screen.getByRole('tab', { name: 'Por perfil' }));
    await user.clear(screen.getByLabelText('Operador / Usuário'));
    await user.type(screen.getByLabelText('Operador / Usuário'), '0');
    await user.click(screen.getByRole('tab', { name: 'Geral' }));
    await user.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Tempo por nível de acesso: informe um número inteiro');
    expect(saveSystemSettings).not.toHaveBeenCalled();
    await user.click(screen.getByRole('tab', { name: 'Por perfil' }));
    expect(screen.getByLabelText('Operador / Usuário')).toHaveValue(0);
  });

  it('permite remover explicitamente referências a células excluídas para recuperar uma configuração salvável', async () => {
    const user = userEvent.setup();
    loadSystemSettings.mockResolvedValueOnce({
      ...initial,
      cell_timeouts: { 'removed-cell': 12, 'cell-1': 15 },
      sectors: [{ id: 'sector-1', name: 'LSM', cell_ids: ['removed-cell', 'cell-1'], timeout_minutes: 20 }],
    });
    renderWithProviders(<SystemSettings />);
    const cleanup = await screen.findByRole('button', { name: 'Remover referências a células excluídas' });
    expect(saveSystemSettings).not.toHaveBeenCalled();
    await user.click(cleanup);
    expect(screen.queryByRole('button', { name: 'Remover referências a células excluídas' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(saveSystemSettings).toHaveBeenCalledWith(expect.objectContaining({
      cell_timeouts: { 'cell-1': 15 },
      sectors: [{ id: 'sector-1', name: 'LSM', cell_ids: ['cell-1'], timeout_minutes: 20 }],
    })));
  });
});
