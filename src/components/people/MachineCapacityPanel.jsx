import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchDashboardProductionEntries } from '@/lib/dashboardData';
import { ANNUAL_FILTER_DISABLED } from '@/lib/dashboardPeriod';
import { buildMachineGoalAnalysis, fetchMachineGoals } from '@/lib/machineGoals';
import { getCells, getWorkstations } from '@/lib/cellsGoalsService';
import { formatMetric } from '@/lib/operationalAnalysis';

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const minus = (date, days) => { const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() - days); return day.toISOString().slice(0, 10); };
const plus = (date) => minus(date, -1);
const PERIODS = [['today', 'Hoje', 0], ['7', 'Últimos 7 dias', 6], ['30', 'Últimos 30 dias', 29]];
const pct = (value) => value == null ? '—' : `${formatMetric(value)}%`;
const num = (value) => value == null ? '—' : formatMetric(value);

/** Capacidade real por máquina: produção apontada na máquina × meta e capacidades
 * (nominal e real) vigentes por turno, em dias do calendário produtivo. */
export default function MachineCapacityPanel({ cellNames, scopeKey }) {
  const [period, setPeriod] = useState('7');
  const to = today(), from = minus(to, PERIODS.find(([key]) => key === period)[2]);
  const range = { mode: 'range', valid: true, from, to };
  const data = useQuery({ queryKey: ['machine-capacity', scopeKey, from, to, cellNames], staleTime: 60_000, retry: false,
    queryFn: async ({ signal }) => {
      const [entries, goals, machines, cells] = await Promise.all([
        fetchDashboardProductionEntries(to, ANNUAL_FILTER_DISABLED, { cellNames, period: range, signal }),
        fetchMachineGoals({ endDate: plus(to), cellNames, signal }), getWorkstations(), getCells()]);
      return { entries, goals, machines, cells };
    } });
  const rows = useMemo(() => data.data ? buildMachineGoalAnalysis(data.data.entries, data.data.goals, { period: range, machines: data.data.machines, cells: data.data.cells }) : [], [data.data, from, to]);
  const active = rows.filter((row) => row.status === 'active');
  return <section className="people-panel" aria-label="Capacidade por máquina">
    <header className="people-panel-heading"><div><h2>Capacidade real por máquina</h2>
      <p>Produção apontada em cada máquina comparada à meta, à capacidade real (o que a máquina entrega) e à nominal (catálogo). Máquina sem produção no período fica inativa e fora da meta da célula por máquinas.</p></div>
      <label className="text-sm">Período <select aria-label="Período da capacidade por máquina" className="ml-1 h-9 rounded-md border border-input bg-background px-2" value={period} onChange={(event) => setPeriod(event.target.value)}>{PERIODS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    </header>
    {data.isLoading ? <p className="text-sm text-muted-foreground">Carregando máquinas…</p>
      : data.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível consultar a capacidade por máquina.</p>
      : !rows.length ? <p className="text-sm text-muted-foreground">Nenhuma máquina com meta e capacidade cadastradas. Informe em Células, máquinas e metas → Editar máquina.</p>
      : <>
        <p className="text-sm">{active.length} de {rows.length} máquinas com produção no período.</p>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs text-muted-foreground">
          {['Máquina', 'Situação', 'Produzido', 'Meta', 'Cap. real', 'Cap. nominal', 'Atingimento', 'Uso da cap. real'].map((label) => <th key={label} className="border-b border-border p-2 font-medium">{label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={`${row.machine_id}:${row.metric_unit}`}>
            <td className="border-b border-border/40 p-2"><strong>{row.machine_name}</strong><p className="text-xs text-muted-foreground">{row.cell} · {row.unitLabel}</p></td>
            <td className="p-2">{row.status === 'active' ? 'Ativa' : 'Inativa'}</td>
            <td className="p-2 tabular-nums">{num(row.produced)}</td>
            <td className="p-2 tabular-nums">{row.shifts ? num(row.target) : 'Fora do calendário'}</td>
            <td className="p-2 tabular-nums">{num(row.capacity)}</td>
            <td className="p-2 tabular-nums">{num(row.nominal_capacity)}</td>
            <td className="p-2 tabular-nums">{pct(row.attainment)}</td>
            <td className="p-2 tabular-nums">{pct(row.capacityUse)}</td>
          </tr>)}</tbody></table></div>
      </>}
  </section>;
}
