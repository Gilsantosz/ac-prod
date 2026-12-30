import { CalendarClock, Clock3, FileClock, Hourglass, UserX, CalendarRange } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ABSENCE_LABELS, TIME_BANK_LABEL, civilDate, fmtNumber, localInstantInput } from "./peoplePresentation";
import PeopleAbsencePersonField from "./PeopleAbsencePersonField";
import PeopleTimeBankFields from "./PeopleTimeBankFields";

const TYPE_DETAILS = {
  falta: { icon: UserX, hint: "Não veio no turno inteiro" },
  falta_parcial: { icon: Clock3, hint: "Atraso, saída antecipada ou horas no meio do turno" },
  afastamento: { icon: CalendarRange, hint: "Vários dias; pode ficar sem data de fim" },
};
// Banco de horas é uma falta (ou parte do turno) paga com o saldo da pessoa: a capacidade conta a ausência igual.
const TIME_BANK_PARTS = [["falta", "Turno inteiro"], ["falta_parcial", "Parte do turno"]];
const STATUS_OPTIONS = [
  ["confirmed", "Confirmada", "Ausência conferida"],
  ["open", "Em aberto", "Ainda acontecendo"],
  ["closed", "Encerrada", "Pessoa já voltou"],
  ["cancelled", "Cancelada", "Lançada por engano"],
];
const hoursLabel = minutes => {
  const hours = Math.floor(minutes / 60), rest = Math.round(minutes % 60);
  return rest ? `${hours}h${String(rest).padStart(2, "0")}` : `${hours}h`;
};

