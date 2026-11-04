import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ scope: { id: 'sector-a', generation: 1 }, calls: [], rows: [], count: 126, error: null, after: null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => state.scope, workspaceError: () => new Error('O setor mudou.') }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from(table) {
  const query = {};
  for (const method of ['select', 'order', 'range', 'eq', 'gte', 'lt', 'or', 'retry']) query[method] = (...args) => { state.calls.push([table, method, ...args]); return query; };
  query.abortSignal = async () => { state.after?.(); return { data: state.rows, count: state.count, error: state.error }; };
  return query;
} } }));

import { readBackupFilesPage, backupSearchTerm, formatBackupSize, googleDriveFileUrl } from './backupFilesService';
import { integrityLogPresentation, localCalendarDate, systemLogSearchFilter } from './auditLogPresentation';

beforeEach(() => { state.scope = { id: 'sector-a', generation: 1 }; state.calls = []; state.rows = []; state.count = 126; state.error = null; state.after = null; });

describe('consulta real de backups', () => {
  it('alcança arquivos além dos primeiros 100 e mantém a relação do pedido na busca', async () => {
    state.rows = [{ id: 'backup-126', production_orders: { order_code: 'PED-126', customer_name: 'Cliente Alfa' } }];
    const result = await readBackupFilesPage({ page: 5, search: 'Alfa', type: 'xml' });
    expect(result).toEqual({ rows: state.rows, total: 126, hasMore: false });
    expect(state.calls).toContainEqual(['backup_files', 'range', 125, 149]);
    expect(state.calls).toContainEqual(['backup_files', 'eq', 'file_type', 'xml']);
    expect(state.calls).toContainEqual(['backup_files', 'or', 'order_code.ilike.%Alfa%,customer_name.ilike.%Alfa%', { referencedTable: 'matched_order' }]);
    expect(state.calls).toContainEqual(['backup_files', 'or', 'file_name.ilike.%Alfa%,matched_order.not.is.null']);
    expect(state.calls.find(call => call[1] === 'select')[2]).toContain('production_orders(order_code,customer_name)');
  });

  it('combina o dia completo, situação e ordenação na leitura do setor', async () => {
    await readBackupFilesPage({ date:'2026-10-31', status:'archived', ascending:true });
    expect(state.calls).toContainEqual(['backup_files','gte','generated_at',new Date('2026-10-31T00:00:00').toISOString()]);
    expect(state.calls).toContainEqual(['backup_files','lt','generated_at',new Date('2026-11-01T00:00:00').toISOString()]);
    expect(state.calls).toContainEqual(['backup_files','eq','status','archived']);
    expect(state.calls).toContainEqual(['backup_files','order','generated_at',{ascending:true}]);
  });

  it('mostra falhas e descarta respostas de um setor anterior', async () => {
    state.error = new Error('Sem permissão');
    await expect(readBackupFilesPage()).rejects.toThrow('Sem permissão');
    state.error = null;
    state.after = () => { state.scope = { id: 'sector-b', generation: 2 }; };
    await expect(readBackupFilesPage()).rejects.toThrow('setor mudou');
    const controller = new AbortController(); controller.abort();
    await expect(readBackupFilesPage({ signal: controller.signal })).rejects.toThrow('cancelada');
  });

  it('trata tamanho numérico como número e rejeita links que não pertencem ao Drive', () => {
    expect(formatBackupSize('1073741824')).toBe('1 GB');
    expect(formatBackupSize(null)).toBe('0 B');
    expect(backupSearchTerm('pedido,(%)"*\\')).toBe('pedido');
    expect(googleDriveFileUrl('javascript:alert(1)')).toBeNull();
    expect(googleDriveFileUrl('https://drive.google.com.example.test/file')).toBeNull();
    expect(googleDriveFileUrl('https://drive.google.com/file/d/example/view')).toContain('drive.google.com/file/');
  });
});

describe('apresentação fiel dos logs', () => {
  it('não apresenta uma validação desconhecida como aprovada', () => {
    expect(integrityLogPresentation({ status: 'pending' }).tone).toBe('neutral');
    expect(integrityLogPresentation({ result_status: 'future_status' }).tone).toBe('neutral');
    expect(integrityLogPresentation({ result_status: 'rejected' }).label).toBe('Reprovado');
    expect(integrityLogPresentation({ result_status: 'approved', error_message: 'Detalhe real' }).message).toBe('Detalhe real');
  });

  it('inclui o ID real do evento na busca e conserva a data local escolhida', () => {
    const id = '12345678-1234-1234-1234-123456789abc';
    expect(systemLogSearchFilter(id)).toContain(`id.eq.${id}`);
    expect(systemLogSearchFilter('Pessoa')).not.toContain('id.eq.');
    expect(localCalendarDate(new Date(2026, 9, 31, 23, 59))).toBe('2026-10-31');
  });
});
