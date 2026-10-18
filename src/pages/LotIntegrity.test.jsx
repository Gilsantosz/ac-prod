import { describe, expect, it } from 'vitest';
import { buildEffectiveLotIntegrity, toggleExpandedLotIds } from './LotIntegrity';

describe('buildEffectiveLotIntegrity', () => {
  it('não libera o lote enquanto a Furação obrigatória estiver pendente', () => {
    const result = buildEffectiveLotIntegrity({
      clientLot: {
        lot_id: 'lot-1',
        total_pieces: 10,
        ready_for_separation_pieces: 4,
        stages: [
          {
            stage_code: 'cut',
            stage_label: 'Corte',
            stage_order: 1,
            required_pieces: 10,
            completed_pieces: 10,
            remaining_pieces: 0,
            traceable_collection_required: true,
          },
          {
            stage_code: 'edge',
            stage_label: 'Borda',
            stage_order: 2,
            required_pieces: 10,
            completed_pieces: 10,
            remaining_pieces: 0,
            traceable_collection_required: true,
          },
          {
            stage_code: 'drill',
            stage_label: 'Furação',
            stage_order: 3,
            required_pieces: 10,
            completed_pieces: 4,
            remaining_pieces: 6,
            traceable_collection_required: true,
          },
        ],
      },
    });

    expect(result.approved_pieces).toBe(4);
    expect(result.pending_pieces).toBe(6);
    expect(result.integrity_percent).toBe(40);
    expect(result.bottleneck).toBe('Furação (6 peças pendentes)');
    expect(result.can_close).toBe(false);
  });

  it('mantém dois detalhes de lotes abertos de forma independente', () => {
    const firstOpen = toggleExpandedLotIds([], 'lot-1');
    const secondOpen = toggleExpandedLotIds(firstOpen, 'lot-2');

    expect(secondOpen).toEqual(['lot-1', 'lot-2']);
    expect(toggleExpandedLotIds(secondOpen, 'lot-1')).toEqual(['lot-2']);
    expect(toggleExpandedLotIds(secondOpen, 'lot-2')).toEqual(['lot-1']);
  });

  it('calcula a integridade com toda a rota rastreável e preserva etapas opcionais', () => {
    const result = buildEffectiveLotIntegrity({
      clientLot: {
        lot_id: 'lot-route',
        total_pieces: 10,
        ready_for_separation_pieces: 0,
        stages: [
          {
            stage_code: 'cut',
            stage_label: 'Corte',
            stage_order: 1,
            required_pieces: 10,
            completed_pieces: 10,
            traceable_collection_required: true,
          },
          {
            stage_code: 'edge',
            stage_label: 'Borda',
            stage_order: 2,
            required_pieces: 10,
            completed_pieces: 10,
            traceable_collection_required: true,
          },
          {
            stage_code: 'drill',
            stage_label: 'Furação',
            stage_order: 3,
            required_pieces: 10,
            completed_pieces: 10,
            traceable_collection_required: true,
          },
          {
            stage_code: 'cnc',
            stage_label: 'Usinagem CNC',
            stage_order: 4,
            required_pieces: 10,
            completed_pieces: 0,
            traceable_collection_required: true,
          },
          {
            stage_code: 'separation',
            stage_label: 'Separação',
            stage_order: 6,
            required_pieces: 10,
            completed_pieces: 0,
            traceable_collection_required: false,
            manual_quantity_allowed: true,
          },
          {
            stage_code: 'packaging',
            stage_label: 'Embalagem',
            stage_order: 7,
            required_pieces: 10,
            completed_pieces: 4,
            manual_quantity: 4,
            traceable_collection_required: false,
            manual_quantity_allowed: true,
          },
        ],
      },
    });

    expect(result.integrity_percent).toBe(0);
    expect(result.approved_pieces).toBe(0);
    expect(result.bottleneck).toBe('Usinagem CNC (10 peças pendentes)');
    expect(result.can_close).toBe(false);
    expect(result.stages.map((stage) => stage.stage_code)).toEqual([
      'cut',
      'edge',
      'drill',
      'cnc',
      'separation',
      'packaging',
    ]);
  });

  it('subtrai a peça aprovada enquanto a reposição estiver aberta sem contar a substituta em dobro', () => {
    const result = buildEffectiveLotIntegrity({
      clientLot: {
        lot_id: 'lot-replacement',
        total_pieces: 40,
        ready_for_separation_pieces: 39,
        replacement_pending_pieces: 1,
        stages: [
          {
            stage_code: 'cut',
            stage_label: 'Corte',
            stage_order: 1,
            required_pieces: 40,
            completed_pieces: 39,
            replacement_pending_pieces: 1,
            remaining_pieces: 1,
            traceable_collection_required: true,
          },
        ],
      },
      lotPieces: [
        {
          id: 'original',
          status: 'rejected',
          replacement_status: 'requested',
          is_replacement: false,
        },
        {
          id: 'substitute',
          status: 'in_progress',
          is_replacement: true,
          original_piece_id: 'original',
        },
      ],
      integrityData: {
        total_pieces: 40,
        approved_pieces: 39,
        pending_pieces: 1,
        replacement_pieces: 1,
        blocked_pieces: 0,
        rework_pieces: 0,
        has_open_replacements: true,
      },
    });

    expect(result.total_pieces).toBe(40);
    expect(result.approved_pieces).toBe(39);
    expect(result.pending_pieces).toBe(1);
    expect(result.replacement_pieces).toBe(1);
    expect(result.can_close).toBe(false);
  });
});

