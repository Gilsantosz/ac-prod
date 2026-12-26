import { beforeEach, describe, expect, it, vi } from 'vitest';

const pdf = vi.hoisted(() => ({ texts: [], saved: null }));
vi.mock('jspdf', async (original) => {
  const real = await original();
  // O jsPDF instala os métodos na própria instância: anota o que foi escrito sem mudar o desenho.
  class Spy extends real.jsPDF {
    constructor(...args) {
      super(...args);
      const write = this.text.bind(this);
      this.text = (value, x, ...rest) => { pdf.texts.push({ value, x, width: Math.max(...[value].flat().map((line) => this.getTextWidth(line))) }); return write(value, x, ...rest); };
      this.save = (name) => { pdf.saved = name; };
    }
  }
  return { ...real, jsPDF: Spy };
});
vi.mock('@/lib/workspaceExportGuard', () => ({ beginWorkspaceExport: () => () => {} }));
vi.mock('@/lib/brandAssets', async (original) => ({ ...(await original()), loadCompanyLogoDataUrl: async () => null }));
const { exportOeeReport, pdfMinutes, pdfPercent } = await import('./exportOeeReport');
const { createOeeReportDefinition } = await import('./reports/oeeReportDefinition');
const { OEE_METHOD, OEE_NOTES } = await import('./oeeEngine');

const overall = { available: true, oee: 61.3, availability: 94, performance: 65.4, quality: 99.8, plannedMinutes: 465, operatingMinutes: 437, idealMinutes: 285.6, idealGoodMinutes: 285, comparableGroups: 3, totalGroups: 4, estimated: true, notes: [OEE_NOTES.no_stops],
  losses: [{ key: 'availability', label: 'Paradas', minutes: 28 }, { key: 'performance', label: 'Ritmo abaixo da capacidade', minutes: 151.4 }, { key: 'quality', label: 'Peças reprovadas', minutes: 0.6 }] };
const corte = { cell: 'Corte', available: true, oee: 51.8, availability: 91.7, performance: 56.6, quality: 99.9, produced: 907, downtimeMin: 387, plannedMin: 4650, groups: [{ available: true, metric_unit: 'sheets' }], losses: overall.losses };
const written = () => pdf.texts.flatMap((row) => row.value).join('\n');

beforeEach(() => { pdf.texts = []; pdf.saved = null; });

describe('relatório de OEE', () => {
  it('leva o placar, as perdas, as células, as paradas e o que ficou fora da conta', async () => {
    await exportOeeReport({ overall, byCell: [corte], stopsByReason: [{ reason: 'Setup / Troca', minutes: 896, count: 28 }], methodology: OEE_METHOD, meta: { title: 'Relatório de OEE' },
      groups: [{ cell: 'Separação', shift: '1º Turno', available: false, ignored: false, reasons: ['Sem capacidade nominal'] }] }, 'oee.pdf');
    for (const part of ['Estimada', 'a disponibilidade foi considerada 100%', '61,3%', 'Ritmo abaixo da capacidade', '- 2h31', 'Corte', '51,8%', '6h27', '14h56 · 28 vezes', 'Sem capacidade nominal', 'Separação (1º)']) expect(written()).toContain(part);
    expect(pdf.saved).toBe('oee.pdf');
  });
  it('nenhum texto passa da margem direita da folha', async () => {
    await exportOeeReport({ overall, byCell: [corte], methodology: OEE_METHOD, meta: { title: 'Relatório de OEE' } });
    expect(pdf.texts.filter((row) => typeof row.x === 'number' && row.x < 100 && row.x + row.width > 197).map((row) => row.value)).toEqual([]);
  });
  it('sem base não vira zero, e o tempo sai em horas', () => {
    expect([pdfPercent(null), pdfPercent(61.34), pdfMinutes(null), pdfMinutes(59.6), pdfMinutes(35)]).toEqual(['Sem base', '61,3%', '—', '1h00', '35 min']);
  });
  it('a planilha avisa o que foi presumido em cada célula', () => {
    const [estimated, missing] = createOeeReportDefinition({ overall, byCell: [{ ...corte, estimated: true, notes: [OEE_NOTES.no_stops] }, { cell: 'Bordo', available: false, reasons: ['Falta a capacidade nominal.'], groups: [] }] }).tables[0].rows;
    expect(estimated).toMatchObject({ basis: 'Estimado', remarks: OEE_NOTES.no_stops });
    expect(missing).toMatchObject({ basis: 'Sem base', remarks: 'Falta a capacidade nominal.' });
  });
  it('a planilha traz a duração real das paradas, a unidade e cada perda', () => {
    const report = createOeeReportDefinition({ overall, byCell: [corte], occurrences: [{ date: '2026-12-14', shift: '1º Turno', cell: 'Corte', reason: 'Setup', downtime: 0, duration_minutes: 42 }], period: { from: '2026-12-08', to: '2026-12-14' } });
    expect(report.period).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(report.tables[0].rows[0]).toMatchObject({ unit: 'chapas', plannedMin: 4650, performanceLoss: 151.4 });
    expect(report.tables[1].rows[0].downtime).toBe(42);
  });
});
