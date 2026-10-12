import {
  addCivilDays,
  daysInclusive,
  validateVacationRequest,
} from "@/lib/peopleCapacityDomain";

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
export function buildVacationPreview({ data = {}, form = {}, record }) {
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
    mode: "planning",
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
        "Há parcelas oficiais de outro setor. O RH precisa conferir o histórico completo antes de concluir esta prévia.",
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
