import { describe, expect, it } from 'vitest';
import { formatMinutes, markUnreadFiles, mergeTimecards, parseDuration, parseTimecardPage } from './timecardParser.js';
import { FULL_DAY, timecardPageItems } from '@/test/fixtures/timecardPage';

const TOTALS = [
  ['Horas Trabalhadas', '157:00'], ['Hora Noturna', '010:00'], ['Adicional Noturno', '010:00'], ['Hora Reduzida', '001:20'], ['Horas Abonadas', '003:25'], ['Horas Falta', '007:30'],
  ['Horas Atraso', '000:45'], ['Extras 50%', '000:00'], ['Extras 60%', '000:57'], ['Extras 80%', '000:00'], ['Extras 100%', '008:55'], ['Falta Atest 1/2 Per. Manhã', '000:00'],
  ['Falta Atest 1/2 Per. Tarde', '000:00'], ['Horas Crédito no Mês', '000:20'], ['Horas Débito no Mês', '001:46'], ['Saldo Atual Banco Horas', '005:58-'],
];

const page = (overrides = {}) => timecardPageItems({
  rows: [
    { dt: '15', weekday: 'DOM', code: '9997', marks: 'Feriado' },
    { dt: '16', weekday: 'SEG', code: '0241', marks: '14:30 19:41 20:07 22:30', values: { ...FULL_DAY, bank_credit: '00:04' } },
    { dt: '17', weekday: 'TER', code: '0241', marks: '16:15 19:42 20:13 22:30', values: { worked: '05:14', night: '00:30', bank_debit: '01:46' } },
    { dt: '18', weekday: 'QUA', code: '0241', marks: '14:34 18:35', values: { worked: '04:05', excused: '03:25' } },
    { dt: '19', weekday: 'QUI', code: '0241', values: { absence_late: '07:30' } },
    { dt: '20', weekday: 'SEX', code: '9997', marks: '05:41 14:36', values: { overtime_100: '08:55' } },
    { dt: '30', weekday: 'SEG', code: '0241', marks: '14:45 19:47 20:17 22:34', values: { ...FULL_DAY, absence_late: '00:45', bank_credit: '00:16' } },
    { dt: '01', weekday: 'TER', code: '0242', marks: '06:33 11:07 11:37 11:57', values: { worked: '01:57', overtime_60: '00:57' } },
  ],
  totals: TOTALS,
  ...overrides,
});

describe('parseDuration e formatMinutes', () => {
  it('lê o sinal no fim ou no começo e formata com sinal opcional', () => {
    expect(parseDuration('157:00')).toBe(9420);
    expect(parseDuration('005:58-')).toBe(-358);
    expect(parseDuration('-05:58')).toBe(-358);
    expect(parseDuration('Feriado')).toBeNull();
    expect(formatMinutes(-358)).toBe('−5:58');
    expect(formatMinutes(46, { sign: true })).toBe('+0:46');
    expect(formatMinutes(null)).toBe('—');
  });
});

describe('parseTimecardPage', () => {
  it('lê cabeçalho, horários, dias com datas completas e cada valor na sua coluna', () => {
    const card = parseTimecardPage(page(), { pageWidth: 596, pageNumber: 3 });
    expect(card.period).toEqual({ from: '2026-11-15', to: '2026-12-15' });
    expect(card.employee).toMatchObject({ code: '900001', name: 'MARIA EXEMPLO DA SILVA', role: 'OPERADOR PRODUCAO I', team: 'EQP - INDUSTRIA TESTE', location: '1.4.3.02.01.01.01.1', category: 'Mensalista' });
    expect(card.schedules).toEqual({ '0241': ['14:30', '19:30', '20:00', '22:30'], '0242': ['09:30', '12:00', '12:30', '16:30'] });
    expect(card.layout.fromHeader).toBe(true);
    expect(card.days.map(day => day.date)).toEqual(['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-30', '2026-12-01']);
    const [holiday, normal, late, excused, absent, holidayWork, mixed, saturday] = card.days;
    expect(holiday).toMatchObject({ code: '9997', note: 'Feriado', punches: [] });
    expect(normal.values).toMatchObject({ worked: 420, night: 30, night_bonus: 30, reduced: 4, bank_credit: 4, bank_debit: 0 });
    expect(late).toMatchObject({ punches: ['16:15', '19:42', '20:13', '22:30'] });
    expect(late.values).toMatchObject({ worked: 314, bank_debit: 106, bank_credit: 0 });
    expect(excused.values).toMatchObject({ worked: 245, excused: 205 });
    expect(absent.values).toMatchObject({ absence_late: 450, worked: 0 });
    expect(holidayWork.values.overtime_100).toBe(535);
    expect(mixed.values).toMatchObject({ absence_late: 45, bank_credit: 16 });
    expect(saturday.values).toMatchObject({ worked: 117, overtime_60: 57 });
    expect(card.days.every(day => day.unread.length === 0)).toBe(true);
    expect(card.totals).toMatchObject({ worked: 9420, excused: 205, absence: 450, late: 45, overtime_60: 57, overtime_100: 535, bank_credit: 20, bank_debit: 106, bank_balance: -358 });
  });

  it('usa o layout de referência quando o cabeçalho da grade não aparece', () => {
    const card = parseTimecardPage(page({ header: false }), { pageWidth: 596 });
    expect(card.layout.fromHeader).toBe(false);
    expect(card.days).toHaveLength(0);
    const scaled = parseTimecardPage(page().map(item => ({ ...item, x: item.x * 1.5, y: item.y * 1.5, w: item.w * 1.5 })), { pageWidth: 894 });
    expect(scaled.days[2].values.bank_debit).toBe(106);
    expect(scaled.totals.bank_balance).toBe(-358);
  });

  it('ignora páginas que não são cartão de ponto', () => {
    expect(parseTimecardPage([{ str: 'Relatório de vendas', x: 10, y: 800, w: 80 }])).toBeNull();
  });
});

