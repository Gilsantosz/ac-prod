import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_COLLECTION_NOTICE, describeNotice, fetchCollectionNotices, normalizeCollectionNotice } from './collectionNotices';
import { buildSetupDraft, buildSetupItems } from './capacityEngineService';
import { previewNoticeItems } from '@/components/people/capacity/CollectionNoticeSettings';

const item = (extra) => ({ id: 'a', kind: 'ferias', status: 'confirmada', all_day: true, starts_on: '2026-12-28', ends_on: '2027-01-08', today: '2026-12-17', current: false, ...extra });

describe('normalizeCollectionNotice', () => {
  it('completa com o padrão, ordena os tipos e limita a janela', () => {
    expect(normalizeCollectionNotice(null)).toEqual(DEFAULT_COLLECTION_NOTICE);
    expect(normalizeCollectionNotice({ kinds: ['atestado', 'ferias', 'cirurgia'], include_previa: false, days_ahead: '500', days_back: -3 }))
      .toEqual({ kinds: ['ferias', 'atestado'], include_previa: false, days_ahead: 120, days_back: 0 });
    expect(normalizeCollectionNotice({ days_ahead: '', days_back: 'x' })).toMatchObject({ days_ahead: 30, days_back: 7 });
  });
});

describe('describeNotice', () => {
  it('escreve tipo, período, quando e situação', () => {
    expect(describeNotice(item())).toMatchObject({ label: 'Férias', period: '28/12 a 08/01 (12 dias)', when: 'começa em 11 dias', status: 'Confirmada', pending: false, upcoming: true });
    expect(describeNotice(item({ kind: 'folga', starts_on: '2026-12-18', ends_on: '2026-12-18', status: 'previa' }))).toMatchObject({ period: '18/12', when: 'começa amanhã', status: 'Em análise', pending: true });
    expect(describeNotice(item({ kind: 'falta_parcial', all_day: false, starts_on: '2026-12-17', ends_on: '2026-12-17', starts_time: '14:30', ends_time: '16:00', current: true })))
      .toMatchObject({ label: 'Falta parcial', period: '17/12, 14:30 às 16:00', when: 'hoje', current: true });
    expect(describeNotice(item({ kind: 'falta', starts_on: '2026-12-15', ends_on: '2026-12-15' }))).toMatchObject({ when: 'há 2 dias' });
    expect(describeNotice(item({ kind: 'afastamento', starts_on: '2026-12-10', ends_on: '2026-12-31', current: true }))).toMatchObject({ when: 'em andamento até 31/12' });
  });
});

describe('fetchCollectionNotices', () => {
  it('chama a função do banco com o token da sessão', async () => {
    const client = { rpc: vi.fn(async () => ({ data: { success: true, items: [item()] }, error: null })) };
    expect(await fetchCollectionNotices('token-da-sessao', { client })).toHaveLength(1);
    expect(client.rpc).toHaveBeenCalledWith('get_operator_collection_notices_v1', { p_session_token: 'token-da-sessao' });
    expect(await fetchCollectionNotices('', { client })).toEqual([]);
    client.rpc.mockResolvedValueOnce({ data: { success: false }, error: null });
    expect(await fetchCollectionNotices('expirado', { client })).toEqual([]);
  });
});

describe('configuração na Capacidade', () => {
  it('lê e salva o filtro junto com as demais configurações', () => {
    const draft = buildSetupDraft({ settings: { pieces_per_cover: 380, default_efficiency: 0.85, show_own_absences_in_collection: true, collection_notice: { kinds: ['ferias'], include_previa: false, days_ahead: 15, days_back: 0 }, revision: 3 } });
    expect(draft.settings.collection_notice).toEqual({ kinds: ['ferias'], include_previa: false, days_ahead: 15, days_back: 0 });
    draft.settings.collection_notice = { ...draft.settings.collection_notice, days_ahead: '45' };
    const settings = buildSetupItems(draft).find((row) => row.entity === 'settings');
    expect(settings.payload).toMatchObject({ show_own_absences_in_collection: true, collection_notice: { kinds: ['ferias'], include_previa: false, days_ahead: 45, days_back: 0 } });
    expect(buildSetupDraft({ settings: null }).settings.collection_notice).toEqual(DEFAULT_COLLECTION_NOTICE);
  });

  it('a prévia de exemplo segue o filtro', () => {
    const kinds = (notice) => previewNoticeItems(notice, '2026-12-17').map((row) => row.kind).sort();
    expect(kinds(DEFAULT_COLLECTION_NOTICE)).toEqual(['falta', 'falta_parcial', 'ferias', 'folga', 'treinamento']);
    expect(kinds({ ...DEFAULT_COLLECTION_NOTICE, include_previa: false, days_ahead: 7, days_back: 0 })).toEqual(['falta_parcial', 'treinamento']);
  });
});
