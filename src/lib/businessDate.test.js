import { describe, expect, it } from 'vitest';
import { businessDate, businessMonthStart } from '@/lib/businessDate';
import { effectiveLotStep } from '@/lib/lotStage';

describe('businessDate', () => {
  it('usa o calendário de São Paulo, não o de UTC', () => {
    // 22/11/2026 23:30 em São Paulo = 23/11/2026 02:30 UTC.
    const lateNight = new Date('2026-11-23T02:30:00Z');
    expect(lateNight.toISOString().slice(0, 10)).toBe('2026-11-23');
    expect(businessDate(lateNight)).toBe('2026-11-22');
  });

  it('mantém o mesmo dia durante o expediente', () => {
    expect(businessDate(new Date('2026-11-22T12:00:00Z'))).toBe('2026-11-22');
  });

  it('calcula o início do mês local na virada do mês', () => {
    expect(businessMonthStart(new Date('2026-12-01T01:00:00Z'))).toBe('2026-11-01');
  });
});

describe('effectiveLotStep', () => {
  it('lote encerrado mostra a etapa concluída mesmo com current_step antigo', () => {
    expect(effectiveLotStep({ current_step: 'imported', current_stage: 'completed' })).toBe('completed');
  });

  it('lote em andamento segue a etapa canônica', () => {
    expect(effectiveLotStep({ current_step: 'cut', current_stage: 'imported' })).toBe('cut');
    expect(effectiveLotStep({ current_stage: 'edge' })).toBe('edge');
    expect(effectiveLotStep(null)).toBeNull();
  });
});
