import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Target, UserPlus } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { RATE_SOURCES, formatNumber, stageLabel, unitLabel } from "@/lib/capacityEngineService";
import { goalUrl, staffingUrl } from "@/components/people/capacity/ShiftActions";

const covered = (machine) => Number(machine.coverage) >= 0.999;
/** no_goal: sem taxa; waiting: sem ninguém escalado e sem meta própria, fica fora da divisão da meta da célula; short: falta gente; ok. */
function situation(machine) {
  if (machine.rate_source === "sem_equipe") return "waiting";
  if (machine.rate_source === "sem_taxa") return "no_goal";
  return covered(machine) ? "ok" : "short";
}
const LABELS = {
  short: (m) => (Number(m.coverage) > 0 ? `${formatNumber(Number(m.coverage) * 100)}% coberta` : "Sem operador"),
  no_goal: () => "Sem meta",
  waiting: () => "Sem equipe",
  ok: () => "Coberta",
};
const RANK = { short: 0, no_goal: 1, waiting: 2, ok: 3 };

/** Máquinas e postos do turno. Abre no que precisa de atenção; o resto fica a um toque. */
export default function ShiftMachines({ machines, setup, date, shiftCode }) {
  const rows = useMemo(() => machines.map((machine) => ({ ...machine, situation: situation(machine) })).sort((a, b) => RANK[a.situation] - RANK[b.situation]), [machines]);
  const pending = rows.filter((row) => row.situation !== "ok");
  const [chosen, setView] = useState(null);
  const view = chosen ?? (pending.length ? "attention" : "all"), visible = view === "attention" ? pending : rows;
  return (
    <section className="shift-card" aria-label="Máquinas e postos do turno">
      <header><div><h3>Máquinas e postos do turno</h3><p>{pending.length ? `${pending.length} de ${rows.length} precisam de atenção.` : "Todos com operador e meta."}</p></div>
        <div role="group" aria-label="Quais máquinas mostrar" className="shift-toggle">
          <button type="button" aria-pressed={view === "attention"} onClick={() => setView("attention")}>Atenção <b>{pending.length}</b></button>
          <button type="button" aria-pressed={view === "all"} onClick={() => setView("all")}>Todas <b>{rows.length}</b></button>
        </div></header>
      {!visible.length ? <p className="shift-empty"><CheckCircle2 className="size-5" aria-hidden="true" />Nenhuma máquina precisa de atenção.</p> : (
        <div className="shift-table-scroll" tabIndex={0} role="group" aria-label="Tabela de máquinas, role para o lado para ver tudo">
          <table className="shift-table">
            <caption className="sr-only">Máquinas do turno</caption>
            <thead><tr><th scope="col">Máquina ou posto</th><th scope="col">Situação</th><th scope="col">Entrega no turno</th><th scope="col">Por hora</th><th scope="col"><span className="sr-only">O que fazer</span></th></tr></thead>
            <tbody>
              {visible.map((m) => {
                const nominal = Number(m.nominal_capacity) || 0, available = Number(m.available_capacity) || 0, unit = unitLabel(m.unit);
                return (
                  <tr key={m.machine_id} data-situation={m.situation}>
                    <th scope="row"><span className="shift-machine"><VisualIcon category="cell" name={stageLabel(m.stage_code)} className="size-8 rounded-lg" /><span>{m.machine_name}<small>{stageLabel(m.stage_code)}</small></span></span></th>
                    <td><span className="shift-pill" data-situation={m.situation}>{LABELS[m.situation](m)}</span></td>
                    <td>{nominal > 0 ? <span className="shift-delivery"><span><strong>{formatNumber(available)}</strong> de {formatNumber(nominal)} {unit}</span><i aria-hidden="true"><b style={{ width: `${Math.min(1, available / nominal) * 100}%` }} /></i></span> : <span className="text-muted-foreground">fora da conta</span>}</td>
                    <td className="tabular-nums">{nominal > 0 ? formatNumber(m.rate_per_hour, 1) : "—"}<small>{RATE_SOURCES[m.rate_source] ?? m.rate_source}</small></td>
                    <td>{m.situation === "no_goal" ? <Link to={goalUrl(m.stage_code, setup, date)}><Target className="size-4" aria-hidden="true" />Informar a meta<span className="sr-only"> de {m.machine_name}</span></Link>
                      : m.situation !== "ok" && <Link to={staffingUrl(shiftCode)}><UserPlus className="size-4" aria-hidden="true" />Escalar<span className="sr-only"> em {m.machine_name}</span></Link>}</td>
                  </tr>);
              })}
            </tbody>
          </table>
        </div>)}
    </section>
  );
}
