import { useMemo, useState } from "react";
import { CalendarClock, Clock3, Search, UserRound, UserX, CalendarRange } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ABSENCE_LABELS, civilDate, fmtNumber, localInstantInput, personForEmployment } from "./peoplePresentation";
import { planningShiftLabel } from "@/lib/peopleAllocationPlanning";

const TYPE_DETAILS = {
  falta: { icon: UserX, hint: "Não veio no turno inteiro" },
  falta_parcial: { icon: Clock3, hint: "Atraso, saída antecipada ou horas no meio do turno" },
  afastamento: { icon: CalendarRange, hint: "Vários dias; pode ficar sem data de fim" },
};
const STATUS_OPTIONS = [
  ["confirmed", "Confirmada", "Ausência conferida"],
  ["open", "Em aberto", "Ainda acontecendo"],
  ["closed", "Encerrada", "Pessoa já voltou"],
  ["cancelled", "Cancelada", "Lançada por engano"],
];
const ENDED = ["terminated", "cancelled"];
const normalize = value => String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
const hoursLabel = minutes => {
  const hours = Math.floor(minutes / 60), rest = Math.round(minutes % 60);
  return rest ? `${hours}h${String(rest).padStart(2, "0")}` : `${hours}h`;
};

/** Campos do cadastro de ausência. O salvamento e a validação continuam em PeopleRecordEditor. */
export default function PeopleAbsenceFields({ form, field, busy, data }) {
  const [query, setQuery] = useState("");
  const employments = useMemo(() => (data.employments || [])
    .filter(item => item.id === form.employment_id || !ENDED.includes(item.status))
    .map(item => {
      const { person, name } = personForEmployment(data, item.id);
      return { item, person, name, label: `${name}${person?.corporate_id ? ` · ${person.corporate_id}` : ""} · ${item.admission_date ? civilDate(item.admission_date) : "Admissão pendente"}` };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")), [data, form.employment_id]);
  const visible = query ? employments.filter(row => row.item.id === form.employment_id || normalize(`${row.name} ${row.person?.corporate_id || ""}`).includes(normalize(query))) : employments;
  const selected = employments.find(row => row.item.id === form.employment_id);
  const allocation = selected && (data.allocations || []).find(row => (row.employment_id === selected.item.id || row.employee_id === selected.item.employee_id) && !row.valid_until);
  const cellName = allocation && (data.cells || []).find(cell => cell.id === allocation.cell_id)?.name;
  const startDay = form.starts_at ? form.starts_at.slice(0, 10) : "";
  const daySchedules = selected && startDay ? (data.schedules || []).filter(row =>
    (row.employment_id === selected.item.id || row.employee_id === selected.item.employee_id) &&
    (row.work_date || localInstantInput(row.starts_at).slice(0, 10)) === startDay).slice(0, 3) : [];
  const minutes = form.starts_at && form.ends_at ? (Date.parse(form.ends_at) - Date.parse(form.starts_at)) / 60000 : null;
  const duration = minutes == null
    ? (form.type === "afastamento" && form.starts_at ? "Em aberto até o encerramento" : null)
    : minutes <= 0 ? "O fim precisa ser depois do início"
      : minutes >= 1440 ? `${fmtNumber(Math.round(minutes / 1440 * 10) / 10)} dia(s) corridos` : hoursLabel(minutes);
  const showReturn = form.type === "afastamento" || !!form.expected_return_at || !!form.actual_return_at;
  const dateInput = (key, label, required, help) => (
    <div className="space-y-1.5">
      <Label htmlFor={`person-${key}`}>{label}{required ? " *" : ""}</Label>
      <Input id={`person-${key}`} type="datetime-local" required={required} value={form[key] ?? ""} onChange={event => field(key, event.target.value)} disabled={busy} />
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
  return (
    <div className="people-absence-form">
      <section className="people-absence-form-section">
        <Label htmlFor="person-employment_id">Colaborador e vínculo *</Label>
        <div className="people-absence-form-search">
          <Search aria-hidden="true" />
          <Input aria-label="Filtrar colaboradores" placeholder="Digite o nome ou a matrícula" value={query} onChange={event => setQuery(event.target.value)} disabled={busy} />
        </div>
        <select className="people-field" id="person-employment_id" required value={form.employment_id ?? ""} onChange={event => field("employment_id", event.target.value)} disabled={busy}>
          <option value="">{visible.length ? "Selecione" : "Nenhum colaborador encontrado"}</option>
          {visible.map(row => <option key={row.item.id} value={row.item.id}>{row.label}</option>)}
        </select>
        {selected && (
          <div className="people-absence-form-person" aria-live="polite">
            <i aria-hidden="true"><UserRound /></i>
            <span>
              <strong>{selected.name}</strong>
              <small>{[selected.person?.corporate_id && `Matrícula ${selected.person.corporate_id}`, cellName, allocation?.shift && planningShiftLabel(allocation.shift)].filter(Boolean).join(" · ") || "Sem célula e turno vigentes"}</small>
            </span>
          </div>
        )}
      </section>

      <fieldset className="people-absence-form-section" disabled={busy}>
        <legend>Tipo de ausência *</legend>
        <div className="people-absence-type-options">
          {Object.entries(ABSENCE_LABELS).map(([value, label]) => {
            const Icon = TYPE_DETAILS[value]?.icon || UserX;
            return (
              <label key={value} className="people-absence-type-option" data-kind={value}>
                <input type="radio" name="absence-type" value={value} checked={form.type === value} onChange={() => field("type", value)} required />
                <Icon aria-hidden="true" />
                <span><strong>{label}</strong><small>{TYPE_DETAILS[value]?.hint}</small></span>
              </label>
            );
          })}
        </div>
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
