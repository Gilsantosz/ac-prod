import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarRange, CheckCircle2, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { executePeopleCommand } from "@/lib/peopleWorkspaceService";
import { refreshPeopleAfterSave } from "@/lib/peopleRefresh";
import { fetchCapacitySetupState } from "@/lib/capacityEngineService";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  MAX_PERIOD_DAYS, SCHEDULE_SHIFTS, WEEKDAYS, addDays, batchRequestId, buildSchedulePeriodPlan,
  formatWorkMinutes, hasValidatedCalendar, scheduleBatches, shiftCandidates, suggestShiftTimes,
} from "@/lib/peopleSchedulePeriod";
import "./peopleSchedulePeriod.css";

const fullDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const normalize = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
const hoursLabel = (minutes) => `${(minutes / 60).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
// Problemas de um colaborador específico: o lote do dia é refeito pessoa a pessoa para salvar os demais.
const RECORD_ERRORS = new Set(["HR_PERSON_DOUBLE_BOOKED", "HR_ALLOCATION_MISMATCH", "HR_OUTSIDE_EMPLOYMENT_WINDOW", "HR_PERSON_OUTSIDE_CELL_SCOPE",
  "HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE", "HR_CELL_OUTSIDE_SCOPE", "HR_SCHEDULE_CIVIL_DATE_MISMATCH", "HR_INVALID_BULK"]);
const serverCode = (error) => error?.cause?.message || error?.serverCode || error?.code;

/**
 * Cadastra jornadas para vários colaboradores em vários dias de uma vez: período, dias da semana,
 * turno e horário. Cada dia é enviado como um cadastro em lote do servidor (atômico por dia).
 */
export default function PeopleSchedulePeriodDialog({ workspace, range, initialShift = "", onClose }) {
  const data = workspace?.data || {};
  const queryClient = useQueryClient();
  const min = range?.from || "";
  const max = range?.to || "";
  const firstShift = useMemo(() => {
    if (initialShift) return initialShift;
    const counts = SCHEDULE_SHIFTS.map((shift) => [shift, shiftCandidates(data, { from: min, to: max, shift }).filter((row) => row.missing_days > 0).length]);
    return (counts.sort((a, b) => b[1] - a[1])[0] || ["1º Turno"])[0];
  }, [data, min, max, initialShift]);
  // Turnos configurados em Capacidade → Configurar → Turnos: viram o horário, a pausa e os dias padrão.
  const capacity = useQuery({
    queryKey: ["capacity-shift-templates", getWorkspaceContext()?.id || null],
    queryFn: ({ signal }) => fetchCapacitySetupState({ signal }).then((state) => state.shift_templates || []),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const templates = useMemo(() => capacity.data || [], [capacity.data]);
  const touched = useRef(false);
  const [form, setForm] = useState(() => ({ from: min, to: max, shift: firstShift, respectCalendar: true, ...suggestShiftTimes(data, firstShift) }));
  useEffect(() => {
    if (!templates.length || touched.current) return;
    setForm((current) => ({ ...current, ...suggestShiftTimes(data, current.shift, templates) }));
  }, [templates, data]);
  const candidates = useMemo(() => shiftCandidates(data, form), [data, form]);
  const [selected, setSelected] = useState(() => new Set(shiftCandidates(data, { from: min, to: max, shift: firstShift }).filter((row) => row.missing_days > 0).map((row) => row.employment_id)));
  const [search, setSearch] = useState("");
  const [phase, setPhase] = useState("form");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState(null);
  const employmentIds = useMemo(() => candidates.filter((row) => selected.has(row.employment_id)).map((row) => row.employment_id), [candidates, selected]);
  const plan = useMemo(() => buildSchedulePeriodPlan(data, { ...form, employmentIds }), [data, form, employmentIds]);
  const visible = candidates.filter((row) => normalize(`${row.name} ${row.cells.join(" ")}`).includes(normalize(search)));
  const calendarOption = hasValidatedCalendar(data, employmentIds);
  const sending = phase === "sending";
  const tooLong = form.from && form.to && form.to >= form.from && addDays(form.from, MAX_PERIOD_DAYS - 1) < form.to;

  const set = (key, value) => {
    if (["start", "end", "breakStart", "breakEnd", "weekdays"].includes(key)) touched.current = true;
    setForm((current) => ({ ...current, [key]: value }));
  };
  const changeShift = (shift) => {
    setForm((current) => ({ ...current, shift, ...suggestShiftTimes(data, shift, templates) }));
    setSelected(new Set(shiftCandidates(data, { ...form, shift }).filter((row) => row.missing_days > 0).map((row) => row.employment_id)));
  };
  const toggleDay = (day) => set("weekdays", form.weekdays.includes(day) ? form.weekdays.filter((item) => item !== day) : [...form.weekdays, day]);
  const togglePerson = (id) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function saveBatch(batch, scope) {
    const request = { entity: "schedule", sectorId: scope?.id, generation: scope?.generation };
    try {
      await executePeopleCommand({ ...request, operation: "bulk_create", payload: { records: batch.records }, requestId: await batchRequestId(scope?.id, batch.records) });
      return { created: batch.records.length, errors: [] };
    } catch (error) {
      if (!RECORD_ERRORS.has(serverCode(error)) || batch.records.length === 1) {
        if (batch.records.length > 1) return { created: 0, errors: [{ date: batch.date, name: `${batch.records.length} colaborador(es)`, message: error?.message || "Não foi possível salvar o dia." }], failed: batch };
        return { created: 0, errors: [{ date: batch.date, employment_id: batch.records[0].employment_id, message: error?.message || "Não foi possível salvar." }], failed: batch };
      }
      // Um colaborador com problema não impede os outros: refaz o dia um a um.
      let created = 0;
      const errors = [];
      for (const record of batch.records) {
        try {
          await executePeopleCommand({ ...request, operation: "save", payload: record, requestId: await batchRequestId(scope?.id, [record]) });
          created += 1;
        } catch (single) {
          errors.push({ date: batch.date, employment_id: record.employment_id, message: single?.message || "Não foi possível salvar." });
        }
      }
      return { created, errors };
    }
  }

  async function send(batches = scheduleBatches(plan)) {
    const scope = workspace.scope;
    const summary = { created: 0, errors: [], failed: [] };
    setPhase("sending");
    setProgress({ done: 0, total: batches.length });
    for (const batch of batches) {
      const outcome = await saveBatch(batch, scope);
      summary.created += outcome.created;
      summary.errors.push(...outcome.errors);
      if (outcome.failed) summary.failed.push(outcome.failed);
      setProgress((current) => ({ ...current, done: current.done + 1 }));
    }
    setResult((previous) => (previous ? { ...summary, created: summary.created + previous.created } : summary));
    setPhase("done");
    void refreshPeopleAfterSave(queryClient).catch(() => {});
    workspace.refetch?.();
  }

  const nameOf = (employmentId) => candidates.find((row) => row.employment_id === employmentId)?.name || "Colaborador";
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const skippedDays = plan.skipped.reduce((total, row) => total + row.dates.length, 0);

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <DialogContent className="leoflow-design-dialog people-dialog schedule-period" onInteractOutside={(event) => sending && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="people-dialog-title"><CalendarRange className="schedule-period-icon" aria-hidden="true" />Cadastrar jornadas por período</DialogTitle>
          <DialogDescription className="schedule-period-description">
            Cria uma jornada por colaborador e por dia, igual ao cadastro manual. Quem já tem jornada no dia não é alterado. As jornadas são a base das horas previstas e da taxa de absenteísmo.
          </DialogDescription>
        </DialogHeader>

        {phase === "done" && result ? (
          <section className="schedule-period-result" role="status" data-warning={result.errors.length ? "" : undefined}>
            {result.errors.length ? <AlertTriangle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
            <div>
              <strong>{result.created} jornada(s) cadastrada(s)</strong>
              <p>{result.errors.length ? `${result.errors.length} problema(s) para conferir.` : "Nenhum erro. A taxa de absenteísmo já pode usar essas horas."}</p>
              {result.errors.length > 0 && (
                <ul>{result.errors.slice(0, 12).map((row, index) => <li key={`${row.date}-${row.employment_id || index}`}><strong>{row.name || nameOf(row.employment_id)}</strong> · {shortDate(row.date)} · {row.message}</li>)}</ul>
              )}
              {result.errors.length > 12 && <p>Mais {result.errors.length - 12} problema(s).</p>}
            </div>
          </section>
        ) : sending ? (
          <section className="timecard-reading" role="status" aria-live="polite">
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <div>
              <strong>Salvando dia {Math.min(progress.done + 1, progress.total)} de {progress.total}…</strong>
              <span className="timecard-progress" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
              <small>Não feche esta janela até terminar.</small>
            </div>
          </section>
        ) : (
          <div className="schedule-period-form">
            <fieldset className="schedule-period-box">
              <legend>Período</legend>
              <div className="schedule-period-row">
                <label>De<input type="date" className="people-field" value={form.from} min={min || undefined} max={max || undefined} onChange={(event) => set("from", event.target.value)} /></label>
                <label>Até<input type="date" className="people-field" value={form.to} min={form.from || min || undefined} max={max || undefined} onChange={(event) => set("to", event.target.value)} /></label>
              </div>
              <div className="schedule-period-days" role="group" aria-label="Dias da semana">
                {WEEKDAYS.map(([day, short, long]) => (
                  <button key={day} type="button" aria-pressed={form.weekdays.includes(day)} aria-label={long} onClick={() => toggleDay(day)}>{short}</button>
                ))}
              </div>
              {max && <small>Dentro do período da consulta ({fullDate(min)} a {fullDate(max)}). Para outro mês, mude o período no filtro.</small>}
              {tooLong && <small className="schedule-period-alert">Até {MAX_PERIOD_DAYS} dias por vez.</small>}
            </fieldset>

            <fieldset className="schedule-period-box">
              <legend>Turno e horário</legend>
              <div className="schedule-period-row">
                <label>Turno<select className="people-field" value={form.shift} onChange={(event) => changeShift(event.target.value)}>{SCHEDULE_SHIFTS.map((shift) => <option key={shift} value={shift}>{shift}</option>)}</select></label>
                <label>Entrada<input type="time" className="people-field" value={form.start} onChange={(event) => set("start", event.target.value)} /></label>
                <label>Saída<input type="time" className="people-field" value={form.end} onChange={(event) => set("end", event.target.value)} /></label>
              </div>
              <div className="schedule-period-row">
                <label>Início da pausa<input type="time" className="people-field" value={form.breakStart} onChange={(event) => set("breakStart", event.target.value)} /></label>
                <label>Fim da pausa<input type="time" className="people-field" value={form.breakEnd} onChange={(event) => set("breakEnd", event.target.value)} /></label>
                <p className="schedule-period-work">{plan.template ? <><strong>{formatWorkMinutes(plan.template.work)}</strong> trabalhadas por dia</> : "—"}</p>
              </div>
              <small data-source={form.source}>
                {form.source === "capacidade"
                  ? `Turno ${form.code} configurado na Capacidade: dias, entrada e saída${form.pauseMinutes ? ` e pausa de ${form.pauseMinutes} min (lá não tem horário: entrou no meio do turno; ajuste se for outro)` : ""}.`
                  : capacity.isLoading ? "Buscando os turnos configurados na Capacidade…"
                  : form.source === "cadastro" ? "Este turno não está configurado na Capacidade: horário mais usado nas jornadas já cadastradas."
                  : "Este turno não está configurado na Capacidade: horário padrão. Ajuste se a equipe trabalha em outro horário."}
                {" "}Se a saída for menor que a entrada, a jornada termina no dia seguinte.
              </small>
              {calendarOption && (
                <label className="schedule-period-check"><input type="checkbox" checked={form.respectCalendar} onChange={(event) => set("respectCalendar", event.target.checked)} />Pular feriados e folgas do calendário do vínculo</label>
              )}
            </fieldset>

            <fieldset className="schedule-period-box schedule-period-people">
              <legend>Colaboradores alocados no {form.shift}</legend>
              {candidates.length ? (
                <>
                  <div className="schedule-period-tools">
                    <label className="schedule-period-search"><Search aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar nome ou célula" aria-label="Buscar colaborador" /></label>
                    <span role="status">{employmentIds.length} de {candidates.length} selecionado(s)</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set(candidates.filter((row) => row.missing_days > 0).map((row) => row.employment_id)))}>Só quem está sem jornada</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set(candidates.map((row) => row.employment_id)))}>Todos</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Nenhum</Button>
                  </div>
                  <ul className="schedule-period-list">
                    {visible.map((row) => (
                      <li key={row.employment_id}>
                        <label>
                          <input type="checkbox" checked={selected.has(row.employment_id)} onChange={() => togglePerson(row.employment_id)} />
                          <span><strong>{row.name}</strong><small>{row.cells.join(" · ")}</small></span>
                          <em data-tone={row.missing_days ? "missing" : "ok"}>{row.missing_days ? `${row.missing_days} dia(s) sem jornada` : "Jornadas em dia"}</em>
                        </label>
                      </li>
                    ))}
                    {!visible.length && <li className="schedule-period-empty">Nenhum colaborador encontrado.</li>}
                  </ul>
                </>
              ) : (
                <p className="schedule-period-empty">Ninguém está alocado no {form.shift} nesse período. Cadastre a alocação (célula e turno) antes da jornada.</p>
              )}
            </fieldset>

            <section className="schedule-period-preview" aria-live="polite" aria-label="Prévia">
              {plan.error ? (
                <p className="schedule-period-alert">{plan.error}</p>
              ) : (
                <>
                  <p><strong>{plan.totals.records} jornada(s)</strong> para <strong>{plan.totals.people} colaborador(es)</strong> em <strong>{plan.totals.days} dia(s)</strong> · {hoursLabel(plan.totals.minutes)} previstas</p>
                  {plan.skipped.length > 0 && (
                    <details>
                      <summary>{skippedDays} dia(s) de colaboradores ficam de fora</summary>
                      <ul>{plan.skipped.map((row) => <li key={`${row.employment_id}-${row.reason}`}><strong>{row.name}</strong> · {row.label} · {row.dates.length > 6 ? `${row.dates.length} dias` : row.dates.map(shortDate).join(", ")}</li>)}</ul>
                    </details>
                  )}
                </>
              )}
            </section>
          </div>
        )}

        <DialogFooter className="people-dialog-actions schedule-period-actions">
          {phase === "done" ? (
            <>
              {result?.failed?.length > 0 && <Button variant="outline" onClick={() => send(result.failed)}>Tentar de novo os dias com erro</Button>}
              <Button className="people-button" onClick={onClose}>Concluir</Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={sending} onClick={onClose}>Cancelar</Button>
              <Button className="people-button" disabled={sending || !!plan.error || !plan.totals.records} onClick={() => send()}>
                {sending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CalendarRange className="size-4" aria-hidden="true" />}
                {plan.totals.records ? `Cadastrar ${plan.totals.records} jornada(s)` : "Cadastrar jornadas"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
