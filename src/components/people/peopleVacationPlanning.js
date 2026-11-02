import {
  addCivilDays,
  daysInclusive,
  validateVacationRequest,
} from "@/lib/peopleCapacityDomain";
import { buildPeopleControlImpact } from '@/lib/peopleControlImpact';

const countedStatuses = new Set(["approved", "in_progress", "completed"]);
const nonnegativeInteger = (value) => Number.isInteger(value) && value >= 0;
const duration = (start, end) => {
  try {
    return daysInclusive(start, end);
  } catch {
    return null;
  }
};

// This adapter consumes the server ledger and explicit calendars. It does not create rights.
export function buildVacationPreview({ data = {}, form = {}, record, mode = 'planning' }) {
  const employment = data.employments?.find(
    (item) => item.id === form.employment_id,
  );
  const period = data.vacation_periods?.find(
    (item) =>
      item.id === form.period_id && item.employment_id === form.employment_id,
  );
  const calendar = data.calendars?.find(
    (item) => item.id === employment?.calendar_id,
  );
  const knownCalendar =
    calendar?.validation_status === "validated" &&
    Array.isArray(calendar.days) &&
    calendar.days.length > 0 &&
    calendar.days.every((day) =>
      [
        day.is_workday,
        day.holiday,
        day.weekly_rest,
        day.compensatory_rest,
      ].every((value) => typeof value === "boolean"),
    );
  const existing = (data.vacations || []).filter(
    (item) =>
      item.employment_id === form.employment_id &&
      item.period_id === form.period_id &&
      item.id !== record?.id &&
      countedStatuses.has(item.status),
  );
  const existingSegments = existing.map((item) => ({
    startDate: item.start_date,
    days: duration(item.start_date, item.end_date),
    status: item.status,
    noticeDate: item.notice_date,
    paymentDate: item.payment_date,
  }));
  const currentDays = duration(form.start_date, form.end_date);
  const existingDays = existingSegments.reduce(
    (sum, item) => sum + (item.days || 0),
    0,
  );
  const existingAbono = existing.reduce(
    (sum, item) =>
      sum + (nonnegativeInteger(item.abono_days) ? item.abono_days : 0),
    0,
  );
  const currentAbono =
    form.abono_days === "" || form.abono_days == null
      ? 0
      : Number(form.abono_days);
  // available_days is already net of counted entries. Re-add only those entries when
  // validating the whole parcel set, plus the old current entry when editing it.
  const editingCounted = record && countedStatuses.has(record.status);
  const ledgerAddback =
    existingDays +
    existingAbono +
    (editingCounted
      ? (duration(record.start_date, record.end_date) || 0) +
        (record.abono_days || 0)
      : 0);
  const availableDays = nonnegativeInteger(period?.available_days)
    ? period.available_days + ledgerAddback
    : null;
  let concessionStart = null;
  try {
    concessionStart = addCivilDays(period?.acquisition_end, 1);
  } catch {
    /* Validation reports the missing period. */
  }
  const currentSegment = {
    startDate: form.start_date,
    days: currentDays,
    status: "draft",
    noticeDate: form.notice_date || undefined,
    paymentDate: form.payment_date || undefined,
  };
  const request = {
    period: period
      ? {
          acquisitionStart: period.acquisition_start,
          acquisitionEnd: period.acquisition_end,
          concessionStart,
          concessionEnd: period.concession_end,
          projected: period.validation_status !== "validated",
        }
      : null,
    entitlementDays:
      period?.validation_status === "validated" &&
      nonnegativeInteger(period.entitlement_days)
        ? period.entitlement_days
        : null,
    availableDays,
    calendar: {
      complete: Boolean(knownCalendar),
      revision: calendar?.revision,
      days: (calendar?.days || []).map((day) => ({
        date: day.date,
        isWorkday: day.is_workday,
        holiday: day.holiday,
        weeklyRest: day.weekly_rest,
        compensatoryRest: day.compensatory_rest,
      })),
    },
    consent: form.consent_split === true,
    regime:
      employment?.regime?.toUpperCase() === "CLT"
        ? "clt_general"
        : "unconfirmed_or_special",
    mode,
    segments: [...existingSegments, currentSegment],
    cashOutDays: currentAbono + existingAbono,
    cashOutRequestDate:
      currentAbono > 0
        ? form.abono_request_date || undefined
        : existing.find((item) => item.abono_days > 0)?.abono_request_date,
    rulesValidated:
      employment?.validation_status === "validated" &&
      data.config?.rules_homologated === true,
  };
  const validation = validateVacationRequest(request);
  if (period?.legal_context_complete === false)
    validation.blockers.unshift({
      code: "LEGAL_CONTEXT_INCOMPLETE",
      message:
        "Há parcelas oficiais de outro setor. O responsável precisa conferir o histórico completo antes de concluir esta prévia.",
      article: "Contexto legal entre setores",
    });
  if (employment?.validation_status !== "validated")
    validation.blockers.unshift({
      code: "EMPLOYMENT_UNVALIDATED",
      message:
        "Regime e vínculo laboral ainda precisam ser validados pelo responsável.",
      article: "Validação de RH",
    });
  validation.valid = validation.blockers.length === 0;
  return {
    request,
    validation,
    period,
    calendar,
    currentDays,
    existingSegments,
    currentSegment,
    canSuggest: Boolean(
      knownCalendar &&
        calendar.revision &&
        period?.validation_status === "validated" &&
        period.legal_context_complete !== false &&
        nonnegativeInteger(period.entitlement_days) &&
        period.entitlement_days > 0 &&
        nonnegativeInteger(period.available_days) &&
        employment?.validation_status === "validated" &&
        request.regime === "clt_general" &&
        currentDays > 0,
    ),
  };
}

