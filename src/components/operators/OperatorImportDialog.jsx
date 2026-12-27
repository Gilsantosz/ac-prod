import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchOperatorEmployeeRecords } from "@/lib/operatorAdminService";
import { fetchCapacitySetupState } from "@/lib/capacityEngineService";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { COLUMN_LABELS, IMPORT_STATUS, buildOperatorImportPlan, downloadOperatorTemplate, importRequestId, readOperatorWorkbook } from "@/lib/operatorImport";
import "./operatorImport.css";

const FILTERS = [["todos", "Todas"], ["ok", "Prontas"], ["exists", "Já cadastradas"], ["error", "Corrigir"]];
const matches = (filter, item) => filter === "todos" || (filter === "ok" ? ["ready", "link"].includes(item.status) : filter === "exists" ? ["exists", "duplicate"].includes(item.status) : item.status === filter);

/** Cadastro de operadores por planilha: lê o Excel, mostra a conferência e cadastra linha a linha. */
export default function OperatorImportDialog({ operators = [], cells = [], machines = [], createOne, onDone, onClose }) {
  const context = getWorkspaceContext();
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState("");
  const [filter, setFilter] = useState("todos");
  const [phase, setPhase] = useState("review");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState([]);
  const people = useQuery({
    queryKey: ["operator-import-people", context?.id, context?.generation],
    queryFn: ({ signal }) => fetchOperatorEmployeeRecords({ signal }),
    enabled: !!context?.id,
    staleTime: 0,
    retry: 1,
  });
  const shifts = useQuery({
    queryKey: ["capacity-shift-templates", context?.id || null],
    queryFn: ({ signal }) => fetchCapacitySetupState({ signal }).then((state) => state.shift_templates || []),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const ready = people.isSuccess && !shifts.isLoading;
  const plan = useMemo(() => sheet && ready ? buildOperatorImportPlan(sheet.rows, {
    cells, machines, operators,
    candidates: people.data?.candidates || [], employers: people.data?.employers || [],
    personnelAvailable: people.data?.available === true, shiftTemplates: shifts.data || [],
  }) : null, [sheet, ready, cells, machines, operators, people.data, shifts.data]);
  const sending = phase === "sending";
  const waiting = Boolean(sheet) && !ready && !people.isError;
  const toSend = plan?.items.filter((item) => ["ready", "link"].includes(item.status)) || [];
  const visible = plan?.items.filter((item) => matches(filter, item)) || [];

  async function choose(selected) {
    if (!selected) return;
    setFile(selected);
    setFailure("");
    setSheet(null);
    setReading(true);
    try {
      const parsed = await readOperatorWorkbook(selected);
      if (parsed.error) setFailure(parsed.error);
      else setSheet(parsed);
    } catch {
      setFailure("Não foi possível ler o arquivo. Use uma planilha Excel (.xlsx ou .xls) ou CSV.");
    } finally {
      setReading(false);
    }
  }

  async function send() {
    const outcome = [];
    setPhase("sending");
    setProgress({ done: 0, total: toSend.length });
    for (const item of toSend) {
      try {
        const payload = people.data?.available === true
          ? { ...item.payload, employee_request_id: await importRequestId(context?.id, item.corporate_id) }
          : item.payload;
        await createOne(payload);
        outcome.push({ item, status: "created" });
      } catch (error) {
        outcome.push({ item, status: "error", message: error?.message || "Não foi possível cadastrar." });
      }
      setProgress((current) => ({ ...current, done: current.done + 1 }));
    }
    setResults(outcome);
    setPhase("done");
    onDone?.();
  }

  const created = results.filter((row) => row.status === "created").length;
  const errors = results.filter((row) => row.status === "error");
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <DialogContent className="leoflow-design-dialog people-dialog operator-import" onInteractOutside={(event) => sending && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="people-dialog-title"><FileSpreadsheet className="operator-import-icon" aria-hidden="true" />Cadastrar operadores por planilha</DialogTitle>
          <DialogDescription>
            Carregue o Excel da equipe. O sistema lê nome, matrícula, célula, máquina, turno e horário, confere cada linha e cadastra igual ao "Novo Operador". A matrícula também é a senha da coleta.
          </DialogDescription>
        </DialogHeader>

        {phase === "done" ? (
          <section className="operator-import-result" role="status" data-warning={errors.length ? "" : undefined}>
            {errors.length ? <AlertTriangle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
            <div>
              <strong>{created} operador(es) cadastrado(s)</strong>
              <p>{errors.length ? `${errors.length} linha(s) com erro. Corrija e carregue a planilha de novo: quem já entrou não é cadastrado duas vezes.` : "Nenhum erro. A lista já foi atualizada."}</p>
              {errors.length > 0 && <ul>{errors.slice(0, 15).map(({ item, message }) => <li key={item.line}><strong>Linha {item.line} · {item.name}</strong> · {message}</li>)}</ul>}
            </div>
          </section>
        ) : sending ? (
          <section className="operator-import-progress" role="status" aria-live="polite">
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <div>
              <strong>Cadastrando {Math.min(progress.done + 1, progress.total)} de {progress.total}…</strong>
              <span className="operator-import-bar" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
              <small>Não feche esta janela até terminar.</small>
            </div>
          </section>
        ) : (
          <div className="operator-import-body">
            <div
              className="operator-import-drop"
              data-ready={sheet ? "" : undefined}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); choose(event.dataTransfer.files?.[0]); }}
            >
              <Upload aria-hidden="true" />
              <div>
                <strong>{file ? file.name : "Arraste a planilha aqui ou escolha o arquivo"}</strong>
                <small>{sheet ? `Aba "${sheet.sheet}" · ${sheet.rows.length} linha(s) · colunas lidas: ${Object.keys(sheet.columns).map((key) => COLUMN_LABELS[key]).join(", ")}` : "Excel (.xlsx, .xls) ou CSV. Colunas: Nome, Matrícula, Célula, Turno; opcionais: Máquina, Entrada, Saída, Empresa, Cargo, Telefone, E-mail, Reposição."}</small>
              </div>
              <div className="operator-import-drop-actions">
                <Button type="button" variant="outline" onClick={() => downloadOperatorTemplate()}><Download className="size-4" aria-hidden="true" />Baixar modelo</Button>
                <Button type="button" className="people-button" onClick={() => input.current?.click()} disabled={reading}>
                  {reading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="size-4" aria-hidden="true" />}{file ? "Trocar planilha" : "Escolher planilha"}
                </Button>
              </div>
              <input ref={input} type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden aria-label="Planilha de operadores"
                onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
            {failure && <p className="operator-import-alert" role="alert">{failure}</p>}
            {waiting && <p className="operator-import-note"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Conferindo o cadastro de pessoas e os turnos da Capacidade…</p>}
            {sheet && people.isError && <p className="operator-import-alert" role="alert">Não foi possível conferir o cadastro de pessoas do setor. Feche e abra de novo para tentar outra vez.</p>}
            {plan && (
              <>
                <div className="operator-import-summary" role="group" aria-label="Resumo da conferência">
                  {FILTERS.map(([key, label]) => {
                    const count = plan.items.filter((item) => matches(key, item)).length;
                    return <button key={key} type="button" aria-pressed={filter === key} data-tone={key} onClick={() => setFilter(key)}>{label}<em>{count}</em></button>;
                  })}
                </div>
                {plan.truncated && <p className="operator-import-alert">A planilha tem mais de 500 linhas: só as 500 primeiras entram nesta carga.</p>}
                <div className="operator-import-table">
                  <table className="people-table">
                    <thead><tr><th>Linha</th><th>Colaborador</th><th>Célula · máquina</th><th>Turno</th><th>Login</th><th>Situação</th></tr></thead>
                    <tbody>
                      {visible.map((item) => (
                        <tr key={item.line} data-status={item.status}>
                          <td>{item.line}</td>
                          <th scope="row">{item.name}<small>Matrícula {item.corporate_id}</small></th>
                          <td>{item.cell ? <>{item.cell}{item.machine ? <small>{item.machine}</small> : null}</> : "—"}</td>
                          <td>{item.shift ? <>{item.shift}<small>{item.start}–{item.end}</small></> : "—"}</td>
                          <td>{item.login || "—"}</td>
                          <td>
                            <span className="operator-import-status" data-status={item.status}>{IMPORT_STATUS[item.status]}</span>
                            {item.problems.map((text) => <small key={text} className="operator-import-problem">{text}</small>)}
                            {item.notes.map((text) => <small key={text}>{text}</small>)}
                          </td>
                        </tr>
                      ))}
                      {!visible.length && <tr><td colSpan={6} className="operator-import-empty">Nenhuma linha neste filtro.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        <DialogFooter className="people-dialog-actions operator-import-actions">
          {phase === "done" ? (
            <Button className="people-button" onClick={onClose}>Concluir</Button>
          ) : (
            <>
              <Button variant="outline" disabled={sending} onClick={onClose}>Cancelar</Button>
              <Button className="people-button" disabled={sending || waiting || !toSend.length} onClick={send}>
                {sending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="size-4" aria-hidden="true" />}
                {toSend.length ? `Cadastrar ${toSend.length} operador(es)` : "Cadastrar operadores"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
