import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
import { ALERT_SEVERITIES, ALERT_TYPES } from '../../../supabase/functions/_shared/productionReports/realtimeMessages.mjs';
import { whatsappTrackingSearch } from '@/lib/whatsappSchedules';
import { isRealtimeReportType } from '@/lib/whatsappReports';

export const whatsappWeekdays = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const shifts = ['1º Turno', '2º Turno', '3º Turno'];
export const newWhatsAppSchedule = () => ({ name: '', frequency: 'daily', timeLocal: '07:00', runDate: '', daysOfWeek: [1, 2, 3, 4, 5], dateMode: 'previous_day', shifts: [...shifts], cells: null, enabled: true, includeGoals: false,
  alertSeverities: ['critical', 'high'], alertTypes: ALERT_TYPES.map(item => item.value), tracking: null });
export const formatScheduledTime = value => value && Number.isFinite(+new Date(value)) ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : 'Sem próxima execução';
export const scheduleFrequencyText = schedule => schedule.frequency === 'every_15_minutes' ? 'A cada 15 minutos, quando houver novidade' : schedule.frequency === 'once'
  ? `Uma vez em ${schedule.runDate?.split('-').reverse().join('/') || 'data a definir'}`
  : schedule.frequency === 'weekly' ? (schedule.daysOfWeek || []).map(day => whatsappWeekdays[day]).join(', ') : 'Todos os dias';

function TrackingPicker({ value, onChange, disabled }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  async function search(event) {
    event?.preventDefault?.();
    setError(''); setSearching(true);
    try { setResults(await whatsappTrackingSearch(query.trim())); }
    catch (cause) { setError(cause.message); setResults(null); }
    finally { setSearching(false); }
  }
  const key = item => item.kind + ':' + (item.pieceId || item.batchId) + ':' + (item.orderNumber || '');
  return <fieldset className="report-schedule-options report-tracking-picker"><legend>Lote, pedido ou peça acompanhado</legend>
    {value && <p className="report-field-help">Acompanhando: <strong>{value.label}</strong></p>}
    <div className="report-tracking-search">
      <Input aria-label="Buscar lote, pedido ou peça" value={query} disabled={disabled || searching} placeholder="Nº do lote, do pedido ou código da peça" maxLength={60}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') search(event); }}/>
      <Button type="button" variant="outline" disabled={disabled || searching || query.trim().length < 2} onClick={search}>{searching ? 'Buscando…' : 'Buscar'}</Button>
    </div>
    {error && <p role="alert" className="report-inline-error">{error}</p>}
    {results && !results.length && <p className="report-field-help">Nada encontrado neste setor. Para peças, informe o código completo.</p>}
    {results?.map(item => <label key={key(item)}><input type="radio" name="whatsapp-tracking" checked={Boolean(value) && key(value) === key(item)} disabled={disabled} onChange={() => onChange(item)}/>{item.label}</label>)}
  </fieldset>;
}

