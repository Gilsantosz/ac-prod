import { describe, expect, it } from 'vitest';
import { currentShiftName, defaultShiftFor, formatHours, officialShiftTimes, shiftClock } from './shiftClock';
import { buildCellPace, paceFor, unitProjection } from './shiftCenterPace';
import { buildAttentionItems, buildHandoverSummary, buildHandoverText, formatHandoverText, handoverCaption } from './shiftCenterAttention';
import { handoverPrintHtml } from './shiftHandoverPrint';
import { DONE_PIECE_STATUSES, summarizeStalledPieces } from './shiftCenter';

// 12:00 UTC = 09:00 em São Paulo: 3 h do 1º turno (06:00–14:45, 7 h 45 min produtivas).
const NINE = new Date('2026-11-17T12:00:00Z');

describe('relógio do turno', () => {
  it('identifica o turno pelo horário de Brasília, inclusive o 3º turno da madrugada', () => {
    expect(currentShiftName(NINE)).toBe('1º Turno');
    expect(currentShiftName(new Date('2026-11-17T18:30:00Z'))).toBe('2º Turno');
    expect(currentShiftName(new Date('2026-11-17T05:00:00Z'))).toBe('3º Turno');
  });
  it('mede o tempo decorrido e restante do turno e do dia com meta', () => {
    expect(shiftClock('1º Turno', { now: NINE })).toMatchObject({ elapsedHours: 3, totalHours: 7.75, remainingHours: 4.75, projectable: true, startLabel: '06:00', endLabel: '14:45', pause: null });
    const day = shiftClock('all', { now: NINE, availableShifts: ['1º Turno', '2º Turno'] });
    expect(day).toMatchObject({ totalHours: 15.5, elapsedHours: 3, label: '2 turnos com meta', endLabel: '23:00' });
    expect(shiftClock('all', { now: NINE, availableShifts: [] })).toBeNull();
  });
  it('abre no turno atual só quando ele tem meta e já começou', () => {
    expect(defaultShiftFor(['1º Turno', '2º Turno'], NINE)).toBe('1º Turno');
    expect(defaultShiftFor(['2º Turno'], NINE)).toBe('all');
    // 02:00: o 3º turno de hoje ainda não começou (o que está rodando começou ontem).
    expect(defaultShiftFor(['3º Turno'], new Date('2026-11-17T05:00:00Z'))).toBe('all');
    expect(formatHours(2.5)).toBe('2 h 30 min');
  });
  it('segue a jornada oficial: na troca vale o turno que acabou de entrar', () => {
    const at = time => new Date(`2026-12-17T${time}:00-03:00`);
    expect(currentShiftName(at('14:20'))).toBe('2º Turno');
    expect(currentShiftName(at('14:10'))).toBe('1º Turno');
    expect(currentShiftName(at('22:30'))).toBe('3º Turno');
    expect(currentShiftName(at('21:30'))).toBe('2º Turno');
    expect(currentShiftName(at('06:15'))).toBe('1º Turno');
    expect(currentShiftName(at('05:50'))).toBe('3º Turno');
    expect(['1º Turno', '2º Turno', '3º Turno'].map(officialShiftTimes)).toEqual([
      { start: '06:00', end: '14:45' }, { start: '14:15', end: '23:00' }, { start: '21:45', end: '06:30' }]);
  });
  it('tira refeição e DS/DQ do tempo produtivo e avisa a pausa em andamento', () => {
    const at = time => new Date(`2026-12-17T${time}:00-03:00`);
    // No almoço o tempo produtivo para de correr.
    expect(shiftClock('1º Turno', { now: at('12:00') })).toMatchObject({ elapsedHours: 5.5, remainingHours: 2.25, pause: { label: 'Almoço', endLabel: '12:15' } });
    // DS/DQ do fim do 1º turno: produção encerrada, janela ainda aberta.
    expect(shiftClock('1º Turno', { now: at('14:35') })).toMatchObject({ ended: true, elapsedHours: 7.75, pause: { label: 'DS e DQ', endLabel: '14:45' } });
    // 2º turno no DS/DQ de entrada: já começou, ainda sem tempo produtivo.
    expect(shiftClock('2º Turno', { now: at('14:20') })).toMatchObject({ started: true, elapsedHours: 0, totalHours: 7.75, pause: { label: 'DS e DQ', endLabel: '14:30' } });
    expect(defaultShiftFor(['1º Turno', '2º Turno'], at('14:20'))).toBe('2º Turno');
    // 3º turno: ceia depois da meia-noite, fim às 06:30.
    expect(shiftClock('3º Turno', { now: at('23:00') })).toMatchObject({ startLabel: '21:45', endLabel: '06:30', elapsedHours: 1, totalHours: 7.75 });
  });
});