// Readiness is explanatory UI only. The existing authenticated command remains
// the authority and re-reads balances, permissions and calendars when committing.
export function vacationApprovalReadiness({ data = {}, form = {}, record, today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) }) {
  const context = buildVacationPreview({ data, form, record, mode: 'approval' });
  const blockers = [...context.validation.blockers];
  const add = (code, message) => blockers.push({ code, message });
  const employment = data.employments?.find(item => item.id === form.employment_id);
  const employer = data.employers?.find(item => item.id === employment?.employer_id);
  if (!(data.permissions?.manage_hr_records || data.permissions?.manage_vacations) || !data.permissions?.approve_vacations)
    add('APPROVAL_PERMISSION', 'Somente o superior autorizado pode aprovar e lançar férias definitivas.');
  for (const [key, label] of [
    ['rules_homologated', 'Regras e instrumento coletivo aguardam conferência do responsável.'],
    ['calendar_homologated', 'Calendários individuais aguardam conferência do responsável.'],
    ['balances_homologated', 'Saldos aguardam conferência do responsável.'],
    ['official_approvals_enabled', 'A aprovação oficial de férias ainda não foi habilitada nas referências de pessoas.'],
  ]) if (data.config?.[key] !== true && !(key === 'official_approvals_enabled' && data.permissions?.manage_vacations)) add(key.toUpperCase(), label);
  if (employment?.status !== 'active' || !employment?.admission_date)
    add('EMPLOYMENT_PENDING', 'Confira a admissão e o vínculo ativo do colaborador.');
  if (employer?.validated !== true || !employment?.collective_agreement?.trim())
    add('EMPLOYER_PENDING', 'Valide o empregador e informe o instrumento coletivo aplicável ao vínculo.');
  if (!employment?.rules_version || context.period?.rules_version !== employment.rules_version)
    add('RULE_VERSION_PENDING', 'O vínculo e o período aquisitivo precisam usar a mesma versão de regras validada.');
  if (!employer?.timezone || context.calendar?.timezone !== employer.timezone)
    add('TIMEZONE_PENDING', 'O calendário e o empregador precisam ter o mesmo fuso horário validado.');
  if (context.period?.acquisition_end >= today)
    add('ACQUISITION_PENDING', 'O período aquisitivo ainda não foi completado.');
  if (!countedStatuses.has(record?.status) && form.start_date < today)
    add('HISTORICAL_REVIEW', 'Datas passadas exigem conferência de histórico; não podem receber uma nova concessão retroativa.');
  for (const [key, label] of [['notice_date', 'aviso escrito'], ['payment_date', 'pagamento realizado'], ['abono_request_date', 'pedido de abono']])
    if (form[key] && form[key] > today) add(`FUTURE_${key.toUpperCase()}`, `A data do ${label} não pode ser futura. Informe somente um fato já confirmado.`);
  const allDays = context.validation.totalDays;
  const partial = context.existingSegments.length > 0 || (context.period?.entitlement_days != null && allDays + context.request.cashOutDays < context.period.entitlement_days);
  if (partial && !form.consent_split) add('SPLIT_CONSENT', 'Uma concessão parcial exige concordância registrada do empregado com o fracionamento.');
  if (partial && (context.currentDays < 5 || ![...context.existingSegments.map(item => item.days), context.currentDays].some(days => days >= 14)))
    add('SPLIT_FIRST_LONG', 'O conjunto precisa conter uma parcela de pelo menos 14 dias; as demais devem ter pelo menos 5 dias.');
  if (countedStatuses.has(record?.status) && record.start_date <= today && form.start_date !== record.start_date)
    add('CONSUMED_START_LOCKED', 'Férias já iniciadas não podem ter o primeiro dia alterado nem devolver dias já gozados.');
  if (countedStatuses.has(record?.status) && (form.start_date !== record.start_date || form.end_date !== record.end_date) && (form.change_reason?.trim().length || 0) < 10)
    add('CHANGE_REASON_REQUIRED', 'Informe uma justificativa de pelo menos 10 caracteres para a correção das datas lançadas.');
  // This module records visual team decisions. Reference/document/acquisition
  // checks explain the plan but cannot prevent an authorized visual approval.
  const notices = [...new Map(blockers.map(item => [`${item.code}:${item.message}`, item])).values()];
  const blockingCodes = new Set(['APPROVAL_PERMISSION']);
  // Existing ledger-backed grants still use their original correction command.
  if (countedStatuses.has(record?.status) && !record?.control_confirmed) {
    blockingCodes.add('CONSUMED_START_LOCKED');
    blockingCodes.add('CHANGE_REASON_REQUIRED');
  }
  const required = notices.filter(item => blockingCodes.has(item.code));
  if (!employment || !context.currentDays || context.currentDays < 1 || context.currentDays > 61)
    required.push({ code: 'INVALID_DATES', message: 'Selecione o colaborador e um período de 1 a 61 dias.' });
  const emergency = notices.some(item => ['ACQUISITION_PENDING', 'BEFORE_CONCESSION', 'AFTER_CONCESSION'].includes(item.code));
  return { ...context, blockers: required, warnings: notices.filter(item => !blockingCodes.has(item.code)), emergency, ready: required.length === 0 };
}

