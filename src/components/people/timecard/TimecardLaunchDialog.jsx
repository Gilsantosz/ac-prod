import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { executePeopleCommand } from "@/lib/peopleWorkspaceService";
import { formatMinutes } from "@/lib/timecard/timecardParser";
import { LAUNCH_CATEGORIES, LAUNCH_STATUS, LINK_CARD_NAME, buildLaunchPlan, launchCommand, launchRequestId } from "@/lib/timecard/timecardLaunch";
import { ABSENCE_LABELS } from "@/components/people/peoplePresentation";

const titleCase = (name) => String(name || "").toLocaleLowerCase("pt-BR").replace(/(^|\s)(\p{L})/gu, (_, space, letter) => space + letter.toLocaleUpperCase("pt-BR"))
  .replace(/\s(De|Da|Do|Das|Dos|E)(?=\s)/g, (word) => word.toLocaleLowerCase("pt-BR"));
const dayLabel = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const fullDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const MATCH_LABELS = { matricula: "pela matrícula", nome: "pelo nome", nome_parecido: "nome parecido · confira", manual: "escolhido à mão" };
const PARALLEL = 2;

/** Lança as ocorrências do cartão de ponto em "Ausências registradas", uma ausência por comando, como o cadastro manual. */
export default function TimecardLaunchDialog({ period, workspace, launched = {}, links = {}, onLinksChange, onLaunched, onShowRecords, onClose }) {
  const data = workspace?.data || {};
  const plan = useMemo(() => buildLaunchPlan(period.summary, data, { launched, links }), [period, data, launched, links]);
  // Tudo vem marcado; o usuário só desmarca o que não quer lançar.
  const [excluded, setExcluded] = useState(() => new Set());
  const selected = useMemo(() => new Set(Object.keys(LAUNCH_CATEGORIES).filter((key) => !excluded.has(key))), [excluded]);
  const [phase, setPhase] = useState("review");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState([]);
  const toSend = plan.items.filter((item) => item.status === "ready" && selected.has(item.category));
  const people = new Set(toSend.map((item) => item.card_id)).size;
  const listed = plan.items.filter((item) => item.status !== "review" && item.category);
  const withAbsences = new Set(listed.map((item) => item.card_id));
  const unmatched = plan.people.filter((person) => withAbsences.has(person.card_id) && (!person.employee_id || person.match_by === "nome_parecido" || person.match_by === "manual"));
  const employees = useMemo(() => [...(data.employees || [])].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")), [data.employees]);
  const sending = phase === "sending";
  // Quem não tem cadastro é criado no primeiro lançamento, com o nome e a matrícula da folha.
  const canRegister = data.permissions?.manage_hr_records === true;

  const toggle = (key) => setExcluded((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  async function send() {
    const scope = workspace.scope;
    const queue = [...toSend];
    const created = {};
    const outcome = [];
    setPhase("sending");
    setProgress({ done: 0, total: queue.length });
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        try {
          const requestId = await launchRequestId(scope?.id, item);
          const run = (options) => executePeopleCommand({ ...launchCommand(item, options), requestId, sectorId: scope?.id, generation: scope?.generation });
          // Servidor sem o campo de banco de horas: a ausência entra como sempre entrou.
          const response = await run().catch((error) => {
            if (item.bank_minutes && error?.cause?.message === "HR_FORBIDDEN_FIELD") return run({ timeBank: false });
            throw error;
          });
          created[item.id] = response?.record?.id || "lancada";
          outcome.push({ item, status: "created" });
        } catch (error) {
          if (error?.cause?.message === "HR_DUPLICATE_ABSENCE" || error?.code === "HR_DUPLICATE_ABSENCE") {
            created[item.id] = "existente";
            outcome.push({ item, status: "exists" });
          } else {
            outcome.push({ item, status: "error", message: error?.message || "Não foi possível lançar." });
          }
        }
        setProgress((current) => ({ ...current, done: current.done + 1 }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
    if (Object.keys(created).length) onLaunched(created);
    setResults(outcome);
    setPhase("done");
    workspace.refetch?.();
  }

  const createdCount = results.filter((row) => row.status === "created").length;
  const existsCount = results.filter((row) => row.status === "exists").length;
  const errors = results.filter((row) => row.status === "error");
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <DialogContent className="leoflow-design-dialog people-dialog timecard-dialog timecard-launch" onInteractOutside={(event) => sending && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Lançar em Ausências registradas</DialogTitle>
          <DialogDescription>
            Cartão de ponto de {fullDate(period.from)} a {fullDate(period.to)}. Cada ocorrência vira um registro de ausência confirmado, com origem "Cartão de ponto", e entra na taxa de absenteísmo e no calendário da Capacidade.
          </DialogDescription>
        </DialogHeader>

        {phase === "done" ? (
          <section className="timecard-launch-result" role="status">
            <CheckCircle2 aria-hidden="true" />
            <div>
              <strong>{createdCount} ausência(s) lançada(s)</strong>
              <p>{existsCount ? `${existsCount} já estava(m) em Ausências e não foram duplicadas. ` : ""}{errors.length ? `${errors.length} com erro.` : "Nenhum erro."}</p>
              {errors.length > 0 && (
                <ul>{errors.map(({ item, message }) => <li key={item.id}><strong>{titleCase(item.person_name)}</strong> · {dayLabel(item.date)} · {message}</li>)}</ul>
              )}
            </div>
          </section>
        ) : sending ? (
          <section className="timecard-reading" role="status" aria-live="polite">
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <div>
              <strong>Lançando {progress.done} de {progress.total} ausência(s)…</strong>
              <span className="timecard-progress" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
              <small>Não feche esta janela até terminar.</small>
            </div>
          </section>
        ) : (
          <>
            <fieldset className="timecard-launch-categories">
              <legend>O que lançar</legend>
              {Object.entries(LAUNCH_CATEGORIES).map(([key, category]) => {
                const count = plan.categories[key];
                return (
                  <label key={key} data-disabled={!count || undefined}>
                    <input type="checkbox" checked={!!count && selected.has(key)} disabled={!count} onChange={() => toggle(key)} />
                    <span><strong>{category.label}</strong><small>{category.hint} · vira <b>{ABSENCE_LABELS[category.type]}</b></small></span>
                    <em>{count}</em>
                  </label>
                );
              })}
            </fieldset>

            {unmatched.length > 0 && (
              <fieldset className="timecard-launch-people">
                <legend>Cadastro no LeoFlow</legend>
                <p>Confira quem não foi encontrado pela matrícula. Escolha o cadastro, lance com o nome da folha ou deixe de fora.</p>
                {unmatched.map((person) => (
                  <label key={person.card_id}>
                    <span><strong>{titleCase(person.name)}</strong><small>Matrícula {person.code || "—"}{person.match_by ? ` · ${MATCH_LABELS[person.match_by]}` : person.ignored ? " · deixado de fora" : person.ambiguous ? " · mais de um cadastro" : person.by_name ? " · com o nome da folha" : " · não encontrado"}</small></span>
                    <select className="people-field" aria-label={`Cadastro no LeoFlow de ${titleCase(person.name)}`} value={person.ignored ? "" : person.by_name ? LINK_CARD_NAME : person.employee_id || "__none"}
                      onChange={(event) => onLinksChange({ ...links, [person.card_id]: event.target.value === "__none" ? undefined : event.target.value })}>
                      <option value="__none" disabled={!!person.employee_id}>Escolha o colaborador…</option>
                      <option value="">Não lançar</option>
                      {!person.employee_id && !person.ambiguous && canRegister && <option value={LINK_CARD_NAME}>Lançar com o nome da folha (sem cadastro)</option>}
                      {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.corporate_id ? ` · ${employee.corporate_id}` : ""}</option>)}
                    </select>
                  </label>
                ))}
              </fieldset>
            )}

            <div className="timecard-launch-list">
              <table className="people-table">
                <thead><tr><th scope="col">Colaborador</th><th scope="col">Data</th><th scope="col">Ocorrência</th><th scope="col">Lança como</th><th scope="col">Horário</th><th scope="col">Situação</th></tr></thead>
                <tbody>
                  {listed.length ? listed.map((item) => (
                    <tr key={item.id} data-status={item.status} data-off={item.status === "ready" && !selected.has(item.category) ? true : undefined}>
                      <th scope="row">{titleCase(item.person_name)}{item.employee_name && titleCase(item.employee_name) !== titleCase(item.person_name) && <small>LeoFlow: {item.employee_name}</small>}</th>
                      <td>{dayLabel(item.date)} <small>{item.weekday}</small></td>
                      <td>{item.occurrence_label} <small>{formatMinutes(item.minutes)} h</small></td>
                      <td>{ABSENCE_LABELS[item.absence_type] || "—"}{item.bank_minutes > 0 && item.absence_type !== "afastamento" && <small> · banco de horas</small>}</td>
                      <td>{item.start_label ? `${item.start_label} → ${item.end_label}` : "—"}</td>
                      <td><span className="timecard-launch-status" data-status={item.status}>{item.status === "ready" && !selected.has(item.category) ? "Não selecionada" : LAUNCH_STATUS[item.status]}</span></td>
                    </tr>
                  )) : <tr><td colSpan={6}>Nenhuma falta, atraso ou saída antecipada para lançar neste período.</td></tr>}
                </tbody>
              </table>
            </div>
            {plan.review > 0 && (
              <p className="timecard-launch-note"><AlertTriangle aria-hidden="true" />{plan.review} ocorrência(s) ficam de fora: marcação incompleta, dia sem marcação, horas a menos no intervalo e diferenças de até 10 min. Confira no cartão e registre à mão se precisar.</p>
            )}
          </>
        )}

        <DialogFooter className="timecard-launch-actions">
          {phase === "done" ? (
            <>
              <Button variant="outline" onClick={onClose}>Fechar</Button>
              <Button className="people-button" onClick={() => { onShowRecords(period); onClose(); }}><ClipboardCheck className="size-4" />Ver em Ausências registradas</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={sending}>Cancelar</Button>
              <Button className="people-button" onClick={send} disabled={sending || !toSend.length}>
                {sending ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <ClipboardCheck className="size-4" />}
                {toSend.length ? `Lançar ${toSend.length} ausência(s) de ${people} colaborador(es)` : "Nada para lançar"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