describe('mergeTimecards', () => {
  it('junta a continuação do mesmo colaborador e ignora o cartão repetido de outro arquivo', () => {
    const first = { ...parseTimecardPage(page({ totals: null }), { pageNumber: 1 }), source: 'a.pdf' };
    const second = { ...parseTimecardPage(page(), { pageNumber: 2 }), source: 'a.pdf' };
    const repeated = { ...parseTimecardPage(page(), { pageNumber: 1 }), source: 'b.pdf' };
    const other = { ...parseTimecardPage(page({ code: '900002', name: 'JOAO TESTE SOUZA' }), { pageNumber: 1 }), source: 'b.pdf' };
    const { cards, duplicates } = mergeTimecards([first, second, repeated, other]);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ pages: [1, 2], totals: { bank_balance: -358 } });
    expect(cards[0].days).toHaveLength(8);
    expect(duplicates).toEqual([{ name: 'MARIA EXEMPLO DA SILVA', code: '900001', source: 'b.pdf' }]);
    expect(cards[1].employee.name).toBe('JOAO TESTE SOUZA');
  });

  it('tira da carga o cartão sem nenhum dia lido e diz em qual arquivo ele estava', () => {
    // Sem o cabeçalho da tabela nenhum dia é lido: salvo assim, pareceria um mês sem faltas.
    const broken = { ...parseTimecardPage(page({ header: false }), { pageNumber: 1 }), source: 'a.pdf' };
    const good = { ...parseTimecardPage(page(), { pageNumber: 1 }), source: 'b.pdf' };
    const other = { ...parseTimecardPage(page({ code: '900002', name: 'JOAO TESTE SOUZA' }), { pageNumber: 2 }), source: 'a.pdf' };
    const missing = { name: 'MARIA EXEMPLO DA SILVA', code: '900001', source: 'a.pdf' };
    expect(broken.days).toEqual([]);
    expect(mergeTimecards([broken])).toEqual({ cards: [], duplicates: [], unread: [missing] });
    // A leitura boa da mesma pessoa em outro arquivo é a que vale.
    const merged = mergeTimecards([broken, other, good]);
    expect(merged.cards.map(card => [card.employee.code, card.source])).toEqual([['900001', 'b.pdf'], ['900002', 'a.pdf']]);
    expect(merged).toMatchObject({ duplicates: [], unread: [missing] });
    // O saldo do relatório de banco de horas não é trocado por um cartão sem dias.
    const bank = { ...good, kind: 'bank', days: [], source: 'banco.pdf' };
    expect(mergeTimecards([bank, broken])).toMatchObject({ cards: [{ kind: 'bank' }], unread: [missing] });

    expect(markUnreadFiles([{ name: 'a.pdf', status: 'ok', cards: 1 }, { name: 'b.pdf', status: 'ok', cards: 1 }], [missing]))
      .toEqual([expect.objectContaining({ name: 'a.pdf', status: 'error', cards: 0, message: expect.stringMatching(/não foi reconhecida/) }), { name: 'b.pdf', status: 'ok', cards: 1 }]);
    expect(markUnreadFiles([{ name: 'a.pdf', status: 'ok', cards: 2 }], [missing])[0]).toMatchObject({ status: 'ok', cards: 1, unread: [{ code: '900001' }] });
  });
});
