import { vacationStage } from '@/lib/peopleVacationStatus';
import { zonedDateTimeToInstant } from "@/lib/peopleCapacityDomain";
import { absencePersonName, isManualReportAbsence } from '@/lib/manualReportAbsenceProjection';
export const PEOPLE_TIMEZONE = "America/Sao_Paulo";
export const civilToday = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: PEOPLE_TIMEZONE }).format(
    new Date(),
  );
export const civilDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value || "")
    ? value.split("-").reverse().join("/")
    : "Pendente";
export const civilAdd = (value, days) => {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
export const monthLast = (value) =>
  new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);
export const fmtNumber = (value, suffix = "") =>
  value === null || value === undefined || !Number.isFinite(Number(value))
    ? "—"
    : `${Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}${suffix}`;
export const instantLabel = (value) =>
  value
    ? new Intl.DateTimeFormat("pt-BR", {
        timeZone: PEOPLE_TIMEZONE,
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(value))
    : "Não informado";
export const localInstantInput = (value) => {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: PEOPLE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
};
// Resolve the named business timezone, including historical daylight savings.
export const inputInstant = (value) => {
  if (!value) return null;
  return zonedDateTimeToInstant({
    date: value.slice(0, 10),
    time: value.slice(11),
    timeZone: PEOPLE_TIMEZONE,
  });
};
export const STATUS_LABELS = {
  draft: "Rascunho",
  requested: "Solicitado",
  in_review: "Em análise",
  under_review: "Em análise",
  approved: "Aprovado",
  in_progress: "Em gozo",
  completed: "Concluído",
  rejected: "Rejeitado",
  cancelled: "Cancelado",
  active: "Ativo",
  confirmed: "Confirmado",
  open: "Em aberto",
  closed: "Encerrado",
  pending: "Pendente",
  validated: "Validado",
  inactive: "Inativo",
};
export const ABSENCE_LABELS = {
  falta: "Falta",
  falta_parcial: "Falta parcial",
  afastamento: "Afastamento",
};
// Falta ou falta parcial com horas abatidas do banco: o tipo continua o mesmo nos cálculos, o nome muda na tela.
export const TIME_BANK_LABEL = "Banco de horas";
export const isTimeBankAbsence = (row) => Number(row?.time_bank_minutes) > 0;
// "8:00" sem carregar o leitor da folha de ponto na página Ausências.
export const timeBankHoursLabel = (minutes) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, "0")} h`;
export const absenceLabel = (row, fallback = "Ausência") =>
  isTimeBankAbsence(row) ? TIME_BANK_LABEL : ABSENCE_LABELS[row?.type] || fallback;
export const vacationDays = (row) =>
  row.days ??
  (row.start_date && row.end_date
    ? Math.round(
        (Date.parse(`${row.end_date}T12:00Z`) -
          Date.parse(`${row.start_date}T12:00Z`)) /
          86400000,
      ) + 1
    : null);
export const personForEmployment = (data, employmentId, employeeId) => {
  const employment = data?.employments?.find(
    (item) => item.id === employmentId,
  );
  const person = data?.employees?.find(
    (item) => item.id === (employment?.employee_id || employeeId),
  );
  return {
    employment,
    person,
    name: person?.name || "Colaborador indisponível",
  };
};
export const periodForVacation = (data, vacation) =>
  data?.vacation_periods?.find((item) => item.id === vacation.period_id);
export const rowMatches = (row, filters) => {
  const cells = filters.cells?.length ? filters.cells : filters.cell ? [filters.cell] : [];
  const shifts = filters.shifts?.length ? filters.shifts : filters.shift ? [filters.shift] : [];
  return (!cells.length || cells.some(cell => [row.cell, row.cell_name, row.cell_id].includes(cell))) &&
    (!shifts.length || shifts.includes(row.shift)) &&
    (!filters.employee || !row.employee_id || filters.employee === row.employee_id);
};
export const canEditPeopleEntity = (permissions, entity) =>
  [
    "allocation",
    "schedule",
    "scenario",
    "skill",
    "employee_skill",
    "capacity_model",
  ].includes(entity)
    ? permissions?.manage_schedules === true ||
      permissions?.manage_hr_records === true
    : permissions?.manage_hr_records === true;
export const employmentMatches = (
  data,
  employmentId,
  filters,
  interval = {},
) => {
  const employeeId = interval.employee_id || data?.employments?.find(item => item.id === employmentId)?.employee_id;
  if (filters.employee && employeeId !== filters.employee) return false;
  if (filters.operator && data?.employees?.find(item => item.id === employeeId)?.operator_id !== filters.operator) return false;
  if (!filters.cell && !filters.shift && !filters.cells?.length && !filters.shifts?.length) return true;
  const from = interval.from || filters.from;
  const to = interval.to || filters.to;
  return (
    (data?.allocations || []).some(
      (row) =>
        row.employment_id === employmentId &&
        rowMatches(row, filters) &&
        row.valid_from &&
        row.valid_from <= to &&
        (!row.valid_until || row.valid_until >= from),
    ) ||
    (data?.schedules || []).some(
      (row) =>
        row.employment_id === employmentId &&
        rowMatches(row, filters) &&
        row.work_date >= from &&
        row.work_date <= to,
    )
  );
};
export const calendarEvents = (data) => [
  ...(data?.vacations || [])
    .filter((item) => !["cancelled", "rejected"].includes(item.status))
    .map((item) => ({
      ...item,
      category: "vacation",
      employee_id: personForEmployment(
        data,
        item.employment_id,
        item.employee_id,
      ).person?.id,
      name: personForEmployment(data, item.employment_id, item.employee_id).name,
      starts: item.start_date,
      ends: item.end_date,
      label: vacationStage(item),
    })),
  ...(data?.absences || [])
    .filter((item) => item.status !== "cancelled")
    .map((item) => ({
      ...item,
      category: "absence",
      employee_id: personForEmployment(
        data,
        item.employment_id,
        item.employee_id,
      ).person?.id,
      name: isManualReportAbsence(item) ? absencePersonName(data, item) : personForEmployment(data, item.employment_id, item.employee_id).name,
      starts: localInstantInput(item.starts_at).slice(0, 10),
      ends: item.ends_at
        ? localInstantInput(
            new Date(Date.parse(item.ends_at) - 1).toISOString(),
          ).slice(0, 10)
        : null,
      label:
        item.type === "falta_parcial"
          ? "Indisponibilidade parcial"
          : "Indisponibilidade",
    })),
];
export const eventsForDay = (events, day) =>
  events.filter(
    (item) => item.starts <= day && (!item.ends || item.ends >= day),
  );
