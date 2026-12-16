import { describe, expect, it } from 'vitest';
import { analyzeTimecard, summarizeTimecards } from './timecardAnalysis.js';
import { createTimecardReport } from './timecardReport.js';
import { TIMECARD_COLUMNS } from './timecardParser.js';

const values = (partial = {}) => ({ ...Object.fromEntries(TIMECARD_COLUMNS.map(column => [column, 0])), ...partial });
const person = (code, name, balance, days = []) => analyzeTimecard({
  id: code, source: 'ponto.pdf', period: { from: '2026-11-15', to: '2026-12-15' },
  employee: { code, name, role: 'OPERADOR', team: 'EQP', location: '', category: 'Mensalista' },
  schedules: { '0241': ['14:30', '19:30', '20:00', '22:30'] }, days,
  totals: { worked: 9000, night: 600, bank_credit: 0, bank_debit: days.reduce((sum, day) => sum + day.values.bank_debit, 0), bank_balance: balance },
});

describe('createTimecardReport', () => {
  it('põe o banco de horas como base (mais negativo primeiro) e as ocorrências na planilha de análise', () => {
    const summary = summarizeTimecards([
      person('2', 'BRUNO', 600),
      person('1', 'ANA', -358, [{ date: '2026-12-02', day: 2, weekday: 'QUA', code: '0241', punches: ['18:48', '19:42', '20:10', '22:30'], note: '', values: values({ bank_debit: 256 }), unread: [] }]),
    ]);
    const report = createTimecardReport({ from: '2026-11-15', to: '2026-12-15', summary }, { generatedBy: 'RH', files: 1 });
    const [bank, occurrences] = report.tables;
    expect(bank).toMatchObject({ id: 'banco-horas', primary: true, sheet: 'data' });
    expect(bank.rows.map(row => [row.name, row.balance, row.balance_hours, row.status])).toEqual([
      ['ANA', '−5:58', -5.97, 'Negativo · cobrar'],
      ['BRUNO', '10:00', 10, 'Positivo · crédito'],
    ]);
    expect(occurrences).toMatchObject({ id: 'ocorrencias', sheet: 'analysis' });
    expect(occurrences.rows).toEqual([expect.objectContaining({ name: 'ANA', date: '02/12/2026', type: 'Atraso', minutes: '4:16', impact: 'Banco de horas' })]);
    expect(report.summary.find(item => item.key === 'negative_hours').value).toBe(5.97);
  });

  it('recusa exportar sem cartões carregados', () => {
    expect(() => createTimecardReport({ from: '2026-11-15', to: '2026-12-15', summary: summarizeTimecards([]) })).toThrow(/Carregue/);
  });
});
