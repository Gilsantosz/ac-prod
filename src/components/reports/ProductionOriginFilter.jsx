import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PRODUCTION_ORIGINS } from '@/lib/productionOrigin';

export default function ProductionOriginFilter({ value = 'all', onChange, includeExternal = false, quickButton = false }) {
  return <div className="flex flex-wrap items-end gap-2">
    {quickButton && <Button variant={value === 'manual_reports' ? 'default' : 'outline'} className="min-h-11 gap-2" aria-pressed={value === 'manual_reports'} onClick={() => onChange(value === 'manual_reports' ? 'all' : 'manual_reports')}><ClipboardList className="size-4" />Relatórios manuais</Button>}
    <label className="min-w-0 text-xs font-medium text-muted-foreground">Origem da produção
      <select aria-label="Origem da produção" value={value} onChange={event => onChange(event.target.value)} className="mt-1 block min-h-11 w-full max-w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground sm:w-72">
        {PRODUCTION_ORIGINS.filter(item => includeExternal || item.key !== 'external').map(item => <option key={item.key} value={item.key}>{item.key === 'all' && !includeExternal ? 'Todos os apontamentos registrados' : item.label}</option>)}
      </select>
    </label>
  </div>;
}
