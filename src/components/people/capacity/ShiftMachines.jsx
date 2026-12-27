import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Gauge, UserPlus } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { RATE_SOURCES, belowGoal, formatNumber, stageLabel, unitLabel } from "@/lib/capacityEngineService";
import { capacityCatalogUrl, staffingUrl } from "@/components/people/capacity/ShiftActions";

const covered = (machine) => Number(machine.coverage) >= 0.999;
/**
 * no_capacity: a máquina não tem capacidade cadastrada; waiting: sem ninguém escalado e sem meta própria, fica fora da
 * divisão da meta da célula; short: falta gente; slow: nem com a equipe completa a máquina faz a meta do posto; ok.
 */
function situation(machine) {
  if (machine.rate_source === "sem_equipe") return "waiting";
  if (machine.rate_source === "sem_taxa") return "no_capacity";
  if (!covered(machine)) return "short";
  return belowGoal(machine) ? "slow" : "ok";
}
const LABELS = {
  short: (m) => (Number(m.coverage) > 0 ? `${formatNumber(Number(m.coverage) * 100)}% coberta` : "Sem operador"),
  slow: () => "Abaixo da meta",
  no_capacity: () => "Sem capacidade",
  waiting: () => "Sem equipe",
  ok: () => "Coberta",
};
const RANK = { short: 0, slow: 1, no_capacity: 2, waiting: 3, ok: 4 };
const amount = (value) => formatNumber(value, value != null && value < 100 && Math.abs(value - Math.round(value)) > 0.04 ? 1 : 0);
const percent = (value, scale) => `${Math.min(1, Math.max(0, value / scale)) * 100}%`;

/** Entrega no turno: a escala de hoje (azul) dentro da capacidade da máquina com a equipe completa (faixa clara), com a meta marcada. */
function Delivery({ machine, unit }) {
  const nominal = Number(machine.nominal_capacity) || 0, available = Number(machine.available_capacity) || 0, target = Number(machine.target) || 0;
  const scale = Math.max(nominal, target, 1);
  return (
    <span className="shift-delivery">
      <span><strong>{amount(available)}</strong> de {amount(nominal)} {unit}</span>
      <i aria-hidden="true"><em style={{ width: percent(nominal, scale) }} /><b style={{ width: percent(available, scale) }} />{target > 0 && <u style={{ left: percent(target, scale) }} />}</i>
    </span>
  );
}

/** Máquinas e postos do turno. Abre no que precisa de atenção; o resto fica a um toque. */
export default function ShiftMachines({ machines, setup, shiftCode }) {
  const rows = useMemo(() => machines.map((machine) => ({ ...machine, situation: situation(machine) })).sort((a, b) => RANK[a.situation] - RANK[b.situation]), [machines]);
  const pending = rows.filter((row) => row.situation !== "ok");
  const [chosen, setView] = useState(null);
  const view = chosen ?? (pending.length ? "attention" : "all"), visible = view === "attention" ? pending : rows;
  return (
    <section className="shift-card" aria-label="Máquinas e postos do turno">
      <header><div><h3>Máquinas e postos do turno</h3><p>{pending.length ? `${pending.length} de ${rows.length} precisam de atenção.` : "Todas com operador e capacidade para a meta."}</p>
        <p className="shift-machines-legend" aria-hidden="true"><span data-kind="able">a escala entrega</span><span data-kind="possible">a máquina faz com a equipe completa</span><span data-kind="goal">meta do posto</span></p></div>
        <div role="group" aria-label="Quais máquinas mostrar" className="shift-toggle">
          <button type="button" aria-pressed={view === "attention"} onClick={() => setView("attention")}>Atenção <b>{pending.length}</b></button>
          <button type="button" aria-pressed={view === "all"} onClick={() => setView("all")}>Todas <b>{rows.length}</b></button>
        </div></header>
      {!visible.length ? <p className="shift-empty"><CheckCircle2 className="size-5" aria-hidden="true" />Nenhuma máquina precisa de atenção.</p> : (
        <div className="shift-table-scroll" tabIndex={0} role="group" aria-label="Tabela de máquinas, role para o lado para ver tudo">
          <table className="shift-table">
            <caption className="sr-only">Máquinas do turno</caption>
            <thead><tr><th scope="col">Máquina ou posto</th><th scope="col">Situação</th><th scope="col">Entrega no turno</th><th scope="col">Meta do turno</th><th scope="col">Capacidade por hora</th><th scope="col"><span className="sr-only">O que fazer</span></th></tr></thead>
            <tbody>
              {visible.map((m) => {
                const nominal = Number(m.nominal_capacity) || 0, target = Number(m.target) || 0, unit = unitLabel(m.unit), slow = belowGoal(m);
                const estimated = Number(m.efficiency) > 0 && Number(m.efficiency) < 0.999;
                return (
                  <tr key={m.machine_id} data-situation={m.situation}>
                    <th scope="row"><span className="shift-machine"><VisualIcon category="cell" name={stageLabel(m.stage_code)} className="size-8 rounded-lg" /><span>{m.machine_name}<small>{stageLabel(m.stage_code)}</small></span></span></th>
                    <td><span className="shift-pill" data-situation={m.situation}>{LABELS[m.situation](m)}</span></td>
                    <td>{nominal > 0 ? <Delivery machine={m} unit={unit} /> : <span className="text-muted-foreground">fora da conta</span>}</td>
                    <td className="tabular-nums">{target > 0 ? <>{amount(target)} {unit}{slow ? <small data-tone="danger">a máquina faz {amount(nominal)}: faltam {amount(target - nominal)}</small> : nominal > 0 && <small>dentro da capacidade</small>}</> : <span className="text-muted-foreground">sem meta</span>}</td>
                    <td className="tabular-nums">{m.rate_per_hour != null ? formatNumber(m.rate_per_hour, 1) : "—"}<small>{RATE_SOURCES[m.rate_source] ?? m.rate_source}{m.rate_per_hour != null && estimated ? ` · ${formatNumber(Number(m.efficiency) * 100)}% de eficiência` : ""}</small></td>
                    <td>{m.situation === "no_capacity" || m.situation === "slow" ? <Link to={capacityCatalogUrl(m.stage_code, setup)}><Gauge className="size-4" aria-hidden="true" />{m.situation === "slow" ? "Rever a capacidade" : "Informar a capacidade"}<span className="sr-only"> de {m.machine_name}</span></Link>
                      : m.situation !== "ok" && <Link to={staffingUrl(shiftCode)}><UserPlus className="size-4" aria-hidden="true" />Escalar<span className="sr-only"> em {m.machine_name}</span></Link>}</td>
                  </tr>);
              })}
            </tbody>
          </table>
        </div>)}
    </section>
  );
}
