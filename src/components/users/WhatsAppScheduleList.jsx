import { CalendarClock, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ReportAutomationControl from './ReportAutomationControl';
import { formatScheduledTime, scheduleFrequencyText } from './WhatsAppScheduleForm';
import { whatsappReportTypes } from '@/lib/whatsappReports';
import { whatsappScheduleError, whatsappScheduleStatusLabels } from '@/lib/whatsappSchedules';

export default function WhatsAppScheduleList({ state, recipientName, busy, error, onEdit, onToggle, onDelete }) {
  const schedules = state.data?.schedules || [];
  return <section className="reference-surface report-whatsapp-schedules" aria-label="Agendamentos do WhatsApp">
    <div className="report-panel-heading"><h3>Agendamentos</h3><span className="report-count">{schedules.length}</span><Button type="button" variant="outline" size="sm" disabled={busy || state.isFetching} onClick={() => state.refetch()} aria-label="Atualizar agendamentos">Atualizar</Button></div>
    {(state.error || error) && <div role="alert" className="report-inline-error"><p>{error || state.error.message}</p></div>}
    {state.isPending ? <p className="report-field-help">Consultando agendamentos…</p> : !schedules.length && !state.error ? <div className="report-history-empty"><CalendarClock aria-hidden="true"/><strong>Nenhum agendamento neste setor</strong><p>Escolha Agendar envio para definir os horários e os destinatários.</p></div> : <ul className="report-schedule-list">{schedules.map(schedule => <li key={schedule.id}>
      <h4>{schedule.name}</h4><p>{recipientName(schedule.recipient)}</p><p>{whatsappReportTypes.find(type => type.value === schedule.reportType)?.label}</p>
      <p>{scheduleFrequencyText(schedule)} às {schedule.timeLocal?.slice(0, 5)} · Brasília</p>
      <p>{schedule.reportType === 'lot_progress' ? 'Posição atual dos lotes em cada execução' : `Produção: ${schedule.dateMode === 'previous_day' ? 'dia anterior à execução' : 'mesmo dia da execução'}`}</p>
      <p className="report-schedule-next">Próximo envio: <strong>{formatScheduledTime(schedule.nextRunAt)}</strong></p>
      {schedule.lastStatus && <p>Último resultado: {whatsappScheduleStatusLabels[schedule.lastStatus] || 'Resultado indisponível'}{schedule.lastRunAt ? ` · ${formatScheduledTime(schedule.lastRunAt)}` : ''}</p>}
      {schedule.lastError && <p className="report-inline-error">{whatsappScheduleError(schedule.lastError)}</p>}
      <ReportAutomationControl id={schedule.id} name={schedule.name} enabled={schedule.enabled} disabled={busy} onToggle={() => onToggle(schedule)}/>
      <div className="report-schedule-card-actions"><Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Editar agendamento ${schedule.name}`} onClick={() => onEdit(schedule)}><Pencil aria-hidden="true"/>Editar</Button><Button type="button" variant="ghost" size="sm" disabled={busy} aria-label={`Excluir agendamento ${schedule.name}`} onClick={() => onDelete(schedule)}><Trash2 aria-hidden="true"/>Excluir</Button></div>
    </li>)}</ul>}
  </section>;
}