const canonical = (patch = {}) => ({ success: true, lot_id: 'lot-canonical', total_pieces: 221,
  approved_pieces: 219, pending_pieces: 2, blocked_pieces: 0, rejected_pieces: 0,
  rework_pieces: 0, replacement_pieces: 2, integrity_percent: 99.1,
  has_open_replacements: true, has_open_reworks: false, can_close: false,
  bottleneck: 'Corte (2 peças)', ...patch });
const clientLot = { lot_id: 'lot-canonical', total_pieces: 221, ready_for_separation_pieces: 219,
  stages: [{ stage_code: 'cut', stage_label: 'Corte', required_pieces: 221, completed_pieces: 219 },
    { stage_code: 'cnc', stage_label: 'Usinagem', required_pieces: 161, completed_pieces: 159 },
    { stage_code: 'packaging', stage_label: 'Embalagem', required_pieces: 221, completed_pieces: 219,
      traceable_collection_required: false, manual_quantity_allowed: true, manual_quantity: 4 }] };

describe('resumo canônico por peça e rota parcial', () => {
  it('mostra 219 de 221 e 2 pendentes, sem tratar 159 de 161 como total aprovado do pedido', () => {
    const result = buildEffectiveLotIntegrity({ clientLot, integrityData: canonical() });
    expect(result).toMatchObject({ total_pieces: 221, approved_pieces: 219, pending_pieces: 2,
      replacement_pieces: 2, integrity_percent: 99.1, summary_confirmed: true, can_close: false });
    expect(result.stages[2]).toMatchObject({ manual_quantity: 4, manual_quantity_allowed: true, traceable_collection_required: false });
  });
  it('só libera fechamento confirmado pelo servidor, preservando bloqueio de ordens abertas', () => {
    const complete = canonical({ approved_pieces: 221, pending_pieces: 0, replacement_pieces: 0,
      integrity_percent: 100, has_open_replacements: false, can_close: true });
    expect(buildEffectiveLotIntegrity({ clientLot, integrityData: complete }).can_close).toBe(true);
    expect(buildEffectiveLotIntegrity({ clientLot, integrityData: { ...complete, has_open_replacements: true } }).can_close).toBe(false);
    expect(buildEffectiveLotIntegrity({ clientLot, integrityData: { ...complete, has_open_reworks: true } }).can_close).toBe(false);
  });
  it.each([{ success: false }, { lot_id: 'another-lot' }, { approved_pieces: 222 },
    { pending_pieces: -1 }, { integrity_percent: 100 }, { approved_pieces: 159 }])('não mistura RPC inválida com resumo do mesmo pedido: %j', patch => {
    const result = buildEffectiveLotIntegrity({ clientLot, integrityData: canonical(patch) });
    expect(result.approved_pieces).toBe(219);
    expect(result.pending_pieces).toBe(2);
    expect(result.summary_confirmed).toBe(false);
    expect(result.can_close).toBe(false);
  });
  it('sem RPC ou resumo por raiz não inventa aprovações a partir de contagens por estação', () => {
    const result = buildEffectiveLotIntegrity({ clientLot: { ...clientLot, ready_for_separation_pieces: undefined } });
    expect(result.approved_pieces).toBeNull();
    expect(result.pending_pieces).toBeNull();
    expect(result.integrity_percent).toBeNull();
    expect(result.blocked_pieces).toBeNull();
    expect(result.can_close).toBe(false);
  });
});
