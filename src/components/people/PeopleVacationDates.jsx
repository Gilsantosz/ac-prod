import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { scheduleDate, vacationEnd, vacationDuration } from '@/lib/vacationSchedule';

export default function PeopleVacationDates({ start, days, onChange, disabled, prefix = 'schedule' }) {
  const end = vacationEnd(start, days);
  return <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor={`${prefix}-start`}>Primeiro dia de férias</Label><Input id={`${prefix}-start`} type="date" required value={start} disabled={disabled} onChange={event => onChange(event.target.value, days)} /></div>
      <div className="space-y-1.5"><Label htmlFor={`${prefix}-days`}>Quantidade de dias corridos</Label><Input id={`${prefix}-days`} type="number" inputMode="numeric" required min="1" max="61" step="1" value={days} disabled={disabled} onChange={event => onChange(start, event.target.value)} /></div>
    </div>
    <div className="rounded-xl border bg-muted/30 px-3 py-2 text-sm" aria-live="polite">Último dia de gozo: <strong>{end ? scheduleDate(end) : 'Informe início e dias'}</strong><span className="block text-xs text-muted-foreground">{vacationDuration(start, end) ? `${days} dias corridos, incluindo o primeiro e o último dia. O retorno segue a escala.` : 'O último dia é calculado automaticamente.'}</span></div>
  </div>;
}
