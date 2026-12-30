import { describe, expect, it } from 'vitest';
import { parseHours, suggestTimeBankMinutes, timeBankBalance, timeBankCard, timeBankDeductions, timeBankHours } from './timeBank.js';

const employees = [
  { id: 'a', name: 'Ana Souza', corporate_id: '00123' }, { id: 'b', name: 'Bruno Lima', corporate_id: '00456' },
  { id: 'c', name: 'Carla Dias', corporate_id: '' }, { id: 'd', name: 'Diego Alves Reis', corporate_id: '' },
];
const card = (id, code, name, balance, as_of = '2026-12-20') => ({ id, code, name, balance, as_of });
const bank = {
  import: { id: 'i', loaded_on: '2026-12-21' }, links: { 'x|1': 'd', 'z|1': '' },
  cards: [card('123|nov', '123', 'ANA SOUZA', 900, '2026-11-20'), card('123|dez', '123', 'ANA SOUZA', 720), card('456', '456', 'BRUNO LIMA', -30),
    card('c', '', 'CARLA DIAS', 60), card('x|1', '900', 'OUTRO NOME', 300), card('z|1', '', 'BRUNO LIMA', 5000), card('p', '', 'DIEGO MELO REIS', 999)],
  launches: [
    { id: 'l1', employee_id: 'a', type: 'falta', day: '2026-12-22', minutes: 480 }, { id: 'l2', employee_id: 'a', type: 'falta_parcial', day: '2026-12-23', minutes: 75 },
    { id: 'l0', employee_id: 'a', type: 'falta', day: '2026-12-18', minutes: 480 }, { id: 'l3', employee_id: 'b', type: 'falta', day: '2026-12-28', minutes: 60 }],
};
const at = (day, time) => `2026-12-${day}T${time}`;

describe('saldo do banco de horas', () => {
  it('uses the latest sheet of the person and deducts only what came after it', () => {
    expect(timeBankBalance(bank, employees[0], employees)).toEqual({ card_id: '123|dez', loaded: 720, as_of: '2026-12-20', launches: 2, deducted: 555, available: 165 });
    // Editando um lançamento, o próprio não conta duas vezes.
    expect(timeBankBalance(bank, employees[0], employees, { excludeId: 'l1' })).toMatchObject({ deducted: 75, available: 645 });
    expect(timeBankBalance(bank, employees[1], employees)).toMatchObject({ loaded: -30, available: -90 });
  });
  it('matches by registration, full name or the person chosen by hand; a similar name never shows someone else', () => {
    expect(timeBankCard(bank, employees[2], employees)?.id).toBe('c');
    expect(timeBankCard(bank, employees[3], employees)?.id).toBe('x|1');
    expect(timeBankCard({ ...bank, links: {} }, employees[3], employees)).toBeNull();
    // Pessoa de outra equipe ou digitada, fora da lista.
    expect(timeBankBalance(bank, { name: 'Bruno Lima', corporate_id: '456' }, [])?.loaded).toBe(-30);
    expect(timeBankBalance(bank, { name: 'Zuleica Nova' }, employees)).toBeNull();
    for (const empty of [null, {}, { cards: [] }]) expect(timeBankBalance(empty, employees[0], employees)).toBeNull();
  });
  it('lists the deductions by card for the bank table', () => {
    const map = timeBankDeductions(bank, employees);
    expect([...map.keys()]).toEqual(['123|dez', '456']);
    expect(map.get('456')).toMatchObject({ deducted: 60, available: -90, launches: 1 });
    expect(timeBankDeductions(null, employees).size).toBe(0);
  });
});

describe('horas a abater', () => {
  const minutes = (from, to, context) => suggestTimeBankMinutes({ starts_at: from, ends_at: to }, context)?.minutes;
  it('takes the meal out of the shift and counts only the part of the shift lost', () => {
    // 22/12/2026 é terça-feira. 1º turno 06:00–14:45 com 45 min de almoço = 8 h.
    expect(minutes(at(22, '06:00'), at(22, '14:45'), { shift: '1º Turno' })).toBe(480);
    expect(minutes(at(22, '06:00'), at(22, '07:15'), { shift: '1' })).toBe(75);
    expect(minutes(at(22, '11:00'), at(22, '13:00'), { shift: '1º Turno' })).toBe(75);
    expect(minutes(at(22, '05:00'), at(22, '20:00'), { shift: '1º Turno' })).toBe(480);
    expect(minutes(at(22, '14:15'), at(22, '15:30'), { shift: '2º Turno' })).toBe(75);
  });
  it('counts whole days by the shifts that start in them, including the night shift', () => {
    expect(minutes(at(22, '00:00'), at(23, '00:00'), { shift: '1º Turno' })).toBe(480);
    expect(minutes(at(22, '00:00'), at(23, '00:00'), { shift: '3º Turno' })).toBe(480);
    expect(minutes(at(22, '21:45'), at(23, '06:30'), { shift: '3º Turno' })).toBe(480);
    // Sexta a segunda: sábado e domingo não abatem.
    expect(minutes(at(18, '00:00'), at(22, '00:00'), { shift: '1º Turno' })).toBe(960);
  });
  it('prefers the schedule of the day and falls back to the time informed', () => {
    const schedules = [{ starts_at: at(26, '07:00'), ends_at: at(26, '13:00'), breaks: [{ from: at(26, '10:00'), to: at(26, '10:15') }] }];
    expect(suggestTimeBankMinutes({ starts_at: at(26, '07:00'), ends_at: at(26, '13:00') }, { shift: '1º Turno', schedules })).toEqual({ minutes: 345, source: 'jornada' });
    expect(suggestTimeBankMinutes({ starts_at: at(22, '08:00'), ends_at: at(22, '10:00') })).toEqual({ minutes: 120, source: 'horario' });
    expect(minutes(at(22, '00:00'), at(23, '00:00'))).toBe(480);
    expect(minutes(at(22, '10:00'), at(22, '10:00'))).toBeUndefined();
    expect(suggestTimeBankMinutes({ starts_at: '', ends_at: '' })).toBeNull();
  });
  it('reads the usual ways to write hours', () => {
    expect(['8', '8:00', '8h', '1h15', '1:05', '45min', '0:45', '12h30min'].map(parseHours)).toEqual([480, 480, 480, 75, 65, 45, 45, 750]);
    expect(['', 'oito', '1:75', '-2', '1:2:3'].map(parseHours)).toEqual([null, null, null, null, null]);
  });
  it('uses the typed hours over the suggestion and explains what blocks the save', () => {
    const form = { starts_at: at(22, '06:00'), ends_at: at(22, '14:45') };
    expect(timeBankHours(form, { shift: '1º Turno' })).toMatchObject({ minutes: 480, typed: false, error: '' });
    expect(timeBankHours({ ...form, time_bank_hours: '6:30' }, { shift: '1º Turno' })).toMatchObject({ minutes: 390, typed: true, suggested: { minutes: 480 } });
    expect(timeBankHours({ ...form, time_bank_hours: '9:00' }).error).toMatch(/não podem passar/);
    expect(timeBankHours({ ...form, time_bank_hours: 'x' }).error).toMatch(/formato 8:00/);
    expect(timeBankHours({ ...form, time_bank_hours: '0' }).error).toMatch(/formato 8:00/);
    expect(timeBankHours({ starts_at: form.starts_at }).error).toMatch(/início e o fim/);
  });
});
