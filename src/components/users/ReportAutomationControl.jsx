import { Clock, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function ReportAutomationControl({ id, name, enabled, disabled, onToggle }) {
  const descriptionId = `report-automation-${id}`;
  return <div role="region" aria-label={`Envio automático de ${name}`} className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${enabled ? 'border-emerald-500/25 bg-emerald-500/5' : 'border-amber-500/25 bg-amber-500/5'}`}>
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Envio automático</p>
      <p className={`flex items-center gap-2 text-sm font-semibold ${enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'}`}>{enabled ? <Clock className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}{enabled ? 'Ativo — envio no horário programado' : 'Pausado — envio automático desligado'}</p>
      <p id={descriptionId} className="text-xs leading-5 text-muted-foreground">{enabled ? 'Para interromper os próximos disparos, clique em Pausar envio automático.' : 'Para iniciar os disparos no horário escolhido, clique em Ativar envio automático.'}</p>
    </div>
    <Button type="button" variant={enabled ? 'outline' : 'default'} className="h-auto min-h-11 shrink-0 whitespace-normal px-4 py-2.5" aria-describedby={descriptionId} disabled={disabled} onClick={onToggle}>{enabled ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{enabled ? 'Pausar envio automático' : 'Ativar envio automático'}</Button>
  </div>;
}
