import { describe, expect, it } from 'vitest';
import { collectionIdleState, toLocalDateTimeInput } from './collectionIdle';

describe('posto sem bipagem', () => {
  const t0 = Date.parse('2026-11-09T12:00:00Z');
  it('aparece após 10 minutos sem leitura e respeita bloqueio e adiamento', () => {
    expect(collectionIdleState({ now: t0 + 9 * 60000, lastActivityAt: t0 })).toEqual({ visible: false, minutes: 9 });
    expect(collectionIdleState({ now: t0 + 12 * 60000, lastActivityAt: t0 })).toEqual({ visible: true, minutes: 12 });
    expect(collectionIdleState({ now: t0 + 12 * 60000, lastActivityAt: t0, blocked: true }).visible).toBe(false);
    expect(collectionIdleState({ now: t0 + 12 * 60000, lastActivityAt: t0, snoozedUntil: t0 + 20 * 60000 }).visible).toBe(false);
    expect(collectionIdleState({ now: t0 + 12 * 60000, lastActivityAt: null }).visible).toBe(false);
  });
  it('formata o horário para o campo de data e hora local', () => {
    const local = new Date(2026, 10, 9, 7, 5);
    expect(toLocalDateTimeInput(local.toISOString())).toBe('2026-11-09T07:05');
    expect(toLocalDateTimeInput('x')).toBe('');
  });
});
