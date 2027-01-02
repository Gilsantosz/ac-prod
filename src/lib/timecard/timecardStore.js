// Cargas de cartão de ponto e banco de horas salvas no sistema (hr_timecard_imports), por setor.
// A carga nova vira a atual; o banco move a anterior para o histórico já enxuta (só totais, banco de horas e os
// dias com ocorrência), apagando as marcações dia a dia dela. Os PDFs nunca saem do navegador.
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { analyzeDay, buildTimecardPeriods } from './timecardAnalysis.js';
import { fold } from './timecardParser.js';

export const TIMECARD_KIND_LABELS = Object.freeze({ cartao: 'Cartão de ponto', banco: 'Banco de horas', misto: 'Cartão e banco de horas' });

const PERSISTED_ERRORS = {
  HR_COMMAND_DENIED: 'Sem permissão para salvar o cartão de ponto neste setor (a mesma de registrar ausências).',
  HR_ACCESS_DENIED: 'Sem acesso ao setor ativo para salvar o cartão de ponto.',
  TIMECARD_INVALID: 'A análise ficou grande demais para salvar no sistema.',
  TIMECARD_NOT_FOUND: 'Essa carga não existe mais neste setor.',
};
const failure = error => Object.assign(new Error(PERSISTED_ERRORS[error?.message] || PERSISTED_ERRORS[error?.code] || 'Não foi possível salvar no sistema.'), { code: error?.message || error?.code });

/** Tipo da carga pelo que foi lido: só cartões, só relatório de banco de horas ou os dois. */
export function importKind(cards) {
  const bank = cards.filter(card => card.kind === 'bank').length;
  return bank === cards.length ? 'banco' : bank ? 'misto' : 'cartao';
}

/** Versão do histórico: mantém totais e banco de horas e, dos dias, só os que geraram ocorrência. */
export function compactCards(cards) {
  return cards.map(card => (card.kind === 'bank' ? card : {
    ...card,
    compact: true,
    days: card.days.filter(day => analyzeDay(day, card.schedules).occurrences.length > 0),
  }));
}

/** Números que aparecem na lista do histórico, sem precisar abrir a carga. */
export function importSummary(cards) {
  const [period] = buildTimecardPeriods(cards);
  const summary = period?.summary;
  if (!summary) return {};
  return {
    negative: summary.negative.count, negative_minutes: summary.negative.minutes,
    positive: summary.positive.count, positive_minutes: summary.positive.minutes,
    absences: summary.full_absences.count, discount_minutes: summary.discount.minutes,
  };
}

function periodRange(cards) {
  const from = cards.map(card => card.period?.from).filter(Boolean).sort()[0] || null;
  const to = cards.map(card => card.period?.to).filter(Boolean).sort().at(-1) || null;
  return { from, to };
}

const personKey = card => String(card.employee?.code || '').replace(/\D/g, '').replace(/^0+/, '') || fold(card.employee?.name);
const isBank = card => card.kind === 'bank';

/**
 * O que se perde ao trocar a carga atual pela nova (a anterior vai para o histórico sem as marcações diárias).
 * Retorna null quando a nova cobre as mesmas pessoas, traz as marcações e não é de um período mais antigo.
 */
export function replacementLoss(current, next) {
  if (!current?.length) return null;
  const incoming = new Set(next.map(personKey));
  const missing = current.filter(card => !incoming.has(personKey(card)))
    .map(card => ({ code: card.employee?.code || '', name: card.employee?.name || '' }));
  const losesDays = current.some(card => !isBank(card)) && next.every(isBank);
  const before = periodRange(current);
  const after = periodRange(next);
  const older = !!before.to && !!after.to && after.to < before.to;
  if (!missing.length && !losesDays && !older) return null;
  return {
    missing, losesDays, older,
    current: { people: new Set(current.map(personKey)).size, period: before, hasDays: current.some(card => !isBank(card)) },
    next: { people: incoming.size, period: after },
  };
}

function assertSector() {
  const scope = getWorkspaceContext();
  if (!scope?.id) throw workspaceError('Selecione um setor para salvar o cartão de ponto.');
  return scope;
}

/** Salva a carga lida e devolve { id, archived_id }. Repetir o mesmo envio (request_id) não duplica. */
export async function saveTimecardImport(result, { requestId = globalThis.crypto.randomUUID(), client = supabase } = {}) {
  assertSector();
  const { from, to } = periodRange(result.cards);
  const payload = { version: 1, cards: result.cards, files: result.files || [], duplicates: result.duplicates || [], loadedAt: result.loadedAt };
  const { data, error } = await client.rpc('save_timecard_import_v1', {
    p_request_id: requestId,
    p_kind: importKind(result.cards),
    p_period_from: from,
    p_period_to: to,
    p_employees: result.cards.length,
    p_files: (result.files || []).map(file => ({ name: file.name, status: file.status, cards: file.cards ?? null, check: file.check ?? null })),
    p_summary: importSummary(result.cards),
    p_payload: payload,
    p_compact: { ...payload, compact: true, cards: compactCards(result.cards) },
  });
  if (error) throw failure(error);
  return data;
}

/** Lista das cargas do setor e a escolhida (a atual, sem id). */
export async function fetchTimecardImports(importId = null, { client = supabase } = {}) {
  assertSector();
  const { data, error } = await client.rpc('get_timecard_imports_v1', { p_import_id: importId });
  if (error) throw failure(error);
  return data;
}

/** Saldos do banco de horas da folha atual e o que foi abatido depois dela, sem baixar os cartões. */
export async function fetchTimeBank({ client = supabase } = {}) {
  assertSector();
  const { data, error } = await client.rpc('get_time_bank_v1');
  if (!error) return data;
  // Banco ainda sem a função: a tela explica em vez de oferecer um lançamento que seria recusado.
  if (['PGRST202', '42883'].includes(error.code)) throw Object.assign(new Error('O lançamento por banco de horas ainda não está disponível neste servidor.'), { code: 'TIME_BANK_UNAVAILABLE' });
  throw Object.assign(new Error('Não foi possível ler o saldo do banco de horas agora.'), { code: error.message || error.code });
}

/** Guarda lançamentos em Ausências, cadastros escolhidos à mão e a jornada padrão junto da carga. */
export async function updateTimecardState(importId, state, { client = supabase } = {}) {
  assertSector();
  const { data, error } = await client.rpc('update_timecard_import_state_v1', { p_import_id: importId, p_state: state });
  if (error) throw failure(error);
  return data;
}

/** Converte a carga salva no formato que a tela usa. */
export function resultFromImport(selected) {
  if (!selected?.payload?.cards?.length) return null;
  const state = selected.state || {};
  return {
    cards: selected.payload.cards,
    files: selected.payload.files || [],
    duplicates: selected.payload.duplicates || [],
    loadedAt: selected.payload.loadedAt || selected.created_at,
    launched: state.launched || {},
    links: state.links || {},
    settings: state.settings || {},
    importId: selected.id,
    status: selected.status,
    archivedAt: selected.archived_at || null,
    savedAt: selected.created_at,
    compact: !!selected.payload.compact,
    stored: true,
  };
}
