import { useMemo } from 'react';
import { Activity, ShieldCheck } from 'lucide-react';
import GlassChartCard from '@/components/ui/GlassChartCard';
import { formatMetric } from '@/lib/operationalAnalysis';
import { buildDashboardProductivity, summarizeDashboardNonconformities } from '@/lib/dashboardProductivity';
import { normalizeRuleText } from '@/lib/productionUnitRules';

const percentage = (value) => value == null ? '—' : `${formatMetric(value)}%`;

export default function DashboardProductivityPanel({ analysis, cells: registeredCells = [], status, productivity, oee = null, kiosk = false, qualityRecords = [], qualityStatus = 'unavailable' }) {
  const model = useMemo(() => productivity || buildDashboardProductivity(analysis, { cells: registeredCells, status }), [productivity, analysis, registeredCells, status]);
  const nonconformities = useMemo(() => summarizeDashboardNonconformities(qualityRecords, qualityStatus), [qualityRecords, qualityStatus]);
  // O mesmo OEE da página OEE quando os registros de paradas, reprovas e máquinas já chegaram.
  const overall = oee?.overall || model.overall || {}, methodology = oee?.methodology || model.methodology || [];
  const cells = useMemo(() => {
    const cellName = (value) => normalizeRuleText(value).replace(/\s+/g, ' ');
    const rows = (model.cells || []).map((cell) => ({ ...cell, nc: nonconformities.cells.find((nc) => nc.key === cellName(cell.cell)) }));
    nonconformities.cells.filter((nc) => !rows.some((cell) => cellName(cell.cell) === nc.key))
      .forEach((nc) => rows.push({ key: nc.key, cell: nc.cell, quality: null, qualityReason: 'Sem apontamento de produção comparável.', nc }));
    return rows;
  }, [model, nonconformities]);
  const factors = [
    ['Disponibilidade', overall.availability],
    ['Performance', overall.performance],
    ['Qualidade no OEE', overall.quality],
  ];
  return (
    <GlassChartCard title="OEE produtivo e qualidade" icon={Activity}
      subtitle="Capacidade nominal · turno planejado completo · qualidade apontada"
      className={kiosk ? 'h-full' : ''}>
      <div className="grid gap-6 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.2fr)]">
        <div className="rounded-2xl border border-cyan-400/20 bg-gradient-to-br from-cyan-500/10 via-transparent to-emerald-500/10 p-5">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">OEE produtivo</p>
          <p className={`${kiosk ? 'text-6xl' : 'text-5xl'} mt-3 font-semibold tabular-nums tracking-tight text-foreground`}>{percentage(overall.oee)}</p>
          <p className="mt-2 text-xs text-muted-foreground">{overall.comparableGroups || 0} de {overall.totalGroups || 0} turnos {oee ? `de célula na conta${overall.estimated ? ' · estimado' : ''}` : 'com base completa'}</p>
          {!overall.available && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">{overall.reasons?.[0] || 'Sem base de produção para o recorte selecionado.'}</p>}
          <dl className="mt-5 space-y-3">
            {factors.map(([label, value]) => <div key={label} className="flex items-center justify-between gap-3 text-sm">
              <dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{percentage(value)}</dd>
            </div>)}
          </dl>
        </div>
        <div className="min-w-0">
          <h4 className="mb-1 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-emerald-500" />Qualidade por célula</h4>
          <p className="mb-3 text-xs text-muted-foreground">Qualidade dos apontamentos e NCs do período por célula. NCs não têm divisão por turno.</p>
          <div className="mb-4 rounded-xl border border-border/70 bg-muted/30 px-3 py-2 text-xs">
            {nonconformities.available
              ? <span><strong>{formatMetric(nonconformities.count)}</strong> NCs · <strong>{formatMetric(nonconformities.open)}</strong> abertas · <strong>{nonconformities.quantity == null ? '—' : formatMetric(nonconformities.quantity)}</strong> peças nas NCs</span>
              : <span className="text-muted-foreground">{qualityStatus === 'loading' ? 'Carregando não conformidades…' : 'Não conformidades indisponíveis neste acesso ou consulta.'}</span>}
          </div>
          {!cells.length && <p className="py-6 text-sm text-muted-foreground">Nenhuma célula com dados neste recorte.</p>}
          <div className={`${kiosk ? 'max-h-[360px]' : 'max-h-[300px]'} space-y-4 overflow-y-auto pr-2`}>
            {cells.map((cell) => <div key={cell.key}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-sm font-medium" title={cell.cell}>{cell.cell}</span>
                <span className="shrink-0 text-lg font-semibold tabular-nums">{percentage(cell.quality)}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                {cell.quality != null && <div className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400" style={{ width: `${Math.min(100, Math.max(0, cell.quality))}%` }} />}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{cell.qualityReason || `${formatMetric(cell.good)} peças produzidas · ${formatMetric(cell.scrap)} refugadas`}</p>
              {nonconformities.available && <p className="mt-1 text-xs text-muted-foreground">{cell.nc?.count || 0} NCs · {cell.nc?.open || 0} abertas · {cell.nc?.quantity === null ? '—' : formatMetric(cell.nc?.quantity || 0)} peças nas NCs</p>}
            </div>)}
          </div>
        </div>
      </div>
      <details className="mt-4 border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer rounded py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500">Como os indicadores são calculados</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">{methodology.map((item) => <li key={item}>{item}</li>)}</ul>
        <p className="mt-2">NCs usam a data de registro no fuso America/Sao_Paulo; canceladas não participam dos totais. A quantidade é a soma declarada nas NCs e pode contar a mesma peça em mais de uma ocorrência. Não é somada ao refugo nem usada para calcular uma taxa de rejeição.</p>
        {overall.reasons?.length > 1 && <p className="mt-3">Pendências neste recorte: {overall.reasons.join(' ')}</p>}
      </details>
    </GlassChartCard>
  );
}
