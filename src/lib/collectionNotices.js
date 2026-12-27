// Aviso de ausências e férias na coleta: o operador vê só as próprias (e as da equipe da sessão),
// conforme o filtro do setor em Capacidade → Configurar → Turnos.
import { supabase } from '@/lib/supabaseClient';

export const NOTICE_KINDS = [
  ['ferias', 'Férias'],
  ['folga', 'Folga'],
  ['treinamento', 'Treinamento'],
  ['falta', 'Falta'],
  ['falta_parcial', 'Falta parcial'],
  ['atraso', 'Atraso'],
  ['saida_antecipada', 'Saída antecipada'],
  ['atestado', 'Atestado'],
  ['afastamento', 'Afastamento'],
];
export const NOTICE_KIND_LABELS = Object.fromEntries(NOTICE_KINDS);
/** Tipos que revelam saúde do colaborador: a estação costuma ser compartilhada. */
export const SENSITIVE_NOTICE_KINDS = new Set(['atestado', 'afastamento']);
export const DEFAULT_COLLECTION_NOTICE = Object.freeze({
  kinds: ['ferias', 'folga', 'treinamento', 'falta', 'falta_parcial'],
  include_previa: true,
  days_ahead: 30,
  days_back: 7,
});
export const NOTICE_LIMITS = { days_ahead: [0, 120], days_back: [0, 60] };

const clamp = (value, [min, max], fallback) => {
  if (value === '' || value == null) return fallback;
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/** Filtro salvo no setor, completado com o padrão e limitado aos valores aceitos pelo banco. */
export function normalizeCollectionNotice(value) {
  const source = value && typeof value === 'object' ? value : {};
  const known = new Set(NOTICE_KINDS.map(([kind]) => kind));
  const kinds = Array.isArray(source.kinds) ? source.kinds.filter((kind) => known.has(kind)) : [...DEFAULT_COLLECTION_NOTICE.kinds];
  return {
    kinds: NOTICE_KINDS.map(([kind]) => kind).filter((kind) => kinds.includes(kind)),
    include_previa: typeof source.include_previa === 'boolean' ? source.include_previa : DEFAULT_COLLECTION_NOTICE.include_previa,
    days_ahead: clamp(source.days_ahead, NOTICE_LIMITS.days_ahead, DEFAULT_COLLECTION_NOTICE.days_ahead),
    days_back: clamp(source.days_back, NOTICE_LIMITS.days_back, DEFAULT_COLLECTION_NOTICE.days_back),
  };
}

export async function fetchCollectionNotices(token, { client = supabase } = {}) {
  if (!token) return [];
  const { data, error } = await client.rpc('get_operator_collection_notices_v1', { p_session_token: token });
  if (error) throw error;
  if (!data?.success) return [];
  return Array.isArray(data.items) ? data.items : [];
}

const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);

/** Texto do aviso: tipo, período, quando acontece e situação. */
export function describeNotice(item, today = item?.today) {
  const label = NOTICE_KIND_LABELS[item.kind] || 'Ausência';
  const single = item.starts_on === item.ends_on;
  const period = item.all_day === false
    ? `${shortDate(item.starts_on)}, ${item.starts_time} às ${item.ends_time}`
    : single ? shortDate(item.starts_on) : `${shortDate(item.starts_on)} a ${shortDate(item.ends_on)}`;
  const length = item.all_day !== false && !single ? daysBetween(item.starts_on, item.ends_on) + 1 : null;
  let when = '';
  if (today) {
    if (item.current || (item.starts_on <= today && item.ends_on >= today)) when = single ? 'hoje' : `em andamento até ${shortDate(item.ends_on)}`;
    else if (item.starts_on > today) {
      const days = daysBetween(today, item.starts_on);
      when = days === 1 ? 'começa amanhã' : `começa em ${days} dias`;
    } else {
      const days = daysBetween(item.ends_on, today);
      when = days === 1 ? 'foi ontem' : `há ${days} dias`;
    }
  }
  return {
    label,
    period: length ? `${period} (${length} dias)` : period,
    when,
    status: item.status === 'previa' ? 'Em análise' : 'Confirmada',
    pending: item.status === 'previa',
    upcoming: Boolean(today && item.starts_on > today),
    current: Boolean(item.current),
  };
}