export function simulateVacationTeam({ data = {}, form = {}, record, filters: selectedFilters = {} }) {
  const days = duration(form.start_date, form.end_date);
  const employment = data.employments?.find(item => item.id === form.employment_id);
  if (!employment || !days || days > 366) return null;
  const filters = { ...selectedFilters, from: form.start_date, to: form.end_date };
  const before = buildPeopleControlImpact(data, filters);
  if (!before.registered_people || !before.team.some(person => person.id === employment.employee_id)) return null;
  const hypothetical = { id: record?.id || 'unsaved-vacation-simulation', employee_id: employment.employee_id, employment_id: employment.id, start_date: form.start_date, end_date: form.end_date, status: 'draft', control_confirmed: false };
  const after = buildPeopleControlImpact({ ...data, vacations: [...(data.vacations || []).filter(item => item.id !== record?.id), hypothetical] }, filters);
  return { registeredPeople: before.registered_people, before: Math.min(...before.days.map(day => day.projected_people)), after: Math.min(...after.days.map(day => day.projected_people)) };
}

export function findVacationSuggestions(context, { from, to, limit = 5 } = {}) {
  if (!context.canSuggest) return [];
  let length;
  try {
    length = daysInclusive(from, to);
  } catch {
    return [];
  }
  if (length > 730) return [];
  const suggestions = [];
  for (
    let offset = 0;
    offset < length && suggestions.length < Math.min(5, limit);
    offset += 1
  ) {
    const startDate = addCivilDays(from, offset);
    const endDate = addCivilDays(startDate, context.currentDays - 1);
    if (endDate > to) break;
    const validation = validateVacationRequest({
      ...context.request,
      segments: [
        ...context.existingSegments,
        { ...context.currentSegment, startDate },
      ],
    });
    if (validation.valid)
      suggestions.push({
        startDate,
        endDate,
        days: context.currentDays,
        warnings: validation.warnings,
      });
  }
  return suggestions;
}