describe('ritmo e projeção', () => {
  const clock = shiftClock('1º Turno', { now: NINE });
  it('projeta o ritmo atual até o fim do turno e calcula o ritmo necessário', () => {
    expect(paceFor({ produced: 50, target: 100 }, clock)).toMatchObject({ status: 'on_track', projected: 50 / 3 * 7.75, neededRate: 50 / 4.75 });
    expect(paceFor({ produced: 30, target: 100 }, clock)).toMatchObject({ status: 'off_track', projected: 77.5 });
    expect(paceFor({ produced: 34, target: 100 }, clock).status).toBe('at_risk');
    expect(paceFor({ produced: 120, target: 100 }, clock).status).toBe('done');
    expect(paceFor({ produced: 10, target: null }, clock).status).toBe('no_target');
  });
  it('não projeta antes de 30 min de turno nem depois do fim', () => {
    const early = shiftClock('1º Turno', { now: new Date('2026-11-17T09:10:00Z') });
    expect(paceFor({ produced: 5, target: 100 }, early)).toMatchObject({ status: 'early', projected: null });
    const ended = shiftClock('1º Turno', { now: new Date('2026-11-17T18:00:00Z') });
    expect(paceFor({ produced: 50, target: 100 }, ended).status).toBe('missed');
    expect(unitProjection({ produced: 50, target: 100 }, clock).attainment).toBeCloseTo(129.17, 1);
  });
  it('ordena as células da pior para a melhor situação', () => {
    const rows = buildCellPace([
      { cell: 'Corte', unitLabel: 'chapas', produced: 9, target: 10 },
      { cell: 'Furação', unitLabel: 'peças', produced: 20, target: 100 },
      { cell: 'Bordo', unitLabel: 'metros', produced: 0, target: null },
    ], clock);
    expect(rows.map(row => [row.cell, row.status])).toEqual([['Furação', 'off_track'], ['Corte', 'on_track']]);
  });
});

