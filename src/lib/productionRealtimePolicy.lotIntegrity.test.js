import { describe, expect, it } from 'vitest';
import { PRODUCTION_TABLE_QUERY_KEYS } from './productionRealtimePolicy.js';

const roots = table => PRODUCTION_TABLE_QUERY_KEYS[table].map(key => key[0]);

describe('integridade do lote acompanha os bipes', () => {
  it('renova peças, leituras e reposições do pedido aberto', () => {
    expect(roots('production_pieces')).toEqual(expect.arrayContaining(['lotPiecesFull', 'problematicPieces', 'lot-piece-readings']));
    expect(roots('production_stage_readings')).toEqual(expect.arrayContaining(['lotPiecesFull', 'lot-piece-readings', 'lotIntegrityData']));
    expect(roots('replacement_orders')).toEqual(expect.arrayContaining(['lot-piece-replacements']));
  });
});

describe('Central do Turno acompanha os bipes', () => {
  it('renova produção, roteiro, peças, reposições, alertas, metas e paradas', () => {
    for (const table of ['production_entries', 'production_stage_readings', 'production_pieces', 'replacement_orders', 'alert_logs', 'production_daily_goals', 'occurrences']) {
      expect(roots(table)).toContain('shift-center');
    }
  });
});