export default function WhatsAppScheduleForm({ draft, onChange, availableCells, reportTypes = [], fullScopeOnly = false, disabled, canSave, error, onSave, onCancel }) {
  const change = (key, value) => onChange({ ...draft, [key]: value });
  const regular = reportTypes.filter(type => !isRealtimeReportType(type));
  const cells = draft.cells ?? availableCells;
  const toggle = (values, value) => values.includes(value) ? values.filter(item => item !== value) : [...values, value];
  return <form className="report-whatsapp-schedule-form" aria-label="Agendamento do WhatsApp" onSubmit={event => { event.preventDefault(); onSave(); }}>
    {regular.includes('daily_production') && <label className="report-goals-option"><input type="checkbox" checked={draft.includeGoals === true} disabled={disabled} onChange={event => change('includeGoals', event.target.checked)}/>Incluir metas na mensagem</label>}
    <label className="report-field">Nome do agendamento<Input required maxLength={120} aria-label="Nome do agendamento WhatsApp" value={draft.name} disabled={disabled} placeholder="Ex.: Produção do dia anterior" onChange={event => change('name', event.target.value)}/></label>
    {reportTypes.includes('system_alerts') && <>
      <fieldset className="report-schedule-options"><legend>Alertas que este contato recebe</legend>{ALERT_TYPES.map(item => <label key={item.value}><input type="checkbox" checked={draft.alertTypes.includes(item.value)} disabled={disabled} onChange={() => change('alertTypes', toggle(draft.alertTypes, item.value))}/>{item.label}</label>)}</fieldset>
      <fieldset className="report-schedule-options"><legend>Severidades</legend>{ALERT_SEVERITIES.map(item => <label key={item.value}><input type="checkbox" checked={draft.alertSeverities.includes(item.value)} disabled={disabled} onChange={() => change('alertSeverities', toggle(draft.alertSeverities, item.value))}/>{item.emoji} {item.label}</label>)}</fieldset>
    </>}
    {reportTypes.includes('item_tracking') && <TrackingPicker value={draft.tracking} disabled={disabled} onChange={tracking => change('tracking', tracking)}/>}
    {reportTypes.some(isRealtimeReportType) && <p className="report-field-help">Alertas e acompanhamento são verificados a cada 15 minutos e só geram mensagem quando há novidade.</p>}
    {regular.length > 0 && <>
    <div className="report-date-fields">
      <label className="report-field">Frequência<select aria-label="Frequência do WhatsApp" value={draft.frequency} disabled={disabled} onChange={event => change('frequency', event.target.value)}><option value="once">Uma vez</option><option value="daily">Todos os dias</option><option value="weekly">Semanal</option></select></label>
      <label className="report-field">Horário de Brasília<Input required type="time" aria-label="Horário do WhatsApp em Brasília" value={draft.timeLocal} disabled={disabled} onChange={event => change('timeLocal', event.target.value)}/></label>
    </div>
    {draft.frequency === 'once' && <label className="report-field">Data do envio<Input required type="date" aria-label="Data do envio WhatsApp" value={draft.runDate} disabled={disabled} onChange={event => change('runDate', event.target.value)}/></label>}
    {draft.frequency === 'weekly' && <fieldset className="report-schedule-options"><legend>Dias da semana</legend>{whatsappWeekdays.map((day, index) => <label key={day}><input type="checkbox" checked={draft.daysOfWeek.includes(index)} disabled={disabled} onChange={() => change('daysOfWeek', toggle(draft.daysOfWeek, index))}/>{day}</label>)}</fieldset>}
    {regular.every(type => type === 'lot_progress') ? <p className="report-field-help">A posição atual dos lotes será consultada em cada execução. Este relatório não usa data produtiva nem turno histórico.</p> : <>
      <label className="report-field">Período da produção<select aria-label="Período da produção agendada" value={draft.dateMode} disabled={disabled} onChange={event => change('dateMode', event.target.value)}><option value="previous_day">Dia anterior à execução</option><option value="current_day">Mesmo dia da execução</option></select></label>
      <p className="report-field-help">A data produtiva será calculada em cada execução, no horário de Brasília. “Dia anterior” é o dia anterior do calendário.</p>
      <fieldset className="report-schedule-options"><legend>Turnos do agendamento</legend>{shifts.map(value => <label key={value}><input type="checkbox" checked={draft.shifts.includes(value)} disabled={disabled} onChange={() => change('shifts', toggle(draft.shifts, value))}/>{value}</label>)}</fieldset>
    </>}
    </>}
    {fullScopeOnly ? <p className="report-field-help">Andamento dos lotes e acompanhamento usam sempre todas as células do setor.</p> : <fieldset className="report-schedule-options"><legend>Células do agendamento</legend>{availableCells.map(cell => <label key={cell}><input type="checkbox" checked={cells.includes(cell)} disabled={disabled} onChange={() => change('cells', toggle(cells, cell))}/>{cell}</label>)}{!availableCells.length && <p className="report-field-help">Selecione um destinatário com células autorizadas.</p>}</fieldset>}
    <p className="report-schedule-authorization">{draft.enabled ? 'Ao salvar, você autoriza o envio automático deste relatório para o destinatário nos horários escolhidos.' : 'Este agendamento está pausado. Salvar as alterações mantém os envios pausados.'} Nenhuma mensagem é enviada ao salvar.</p>
    {error && <p role="alert" className="report-inline-error">{error}</p>}
    <Button type="submit" className="report-primary-action" disabled={disabled || !canSave}><CalendarClock aria-hidden="true"/>{disabled ? 'Salvando…' : draft.id ? 'Salvar alterações do agendamento' : 'Salvar agendamento'}</Button>
    {draft.id && <Button type="button" variant="outline" disabled={disabled} onClick={onCancel}>Novo agendamento</Button>}
  </form>;
}
