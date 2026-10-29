import { describe, expect, it } from 'vitest';
import { isConsultationProductionClosed } from './orderConsultationLifecycle.mjs';

describe('conclusão física e produtos faltantes documentados', () => {
  const input = { kind: 'general_lot', record: { production_archived: false, documented_missing_parts: 8 }, lots: [{ status: 'completed' }] };
  it('mantém o lote geral acessível ao CSV apesar de todos os pedidos físicos concluídos', () => {
    expect(isConsultationProductionClosed(input)).toBe(false);
  });
  it('preserva um encerramento administrativo explícito', () => {
    expect(isConsultationProductionClosed({ ...input, record: { ...input.record, production_archived: true, production_closed_at: '2026-10-28T12:00:00Z' } })).toBe(true);
  });
  it('permite conclusão natural quando o relatório não tem produtos faltantes', () => {
    expect(isConsultationProductionClosed({ ...input, record: { ...input.record, documented_missing_parts: 0, production_archived: true } })).toBe(true);
  });
  it('não reabre um pedido específico por faltante documentado em outro pedido do mesmo lote', () => {
    expect(isConsultationProductionClosed({ kind: 'order', record: {}, lots: [{ status: 'completed' }], batches: [input.record] })).toBe(true);
  });
});
