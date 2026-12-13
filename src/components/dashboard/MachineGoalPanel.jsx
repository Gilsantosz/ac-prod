import { useState } from 'react';
import GlassChartCard from '@/components/ui/GlassChartCard';
import { formatMetric } from '@/lib/operationalAnalysis';

const percent = (value) => value == null ? 'Sem base' : `${formatMetric(value)}%`;
const tone = (value) => value == null ? 'text-muted-foreground' : value >= 100 ? 'text-emerald-600 dark:text-emerald-400' : value >= 80 ? 'text-amber-600 dark:text-amber-300' : 'text-rose-600 dark:text-rose-400';

/** Meta vigente de cada máquina no recorte × produção apontada nela (com turno). */
export default function MachineGoalPanel({ rows: allRows = [], loading = false }) {
  const [showInactive, setShowInactive] = useState(false);
  const inactive = allRows.filter((row) => row.status === 'inactive').length;
  const rows = showInactive ? allRows : allRows.filter((row) => row.status !== 'inactive');
  const toggle = inactive > 0 && <button type="button" className="machine-goal-toggle" aria-expanded={showInactive} onClick={() => setShowInactive((value) => !value)}>
    {showInactive ? 'Ocultar inativas' : `Mostrar ${inactive} ${inactive === 1 ? 'inativa' : 'inativas'}`}</button>;
  return <GlassChartCard title="Atingimento por máquina" subtitle="Meta de cada máquina × produção apontada na máquina" actions={toggle || undefined}>
    {!rows.length ? <div className="dashboard-chart-empty">{loading ? 'Carregando metas por máquina…' : inactive ? 'Nenhuma máquina ativa com produção no recorte.' : 'Sem metas por máquina vigentes no recorte.'}</div>
      : <div className="max-h-80 overflow-auto"><table className="w-full text-left text-sm">
        <thead><tr className="text-xs text-muted-foreground">{['Máquina', 'Produzido', 'Meta', 'Atingimento'].map((label) => <th key={label} className="border-b border-border p-2 font-medium">{label}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.machine_id}:${row.metric_unit}`} data-machine-id={row.machine_id}>
          <td className="border-b border-border/40 p-2"><strong>{row.machine_name}</strong>{row.status === 'inactive' && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" title="Sem produção apontada no recorte: fora da meta da célula por máquinas">Inativa</span>}<p className="text-xs text-muted-foreground">{row.cell} · {row.unitLabel}</p></td>
          <td className="p-2 tabular-nums">{formatMetric(row.produced)}</td>
          <td className="p-2 tabular-nums">{row.shifts ? formatMetric(row.target) : 'Fora do calendário'}{row.capacity ? <p className="text-xs text-muted-foreground">Capacidade {formatMetric(row.capacity)}</p> : null}</td>
          <td className={`p-2 font-semibold tabular-nums ${tone(row.attainment)}`}>{percent(row.attainment)}</td>
        </tr>)}</tbody>
      </table>
      <p className="px-2 pt-2 text-xs text-muted-foreground">Conta só a produção apontada com a máquina informada. Baixas por CSV não identificam a máquina e entram apenas no total da célula.</p></div>}
  </GlassChartCard>;
}
