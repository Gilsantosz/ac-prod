import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellRing, CalendarOff, Clock3, GraduationCap, HeartPulse, Palmtree, UserX, X } from 'lucide-react';
import { describeNotice, fetchCollectionNotices } from '@/lib/collectionNotices';

const KIND_ICONS = {
  ferias: Palmtree,
  folga: CalendarOff,
  treinamento: GraduationCap,
  falta: UserX,
  falta_parcial: Clock3,
  atraso: Clock3,
  saida_antecipada: Clock3,
  atestado: HeartPulse,
  afastamento: HeartPulse,
};
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const dismissKey = (sessionId) => `lf-collection-notice-seen:${sessionId}`;

/** Cartão com as ausências e férias do próprio operador (ou da equipe da sessão). */
export function CollectionAbsenceNoticeCard({ items, team = false, onDismiss, preview = false }) {
  if (!items?.length) return null;
  const today = items.find((item) => item.today)?.today;
  return (
    <section
      className="lf-collection-notice rounded-2xl border border-sky-200 bg-sky-50/80 p-4 text-sky-950 shadow-sm dark:border-sky-400/25 dark:bg-sky-400/10 dark:text-sky-50"
      aria-label={team ? 'Avisos de férias e ausências da equipe' : 'Seus avisos de férias e ausências'}
      data-preview={preview || undefined}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-600 text-white dark:bg-sky-500"><BellRing className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold">{team ? 'Avisos do RH para a equipe' : 'Avisos do RH para você'}</h2>
          <p className="text-xs text-sky-900/75 dark:text-sky-100/75">Férias e ausências registradas no sistema. Se algo estiver errado, fale com seu líder.</p>
        </div>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100 dark:border-sky-400/30 dark:bg-transparent dark:text-sky-100 dark:hover:bg-sky-400/15">
            <X className="size-3.5" aria-hidden="true" />Entendi
          </button>
        )}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {items.map((item) => {
          const notice = describeNotice(item, today);
          const Icon = KIND_ICONS[item.kind] || CalendarOff;
          return (
            <li key={item.id} className="flex items-center gap-3 rounded-xl bg-white/90 px-3 py-2.5 dark:bg-slate-950/40">
              <Icon className="size-5 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {notice.label}{team && item.operator_name ? <span className="font-normal text-slate-600 dark:text-slate-300"> · {firstName(item.operator_name)}</span> : null}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">{notice.period}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {notice.when && (
                  <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${notice.current ? 'bg-amber-100 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200' : notice.upcoming ? 'bg-sky-100 text-sky-800 dark:bg-sky-400/20 dark:text-sky-100' : 'bg-slate-100 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200'}`}>{notice.when}</span>
                )}
                {notice.pending && <span className="rounded-md border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:border-slate-500 dark:text-slate-300">Em análise</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Busca os avisos da sessão operacional; some depois de "Entendi" até a próxima entrada. */
export default function CollectionAbsenceNotice({ session }) {
  const sessionId = session?.session_id || null;
  const [dismissed, setDismissed] = useState(() => {
    try { return Boolean(sessionId && window.sessionStorage.getItem(dismissKey(sessionId))); } catch { return false; }
  });
  const { data } = useQuery({
    queryKey: ['collection-absence-notices', sessionId],
    queryFn: () => fetchCollectionNotices(session?.token),
    enabled: Boolean(sessionId && session?.token) && !dismissed,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  if (dismissed || !data?.length) return null;
  const dismiss = () => {
    try { window.sessionStorage.setItem(dismissKey(sessionId), '1'); } catch { /* a sessão some ao trocar de operador */ }
    setDismissed(true);
  };
  return <CollectionAbsenceNoticeCard items={data} team={Boolean(session?.team?.id) || new Set(data.map((item) => item.operator_id)).size > 1} onDismiss={dismiss} />;
}
