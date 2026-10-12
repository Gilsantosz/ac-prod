/**
 * Deterministic RH calculations. No persistence, credentials, production writes or OEE changes.
 * Legal preview is not an approval: the server must revalidate current records transactionally.
 * Calendar, entitlement, skills and productivity are supplied explicitly, never inferred from access.
 */
export const PEOPLE_CAPACITY_VERSION = "people-capacity/1";
export const VACATION_LEGAL_SOURCES = Object.freeze({
  clt: "https://www2.camara.leg.br/legin/fed/declei/1940-1949/decreto-lei-5452-1-maio-1943-415500-normaatualizada-pe.html",
  paternity2027:
    "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/lei/l15371.htm",
  payment:
    "https://portal.stf.jus.br/noticias/verNoticiaDetalhe.asp?idConteudo=492245&ori=1",
});
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const knownNonnegative = (value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const issue = (code, message, article = null) => ({ code, message, article });

export function civilDate(value) {
  const match = typeof value === "string" && value.match(CIVIL);
  if (!match) throw new RangeError("Data civil deve usar AAAA-MM-DD.");
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new RangeError("Data civil inexistente.");
  }
  return { date: value, year, month, day, dayNumber: date.getTime() / DAY_MS };
}

export function addCivilDays(value, count) {
  if (!Number.isInteger(count))
    throw new RangeError("Deslocamento deve ser inteiro.");
  return new Date((civilDate(value).dayNumber + count) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function daysInclusive(startDate, endDate) {
  const count =
    civilDate(endDate).dayNumber - civilDate(startDate).dayNumber + 1;
  if (count < 1) throw new RangeError("Fim anterior ao início.");
  return count;
}

export function addCivilYears(value, years, { anniversaryPolicy } = {}) {
  const { year, month, day } = civilDate(value);
  if (!Number.isInteger(years))
    throw new RangeError("Anos devem ser inteiros.");
  const targetYear = year + years;
  const target = `${String(targetYear).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  try {
    civilDate(target);
    return target;
  } catch (error) {
    if (month !== 2 || day !== 29) throw error;
    if (anniversaryPolicy === "feb28") return `${targetYear}-02-28`;
    if (anniversaryPolicy === "march1") return `${targetYear}-03-01`;
    throw new RangeError(
      "Admissão em 29/02 exige política de aniversário validada pela folha.",
    );
  }
}

export function buildVacationPeriod(admissionDate, options = {}) {
  civilDate(admissionDate);
  // Anchored to admission, rather than chaining a clamped February anniversary.
  const concessionStart = addCivilYears(admissionDate, 1, options);
  const nextAcquisitionStart = addCivilYears(admissionDate, 2, options);
  return {
    acquisitionStart: admissionDate,
    acquisitionEnd: addCivilDays(concessionStart, -1),
    concessionStart,
    concessionEnd: addCivilDays(nextAcquisitionStart, -1),
    anniversaryPolicy: options.anniversaryPolicy || null,
    projected: true,
  };
}

export function latestVacationStart(concessionEnd, days) {
  if (!Number.isInteger(days) || days < 1) return null;
  return addCivilDays(concessionEnd, 1 - days);
}

export function vacationEntitlement({
  validatedCountableAbsences,
  validated = false,
} = {}) {
  if (
    !validated ||
    !Number.isInteger(validatedCountableAbsences) ||
    validatedCountableAbsences < 0
  ) {
    return {
      days: null,
      status: "unknown",
      article: "CLT art. 130",
      needsReview: true,
    };
  }
  const count = validatedCountableAbsences;
  const days =
    count <= 5
      ? 30
      : count <= 14
        ? 24
        : count <= 23
          ? 18
          : count <= 32
            ? 12
            : 0;
  return {
    days,
    status: count > 32 ? "review_loss" : "validated",
    article: "CLT art. 130",
    needsReview: count > 32,
  };
}

/** Only a RH-validated legal classification can interrupt an acquisition period. */
export function assessVacationInterruption({ events = [], period } = {}) {
  const qualified = events.filter(
    (event) => event.validated === true && event.withinAcquisition === true,
  );
  const benefits = qualified.filter((event) =>
    ["work_accident_benefit", "temporary_incapacity_benefit"].includes(
      event.type,
    ),
  );
  const monthsKnown = benefits.every((event) =>
    knownNonnegative(event.countableMonths),
  );
  const benefitMonths = monthsKnown
    ? benefits.reduce((sum, event) => sum + event.countableMonths, 0)
    : null;
  const causes = qualified.filter(
    (event) =>
      (event.type === "paid_leave" && event.days > 30) ||
      (event.type === "paid_shutdown" && event.days > 30) ||
      (event.type === "termination_without_readmission_60_days" &&
        event.confirmed === true),
  );
  if (benefitMonths !== null && benefitMonths > 6) causes.push(...benefits);
  const returns = causes
    .map((event) => event.returnDate)
    .filter(Boolean)
    .sort();
  if (period) civilDate(period.acquisitionStart);
  return {
    lossApplies: causes.length > 0,
    benefitMonths,
    restartDate:
      causes.length && returns.length === causes.length ? returns.at(-1) : null,
    preserveAcquiredPeriods: true,
    needsReview:
      events.some((event) => event.validated !== true) ||
      !monthsKnown ||
      (causes.length > 0 && returns.length !== causes.length),
    article: "CLT arts. 131 e 133",
  };
}

export function vacationRuleVersion(date) {
  civilDate(date);
  return date >= "2027-01-01"
    ? "clt-general/2027-01-01"
    : "clt-general/2026-10-12";
}

/**
 * calendar.days contains the actual establishment/individual rest calendar for each start + 2 days.
 * No built-in Monday-Friday fallback, municipal holiday guess, or automatic collective exception.
 */
export function validateVacationRequest(input = {}) {
  const blockers = [];
  const warnings = [];
  const segments = [];
  const {
    period,
    entitlementDays,
    availableDays = entitlementDays,
    calendar,
    consent = false,
    mode = "planning",
  } = input;
  const cashOutDays = input.cashOutDays ?? 0;
  const error = (code, message, article) =>
    blockers.push(issue(code, message, article));
  const warn = (code, message, article) =>
    warnings.push(issue(code, message, article));
  let periodValid = false;
  if (period) {
    try {
      for (const field of [
        "acquisitionStart",
        "acquisitionEnd",
        "concessionStart",
        "concessionEnd",
      ])
        civilDate(period[field]);
      periodValid =
        period.acquisitionStart <= period.acquisitionEnd &&
        period.acquisitionEnd < period.concessionStart &&
        period.concessionStart <= period.concessionEnd;
      if (!periodValid)
        error(
          "PERIOD_INVALID",
          "Intervalos aquisitivo e concessivo inconsistentes.",
          "CLT arts. 130 e 134",
        );
    } catch (failure) {
      error("PERIOD_INVALID", failure.message, "CLT arts. 130 e 134");
    }
  }
  if (input.regime && input.regime !== "clt_general")
    error(
      "SPECIAL_REGIME",
      "Este regime exige fluxo e regras específicos homologados.",
      "Regime aplicável",
    );
  if (!period)
    error(
      "PERIOD_UNKNOWN",
      "Período aquisitivo e concessivo pendentes de validação.",
      "CLT arts. 130 e 134",
    );
  if (!Number.isInteger(entitlementDays) || entitlementDays < 0)
    error(
      "ENTITLEMENT_UNKNOWN",
      "Direito não informado ou não validado.",
      "CLT art. 130",
    );
  if (!Number.isInteger(availableDays) || availableDays < 0)
    error(
      "BALANCE_UNKNOWN",
      "Saldo disponível não informado ou inválido.",
      "Conta de dias",
    );
  if (!Number.isInteger(cashOutDays) || cashOutDays < 0)
    error(
      "CASH_OUT_INVALID",
      "Abono deve ter dias inteiros não negativos.",
      "CLT art. 143",
    );
  if (
    knownNonnegative(entitlementDays) &&
    cashOutDays > Math.floor(entitlementDays / 3)
  )
    error(
      "CASH_OUT_LIMIT",
      "Abono excede um terço do direito.",
      "CLT art. 143",
    );
  if (mode === "approval" && input.rulesValidated !== true)
    error(
      "RULES_UNVALIDATED",
      "RH deve validar regime, CCT, direito e calendário antes da aprovação.",
      "Homologação de RH",
    );
  if (mode === "approval" && period?.projected === true)
    error(
      "PROJECTED_PERIOD",
      "Direito projetado não permite aprovação oficial.",
      "CLT arts. 130 e 134",
    );
  if (!calendar?.complete || !calendar?.revision)
    error(
      "CALENDAR_INCOMPLETE",
      "Calendário do estabelecimento e repouso individual incompletos.",
      "CLT art. 134, § 3º",
    );
  const calendarDays = Array.isArray(calendar?.days) ? calendar.days : [];
  const calendarMap = new Map(calendarDays.map((day) => [day.date, day]));
  if (calendarMap.size !== calendarDays.length)
    error(
      "CALENDAR_DUPLICATE",
      "Calendário possui mais de uma regra para o mesmo dia.",
      "Calendário individual",
    );
  if (!Array.isArray(input.segments) || !input.segments.length)
    error(
      "SEGMENTS_MISSING",
      "Informe ao menos uma parcela de gozo.",
      "CLT art. 134",
    );
  for (const raw of Array.isArray(input.segments) ? input.segments : []) {
    if (["cancelled", "rejected"].includes(raw.status)) continue;
    try {
      civilDate(raw.startDate);
      if (!Number.isInteger(raw.days) || raw.days < 1)
        throw new RangeError("Dias de gozo devem ser inteiros positivos.");
      const endDate = addCivilDays(raw.startDate, raw.days - 1);
      segments.push({ ...raw, endDate });
      if (periodValid) {
        civilDate(period.concessionStart);
        civilDate(period.concessionEnd);
        if (raw.startDate < period.concessionStart)
          error(
            "BEFORE_CONCESSION",
            "Gozo anterior à aquisição exige regime de antecipação específico.",
            "CLT arts. 130 e 134",
          );
        if (endDate > period.concessionEnd)
          error(
            "AFTER_CONCESSION",
            "O último dia de gozo ultrapassa o período concessivo.",
            "CLT art. 134; TST Súmula 81",
          );
      }
      const startDay = calendarMap.get(raw.startDate);
      if (!startDay || typeof startDay.isWorkday !== "boolean")
        error(
          "START_DAY_UNKNOWN",
          `Escala não validada para ${raw.startDate}.`,
          "Calendário individual",
        );
      else if (
        !startDay.isWorkday ||
        startDay.holiday ||
        startDay.weeklyRest ||
        startDay.compensatoryRest
      )
        error(
          "START_ON_REST",
          "Início em feriado, repouso ou compensação da escala.",
          "CLT art. 134; calendário aplicável",
        );
      for (const offset of [1, 2]) {
        const date = addCivilDays(raw.startDate, offset);
        const nextDay = calendarMap.get(date);
        if (!nextDay)
          error(
            "REST_WINDOW_UNKNOWN",
            `Repousos e feriados não validados em ${date}.`,
            "CLT art. 134, § 3º",
          );
        else if (nextDay.holiday || nextDay.weeklyRest)
          error(
            "START_BEFORE_REST",
            "Início nos dois dias anteriores a feriado ou repouso semanal.",
            "CLT art. 134, § 3º",
          );
      }
      const noticeDate = raw.noticeDate ?? input.noticeDate;
      if (noticeDate) {
        if (
          civilDate(raw.startDate).dayNumber - civilDate(noticeDate).dayNumber <
          30
        )
          error(
            "NOTICE_SHORT",
            "Aviso escrito deve anteceder o início em pelo menos 30 dias.",
            "CLT art. 135",
          );
      } else if (mode === "approval")
        error(
          "NOTICE_MISSING",
          "Aviso escrito e recibo ainda não confirmados.",
          "CLT art. 135",
        );
      else warn("NOTICE_PENDING", "Aviso e recibo pendentes.", "CLT art. 135");
      const paymentDate = raw.paymentDate ?? input.paymentDate;
      if (
        paymentDate &&
        civilDate(raw.startDate).dayNumber - civilDate(paymentDate).dayNumber <
          2
      )
        warn(
          "PAYMENT_LATE",
          "Pagamento depois do limite de dois dias; analisar com a folha, sem dobra automática.",
          "CLT art. 145; STF ADPF 501",
        );
      else if (!paymentDate)
        warn(
          "PAYMENT_PENDING",
          "Comprovação de pagamento pendente; limite de dois dias antes do início.",
          "CLT art. 145",
        );
    } catch (failure) {
      error("INVALID_DATE_OR_DAYS", failure.message, "Datas civis");
    }
  }
  const ordered = [...segments].sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  );
  if (
    Array.isArray(input.segments) &&
    input.segments.length &&
    !segments.length
  )
    error(
      "NO_ACTIVE_SEGMENTS",
      "Não há parcela ativa de gozo para validar.",
      "CLT art. 134",
    );
  for (let i = 1; i < ordered.length; i += 1)
    if (ordered[i].startDate <= ordered[i - 1].endDate)
      error(
        "SEGMENT_OVERLAP",
        "Parcelas da mesma pessoa se sobrepõem.",
        "Conta de dias",
      );
  const totalDays = segments.reduce((sum, segment) => sum + segment.days, 0);
  if (segments.length > 3)
    error(
      "TOO_MANY_SEGMENTS",
      "Férias individuais admitem até três parcelas.",
      "CLT art. 134, § 1º",
    );
  if (segments.length > 1) {
    if (!consent)
      error(
        "CONSENT_MISSING",
        "Fracionamento exige concordância registrada do empregado.",
        "CLT art. 134, § 1º",
      );
    if (
      !segments.some((segment) => segment.days >= 14) ||
      segments.some((segment) => segment.days < 5)
    )
      error(
        "SEGMENT_MINIMUM",
        "Uma parcela deve ter pelo menos 14 dias e as demais pelo menos cinco.",
        "CLT art. 134, § 1º",
      );
  }
  if (
    knownNonnegative(entitlementDays) &&
    totalDays + cashOutDays > entitlementDays
  )
    error(
      "ENTITLEMENT_EXCEEDED",
      "Gozo e abono excedem o direito.",
      "CLT arts. 130 e 143",
    );
  if (
    knownNonnegative(availableDays) &&
    totalDays + cashOutDays > availableDays
  )
    error(
      "BALANCE_EXCEEDED",
      "Gozo e abono excedem o saldo disponível após reservas.",
      "Conta de dias",
    );
  if (cashOutDays > 0 && periodValid) {
    const deadline = addCivilDays(period.acquisitionEnd, -15);
    if (!input.cashOutRequestDate)
      error(
        "CASH_OUT_REQUEST_MISSING",
        "Requerimento do empregado para abono pendente.",
        "CLT art. 143",
      );
    else {
      try {
        civilDate(input.cashOutRequestDate);
        if (input.cashOutRequestDate > deadline)
          error(
            "CASH_OUT_REQUEST_LATE",
            "Requerimento de abono após o prazo; exige análise específica de RH.",
            "CLT art. 143, § 1º",
          );
      } catch (failure) {
        error("CASH_OUT_DATE_INVALID", failure.message, "CLT art. 143");
      }
    }
  }
  if (input.paternityContinuousVacation) {
    const effective = segments.some(
      (segment) => segment.startDate >= "2027-01-01",
    );
    warn(
      effective ? "PATERNITY_REVIEW" : "PATERNITY_NOT_EFFECTIVE",
      effective
        ? "Continuidade após licença-paternidade exige enquadramento e confirmação de RH."
        : "Regra de continuidade da Lei 15.371/2026 vigora a partir de 01/01/2027.",
      "Lei 15.371/2026, arts. 6º e 14",
    );
  }
  return {
    valid: blockers.length === 0,
    blockers,
    warnings,
    segments: ordered,
    totalDays,
    cashOutDays,
    officialApproval: false,
    ruleVersion: vacationRuleVersion(ordered[0]?.startDate || "2026-10-12"),
    calendarRevision: calendar?.revision || null,
    latestStart:
      periodValid && totalDays > 0
        ? latestVacationStart(period.concessionEnd, totalDays)
        : null,
  };
}

export function suggestVacationDates({
  request = {},
  from,
  to,
  days,
  scoreDate,
  limit = 5,
} = {}) {
  const length = daysInclusive(from, to);
  if (length > 730)
    throw new RangeError("Sugestão limitada a dois anos por consulta.");
  const suggestions = [];
  for (let offset = 0; offset < length; offset += 1) {
    const startDate = addCivilDays(from, offset);
    const validation = validateVacationRequest({
      ...request,
      mode: "planning",
      segments: [{ startDate, days }],
    });
    if (!validation.valid) continue;
    const score = scoreDate
      ? scoreDate({ startDate, endDate: validation.segments[0].endDate })
      : null;
    suggestions.push({
      startDate,
      endDate: validation.segments[0].endDate,
      score: knownNonnegative(score) ? score : null,
      reasons: [
        "Janela concessiva, calendário e parcelamento compatíveis com os dados informados.",
        score === null
          ? "Impacto operacional não classificado: base de capacidade necessária."
          : "Ordenação pelo impacto operacional informado.",
      ],
      validation,
    });
  }
  return suggestions
    .sort(
      (a, b) =>
        (a.score === null ? Infinity : a.score) -
          (b.score === null ? Infinity : b.score) ||
        a.startDate.localeCompare(b.startDate),
    )
    .slice(0, Math.max(0, Math.floor(limit)));
}

export function instantMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !INSTANT.test(value))
    throw new RangeError("Instante deve incluir fuso ou Z.");
  // PostgreSQL timestamptz JSON can contain microseconds. JS durations are measured
  // at millisecond precision; Date.parse consistently truncates the extra fraction.
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new RangeError("Instante inválido.");
  civilDate(value.slice(0, 10));
  const clock = value.slice(11).match(/^(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (
    Number(clock[1]) > 23 ||
    Number(clock[2]) > 59 ||
    Number(clock[3] || 0) > 59
  )
    throw new RangeError("Horário inexistente.");
  return result;
}

export function normalizeInterval(interval) {
  const startMs = instantMs(interval.startMs ?? interval.start);
  const endMs = instantMs(interval.endMs ?? interval.end);
  if (endMs <= startMs)
    throw new RangeError("Intervalo deve ter fim posterior ao início.");
  return { startMs, endMs };
}

export function intersectIntervals(left, right) {
  const a = normalizeInterval(left);
  const b = normalizeInterval(right);
  const startMs = Math.max(a.startMs, b.startMs);
  const endMs = Math.min(a.endMs, b.endMs);
  return endMs > startMs ? { startMs, endMs } : null;
}

export function unionIntervals(intervals = []) {
  const ordered = intervals
    .map(normalizeInterval)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const union = [];
  for (const interval of ordered) {
    const last = union.at(-1);
    if (last && interval.startMs <= last.endMs)
      last.endMs = Math.max(last.endMs, interval.endMs);
    else union.push({ ...interval });
  }
  return union;
}

export function subtractIntervals(base, exclusions) {
  const cuts = unionIntervals(exclusions);
  const output = [];
  for (const interval of unionIntervals(base)) {
    let cursor = interval.startMs;
    for (const cut of cuts) {
      if (cut.endMs <= cursor || cut.startMs >= interval.endMs) continue;
      if (cut.startMs > cursor)
        output.push({
          startMs: cursor,
          endMs: Math.min(cut.startMs, interval.endMs),
        });
      cursor = Math.max(cursor, cut.endMs);
      if (cursor >= interval.endMs) break;
    }
    if (cursor < interval.endMs)
      output.push({ startMs: cursor, endMs: interval.endMs });
  }
  return output;
}

const hours = (intervals) =>
  unionIntervals(intervals).reduce(
    (sum, interval) => sum + (interval.endMs - interval.startMs) / HOUR_MS,
    0,
  );
const clip = (intervals, bases) =>
  unionIntervals(
    intervals.flatMap((interval) =>
      bases.map((base) => intersectIntervals(interval, base)).filter(Boolean),
    ),
  );

/** IANA conversion rejects nonexistent/ambiguous local instants unless a caller supplies a validated policy. */
export function zonedDateTimeToInstant({
  date,
  time = "00:00",
  timeZone = "America/Sao_Paulo",
  disambiguation = "reject",
} = {}) {
  const parsed = civilDate(date);
  const clock =
    typeof time === "string" && time.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (
    !clock ||
    Number(clock[1]) > 23 ||
    Number(clock[2]) > 59 ||
    Number(clock[3] || 0) > 59
  )
    throw new RangeError("Horário inexistente.");
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const target =
    parsed.dayNumber * DAY_MS +
    Number(clock[1]) * HOUR_MS +
    Number(clock[2]) * 60_000 +
    Number(clock[3] || 0) * 1_000;
  const asLocalMs = (instant) => {
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map((part) => [part.type, part.value]),
    );
    const localDate = `${parts.year}-${parts.month}-${parts.day}`;
    return (
      civilDate(localDate).dayNumber * DAY_MS +
      Number(parts.hour) * HOUR_MS +
      Number(parts.minute) * 60_000 +
      Number(parts.second) * 1_000
    );
  };
  const offsets = [
    ...new Set(
      [-36, -24, -12, 0, 12, 24, 36].map((hours) => {
        const sample = target + hours * HOUR_MS;
        return asLocalMs(sample) - sample;
      }),
    ),
  ];
  const candidates = offsets
    .map((offset) => target - offset)
    .filter((candidate) => asLocalMs(candidate) === target)
    .sort((a, b) => a - b);
  if (!candidates.length)
    throw new RangeError(
      "Horário local inexistente; calendário exige resolução explícita de fuso.",
    );
  if (candidates.length > 1 && !["earlier", "later"].includes(disambiguation))
    throw new RangeError(
      "Horário local ambíguo; selecione a ocorrência homologada.",
    );
  return new Date(
    disambiguation === "later" ? candidates.at(-1) : candidates[0],
  ).toISOString();
}

export function zonedCivilMidnight(date, timeZone = "America/Sao_Paulo") {
  return instantMs(zonedDateTimeToInstant({ date, timeZone }));
}

export function vacationOperationalInterval(
  startDate,
  endDate,
  timeZone = "America/Sao_Paulo",
) {
  daysInclusive(startDate, endDate);
  return {
    startMs: zonedCivilMidnight(startDate, timeZone),
    endMs: zonedCivilMidnight(addCivilDays(endDate, 1), timeZone),
  };
}

export function civilVacationInterval(
  startDate,
  endDate,
  timeZone = "America/Sao_Paulo",
) {
  const interval = vacationOperationalInterval(startDate, endDate, timeZone);
  return {
    start: new Date(interval.startMs).toISOString(),
    end: new Date(interval.endMs).toISOString(),
  };
}

export function nextScheduledWorkInstant(schedule, after) {
  const end = instantMs(after);
  const productive = schedule.flatMap((row) =>
    subtractIntervals([row], row.breaks || []),
  );
  return (
    unionIntervals(productive)
      .filter((interval) => interval.endMs > end)
      .map((interval) => Math.max(end, interval.startMs))
      .sort((a, b) => a - b)[0] ?? null
  );
}

export function computeEmployeeAvailability({
  employeeId,
  schedule,
  absences = [],
  horizon,
  includeLeaveInAbsenteeism = false,
} = {}) {
  const issues = [];
  const window = horizon ? normalizeInterval(horizon) : null;
  if (!Array.isArray(schedule))
    return {
      employeeId,
      complete: false,
      issues: [issue("SCHEDULE_UNKNOWN", "Escala não cadastrada.")],
      baseHours: null,
      availableHours: null,
      absenceHours: null,
      vacationHours: null,
      absenteeismPct: null,
      byKey: [],
    };
  const rows = [];
  for (const raw of schedule) {
    const shift = normalizeInterval(raw);
    const scoped = window ? intersectIntervals(shift, window) : shift;
    if (!scoped) continue;
    const productive = subtractIntervals([scoped], raw.breaks || []);
    rows.push({ key: raw.key, intervals: productive });
  }
  const planned = [];
  const unplanned = [];
  const leave = [];
  const all = [];
  let projected = false;
  for (const absence of absences) {
    if (
      ["cancelled", "rejected", "draft", "requested", "under_review"].includes(
        absence.status,
      )
    )
      continue;
    if (
      !["approved", "confirmed", "in_progress", "completed", "closed"].includes(
        absence.status,
      )
    ) {
      issues.push(
        issue(
          "ABSENCE_STATUS_UNKNOWN",
          "Ausência não confirmada não pode virar fato de disponibilidade.",
        ),
      );
      continue;
    }
    let end = absence.endMs ?? absence.end;
    if (end == null) {
      if (!window) {
        issues.push(
          issue(
            "OPEN_ABSENCE_HORIZON",
            "Afastamento aberto exige horizonte explícito de projeção.",
          ),
        );
        continue;
      }
      if (instantMs(absence.startMs ?? absence.start) >= window.endMs) continue;
      end = window.endMs;
      projected = true;
    }
    const interval = normalizeInterval({
      start: absence.startMs ?? absence.start,
      end,
    });
    const scoped = window ? intersectIntervals(interval, window) : interval;
    if (!scoped) continue;
    all.push(scoped);
    if (absence.kind === "vacation") planned.push(scoped);
    else if (absence.kind === "leave") leave.push(scoped);
    else if (["absence", "full", "partial"].includes(absence.kind))
      unplanned.push(scoped);
    else
      issues.push(
        issue(
          "ABSENCE_CATEGORY_UNKNOWN",
          "Categoria de ausência sem metodologia definida.",
        ),
      );
  }
  const baseIntervals = unionIntervals(rows.flatMap((row) => row.intervals));
  const vacationIntervals = clip(planned, baseIntervals);
  const leaveIntervals = subtractIntervals(
    clip(leave, baseIntervals),
    vacationIntervals,
  );
  const absenceIntervals = subtractIntervals(
    clip(
      unplanned.concat(includeLeaveInAbsenteeism ? leave : []),
      baseIntervals,
    ),
    vacationIntervals,
  );
  const unavailableIntervals = clip(all, baseIntervals);
  const availableIntervals = subtractIntervals(
    baseIntervals,
    unavailableIntervals,
  );
  const expectedIntervals = subtractIntervals(baseIntervals, vacationIntervals);
  const byKey = [...new Set(rows.map((row) => row.key))].map((key) => {
    const base = unionIntervals(
      rows.filter((row) => row.key === key).flatMap((row) => row.intervals),
    );
    return {
      key,
      baseIntervals: base,
      availableIntervals: subtractIntervals(base, unavailableIntervals),
      baseHours: hours(base),
      availableHours: hours(subtractIntervals(base, unavailableIntervals)),
    };
  });
  for (let i = 0; i < byKey.length; i += 1)
    for (let j = i + 1; j < byKey.length; j += 1) {
      if (clip(byKey[i].baseIntervals, byKey[j].baseIntervals).length)
        issues.push(
          issue(
            "ALLOCATION_OVERLAP",
            "A mesma pessoa está escalada simultaneamente em recursos distintos.",
          ),
        );
    }
  const baseHours = hours(baseIntervals);
  const expectedHours = hours(expectedIntervals);
  return {
    employeeId,
    complete: issues.length === 0,
    projected,
    issues,
    baseIntervals,
    availableIntervals,
    unavailableIntervals,
    baseHours,
    availableHours: hours(availableIntervals),
    vacationHours: hours(vacationIntervals),
    leaveHours: hours(leaveIntervals),
    absenceHours: hours(absenceIntervals),
    expectedHours,
    absenteeismPct:
      expectedHours > 0
        ? (hours(absenceIntervals) / expectedHours) * 100
        : null,
    plannedUnavailabilityPct:
      baseHours > 0 ? (hours(vacationIntervals) / baseHours) * 100 : null,
    totalUnavailabilityPct:
      baseHours > 0 ? (hours(unavailableIntervals) / baseHours) * 100 : null,
    byKey,
  };
}

function skillAt(employee, code, start, end) {
  if (!Array.isArray(employee.skills)) return null;
  return employee.skills.some(
    (skill) =>
      skill.code === code &&
      skill.validated === true &&
      (skill.start == null || instantMs(skill.start) <= start) &&
      (skill.end == null || instantMs(skill.end) >= end),
  );
}

function estimateCapacity(entries, model, field) {
  const boundaries = [
    ...new Set(
      entries
        .flatMap((entry) =>
          entry.availability.byKey
            .filter((row) => row.key === model.key)
            .flatMap((row) =>
              row[field]
                .concat(row.baseIntervals)
                .flatMap((interval) => [interval.startMs, interval.endMs]),
            ),
        )
        .concat(
          entries.flatMap((entry) =>
            (entry.employee.skills || []).flatMap((skill) =>
              [skill.start, skill.end].filter(Boolean).map(instantMs),
            ),
          ),
        ),
    ),
  ].sort((a, b) => a - b);
  let capacity = 0;
  const missingSkills = new Set();
  let constrainedHours = 0;
  for (let i = 1; i < boundaries.length; i += 1) {
    const start = boundaries[i - 1];
    const end = boundaries[i];
    const duration = (end - start) / HOUR_MS;
    const present = entries.filter((entry) =>
      entry.availability.byKey.some(
        (row) =>
          row.key === model.key &&
          row[field].some(
            (interval) => interval.startMs <= start && interval.endMs >= end,
          ),
      ),
    );
    const expected = entries.some((entry) =>
      entry.availability.byKey.some(
        (row) =>
          row.key === model.key &&
          row.baseIntervals.some(
            (interval) => interval.startMs <= start && interval.endMs >= end,
          ),
      ),
    );
    if (!expected) continue;
    const uncovered = (model.requiredSkills || []).filter(
      (code) =>
        !present.some((entry) => skillAt(entry.employee, code, start, end)),
    );
    uncovered.forEach((code) => missingSkills.add(code));
    if (
      !present.length ||
      uncovered.length ||
      present.length < (model.minTeam ?? 0)
    ) {
      constrainedHours += duration;
      continue;
    }
    if (model.kind === "linear")
      capacity += duration * present.length * model.ratePerLaborHour;
    else {
      const point = [...model.curve]
        .sort((a, b) => b.teamSize - a.teamSize)
        .find((candidate) => candidate.teamSize <= present.length);
      capacity += duration * (point?.unitsPerResourceHour ?? 0);
    }
  }
  for (const limit of [model.resourceCapacity, model.materialCapacity])
    if (knownNonnegative(limit)) capacity = Math.min(capacity, limit);
  return { capacity, missingSkills: [...missingSkills], constrainedHours };
}

/** Each key is one independent interval/resource/unit. No mixed-unit or serial-output grand total. */
export function computePeopleCapacity({
  employees = [],
  models = [],
  demand = [],
  horizon,
  includeLeaveInAbsenteeism = false,
} = {}) {
  const entries = employees.map((employee) => ({
    employee,
    availability: computeEmployeeAvailability({
      employeeId: employee.id,
      schedule: employee.schedule,
      absences: employee.absences,
      horizon,
      includeLeaveInAbsenteeism,
    }),
  }));
  const duplicateIds = employees
    .map((employee) => employee.id)
    .some((id, index, ids) => !id || ids.indexOf(id) !== index);
  const rows = models.map((model) => {
    const relevant = entries.filter(
      (entry) =>
        !Array.isArray(entry.employee.schedule) ||
        entry.employee.schedule.some((row) => row.key === model.key),
    );
    const issues = relevant.flatMap((entry) => entry.availability.issues);
    if (duplicateIds)
      issues.push(
        issue(
          "EMPLOYEE_ID_DUPLICATE",
          "Identidade de colaborador ausente ou duplicada.",
        ),
      );
    if (!model.key || !model.unit || model.validated !== true)
      issues.push(
        issue(
          "MODEL_UNVALIDATED",
          "Modelo, unidade e calibração precisam estar validados.",
        ),
      );
    if (!["linear", "team_curve"].includes(model.kind))
      issues.push(
        issue("MODEL_UNKNOWN", "Modelo de produtividade não suportado."),
      );
    if (model.kind === "linear" && !knownNonnegative(model.ratePerLaborHour))
      issues.push(
        issue(
          "RATE_UNKNOWN",
          "Taxa homologada por hora de trabalho não informada.",
        ),
      );
    if (
      model.kind === "team_curve" &&
      (!Array.isArray(model.curve) ||
        !model.curve.length ||
        model.curve.some(
          (point) =>
            !Number.isInteger(point.teamSize) ||
            point.teamSize < 1 ||
            !knownNonnegative(point.unitsPerResourceHour),
        ))
    )
      issues.push(
        issue(
          "CURVE_UNKNOWN",
          "Curva de equipe precisa de pontos homologados.",
        ),
      );
    if (
      model.minTeam != null &&
      (!Number.isInteger(model.minTeam) || model.minTeam < 0)
    )
      issues.push(issue("TEAM_MINIMUM_UNKNOWN", "Equipe mínima inválida."));
    if (
      model.requiredSkills != null &&
      (!Array.isArray(model.requiredSkills) ||
        model.requiredSkills.some((code) => typeof code !== "string" || !code))
    )
      issues.push(
        issue(
          "SKILLS_INVALID",
          "Competências obrigatórias precisam de códigos válidos.",
        ),
      );
    if (
      (model.requiredSkills || []).length &&
      relevant.some((entry) => !Array.isArray(entry.employee.skills))
    )
      issues.push(
        issue(
          "SKILLS_UNKNOWN",
          "Competências não verificadas para todas as pessoas escaladas.",
        ),
      );
    for (const name of [
      "nominalCapacity",
      "resourceCapacity",
      "materialCapacity",
    ])
      if (model[name] != null && !knownNonnegative(model[name]))
        issues.push(issue("CAPACITY_INVALID", `Capacidade inválida: ${name}.`));
    const demands = demand.filter((item) => item.key === model.key);
    if (demands.length > 1)
      issues.push(
        issue("DEMAND_DUPLICATE", "Mais de uma meta para a mesma chave."),
      );
    if (demands.some((item) => item.unit !== model.unit))
      issues.push(
        issue(
          "UNIT_MISMATCH",
          "Meta e capacidade possuem unidades diferentes.",
        ),
      );
    const target =
      demands.length === 1 &&
      demands[0].unit === model.unit &&
      knownNonnegative(demands[0].target)
        ? demands[0].target
        : null;
    const complete = issues.length === 0;
    const base = complete
      ? estimateCapacity(relevant, model, "baseIntervals")
      : null;
    const predicted = complete
      ? estimateCapacity(relevant, model, "availableIntervals")
      : null;
    const scheduleKnown = relevant.every(
      (entry) => entry.availability.baseHours !== null,
    );
    return {
      key: model.key,
      unit: model.unit,
      complete,
      issues,
      nominalCapacity: knownNonnegative(model.nominalCapacity)
        ? model.nominalCapacity
        : null,
      baseCapacity: base?.capacity ?? null,
      predictedCapacity: predicted?.capacity ?? null,
      target,
      targetRisk:
        predicted && target !== null
          ? Math.max(target - predicted.capacity, 0)
          : null,
      estimatedImpact:
        base && predicted
          ? Math.max(base.capacity - predicted.capacity, 0)
          : null,
      baseLaborHours: scheduleKnown
        ? relevant.reduce(
            (sum, entry) =>
              sum +
              (entry.availability.byKey.find((row) => row.key === model.key)
                ?.baseHours ?? 0),
            0,
          )
        : null,
      availableLaborHours: scheduleKnown
        ? relevant.reduce(
            (sum, entry) =>
              sum +
              (entry.availability.byKey.find((row) => row.key === model.key)
                ?.availableHours ?? 0),
            0,
          )
        : null,
      missingSkills: predicted?.missingSkills || [],
      constrainedHours: predicted?.constrainedHours ?? null,
      projected: relevant.some((entry) => entry.availability.projected),
      version: PEOPLE_CAPACITY_VERSION,
    };
  });
  const availableKnown =
    entries.every((entry) => entry.availability.complete) && !duplicateIds;
  const sumMetric = (name) =>
    availableKnown
      ? entries.reduce((sum, entry) => sum + entry.availability[name], 0)
      : null;
  const expectedHours = sumMetric("expectedHours");
  const absenceHours = sumMetric("absenceHours");
  return {
    rows,
    employees: entries.map((entry) => entry.availability),
    complete: rows.every((row) => row.complete) && availableKnown,
    baseHours: sumMetric("baseHours"),
    availableHours: sumMetric("availableHours"),
    vacationHours: sumMetric("vacationHours"),
    absenceHours,
    expectedHours,
    absenteeismPct:
      expectedHours > 0 ? (absenceHours / expectedHours) * 100 : null,
    version: PEOPLE_CAPACITY_VERSION,
  };
}
