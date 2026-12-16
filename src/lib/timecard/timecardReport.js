// Relatório exportável (PDF, Excel, CSV) da análise dos cartões de ponto: banco de horas e ocorrências.
import { createReportDefinition } from '@/lib/reports/reportDefinition';
import { BANK_STATUS, IMPACT_LABELS } from './timecardAnalysis.js';
import { formatMinutes } from './timecardParser.js';
import { WORKDAY_SOURCES, bankDays, formatDays } from './timecardDays.js';

const hours = minutes => (minutes == null ? null : Math.round(minutes / 60 * 100) / 100);
const dayLabel = item => (item.date ? `${item.date.slice(8, 10)}/${item.date.slice(5, 7)}/${item.date.slice(0, 4)}` : String(item.day || ''));

/** @param {{ from: string, to: string, summary: ReturnType<typeof import('./timecardAnalysis.js').summarizeTimecards> }} period */
export function createTimecardReport(period, { generatedBy = '', includeMinor = false, files = 0, workdays = new Map() } = {}) {
  const { summary } = period;
  if (!summary?.people?.length) throw new Error('Carregue os cartões de ponto antes de exportar.');
  const bankRows = [...summary.people]
    .sort((a, b) => (a.bank.balance ?? 0) - (b.bank.balance ?? 0) || a.name.localeCompare(b.name, 'pt-BR'))
    .map(person => {
      const workday = workdays.get(person.id);
      const days = bankDays(person.bank.balance, workday?.minutes);
      return {
      code: person.code,
      name: person.name,
      role: person.role,
      team: person.team,
      previous: formatMinutes(person.bank.previous),
      credit: formatMinutes(person.bank.credit),
      debit: formatMinutes(person.bank.debit),
      balance: formatMinutes(person.bank.balance),
      balance_hours: hours(person.bank.balance),
      workday: workday ? `${formatMinutes(workday.minutes)} (${WORKDAY_SOURCES[workday.source]})` : '',
      days: days ? Math.round(days.value * 100) / 100 : null,
      days_label: formatDays(days),
      status: BANK_STATUS[person.bank.status].label,
      absences: person.absent_days,
      discount: formatMinutes(person.discount_minutes),
      overtime: formatMinutes(person.overtime_minutes),
      };
    });
  const occurrenceRows = summary.occurrences
    .filter(item => includeMinor || !item.minor)
    .sort((a, b) => a.person_name.localeCompare(b.person_name, 'pt-BR') || String(a.date).localeCompare(String(b.date)))
    .map(item => ({
      name: item.person_name,
      code: item.person_code,
      date: dayLabel(item),
      weekday: item.weekday,
      type: item.label,
      minutes: formatMinutes(item.minutes),
      hours: hours(item.minutes),
      impact: IMPACT_LABELS[item.impact] || item.impact,
      detail: [item.detail, item.dsr_risk ? 'Conferir desconto do DSR da semana' : ''].filter(Boolean).join(' · '),
      punches: item.punches?.join(' ') || '',
    }));
  // O relatório só de banco de horas pode não ter período, ou só a data do saldo.
  const today = new Date().toISOString().slice(0, 10);
  const from = period.from || period.to || today;
  const to = period.to || period.from || today;
  return createReportDefinition({
    id: 'cartao-ponto-banco-horas',
    title: summary.bank_only ? 'Banco de horas por colaborador' : 'Cartão de ponto: ausências, descontos e banco de horas',
    subtitle: `${summary.employees} colaborador(es) · ${files} arquivo(s) lido(s)`,
    generatedBy,
    period: { from, to },
    filters: { Origem: summary.bank_only ? 'PDF do relatório de banco de horas carregado na página Ausências' : 'PDF do cartão de ponto carregado na página Ausências', 'Diferenças de até 10 min': includeMinor ? 'Incluídas' : 'Ocultas' },
    summary: [
      { key: 'employees', label: 'Colaboradores analisados', value: summary.employees, format: 'integer' },
      { key: 'negative', label: 'Banco negativo (pessoas)', value: summary.negative.count, format: 'integer' },
      { key: 'negative_hours', label: 'Banco negativo (horas a cobrar)', value: hours(Math.abs(summary.negative.minutes)), format: 'number' },
      { key: 'positive', label: 'Banco positivo (pessoas)', value: summary.positive.count, format: 'integer' },
      { key: 'positive_hours', label: 'Banco positivo (horas de crédito)', value: hours(summary.positive.minutes), format: 'number' },
      { key: 'absences', label: 'Ausências de dia inteiro', value: summary.full_absences.count, format: 'integer' },
      { key: 'discount', label: 'Descontos em folha (horas)', value: hours(summary.discount.minutes), format: 'number' },
      { key: 'overtime', label: 'Horas extras (horas)', value: hours(summary.overtime.minutes), format: 'number' },
    ],
    tables: [
      {
        id: 'banco-horas',
        title: 'Banco de horas por colaborador',
        sheet: 'data',
        primary: true,
        columns: [
          { key: 'code', label: 'Matrícula', type: 'text' },
          { key: 'name', label: 'Colaborador', type: 'text' },
          { key: 'role', label: 'Cargo', type: 'text' },
          { key: 'team', label: 'Equipe', type: 'text' },
          { key: 'previous', label: 'Saldo anterior', type: 'text' },
          { key: 'credit', label: 'Crédito no mês', type: 'text' },
          { key: 'debit', label: 'Débito no mês', type: 'text' },
          { key: 'balance', label: 'Saldo atual', type: 'text' },
          { key: 'balance_hours', label: 'Saldo atual (h decimais)', type: 'number' },
          { key: 'workday', label: 'Jornada por dia', type: 'text' },
          { key: 'days', label: 'Saldo em dias', type: 'number' },
          { key: 'days_label', label: 'Saldo em dias e horas', type: 'text' },
          { key: 'status', label: 'Situação', type: 'text' },
          { key: 'absences', label: 'Ausências (dias)', type: 'integer' },
          { key: 'discount', label: 'Desconto em folha', type: 'text' },
          { key: 'overtime', label: 'Horas extras', type: 'text' },
        ],
        rows: bankRows,
      },
      {
        id: 'ocorrencias',
        title: 'Ausências, atrasos e descontos por dia',
        sheet: 'analysis',
        columns: [
          { key: 'name', label: 'Colaborador', type: 'text' },
          { key: 'code', label: 'Matrícula', type: 'text' },
          { key: 'date', label: 'Data', type: 'text' },
          { key: 'weekday', label: 'Dia', type: 'text' },
          { key: 'type', label: 'Ocorrência', type: 'text' },
          { key: 'minutes', label: 'Horas', type: 'text' },
          { key: 'hours', label: 'Horas (decimais)', type: 'number' },
          { key: 'impact', label: 'Lançamento', type: 'text' },
          { key: 'detail', label: 'Detalhe', type: 'text' },
          { key: 'punches', label: 'Marcações', type: 'text' },
        ],
        rows: occurrenceRows,
      },
    ],
    metadata: {
      source: 'Cartão Ponto em PDF, lido no navegador (nenhum arquivo enviado ao servidor)',
      methodology: [
        'Saldo, créditos, débitos, faltas, atrasos e extras vêm das colunas e do rodapé do próprio cartão de ponto.',
        'Saldo anterior = saldo atual − (crédito no mês − débito no mês). Saldo negativo é cobrado do colaborador; positivo vira folga ou pagamento.',
        'Saldo em dias = saldo ÷ jornada diária: a do cadastro de Jornadas do LeoFlow, senão o horário do cartão, senão a jornada padrão informada.',
        'Desconto em folha = horas de falta + horas de atraso do rodapé. Horas lançadas no banco não são descontadas na folha.',
        'Atraso e saída antecipada comparam a primeira e a última marcação com o horário do dia. Marcações ímpares ficam para conferência.',
      ],
    },
  });
}
