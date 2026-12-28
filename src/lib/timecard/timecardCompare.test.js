import { describe, expect, it } from 'vitest';
import { summarizeTimecards, analyzeTimecard } from './timecardAnalysis';
import { buildTimecardComparison } from './timecardCompare';

// Nomes fictícios. Turno 14:30–22:30 (0241), noite 22:30–06:30 (0301) e folga (9999).
const schedules = { '0241': ['14:30', '19:30', '20:00', '22:30'], '0301': ['22:30', '02:00', '02:30', '06:30'] };
const work = (date, extra = {}) => ({ date, code: '0241', punches: ['14:30', '19:30', '20:00', '22:30'], values: { worked: 450 }, ...extra });
const absent = (date, extra = {}) => ({ date, code: '0241', punches: [], values: { absence_late: 450 }, note: 'Falta', ...extra });
const off = date => ({ date, code: '9999', punches: [], values: {}, note: 'DSR' });
const late = (date, arrival, bank) => ({ date, code: '0241', punches: [arrival, '19:30', '20:00', '22:30'], values: { bank_debit: bank } });
const card = (code, name, days, extra = {}) => ({ id: `${code}|p`, period: { from: '2026-12-01', to: '2026-12-15' }, employee: { code, name }, schedules, days, totals: {}, ...extra });
const period = { from: '2026-12-01', to: '2026-12-15' };
const compare = (cards, data, options = {}) => buildTimecardComparison(summarizeTimecards(cards.map(analyzeTimecard)), { employees: [], employments: [], absences: [], ...data }, { period, ...options });
const ana = { id: 'ana', name: 'Ana Exemplo', corporate_id: '0101' };
const link = { id: 'v-ana', employee_id: 'ana', status: 'active' };
const entry = (id, type, starts_at, ends_at, extra = {}) => ({ id, employee_id: 'ana', employment_id: 'v-ana', type, status: 'confirmed', source: 'declared', starts_at, ends_at, ...extra });
const brief = rows => rows.map(row => [row.status, row.date_from, row.reason]);

