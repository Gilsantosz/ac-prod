import { describe, expect, it } from 'vitest';
import { bankDays, buildWorkdays, formatDays, formatDecimalDays, parseWorkday, workdayFromCard, workdayFromSchedules } from './timecardDays.js';

const schedule = (employee_id, date, start, end, breakMinutes) => ({ employee_id, work_date: date, starts_at: `${date}T${start}:00.000Z`, ends_at: `${date}T${end}:00.000Z`, break_minutes: breakMinutes });
const day = (status, expected) => ({ status, expected_minutes: expected });
const person = (id, code, name, days = []) => ({ id, code, name, days, bank: { balance: -930 } });

describe('jornada para converter o banco em dias', () => {
  it('usa a jornada líquida mais frequente do cadastro e, sem ela, o horário do cartão', () => {
    const schedules = [schedule('ana', '2026-12-01', '17:30', '01:30', 30), schedule('ana', '2026-12-02', '17:30', '01:30', 30), schedule('ana', '2026-12-05', '12:30', '19:30', 30)];
    schedules.forEach(row => { if (row.ends_at < row.starts_at) row.ends_at = row.ends_at.replace(/^(\d{4}-\d{2}-)(\d{2})/, (_, prefix, dd) => `${prefix}${String(Number(dd) + 1).padStart(2, '0')}`); });
    expect(workdayFromSchedules('ana', schedules)).toBe(450);
    expect(workdayFromSchedules('outro', schedules)).toBeNull();
    expect(workdayFromCard({ days: [day('trabalho', 450), day('parcial', 450), day('trabalho', 390), day('folga', null), day('ausente', 450)] })).toBe(450);
    expect(workdayFromCard({ days: [day('trabalho', 390), day('trabalho', 450)] })).toBe(450);
  });

  it('escolhe cadastro > cartão > padrão para cada pessoa', () => {
    const data = { employees: [{ id: 'ana', name: 'Ana Exemplo', corporate_id: '1' }], schedules: [schedule('ana', '2026-12-01', '11:00', '19:00', 60)] };
    const people = [person('c1', '1', 'ANA EXEMPLO', [day('trabalho', 450)]), person('c2', '2', 'BRUNO TESTE', [day('trabalho', 450)]), person('c3', '3', 'CARLA BANCO')];
    const { byPerson, suggested } = buildWorkdays(people, data);
    expect(byPerson.get('c1')).toEqual({ minutes: 420, source: 'cadastro' });
    expect(byPerson.get('c2')).toEqual({ minutes: 450, source: 'cartao' });
    // Sem jornada própria: a mais comum do grupo (no empate, a maior).
    expect(byPerson.get('c3')).toEqual({ minutes: 450, source: 'padrao' });
    expect(suggested).toBe(450);
    expect(buildWorkdays(people, data, { defaultMinutes: 528 }).byPerson.get('c3')).toEqual({ minutes: 528, source: 'padrao' });
    expect(buildWorkdays([person('c3', '3', 'X')], {}).byPerson.get('c3').minutes).toBe(480);
  });

  it('converte o saldo em dias inteiros e horas', () => {
    expect(bankDays(-930, 450)).toEqual({ value: -930 / 450, whole: -2, rest: -30 });
    expect(formatDays(bankDays(-930, 450))).toBe('−2 dias e 0:30 h');
    expect(formatDays(bankDays(450, 450))).toBe('+1 dia');
    expect(formatDays(bankDays(45, 450))).toBe('+0:45 h');
    expect(formatDays(bankDays(0, 450))).toBe('0 dias');
    expect(formatDays(bankDays(null, 450))).toBe('—');
    expect(formatDecimalDays(bankDays(-930, 450))).toBe('−2,1 dia(s)');
    expect(parseWorkday('7:20')).toBe(440);
    expect(parseWorkday('8')).toBe(480);
    expect(parseWorkday('25:00')).toBeNull();
  });
});
