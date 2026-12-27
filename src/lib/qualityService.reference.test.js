import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateQualityDashboardMetrics, getDefectCatalog, saveDefectInCatalog, getNonconformities } from './qualityService';

const db = vi.hoisted(() => ({ data: [], error: null, calls: [] }));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from(table) {
    db.calls.push(['from', table]);
    const query = {};
    for (const method of ['select', 'eq', 'order', 'in', 'gte', 'lte', 'range', 'or', 'ilike']) query[method] = (...args) => { db.calls.push([method, ...args]); return query; };
    query.then = resolve => Promise.resolve({ data: db.data, error: db.error, count: db.data.length }).then(resolve);
    return query;
  } },
}));
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn() }));
vi.mock('@/lib/reportBranding', () => ({ downloadBlob: vi.fn() }));

describe('qualidade: origem dos dados e amostras', () => {
  beforeEach(() => { db.data = []; db.error = null; db.calls = []; });
  it('mantém o catálogo realmente vazio, sem fabricar IDs editáveis', async () => {
    expect(await getDefectCatalog({ activeOnly: false })).toEqual([]);
  });
  it('propaga falha de permissão/rede do catálogo para a tela', async () => {
    db.error = { code: '42501', message: 'Acesso negado' };
    await expect(getDefectCatalog()).rejects.toMatchObject({ code: '42501' });
  });
  it('rejeita cadastro com ordem inválida antes de chamar o banco', async () => {
    await expect(saveDefectInCatalog({ code: 'DEF-090', name: 'Furo', six_m_category: 'Máquina', default_severity: 'high', display_order: -1 })).rejects.toThrow('ordem de exibição');
    expect(db.calls).toEqual([]);
  });
  it('não interpreta vírgulas e aspas de uma busca como filtros PostgREST', async () => {
    await getNonconformities({ search: 'painel, "azul"', cellName: 'Usinagem' });
    expect(db.calls).toContainEqual(['eq', 'cell_name', 'Usinagem']);
    const clause = db.calls.find(([method, value]) => method === 'or' && value.includes('nc_code'))[1];
    expect(clause).toContain('nc_code.ilike."%painel, \\"azul\\"%"');
    expect(clause.match(/\.ilike\./g)).toHaveLength(5);
  });
  it('acha a NC pelo código da peça, resolvendo antes o id da peça', async () => {
    db.data = [{ id: '11111111-2222-4333-8444-555555555555' }];
    await getNonconformities({ search: '97720002', includeActions: false });
    expect(db.calls).toContainEqual(['from', 'production_pieces']);
    const pieceLookup = db.calls.find(([method, value]) => method === 'or' && value.includes('piece_uid'))[1];
    expect(pieceLookup).toBe('piece_uid.eq."97720002",traceability_code.eq."97720002",piece_code.eq."97720002"');
    const clause = db.calls.find(([method, value]) => method === 'or' && value.includes('nc_code'))[1];
    expect(clause).toContain('piece_id.in.(11111111-2222-4333-8444-555555555555)');
  });
  it('calcula limites p e u com média ponderada e preserva precisão em amostras desiguais', () => {
    const metrics = calculateQualityDashboardMetrics({
      readings: [
        { id: 'a1', status: 'approved', quantity: 90, created_at: '2026-10-01T12:00:00Z' },
        { id: 'r1', status: 'rejected', quantity: 10, created_at: '2026-10-01T12:00:00Z' },
        { id: 'a2', status: 'approved', quantity: 6, created_at: '2026-10-02T12:00:00Z' },
        { id: 'r2', status: 'rejected', quantity: 4, created_at: '2026-10-02T12:00:00Z' },
      ],
      nonconformities: [
        { id: 'n1', quantity: 2, created_at: '2026-10-01T12:00:00Z' },
        { id: 'n2', quantity: 3, created_at: '2026-10-02T12:00:00Z' },
        { id: 'n3', quantity: 9, created_at: '2026-10-03T12:00:00Z' },
      ],
    });
    const [first, second, noSample] = metrics.pChartData;
    expect(first.pBar).toBeCloseTo(14 / 110, 12);
    expect(first.uBar).toBeCloseTo(5 / 110, 12);
    expect(first.ucl).toBeCloseTo(14 / 110 + 3 * Math.sqrt((14 / 110) * (1 - 14 / 110) / 100), 12);
    expect(second.ucl).toBeGreaterThan(first.ucl);
    expect(second.uclU).toBeCloseTo(5 / 110 + 3 * Math.sqrt((5 / 110) / 10), 12);
    expect(noSample).toMatchObject({ sampleSize: 0, p: null, u: null, pBar: null, uBar: null, ucl: null, lcl: null, uclU: null, lclU: null });
    expect(metrics.totalDefects).toBe(14);
  });
  it('preserva uma taxa pequena que arredondar para três casas ocultaria', () => {
    const { pChartData } = calculateQualityDashboardMetrics({ readings: [
      { id: 'a', status: 'approved', quantity: 9999, created_at: '2026-10-01T12:00:00Z' },
      { id: 'r', status: 'rejected', quantity: 1, created_at: '2026-10-01T12:00:00Z' },
    ] });
    expect(pChartData[0].p).toBe(0.0001);
    expect(pChartData[0].pBar).toBe(0.0001);
  });
});

