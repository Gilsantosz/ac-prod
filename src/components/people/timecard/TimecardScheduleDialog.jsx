import "./timecard.css";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { refreshPeopleAfterSave } from "@/lib/peopleRefresh";
import { scheduleBatches } from "@/lib/peopleSchedulePeriod";
import { saveScheduleBatches } from "@/lib/peopleScheduleSave";
import { SCHEDULE_SKIP_REASONS, buildTimecardSchedulePlan } from "@/lib/timecard/timecardSchedules";

const titleCase = (name) => String(name || "").toLocaleLowerCase("pt-BR").replace(/(^|\s)(\p{L})/gu, (_, space, letter) => space + letter.toLocaleUpperCase("pt-BR"))
  .replace(/\s(De|Da|Do|Das|Dos|E)(?=\s)/g, (word) => word.toLocaleLowerCase("pt-BR"));
const fullDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const hours = (minutes) => `${(minutes / 60).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
const STATUS = { ready: "Pronto", done: "Já tem jornada", ...SCHEDULE_SKIP_REASONS };

/**
 * Cadastra as jornadas previstas lidas do cartão de ponto (código de horário de cada dia de trabalho).
 * Usa a base do LeoFlow do período do cartão, que pode ser diferente do filtro da página.
 */
export default function TimecardScheduleDialog({ period, workspace, links = {}, onClose }) {
  const queryClient = useQueryClient();
  const source = usePeopleWorkspace({ from: period.from, to: period.to, capacity: false, goals: false, detail: true, enabled: Boolean(period.from && period.to) });
  const plan = useMemo(() => (source.data ? buildTimecardSchedulePlan(period.summary, source.data, { links }) : null), [period, source.data, links]);
  const [phase, setPhase] = useState("review");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState(null);
  const sending = phase === "sending";
  const employeeName = (employmentId) => {
    const employment = source.data?.employments?.find((row) => row.id === employmentId);
    return source.data?.employees?.find((row) => row.id === employment?.employee_id)?.name || "Colaborador";
  };

  async function send(batches = scheduleBatches(plan)) {
    setPhase("sending");
    setProgress({ done: 0, total: batches.length });
    const summary = await saveScheduleBatches(batches, source.scope || workspace?.scope, { onProgress: (done, total) => setProgress({ done, total }) });
    setResult((previous) => (previous ? { ...summary, created: summary.created + previous.created } : summary));
    setPhase("done");
    void refreshPeopleAfterSave(queryClient).catch(() => {});
    source.refetch?.();
    workspace?.refetch?.();
  }
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <DialogContent className="leoflow-design-dialog people-dialog timecard-dialog timecard-launch timecard-schedules" onInteractOutside={(event) => sending && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Cadastrar jornadas pelo cartão de ponto</DialogTitle>
          <DialogDescription>
            Cartão de {fullDate(period.from)} a {fullDate(period.to)}. Cada dia de trabalho vira a jornada prevista da pessoa, com a entrada, o intervalo e a saída do horário impresso no cartão. É a base das horas previstas, dos indicadores e da taxa de absenteísmo. Folga, DSR, feriado e férias não viram jornada; quem já tem jornada no dia não é alterado.
          </DialogDescription>
        </DialogHeader>

        {phase === "done" && result ? (
          <section className="timecard-launch-result" role="status" data-warning={result.errors.length ? "" : undefined}>
            {result.errors.length ? <AlertTriangle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
            <div>
              <strong>{result.created} jornada(s) cadastrada(s)</strong>
              <p>{result.errors.length ? `${result.errors.length} problema(s) para conferir.` : "Nenhum erro. Os indicadores e a taxa de absenteísmo já usam essas horas."}</p>
              {result.errors.length > 0 && <ul>{result.errors.slice(0, 12).map((row, index) => <li key={`${row.date}-${row.employment_id || index}`}><strong>{row.name || employeeName(row.employment_id)}</strong> · {shortDate(row.date)} · {row.message}</li>)}</ul>}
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
        ) : !plan ? (
          <section className="timecard-reading" role="status">
            {source.error ? <AlertTriangle aria-hidden="true" /> : <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            <div><strong>{source.error ? "Não foi possível consultar o cadastro de pessoas do período." : "Conferindo alocações e jornadas do período do cartão…"}</strong></div>
          </section>
        ) : (
          <>
            <p className="timecard-schedules-summary" role="status">
              <strong>{plan.totals.records} jornada(s)</strong> para <strong>{plan.totals.people} colaborador(es)</strong> · {hours(plan.totals.minutes)} previstas
              {plan.totals.existing ? ` · ${plan.totals.existing} dia(s) já tinham jornada` : ""}
            </p>
            <div className="timecard-launch-list">
              <table className="people-table">
                <thead><tr><th>Colaborador</th><th>Célula · turno</th><th>Dias de trabalho</th><th>A cadastrar</th><th>Situação</th></tr></thead>
                <tbody>
                  {plan.people.map((person) => (
                    <tr key={person.card_id} data-off={person.planned ? undefined : ""}>
                      <th scope="row">{titleCase(person.name)}{person.employee_name && titleCase(person.employee_name) !== titleCase(person.name) && <small>LeoFlow: {person.employee_name}</small>}</th>
                      <td>{person.places.join(", ") || "—"}</td>
                      <td>{person.workdays}</td>
                      <td>{person.planned}{person.planned ? <small>{hours(person.minutes)}</small> : null}</td>
                      <td>
                        <span className="timecard-launch-status" data-status={person.status === "ready" ? "ready" : person.status === "done" ? "exists" : "no_schedule"}>{STATUS[person.status] || person.status}</span>
                        {Object.entries(person.skipped).filter(([reason]) => reason !== person.status).map(([reason, count]) => <small key={reason}>{count} dia(s): {SCHEDULE_SKIP_REASONS[reason]}</small>)}
                        {person.status === "ready" && person.existing > 0 && <small>{person.existing} dia(s) já tinham jornada</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {plan.people.some((person) => person.status === "no_allocation" || person.skipped.no_allocation) && (
              <p className="timecard-launch-note"><AlertTriangle aria-hidden="true" />Quem está sem alocação precisa da célula e do turno cadastrados em Pessoas (Alocação) antes da jornada.</p>
            )}
          </>
        )}

        <DialogFooter className="people-dialog-actions timecard-launch-actions">
          {phase === "done" ? (
            <>
              {result?.failed?.length > 0 && <Button variant="outline" onClick={() => send(result.failed)}>Tentar de novo os dias com erro</Button>}
              <Button className="people-button" onClick={onClose}>Concluir</Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={sending} onClick={onClose}>Cancelar</Button>
              <Button className="people-button" disabled={sending || !plan?.totals.records} onClick={() => send()}>
                <CalendarClock className="size-4" aria-hidden="true" />{plan?.totals.records ? `Cadastrar ${plan.totals.records} jornada(s)` : "Cadastrar jornadas"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
