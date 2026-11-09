import { describe, expect, it } from 'vitest';
import { ageLabel, buildCellBoard, buildDataHealth, groupAlertsByCause, isOlderThan, rankLots } from './shiftCenter';

const cell = (name, produced, target, attainment, extra = {}) => ({ cell: name, metric_unit: 'pieces', unitLabel: 'peças', produced, target, attainment, count: 1, ...extra });

describe('Central do Turno', () => {
  it('meta x realizado: gargalo é a menor célula confirmada abaixo da meta e o total não deixa uma célula acima esconder outra', () => {
    const board = buildCellBoard([
      cell('Corte', 120, 100, 120), cell('Borda', 40, 100, 40), cell('Usinagem', 90, 100, 90),
      cell('Marcenaria', 30, 100, null), cell('Embalagem', 0, 50, null, { count: 0 }), cell('Expedição', 12, null, null),
    ], [{ cell: 'corte', readings: 374, blocked: 37, last_at: '2026-11-09T00:27:23Z' }]);
    expect(board.bottleneck.cell).toBe('Borda');
    expect(board.onTarget).toBe(1);
    expect(board.comparable).toBe(3);
    // (100 + 40 + 90) / 300 → Corte limitado a 100%.
    expect(board.attainment).toBe(76.7);
    expect(board.rows.map(row => [row.cell, row.state])).toEqual([
      ['Borda', 'confirmed'], ['Usinagem', 'confirmed'], ['Corte', 'confirmed'],
      ['Marcenaria', 'partial'], ['Embalagem', 'no_production'], ['Expedição', 'no_target'],
    ]);
    expect(board.rows.find(row => row.cell === 'Corte')).toEqual(expect.objectContaining({ readings: 374, gap: 0 }));
    expect(board.rows.find(row => row.cell === 'Marcenaria')).toEqual(expect.objectContaining({ attainment: null, progress: 30 }));
  });

  it('lotes: mais adiantados primeiro e concluídos à parte, pelo andamento das operações', () => {
    const lots = rankLots([
      { batch_id: 'a', code: '16012', total_operations: 100, completed_operations: 0, progress_percent: 0 },
      { batch_id: 'b', code: '16002', total_operations: 200, completed_operations: 190 },
      { batch_id: 'c', code: '15988', total_operations: 10, completed_operations: 10 },
      { batch_id: 'd', code: '15815', total_operations: 0, progress_percent: 55.44 },
    ]);
    expect(lots.active.map(lot => lot.code)).toEqual(['16002', '15815', '16012']);
    expect(lots.done.map(lot => lot.code)).toEqual(['15988']);
    expect(lots.average).toBe(62.6);
  });

  it('alertas agrupados por causa, com a maior gravidade e os lotes envolvidos', () => {
    const result = groupAlertsByCause([
      { metadata: { type: 'stuck_pieces_group', general_lot_code: '16002', piece_count: 27 }, severity: 'warning', _count: 27 },
      { metadata: { type: 'stuck_pieces_group', general_lot_code: '15995', piece_count: 6 }, severity: 'warning', _count: 6 },
      { signature: 'pending_replacement:x', severity: 'high', _count: 70 },
      { signature: 'pending_replacement:y', severity: 'high', _count: 61 },
      { metadata: { type: 'collection_error' }, severity: 'warning', _count: 33, resolved: true },
    ]);
    expect(result.causes.map(cause => [cause.label, cause.count, cause.severity])).toEqual([['Reposição pendente', 131, 'high'], ['Peças retidas', 33, 'warning']]);
    expect(result.causes[1]).toEqual(expect.objectContaining({ lots: ['15995', '16002'], pieces: 33 }));
    expect(result).toEqual(expect.objectContaining({ total: 164, critical: 131 }));
  });

  it('idade das reposições', () => {
    const now = new Date('2026-11-09T12:00:00Z');
    expect(ageLabel('2026-11-09T11:35:00Z', now)).toBe('25 min');
    expect(ageLabel('2026-11-09T07:00:00Z', now)).toBe('5 h');
    expect(ageLabel('2026-11-02T06:00:00Z', now)).toBe('7 d 6 h');
    expect(ageLabel(null, now)).toBe('—');
    expect(isOlderThan('2026-11-08T11:00:00Z', 24, now)).toBe(true);
    expect(isOlderThan('2026-11-08T13:00:00Z', 24, now)).toBe(false);
  });

  it('confiabilidade: paradas, células sem bipagem, bloqueios e prazo de entrega', () => {
    const items = buildDataHealth({
      summary: { downtime: { occurrences: 0, entries_with_downtime: 0 }, collection: [{ cell: 'Corte', readings: 374, blocked: 37 }] },
      board: { rows: [] }, cellNames: ['Corte', 'Borda', 'Usinagem'], missingTargets: 2,
    });
    expect(items.map(item => item.id)).toEqual(['downtime', 'collection', 'blocked', 'targets', 'deadline']);
    expect(items.find(item => item.id === 'collection').title).toBe('2 de 3 células sem bipagem hoje');
    expect(items.find(item => item.id === 'blocked').title).toBe('37 bipagens bloqueadas hoje (9%)');
    expect(buildDataHealth({ summary: { downtime: { occurrences: 2 }, collection: [{ cell: 'Corte', readings: 10 }] }, cellNames: ['Corte'] }).map(item => item.id)).toEqual(['deadline']);
  });
});
