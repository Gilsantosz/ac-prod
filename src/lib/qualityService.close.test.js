import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeNonconformity } from './qualityService';
import { auditLog } from '@/lib/auditLog';

const db = vi.hoisted(() => ({ row: null, actions: [], requests: [], beforePatch: null, readError: null }));

// Exercise the real Supabase query builder against an in-memory HTTP transport.
// All comparison filters must match at PATCH time, as they do in PostgREST.
vi.mock('@/lib/supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient('https://synthetic-quality.supabase.co', 'synthetic-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init = {}) => {
      const url = new URL(String(input));
      const method = init.method || 'GET';
      db.requests.push({ method, url });
      const reply = (body, status = 200) => new Response(JSON.stringify(body), {
        status, headers: { 'Content-Type': 'application/json' },
      });
      if (url.pathname.endsWith('/quality_actions')) return reply(db.actions);
      if (!url.pathname.endsWith('/quality_nonconformities')) throw new Error(`Unexpected request: ${url.pathname}`);
      if (method === 'GET') {
        if (db.readError) return reply(db.readError, 403);
        return reply({ notes: db.row.notes, updated_at: db.row.updated_at });
      }
      if (method !== 'PATCH') throw new Error(`Unexpected method: ${method}`);
      db.beforePatch?.();
      const matches = [...url.searchParams].every(([field, expression]) => {
        if (field === 'select') return true;
        if (expression === 'is.null') return db.row[field] == null;
        return expression.startsWith('eq.') && String(db.row[field]) === expression.slice(3);
      });
      if (!matches) return reply([]);
      db.row = { ...db.row, ...JSON.parse(init.body) };
      return reply([db.row]);
    } },
  });
  supabase.auth.getUser = vi.fn(async () => ({ data: { user: { id: 'quality-user' } }, error: null }));
  return { supabase };
});
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn() }));
vi.mock('@/lib/reportBranding', () => ({ downloadBlob: vi.fn() }));

describe('encerramento de NC: preservação das observações', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.row = {
      id: 'nc-1', status: 'verification', notes: 'Descrição original, com "medidas".\nEvidência anterior.',
      updated_at: '2026-11-01T10:00:00.000Z',
    };
    db.actions = [
      { id: 'a1', status: 'verified', efficacy_verified: true },
      { id: 'a2', status: 'cancelled', efficacy_verified: false },
    ];
    db.requests = [];
    db.beforePatch = null;
    db.readError = null;
  });

  it('preserva integralmente o texto anterior e anexa a justificativa do encerramento', async () => {
    const originalNotes = db.row.notes;
    const result = await closeNonconformity('nc-1', { notes: '  Eficácia confirmada.  ' });
    expect(result.notes).toBe(`${originalNotes}\n\nEncerramento: Eficácia confirmada.`);
    expect(result).toMatchObject({ status: 'closed', closed_by: 'quality-user' });
    expect(result.closed_at).toBe(result.updated_at);
    expect(auditLog).toHaveBeenCalledOnce();
  });

  it.each([
    { notes: null, updated_at: null },
    { notes: null, updated_at: '2026-11-01T10:00:00.000Z' },
    { notes: '', updated_at: '2026-11-01T10:00:00.000Z' },
  ])('encerra registros sem observações, inclusive campos nulos: %j', async fields => {
    Object.assign(db.row, fields);
    const result = await closeNonconformity('nc-1', { notes: 'Verificado.' });
    expect(result.notes).toBe('Encerramento: Verificado.');
    expect(result.status).toBe('closed');
  });

  it('não sobrescreve uma edição concorrente das observações, mesmo sem mudança de versão', async () => {
    db.beforePatch = () => { db.row.notes = 'Evidência inserida por outra pessoa.'; };
    await expect(closeNonconformity('nc-1', { notes: 'Verificado.' })).rejects.toThrow('foi alterada durante o encerramento');
    expect(db.row).toMatchObject({ status: 'verification', notes: 'Evidência inserida por outra pessoa.' });
    expect(db.row.closed_at).toBeUndefined();
    expect(db.requests.filter(request => request.method === 'PATCH')).toHaveLength(1);
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('não fecha uma versão concorrente mesmo que as observações não tenham mudado', async () => {
    db.beforePatch = () => { db.row.updated_at = '2026-11-01T11:00:00.000Z'; db.row.status = 'analysis'; };
    await expect(closeNonconformity('nc-1', { notes: 'Verificado.' })).rejects.toThrow('revise as alterações');
    expect(db.row.status).toBe('analysis');
    expect(db.row.closed_at).toBeUndefined();
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('mantém o bloqueio quando uma ação ainda não tem eficácia verificada', async () => {
    db.actions = [{ id: 'a1', status: 'completed', efficacy_verified: false }];
    await expect(closeNonconformity('nc-1', { notes: 'Verificado.' })).rejects.toThrow('verifique a eficácia');
    expect(db.requests.some(request => request.method === 'PATCH')).toBe(false);
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('não altera a NC quando a leitura das observações é negada', async () => {
    db.readError = { code: '42501', message: 'Acesso negado.' };
    await expect(closeNonconformity('nc-1', { notes: 'Verificado.' })).rejects.toMatchObject({ code: '42501' });
    expect(db.requests.some(request => request.method === 'PATCH')).toBe(false);
    expect(auditLog).not.toHaveBeenCalled();
  });
});
