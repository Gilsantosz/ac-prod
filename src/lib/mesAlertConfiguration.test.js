import { describe, it, expect, vi } from 'vitest';
import {
  evaluateMesAlertCandidates,
  fetchMesAlertConfiguration,
} from './mesAlertConfiguration';
const now = new Date('2026-10-12T02:00:00Z');
const rule = {
  id: 'rule-1',
  native_key: 'retention_cut',
  kind: 'retention',
  stage: 'cut',
  cell: '',
  active: true,
  threshold_minutes: 240,
  severity: 'warning',
  revision: 1,
};
const candidate = {
  signature: 'stuck_pieces_group:batch:lot:cut',
  cell: 'Corte',
  message: 'original',
  metadata: { type: 'stuck_pieces_group', stage: 'cut' },
  _pieces: [
    { id: 'old', updated_at: '2026-10-11T20:00:00Z' },
    { id: 'recent', updated_at: '2026-10-12T01:00:00Z' },
  ],
};
describe('configured MES diagnosis', () => {
  it('uses the native threshold and keeps existing signatures and piece quantities', () => {
    const result = evaluateMesAlertCandidates([candidate], [rule], now);
    expect(result[0].signature).toBe(candidate.signature);
    expect(result[0].metadata.piece_ids).toEqual(['old']);
    expect(result[0].metadata.rule_id).toBe('rule-1');
  });
  it('applies a shorter custom rule independently, without reusing the native signature', () => {
    const result = evaluateMesAlertCandidates(
      [candidate],
      [
        rule,
        {
          ...rule,
          id: 'custom',
          native_key: null,
          threshold_minutes: 30,
          severity: 'critical',
        },
      ],
      now
    );
    expect(
      result.map((r) => [r.signature, r.metadata.piece_count, r.severity])
    ).toEqual([
      [candidate.signature, 1, 'warning'],
      [`${candidate.signature}:rule:custom`, 2, 'critical'],
    ]);
  });
  it('honors pause, exact boundary, stage and cell filters', () => {
    expect(
      evaluateMesAlertCandidates([candidate], [{ ...rule, active: false }], now)
    ).toEqual([]);
    expect(
      evaluateMesAlertCandidates(
        [candidate],
        [{ ...rule, threshold_minutes: 360 }],
        now
      )
    ).toEqual([]);
    expect(
      evaluateMesAlertCandidates([candidate], [{ ...rule, stage: 'edge' }], now)
    ).toEqual([]);
    expect(
      evaluateMesAlertCandidates([candidate], [{ ...rule, cell: 'Bordo' }], now)
    ).toEqual([]);
  });
  it('uses configured windows and counts for reading bursts', () => {
    const c = {
      ...candidate,
      metadata: { type: 'high_rejections' },
      _readings: [
        { created_at: '2026-10-12T01:50:00Z' },
        { created_at: '2026-10-12T01:20:00Z' },
      ],
    };
    const r = {
      ...rule,
      kind: 'high_rejections',
      threshold_count: 2,
      window_minutes: 30,
    };
    expect(evaluateMesAlertCandidates([c], [r], now)).toEqual([]);
    expect(
      evaluateMesAlertCandidates([c], [{ ...r, window_minutes: 60 }], now)[0]
        .metadata.count
    ).toBe(2);
  });
  it('respects calendar-day tolerance in Brasília and priority override', () => {
    const c = {
      ...candidate,
      metadata: { type: 'late_lot', delivery_date: '2026-10-10' },
    };
    expect(
      evaluateMesAlertCandidates(
        [c],
        [{ ...rule, kind: 'late_lot', grace_days: 1 }],
        now
      )
    ).toEqual([]);
    expect(
      evaluateMesAlertCandidates(
        [c],
        [{ ...rule, kind: 'late_lot', grace_days: 0 }],
        now
      )
    ).toHaveLength(1);
    const replacement = {
      ...candidate,
      metadata: {
        type: 'pending_replacement',
        priority: 'critical',
        created_at: '2026-10-12T01:00:00Z',
      },
    };
    expect(
      evaluateMesAlertCandidates(
        [replacement],
        [
          {
            ...rule,
            kind: 'pending_replacement',
            threshold_minutes: 30,
            use_priority: true,
          },
        ],
        now
      )[0].severity
    ).toBe('critical');
  });
  it('does not invent a delayed condition when its timestamp is unavailable', () => {
    expect(
      evaluateMesAlertCandidates(
        [{ ...candidate, metadata: { type: 'blocked_lot' } }],
        [{ ...rule, kind: 'blocked_lot', threshold_minutes: 10 }],
        now
      )
    ).toEqual([]);
  });
  it.each([
    { data: { complete: false, count: 0, rules: [], rules_version: 'x' } },
    { data: { complete: true, count: 2, rules: [], rules_version: 'x' } },
    { error: new Error('offline') },
  ])(
    'fails before reconciliation when rules are incomplete or unavailable',
    async (reply) => {
      await expect(
        fetchMesAlertConfiguration({ rpc: vi.fn(async () => reply) })
      ).rejects.toThrow();
    }
  );
});
