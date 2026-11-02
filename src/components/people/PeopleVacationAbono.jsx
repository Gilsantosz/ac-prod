import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function PeopleVacationAbono({ selling, days, onSellingChange, onDaysChange, disabled = false, prefix = 'vacation', maxDays = 10, requestDate, onRequestDateChange, compact = false }) {
  return <section className={compact ? 'people-vacation-abono-compact' : 'space-y-3 rounded-xl border p-3'} aria-label="Venda de dias de férias">
    <div className="space-y-1.5"><Label htmlFor={`${prefix}-sell-vacation`}>{compact?'Venda de dias (abono)':'Vender dias de férias?'}</Label><select aria-label="Vender dias de férias?" id={`${prefix}-sell-vacation`} className="people-field" value={selling ? 'yes' : 'no'} disabled={disabled} onChange={event => onSellingChange(event.target.value === 'yes')}><option value="no">{compact?'0':'Não'}</option><option value="yes">{compact?(days||'Informar dias'):'Sim'}</option></select></div>
    {selling && <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1.5"><Label htmlFor={`${prefix}-abono-days`}>Quantidade de dias para venda</Label><Input id={`${prefix}-abono-days`} type="number" min={1} max={maxDays} step={1} required value={days ?? ''} disabled={disabled} onChange={event => onDaysChange(event.target.value)} /></div>{onRequestDateChange && <div className="space-y-1.5"><Label htmlFor={`${prefix}-abono-request-date`}>Data do pedido de venda</Label><Input id={`${prefix}-abono-request-date`} type="date" value={requestDate || ''} disabled={disabled} onChange={event => onRequestDateChange(event.target.value)} /></div>}</div>}
    <p className={compact?'sr-only':'text-xs text-muted-foreground'}>Informe no período acima somente os dias de descanso. A venda de dias (abono pecuniário) fica registrada para conferência do RH.</p>
  </section>;
}
