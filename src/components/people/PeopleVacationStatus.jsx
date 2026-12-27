import { vacationDisplayStatus } from '@/lib/peopleVacationStatus';
import { civilToday } from './peoplePresentation';

const tones = {
  in_progress: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  pending: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-200',
  approved: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200',
  cancelled: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
};
export default function PeopleVacationStatus({ row, today = civilToday() }) {
  const status = vacationDisplayStatus(row, today);
  return <span data-vacation-status={status.key} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${tones[status.key]}`}><span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{status.label}</span>;
}
