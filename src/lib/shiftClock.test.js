import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHIFT_WINDOWS, currentShiftName, isShiftActive, officialShiftTimes, productiveSpans, setShiftTemplates, shiftClock, shiftWindows, subscribeShiftWindows, windowsFromTemplates } from './shiftClock';

const breaks = (meal = 45, dsdq = 15) => [{ minutes: meal, kind: 'refeicao' }, { minutes: dsdq, kind: 'ds_dq' }];
const templates = ({ t1 = {}, t3 = {} } = {}) => [
  { code: 'T1', starts: '06:00', ends: '14:45', breaks: breaks(), active: true, ...t1 },
  { code: 'T2', starts: '14:15', ends: '23:00', breaks: breaks(), active: true },
  { code: 'T3', starts: '21:45', ends: '06:30', breaks: breaks(), active: false, ...t3 },
];
const at = (time) => new Date(`2026-12-24T${time}:00-03:00`);
const hours = (window) => productiveSpans(window).reduce((sum, [from, to]) => sum + to - from, 0);
afterEach(() => setShiftTemplates(null));

describe('relógio ligado aos turnos da Capacidade', () => {
  it('com o cadastro oficial, as janelas são as mesmas; o 3º turno desligado nunca é o atual', () => {
    expect(currentShiftName(at('22:30'))).toBe('3º Turno'); // padrão, sem cadastro
    setShiftTemplates(templates());
    expect(shiftWindows()['1º Turno']).toMatchObject(SHIFT_WINDOWS['1º Turno']);
    expect([isShiftActive('2º Turno'), isShiftActive('3º Turno')]).toEqual([true, false]);
    // 14h e 22h eram a troca antiga dos apontamentos: às 14:05 ainda é o 1º e às 22:30 ainda é o 2º.
    expect(['14:05', '14:20', '22:30', '23:10', '05:50'].map((time) => currentShiftName(at(time)))).toEqual(['1º Turno', '2º Turno', '2º Turno', '2º Turno', '1º Turno']);
  });

  it('horário e pausas novos mudam o tempo produtivo e o andamento', () => {
    setShiftTemplates(templates({ t1: { starts: '07:00', ends: '16:00', breaks: breaks(60, 15) } }));
    expect(officialShiftTimes('1º Turno')).toEqual({ start: '07:00', end: '16:00' });
    expect(hours(shiftWindows()['1º Turno'])).toBeCloseTo(7.75);
    expect(shiftWindows()['1º Turno'].breaks).toEqual([{ start: 12.5, end: 13.5, label: 'Almoço' }, { start: 15.75, end: 16, label: 'DS e DQ' }]);
    expect(shiftClock('1º Turno', { now: at('09:00') }).elapsedHours).toBeCloseTo(2);
  });

  it('“todos os turnos” ignora o desligado, mas ele ainda pode ser consultado', () => {
    setShiftTemplates(templates());
    expect(shiftClock('all', { now: at('10:00'), availableShifts: ['1º Turno', '2º Turno', '3º Turno'] }).names).toEqual(['1º Turno', '2º Turno']);
    expect(shiftClock('3º Turno', { now: at('10:00') }).totalHours).toBeCloseTo(7.75);
  });

  it('sem turno ativo vale o padrão; turno sem cadastro conta como desligado; quem assina é avisado uma vez', () => {
    expect(windowsFromTemplates([])).toBeNull();
    expect(windowsFromTemplates(templates().map((row) => ({ ...row, active: false })))).toBeNull();
    expect(windowsFromTemplates(templates().slice(0, 1))['2º Turno'].active).toBe(false);
    const listener = vi.fn(), stop = subscribeShiftWindows(listener);
    setShiftTemplates(templates()); setShiftTemplates(templates());
    expect(listener).toHaveBeenCalledTimes(1);
    stop(); setShiftTemplates(null);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
