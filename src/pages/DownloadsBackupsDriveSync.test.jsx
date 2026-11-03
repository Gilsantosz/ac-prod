import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({
  sync: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(),
  refetchFiles: vi.fn(), refetchDrive: vi.fn(),
  drive: { setting: { enabled: true }, totals: { total: 3, pending: 3, synced: 0, archived: 0, error: 0, available: 3 }, latestFiles: [] },
}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin-test', role: 'admin' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector-test', generation: 1 }) }));
vi.mock('@/lib/workspaceExportGuard', () => ({ beginWorkspaceExport: () => () => {} }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn(), AUDIT_ACTIONS: {} }));
vi.mock('@/components/backups/ScopedPcpResetDialog', () => ({ default: () => null }));
vi.mock('@/lib/googleDriveArchiveService', () => ({
  fetchGoogleDriveArchiveStatus: vi.fn(), saveGoogleDriveArchiveSettings: vi.fn(),
  syncGoogleDriveArchive: state.sync, downloadGoogleDriveBackup: vi.fn(), connectGoogleDriveArchive: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: state.success, warning: state.warning, error: state.error } }));
vi.mock('@tanstack/react-query', () => ({ useQuery: ({ queryKey }) => queryKey[0] === 'google-drive-archive-status'
  ? { data: state.drive, isFetched: true, error: null, refetch: state.refetchDrive }
  : queryKey[0] === 'backup-files'
    ? { data: { rows: [], total: 0, hasMore: false }, isLoading: false, isFetching: false, error: null, refetch: state.refetchFiles }
    : { data: [], isLoading: false, error: null, refetch: vi.fn() } }));

import DownloadsBackups from './DownloadsBackups';

beforeEach(() => { state.sync.mockReset(); });
afterEach(cleanup);

describe('resultado da sincronização do Drive', () => {
  it('exibe o dia em português, mantém o valor ISO nativo e limpa a seleção', () => {
    render(<MemoryRouter><DownloadsBackups /></MemoryRouter>);
    expect(screen.getByText('Todas as datas')).toBeInTheDocument();
    const input=screen.getByLabelText('Data dos arquivos');
    fireEvent.change(input,{target:{value:'2026-10-31'}});
    expect(input).toHaveValue('2026-10-31');
    expect(screen.getByText('31/10/2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Limpar data dos arquivos'}));
    expect(input).toHaveValue('');expect(screen.getByText('Todas as datas')).toBeInTheDocument();
  });

  it('conserva os cabeçalhos dos arquivos sem apresentar registros fictícios no setor vazio', () => {
    render(<MemoryRouter><DownloadsBackups /></MemoryRouter>);
    const table=screen.getByRole('table');
    expect(screen.getByRole('columnheader',{name:'Nome do arquivo',exact:true})).toBeVisible();
    expect(screen.getByText('Nenhum arquivo de backup encontrado').closest('td')).toHaveAttribute('colspan','6');
    expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('mostra aviso com sucesso e falhas parciais sem anunciar sucesso total', async () => {
    state.sync.mockResolvedValue({ success: false, synced: 2, failed: 1, message: '2 arquivo(s) sincronizados com o Google Drive.' });
    render(<MemoryRouter><DownloadsBackups /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Sincronizar Pendentes' }));
    await waitFor(() => expect(state.warning).toHaveBeenCalledWith('2 arquivo(s) sincronizados; 1 arquivo(s) falharam.', expect.objectContaining({ description: expect.stringContaining('continuam pendentes') })));
    expect(state.success).not.toHaveBeenCalled();
    expect(state.refetchFiles).toHaveBeenCalledOnce();
    expect(state.refetchDrive).toHaveBeenCalledOnce();
  });

  it('confirma o lote quando todos os arquivos foram sincronizados', async () => {
    state.sync.mockResolvedValue({ success: true, synced: 3, failed: 0, message: '3 arquivo(s) sincronizados com o Google Drive.' });
    render(<MemoryRouter><DownloadsBackups /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Sincronizar Pendentes' }));
    await waitFor(() => expect(state.success).toHaveBeenCalledWith('3 arquivo(s) sincronizados com o Google Drive.'));
    expect(state.warning).not.toHaveBeenCalled();
    expect(state.sync).toHaveBeenCalledWith({ archiveLocal: false, limit: 50 });
  });
});
