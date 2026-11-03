import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { scheduleDate, vacationEnd, vacationDuration } from '@/lib/vacationSchedule';
import { CalendarDays, ChevronDown } from 'lucide-react';

// The native date control keeps its picker and ISO value; the visible civil
// date follows the report locale even when the browser's native field is US.
export function PeopleVacationDateInput({ value, ...props }) {
  return <span className="people-vacation-native-date"><Input {...props} type="date" value={value||''} /><span aria-hidden="true">{value?scheduleDate(value):'dd/mm/aaaa'}<CalendarDays /></span></span>;
}

export default function PeopleVacationDates({ start, days, onChange, disabled, prefix = 'schedule', compact = false }) {
  const end = vacationEnd(start, days);
  if (compact) return <div className="people-vacation-date-fields">
    <div><Label htmlFor={`${prefix}-start`}>Início das férias</Label><PeopleVacationDateInput aria-label="Primeiro dia de férias" id={`${prefix}-start`} required value={start} disabled={disabled} onChange={event=>onChange(event.target.value,days)} /></div>
    <div><Label htmlFor={`${prefix}-days`}>Quantidade de dias</Label><span className="people-vacation-days-input"><Input aria-label="Quantidade de dias corridos" id={`${prefix}-days`} type="number" inputMode="numeric" required min="1" max="61" step="1" value={days} disabled={disabled} onChange={event=>onChange(start,event.target.value)} /><ChevronDown aria-hidden="true" /></span></div>
    <div><Label htmlFor={`${prefix}-last`}>Último dia de gozo</Label><PeopleVacationDateInput id={`${prefix}-last`} readOnly value={end||''} aria-live="polite" /><span className="sr-only">{end?scheduleDate(end):'Informe início e dias'} · O retorno segue a escala.</span></div>
  </div>;
  return <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor={`${prefix}-start`}>Primeiro dia de férias</Label><Input id={`${prefix}-start`} type="date" required value={start} disabled={disabled} onChange={event => onChange(event.target.value, days)} /></div>
      <div className="space-y-1.5"><Label htmlFor={`${prefix}-days`}>Quantidade de dias corridos</Label><Input id={`${prefix}-days`} type="number" inputMode="numeric" required min="1" max="61" step="1" value={days} disabled={disabled} onChange={event => onChange(start, event.target.value)} /></div>
    </div>
    <div className="rounded-xl border bg-muted/30 px-3 py-2 text-sm" aria-live="polite">Último dia de gozo: <strong>{end ? scheduleDate(end) : 'Informe início e dias'}</strong><span className="block text-xs text-muted-foreground">{vacationDuration(start, end) ? `${days} dias corridos, incluindo o primeiro e o último dia. O retorno segue a escala.` : 'O último dia é calculado automaticamente.'}</span></div>
  </div>;
}