/** Campos do cadastro de ausência. O salvamento e a validação continuam em PeopleRecordEditor. */
export default function PeopleAbsenceFields({ form, field, busy, data, locked = false, cardSuggestion = null, record = null }) {
  const employment = (data.employments || []).find(row => row.id === form.employment_id);
  const employeeId = employment?.employee_id || form.person?.employee_id;
  const startDay = form.starts_at ? form.starts_at.slice(0, 10) : "";
  const daySchedules = employeeId && startDay ? (data.schedules || []).filter(row =>
    (employment && row.employment_id === employment.id || row.employee_id === employeeId) &&
    (row.work_date || localInstantInput(row.starts_at).slice(0, 10)) === startDay).slice(0, 3) : [];
  const minutes = form.starts_at && form.ends_at ? (Date.parse(form.ends_at) - Date.parse(form.starts_at)) / 60000 : null;
  const duration = minutes == null
    ? (form.type === "afastamento" && form.starts_at ? "Em aberto até o encerramento" : null)
    : minutes <= 0 ? "O fim precisa ser depois do início"
      : minutes >= 1440 ? `${fmtNumber(Math.round(minutes / 1440 * 10) / 10)} dia(s) corridos` : hoursLabel(minutes);
  const showReturn = form.type === "afastamento" || !!form.expected_return_at || !!form.actual_return_at;
  const timeBank = !!form.time_bank && form.type !== "afastamento";
  const pickType = (value) => { field("type", value); field("time_bank", false); };
  const pickTimeBank = () => { if (form.type === "afastamento") field("type", "falta"); field("time_bank", true); };
  const dateInput = (key, label, required, help) => (
    <div className="space-y-1.5">
      <Label htmlFor={`person-${key}`}>{label}{required ? " *" : ""}</Label>
      <Input id={`person-${key}`} type="datetime-local" required={required} value={form[key] ?? ""} onChange={event => field(key, event.target.value)} disabled={busy} />
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
  return (
    <div className="people-absence-form">
      <PeopleAbsencePersonField form={form} field={field} busy={busy} data={data} locked={locked} />

      {cardSuggestion && (
        <div className="people-absence-form-card" role="note">
          <FileClock aria-hidden="true" />
          <p><strong>Na folha de ponto: {cardSuggestion.label}</strong><small>{civilDate(cardSuggestion.starts_at.slice(0, 10))}, das {cardSuggestion.starts_at.slice(11)} às {cardSuggestion.ends_at.slice(11)}</small></p>
          <button type="button" disabled={busy} onClick={() => { for (const key of ["type", "starts_at", "ends_at"]) field(key, cardSuggestion[key]); }}>Usar o da folha</button>
        </div>
      )}

      <fieldset className="people-absence-form-section" disabled={busy}>
        <legend>Tipo de ausência *</legend>
        <div className="people-absence-type-options">
          {Object.entries(ABSENCE_LABELS).map(([value, label]) => {
            const Icon = TYPE_DETAILS[value]?.icon || UserX;
            return (
              <label key={value} className="people-absence-type-option" data-kind={value}>
                <input type="radio" name="absence-type" value={value} checked={!timeBank && form.type === value} onChange={() => pickType(value)} required />
                <Icon aria-hidden="true" />
                <span><strong>{label}</strong><small>{TYPE_DETAILS[value]?.hint}</small></span>
              </label>
            );
          })}
          <label className="people-absence-type-option" data-kind="banco_horas">
            <input type="radio" name="absence-type" value="banco_horas" checked={timeBank} onChange={pickTimeBank} required />
            <Hourglass aria-hidden="true" />
            <span><strong>{TIME_BANK_LABEL}</strong><small>Folga ou saída paga com o saldo da pessoa</small></span>
          </label>
        </div>
        {timeBank && (
          <div className="people-time-bank-parts" role="radiogroup" aria-label="Quanto do turno">
            {TIME_BANK_PARTS.map(([value, label]) => (
              <label key={value}><input type="radio" name="absence-time-bank-part" value={value} checked={form.type === value} onChange={() => field("type", value)} /><span>{label}</span></label>
            ))}
          </div>
        )}
        <p className="people-absence-form-hint">Férias são lançadas em “Planejar férias”.</p>
      </fieldset>

      <section className="people-absence-form-section">
        <div className="people-absence-form-grid">
          {dateInput("starts_at", "Início da ausência", true)}
          {dateInput("ends_at", "Fim da ausência", form.type !== "afastamento", form.type === "afastamento" ? "Sem fim: o afastamento fica aberto até o retorno." : "")}
        </div>
        {daySchedules.length > 0 && (
          <div className="people-absence-form-shortcuts">
            <span>Jornada do dia:</span>
            {daySchedules.map(row => (
              <button key={row.id} type="button" disabled={busy} onClick={() => { field("starts_at", localInstantInput(row.starts_at)); field("ends_at", localInstantInput(row.ends_at)); }}>
                Usar {localInstantInput(row.starts_at).slice(11)}–{localInstantInput(row.ends_at).slice(11)}
              </button>
            ))}
          </div>
        )}
        {duration && <p className={`people-absence-form-duration${minutes != null && minutes <= 0 ? " is-error" : ""}`}><CalendarClock aria-hidden="true" />Duração: <strong>{duration}</strong></p>}
      </section>

      {timeBank && <PeopleTimeBankFields form={form} field={field} busy={busy} data={data} record={record} />}

      {showReturn && (
        <section className="people-absence-form-section people-absence-form-return" aria-label="Retorno">
          <h3>Retorno</h3>
          <div className="people-absence-form-grid">
            {dateInput("expected_return_at", "Retorno previsto", false)}
            {dateInput("actual_return_at", "Retorno confirmado", false, "Preencha quando a pessoa voltar.")}
          </div>
        </section>
      )}

      <fieldset className="people-absence-form-section" disabled={busy}>
        <legend>Situação *</legend>
        <div className="people-absence-status-options">
          {STATUS_OPTIONS.map(([value, label, hint]) => (
            <label key={value} className="people-absence-status-option" data-status={value}>
              <input type="radio" name="absence-status" value={value} checked={form.status === value} onChange={() => field("status", value)} required />
              <span><strong>{label}</strong><small>{hint}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