describe('atenção agora e passagem de turno', () => {
  const clock = shiftClock('1º Turno', { now: NINE });
  const pace = buildCellPace([{ cell: 'Furação', unitLabel: 'peças', produced: 20, target: 100 }], clock);
  const stalled = summarizeStalledPieces({ rows: [
    { id: 'a', pcp_import_batch_id: 'b1', current_stage: 'joinery', updated_at: '2026-11-15T10:00:00Z' },
    { id: 'b', pcp_import_batch_id: 'b1', current_stage: 'Marcenaria', updated_at: '2026-11-14T10:00:00Z' },
    { id: 'c', pcp_import_batch_id: 'b2', current_stage: 'cut', updated_at: '2026-11-16T10:00:00Z' },
  ], total: 3 }, [{ batch_id: 'b1', code: '16037' }, { batch_id: 'b2', code: '16030' }]);

  it('agrupa peças paradas por etapa e por lote', () => {
    expect(stalled.byStage[0]).toMatchObject({ code: 'joinery', label: 'Marcenaria', count: 2 });
    expect(stalled.byLot[0]).toMatchObject({ code: '16037', count: 2, oldestAt: '2026-11-14T10:00:00Z' });
  });
  it('lista as pendências da mais grave para a menos grave, com o destino de cada uma', () => {
    const items = buildAttentionItems({ pace, clock, stalled, replacements: { open: 4, delayed: 2 },
      alerts: { total: 5, critical: 1, causes: [{ label: 'Fora de fluxo', count: 3 }] },
      machines: [{ name: 'Serra 1', status: 'unregistered_pause', minutes: 40 }, { name: 'Coladeira', status: 'operating' }],
      cellHref: cell => `/?cell=${cell}` });
    expect(items[0]).toMatchObject({ kind: 'alert', href: '/alertas-mes/dashboard' });
    expect(items.map(item => item.kind)).toEqual(expect.arrayContaining(['pace', 'machine', 'stalled', 'replacement']));
    expect(items.find(item => item.kind === 'pace').detail).toContain('precisa de 16,8 peças/h nas 4 h 45 min de produção que faltam');
    expect(items.find(item => item.kind === 'stalled').href).toBe('/integridade-lote?generalLot=16037&batchId=b1');
    expect(buildAttentionItems({ pace: [], clock })).toEqual([]);
  });
  it('monta o texto da passagem de turno com metas, células críticas e pendências', () => {
    const attention = buildAttentionItems({ pace, clock, stalled });
    const text = buildHandoverText({ sectorName: 'LSM', date: '2026-11-17', clock, pace, attention,
      units: [{ label: 'Peças', produced: 20, target: 100, attainment: 20, projection: { attainment: 53.3 } }], generatedAt: NINE });
    expect(text).toContain('PASSAGEM DE TURNO · LSM · 17/11/2026 · 1º Turno (06:00–14:45)');
    expect(text).toContain('- Peças: 20 de 100 (20%) · projeção 53,3%');
    expect(text).toContain('- Furação: abaixo do ritmo · 20 de 100 peças · precisa de 16,8 peças/h');
    expect(text).toContain('3 peça(s) sem movimento há mais de 24 h');
  });
  it('organiza a passagem em blocos com a cor de cada situação para o painel visual', () => {
    const attention = buildAttentionItems({ pace, clock, stalled, replacements: { open: 68, delayed: 3 } });
    const summary = buildHandoverSummary({ sectorName: 'LSM', date: '2026-11-17', clock, pace, attention, generatedAt: NINE,
      replacements: { open: 68, delayed: 3 }, alerts: { total: 583, critical: 0 },
      units: [{ label: 'Peças', produced: 20, target: 100, attainment: 20, projection: { attainment: 53.3, status: 'off_track' } },
        { label: 'Chapas', produced: 12, target: 10, attainment: 120, projection: null }, { label: 'Metros', produced: 5, target: 40, attainment: null }] });
    expect(summary.shift).toMatchObject({ label: '1º Turno', startLabel: '06:00', endLabel: '14:45', remaining: '4 h 45 min', ended: false });
    expect(summary.goals.map(row => [row.label, row.tone, row.attainment])).toEqual([['Peças', 'rose', 20], ['Chapas', 'green', 120], ['Metros', 'blue', null]]);
    expect(summary.cells[0]).toMatchObject({ cell: 'Furação', statusLabel: 'Abaixo do ritmo', tone: 'rose', percent: 20, neededRate: 80 / 4.75 });
    expect(summary.pending.map(item => item.kind)).toEqual(['replacement', 'stalled']);
    expect(summary.overview).toEqual([
      expect.objectContaining({ key: 'onTrack', value: 0, of: 1, tone: 'rose' }),
      expect.objectContaining({ key: 'replacements', value: 68, detail: '3 há mais de 24 h', tone: 'rose' }),
      expect.objectContaining({ key: 'alerts', value: 583, detail: null, tone: 'amber' }),
    ]);
    expect(summary.allClear).toBe(false);
  });
  it('o texto copiado segue a ordem dos blocos da página e a legenda diz de onde e de quando é', () => {
    const attention = buildAttentionItems({ pace, clock, stalled });
    const summary = buildHandoverSummary({ sectorName: 'LSM', date: '2026-11-17', clock, pace, attention, generatedAt: NINE, unchecked: ['alertas'],
      replacements: { open: 68, delayed: 3 }, units: [{ label: 'Peças', produced: 20, target: 100, attainment: 20, projection: { attainment: 53.3, status: 'off_track' } }],
      lots: [{ id: 'b1', code: '16153', loaded: true, pieces: 1750, released: { percent: 100, pieces: 1750 }, production: { percent: 97.6 }, separated: { percent: 97.2 }, packed: { percent: 97.2 }, replacement: { pieces: 49, orders: 1 } }] });
    const text = formatHandoverText(summary);
    const order = ['NÃO CONFERIDO AGORA: alertas', 'SITUAÇÃO GERAL', 'METAS DO TURNO', 'CÉLULAS QUE PRECISAM DE ATENÇÃO', 'PENDÊNCIAS', 'LOTES ABERTOS'].map(title => text.indexOf(title));
    expect(order.every(at => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(handoverCaption(summary)).toBe('*PASSAGEM DE TURNO* · LSM · 17/11/2026\n*1º Turno* 06:00–14:45 · Gerado às 09:00');
  });
  it('com vários dias na tela, a passagem diz o período das metas em vez de só a data de hoje', () => {
    const summary = buildHandoverSummary({ sectorName: 'LSM', date: '2027-01-02', period: { from: '2026-12-27', to: '2027-01-02' }, clock: null, generatedAt: NINE,
      units: [{ label: 'Peças', produced: 7501, target: 30000, attainment: 25 }] });
    expect(formatHandoverText(summary)).toContain('PASSAGEM DE TURNO · LSM · 27/12/2026 a 02/01/2027');
    expect(formatHandoverText(summary)).toContain('METAS DO PERÍODO\n- Peças: 7.501 de 30.000 (25%)');
    expect(handoverCaption(summary)).toBe('*PASSAGEM DE TURNO* · LSM · 27/12/2026 a 02/01/2027\nGerado às 09:00');
    expect(handoverPrintHtml(summary)).toContain('<h2>Metas do período</h2>');
  });
  it('imprime os mesmos blocos com barras e escapa o texto vindo dos cadastros', () => {
    const summary = buildHandoverSummary({ sectorName: 'LSM <b>', date: '2026-11-17', clock, pace, generatedAt: NINE,
      units: [{ label: 'Peças', produced: 20, target: 100, attainment: 20 }] });
    const html = handoverPrintHtml(summary);
    expect(html).toContain('LSM &lt;b&gt;');
    expect(html).toContain('<h2>Metas do turno</h2>');
    expect(html).toContain('<span style="width:20%;background:#289df2"></span>');
    expect(html).toContain('<h2>Células que precisam de atenção</h2>');
  });
});

describe('fontes não conferidas', () => {
  it('não declara "nenhuma pendência" quando uma fonte falhou', () => {
    const text = buildHandoverText({ sectorName: 'LSM', date: '2026-11-17', unchecked: ['máquinas', 'alertas'], generatedAt: NINE });
    expect(text).toContain('NÃO CONFERIDO AGORA: máquinas, alertas');
    expect(text).not.toContain('Nenhuma pendência identificada');
  });
  it('peças paradas ignoram os mesmos status concluídos do banco', () => {
    for (const status of ['completed', 'packed', 'inspected', 'ready_for_shipping', 'shipped']) expect(DONE_PIECE_STATUSES).toContain(status);
  });
});
