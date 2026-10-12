import { peopleDashboardWindow } from '@/lib/peopleDashboardNavigation';
import { civilToday } from './peoplePresentation';

export default function PeopleDashboardHorizon({ filters, compact = false }) {
  const today = civilToday();
  return <div className="people-dashboard-horizon flex flex-wrap items-center gap-2" aria-label="Horizonte do painel">
    {!compact && <span className="mr-1 text-xs font-semibold text-slate-500 dark:text-slate-400">Consultar</span>}
    {[
      ['today', 'Hoje'], ['week', 'Esta semana'], ['months', 'Próximos 3 meses'],
    ].map(([value, label]) => {
      const range = peopleDashboardWindow(today, value);
      const selected = filters.from === range.from && filters.to === range.to;
      return <button key={value} type="button" aria-pressed={selected}
        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'}`}
        onClick={() => filters.setFilters({ ...range, window: value, detail: '', source_revision: '' })}>{label}</button>;
    })}
    {!compact && <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">Datas civis de Brasília · os detalhes mantêm este recorte</span>}
  </div>;
}
