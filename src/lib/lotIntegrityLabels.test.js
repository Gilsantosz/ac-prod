import { describe, expect, it } from 'vitest';
import { formatDuration, pieceStatusLabel, readerTypeLabel, readingOperatorName, readingResultLabel, stageLabel } from './lotIntegrityLabels';
import { lotPickerProgress } from '@/pages/LotIntegrity';

describe('textos da integridade do lote', () => {
  it('traduz códigos técnicos e preserva os desconhecidos', () => {
    expect(stageLabel('joinery')).toBe('Marcenaria');
    expect(stageLabel('Borda')).toBe('Borda');
    expect(pieceStatusLabel('replacement_requested')).toBe('Reposição solicitada');
    expect(readingResultLabel('duplicated')).toBe('Duplicada');
    expect(readerTypeLabel('keyboard_barcode')).toBe('Leitor de código de barras');
    expect(pieceStatusLabel('codigo_novo')).toBe('codigo_novo');
    expect(stageLabel(null)).toBe('—');
  });
  it('mostra o operador pelo nome e o tempo de forma legível', () => {
    expect(readingOperatorName({ operator: '11111111-1111-4111-8111-111111111111' })).toBe('Operador não informado');
    expect(readingOperatorName({ operator: 'Carlos' })).toBe('Carlos');
    expect(formatDuration(90 * 60_000)).toBe('1 h 30 min');
    expect(formatDuration(26 * 3_600_000)).toBe('1 d 2 h');
  });
  it('calcula a situação do lote no catálogo só com dados do servidor', () => {
    expect(lotPickerProgress({ total_parts: 90, completed_parts: 86, pending_parts: 4, progress_percent: 95.5 })).toMatchObject({ pending: 4, percent: 95.5, done: false });
    expect(lotPickerProgress({ total_parts: 10, completed_parts: 10, pending_parts: 0, progress_percent: 100 })).toMatchObject({ done: true });
    expect(lotPickerProgress({ general_lot_code: '1' })).toBeNull();
  });
});
