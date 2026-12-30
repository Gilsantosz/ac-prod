import { nextScheduleRun } from '../../supabase/functions/_shared/reportTime.mjs';

export const TELEGRAM_SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
export const telegramWeekdays = [
  { value: 1, short: 'Seg', label: 'Segunda-feira' }, { value: 2, short: 'Ter', label: 'Terça-feira' }, { value: 3, short: 'Qua', label: 'Quarta-feira' },
  { value: 4, short: 'Qui', label: 'Quinta-feira' }, { value: 5, short: 'Sex', label: 'Sexta-feira' }, { value: 6, short: 'Sáb', label: 'Sábado' }, { value: 0, short: 'Dom', label: 'Domingo' },
];
// "closing" cobre os dois tipos que o servidor grava conforme a quantidade de turnos.
export const telegramReportKinds = [
  { value: 'closing', title: 'Fechamento de produção', text: 'Produção por turno, metas, supervisor e ausências.' },
  { value: 'lot_progress', title: 'Andamento dos lotes', text: 'Quanto falta em cada lote e carga, na hora do envio.', isNew: true },
  { value: 'production_alerts', title: 'Refugo, paradas e metas', text: 'O que precisa de atenção no período escolhido.', isNew: true },
];
export const telegramReportKind = schedule => ['lot_progress', 'production_alerts'].includes(schedule?.report_type) ? schedule.report_type : 'closing';
export const newTelegramDraft = () => ({
  name: '', report_type: 'closing', time_local: '23:15', frequency: 'weekly', days_of_week: [1, 2, 3, 4, 5, 6], period_mode: 'current_day', shift_filter: ['2º Turno'], cell_filter: [],
  telegram_destination_id: '', recipient_profile_ids: [], recipient_contact_ids: [], recipient_group_ids: [], send_when_empty: false,
  filter_snapshot: { include_chart: true, include_goals: true, include_absence_names: false, layout: 'machines', include_lots: false, lots_detail: 'summary', wait_for_production: true, shift_window: { start: '06:00', end: '14:00' } },
});

const joined = list => list.length > 1 ? `${list.slice(0, -1).join(', ')} e ${list.at(-1)}` : list[0] || '';
export function telegramShiftText(shifts = []) {
  const selected = TELEGRAM_SHIFTS.filter(shift => shifts.includes(shift));
  if (!selected.length) return '';
  return selected.length === 3 ? 'dia inteiro' : `${joined(selected.map(shift => shift.slice(0, 2)))} turno`;
}
export function telegramAutoName(schedule) {
  const kind = telegramReportKind(schedule);
  if (kind === 'lot_progress') return 'Andamento dos lotes';
  const shifts = telegramShiftText(schedule.shift_filter);
  return `${kind === 'production_alerts' ? 'Refugo, paradas e metas' : 'Fechamento'}${shifts ? ` do ${shifts}` : ''}`;
}
const dateText = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : '';
export function telegramWhenText(schedule) {
  const at = `às ${schedule.time_local?.slice(0, 5) || '--:--'}`;
  if (schedule.frequency === 'daily') return `todos os dias ${at}`;
  if (schedule.frequency === 'workdays') return `nos dias do calendário produtivo ${at}`;
  if (schedule.frequency === 'once') return `uma vez, em ${dateText(schedule.filter_snapshot?.run_date) || 'data a definir'}, ${at}`;
  const days = [...(schedule.days_of_week || [])].sort((a, b) => a - b).join('');
  const range = { 12345: 'de segunda a sexta', 123456: 'de segunda a sábado', '0123456': 'todos os dias' }[days];
  return `${range || joined(telegramWeekdays.filter(day => schedule.days_of_week?.includes(day.value)).map(day => day.label.replace('-feira', '').toLowerCase())) || 'sem dia escolhido'} ${at}`;
}
const periodText = { current_day: 'do mesmo dia', previous_day: 'do dia anterior', last_productive_day: 'do último dia com produção', closed_shift: 'já encerrado' };
export function describeTelegramSchedule(schedule) {
  const kind = telegramReportKinds.find(item => item.value === telegramReportKind(schedule));
  const what = kind.value === 'lot_progress' ? kind.title : `${kind.title} · ${telegramShiftText(schedule.shift_filter) || 'sem turno'} ${periodText[schedule.period_mode] || periodText.current_day}`;
  return `${what}, ${telegramWhenText(schedule)}.`;
}
export function telegramNextRunText(schedule, after = new Date()) {
  if (schedule.frequency === 'workdays') return 'O próximo dia segue o calendário do setor, com feriados e exceções.';
  if (schedule.frequency === 'weekly' && !schedule.days_of_week?.length) return 'Escolha ao menos um dia da semana.';
  if (schedule.frequency === 'once' && !schedule.filter_snapshot?.run_date) return 'Informe a data do envio.';
  try {
    const next = nextScheduleRun(schedule, { after });
    const text = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(next);
    return `${schedule.frequency === 'once' ? 'Envio único' : 'Primeiro horário depois de ativar'}: ${text}.`;
  } catch (error) {
    return error.message === 'REPORT_RUN_DATE_PAST' ? 'A data e o horário escolhidos já passaram.' : 'Informe o horário.';
  }
}
export function telegramOnceExpired(schedule, after = new Date()) {
  if (schedule.frequency !== 'once') return false;
  try { nextScheduleRun(schedule, { after }); return false; } catch { return true; }
}
export function telegramDraftError(draft) {
  const kind = telegramReportKind(draft);
  if (!draft.name?.trim()) return 'Dê um nome ao envio.';
  if (!draft.time_local) return 'Informe o horário.';
  if (draft.frequency === 'weekly' && !draft.days_of_week?.length) return 'Escolha ao menos um dia da semana.';
  if (draft.frequency === 'once' && !draft.filter_snapshot?.run_date) return 'Informe a data do envio.';
  if (telegramOnceExpired(draft)) return 'A data e o horário do envio único já passaram. Escolha outra data.';
  if (kind !== 'lot_progress' && !draft.shift_filter?.length) return 'Selecione pelo menos um turno.';
  return '';
}
// Só o que muda o texto da mensagem: horário, dias e destinatários não refazem a consulta.
export function telegramPreviewDraft(draft) {
  const kind = telegramReportKind(draft), options = draft.filter_snapshot || {};
  if (kind === 'lot_progress') return { report_type: kind, frequency: 'daily', time_local: '00:00', filter_snapshot: { lots_detail: ['full', 'stages'].includes(options.lots_detail) ? options.lots_detail : 'summary' } };
  return { report_type: kind, frequency: 'daily', time_local: '00:00', period_mode: draft.period_mode, shift_filter: draft.shift_filter || [], cell_filter: draft.cell_filter || [],
    filter_snapshot: kind === 'production_alerts' ? { shift_window: options.shift_window } : { shift_window: options.shift_window, include_chart: options.include_chart === true, include_goals: options.include_goals === true, include_absence_names: options.include_absence_names !== false, layout: options.layout === 'cells' ? 'cells' : 'machines', include_lots: options.include_lots !== false } };
}