describe('comparativo dos lançamentos com a folha de ponto', () => {
  it('confere a falta lançada por dia inteiro e pelo horário do turno', () => {
    const result = compare([card('101', 'ANA EXEMPLO', [absent('2026-12-01'), absent('2026-12-02'), work('2026-12-03')])], { employees: [ana], employments: [link], absences: [
      entry('a', 'falta', '2026-12-01T03:00:00Z', '2026-12-02T03:00:00Z'), entry('b', 'falta', '2026-12-02T17:30:00Z', '2026-12-03T01:30:00Z')] });
    expect(brief(result.rows)).toEqual([['match', '2026-12-01', ''], ['match', '2026-12-02', '']]);
    expect(result.pending).toBe(0);
  });

  it('separa o que está só no lançamento, só na folha e com tipo trocado', () => {
    const result = compare([card('101', 'ANA EXEMPLO', [work('2026-12-01'), absent('2026-12-02'), absent('2026-12-03', { note: 'Atestado Medico', values: {} }), off('2026-12-04')])], { employees: [ana], employments: [link], absences: [
      entry('a', 'falta', '2026-12-01T03:00:00Z', '2026-12-02T03:00:00Z'), entry('c', 'falta', '2026-12-03T03:00:00Z', '2026-12-04T03:00:00Z'), entry('d', 'falta', '2026-12-04T03:00:00Z', '2026-12-05T03:00:00Z')] });
    expect(brief(result.rows)).toEqual([
      ['different', '2026-12-03', 'Lançado como falta; na folha é atestado'],
      ['only_system', '2026-12-01', 'A folha mostra o dia trabalhado'],
      ['only_system', '2026-12-04', 'Na folha o dia é DSR'],
      ['only_card', '2026-12-02', '']]);
    expect(result.counts).toMatchObject({ different: 1, only_system: 2, only_card: 1, match: 0 });
    expect(result.rows[0].suggestion).toMatchObject({ type: 'afastamento', starts_at: '2026-12-03T17:30:00.000Z', ends_at: '2026-12-04T01:30:00.000Z' });
  });

  it('compara as horas do atraso com tolerância de 10 minutos e sem contar o intervalo', () => {
    const cards = [card('101', 'ANA EXEMPLO', [late('2026-12-01', '16:15', 105), late('2026-12-02', '15:00', 30), { ...work('2026-12-03'), punches: ['14:30', '19:00'], values: { bank_debit: 180 } }])];
    const result = compare(cards, { employees: [ana], employments: [link], absences: [
      entry('a', 'falta_parcial', '2026-12-01T17:30:00Z', '2026-12-01T19:10:00Z'), entry('b', 'falta_parcial', '2026-12-02T17:30:00Z', '2026-12-02T19:00:00Z'),
      entry('c', 'falta_parcial', '2026-12-03T22:00:00Z', '2026-12-04T01:30:00Z')] });
    expect(brief(result.rows)).toEqual([
      ['different', '2026-12-02', 'Lançado 1:30 h; a folha mostra 0:30 h'], ['match', '2026-12-01', ''], ['match', '2026-12-03', '']]);
    expect(result.rows[0].suggestion).toMatchObject({ type: 'falta_parcial', starts_at: '2026-12-02T17:30:00.000Z', ends_at: '2026-12-02T18:00:00.000Z' });
  });

  it('no turno da noite, o dia inteiro lançado vale só para a jornada que começa naquele dia', () => {
    const night = date => ({ date, code: '0301', punches: ['22:30', '02:00', '02:30', '06:30'], values: { worked: 450 } });
    const result = compare([card('101', 'ANA EXEMPLO', [night('2026-12-01'), { ...absent('2026-12-02'), code: '0301' }, night('2026-12-03')])], { employees: [ana], employments: [link],
      absences: [entry('a', 'falta', '2026-12-02T03:00:00Z', '2026-12-03T03:00:00Z')] });
    expect(brief(result.rows)).toEqual([['match', '2026-12-02', '']]);
  });

  it('usa o relatório manual, inclusive de quem foi lançado só pelo nome, e aponta quem não tem folha', () => {
    const manual = (id, name, type, day, extra = {}) => ({ id, source: 'manual_daily_report', reported_name: name, employee_id: null, employment_id: null, type, status: 'confirmed', started_on: day, ended_on: null, ...extra });
    const result = compare([card('202', 'BRUNO DE LIMA TESTE', [late('2026-12-01', '16:30', 120), absent('2026-12-02')])], { absences: [
      manual('m1', 'Bruno Teste', 'falta_parcial', '2026-12-01', { reported_hours: 2 }), manual('m2', 'Bruno Teste', 'falta', '2026-12-02'), manual('m3', 'Carla Sem Folha', 'falta', '2026-12-02'),
      manual('m4', 'Davi Sem Folha', 'afastamento', '2026-11-10')] });
    expect(result.rows.map(row => [row.status, row.person_name, row.date_from, row.date_to])).toEqual([
      ['match', 'BRUNO DE LIMA TESTE', '2026-12-01', '2026-12-01'], ['match', 'BRUNO DE LIMA TESTE', '2026-12-02', '2026-12-02'],
      ['no_card', 'Davi Sem Folha', '2026-12-01', '2026-12-15'], ['no_card', 'Carla Sem Folha', '2026-12-02', '2026-12-02']]);
  });

  it('junta os dias de um afastamento, passando pela folga, e mostra à parte o que veio da própria folha', () => {
    const leave = date => absent(date, { note: 'Afastamento INSS', values: {} });
    const result = compare([card('101', 'ANA EXEMPLO', [leave('2026-12-03'), leave('2026-12-04'), off('2026-12-05'), off('2026-12-06'), leave('2026-12-07'), absent('2026-12-08')])], { employees: [ana], employments: [link], absences: [
      entry('a', 'afastamento', '2026-12-03T03:00:00Z', null, { ends_at: '2026-12-08T03:00:00Z' }), entry('f', 'falta', '2026-12-08T17:30:00Z', '2026-12-09T01:30:00Z', { source: 'cartao_ponto' })] });
    expect(result.rows.map(row => [row.status, row.date_from, row.date_to, row.days])).toEqual([['match', '2026-12-03', '2026-12-07', 3], ['from_card', '2026-12-08', '2026-12-08', 1]]);
  });

  it('ignora canceladas, diferenças de até 10 minutos e relatório só de banco de horas', () => {
    const result = compare([card('101', 'ANA EXEMPLO', [late('2026-12-01', '14:38', 8)]), card('303', 'SO BANCO', [], { kind: 'bank' })], { employees: [ana], employments: [link],
      absences: [entry('a', 'falta', '2026-12-01T03:00:00Z', '2026-12-02T03:00:00Z', { status: 'cancelled' })] });
    expect(result.rows).toEqual([]);
    expect(result.people).toBe(1);
  });

  it('respeita o cadastro escolhido à mão e a carga enxuta do histórico', () => {
    const cards = [card('999', 'NOME DIFERENTE NA FOLHA', [absent('2026-12-02')], { compact: true })];
    const absences = [entry('a', 'falta', '2026-12-02T03:00:00Z', '2026-12-03T03:00:00Z'), entry('b', 'falta', '2026-12-05T03:00:00Z', '2026-12-06T03:00:00Z')];
    const data = { employees: [ana], employments: [link], absences };
    expect(compare(cards, data).counts).toMatchObject({ no_card: 2, only_card: 1 });
    expect(brief(compare(cards, data, { links: { '999|p': 'ana' } }).rows)).toEqual([['only_system', '2026-12-05', 'A folha não tem ocorrência nesse dia'], ['match', '2026-12-02', '']]);
  });
});
