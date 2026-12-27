import { describe, expect, it } from 'vitest';
import { buildOccurrencePayload } from './OccurrenceForm';

describe('buildOccurrencePayload', () => {
  it('envia só colunas da tabela occurrences, com o total de minutos em downtime', () => {
    const payload = buildOccurrencePayload({
      date: '2026-12-20', shift: '1º Turno', cell: 'Corte', reason: 'Setup / Troca',
      downtimeHours: '1', downtimeMinutes: '15', operator: 'QA Operador', notes: 'Troca de ferramenta',
    });
    expect(payload).toEqual({
      date: '2026-12-20', shift: '1º Turno', cell: 'Corte', reason: 'Setup / Troca',
      downtime: 75, operator: 'QA Operador', notes: 'Troca de ferramenta',
    });
    expect(payload).not.toHaveProperty('downtimeHours');
    expect(payload).not.toHaveProperty('downtimeMinutes');
  });

  it('aceita minutos sem horas', () => {
    expect(buildOccurrencePayload({ downtimeHours: '', downtimeMinutes: '10' }).downtime).toBe(10);
  });
});
