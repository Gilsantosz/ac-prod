import { useId, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ResponsiveContainer, PieChart, Pie, Cell, AreaChart, Area, XAxis, YAxis, Tooltip } from 'recharts';
import useChartMotion from '@/hooks/useChartMotion';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const COLORS = ['#10b981', '#ef4444', '#f59e0b', '#64748b'];
function Ring({ data, label, sub, animated }) {
  const id = `daily-ring-${useId().replace(/:/g, '')}`;
  return <div className="relative h-44 w-full">
    <ResponsiveContainer width="100%" height="100%"><PieChart>
      <defs>{data.map((item, i) => <ChartGradientStops key={item.name} id={`${id}-${i}`} color={item.color || COLORS[i % COLORS.length]} direction="diagonal" />)}</defs>
      <Pie data={data} cx="50%" cy="50%" innerRadius={55} outerRadius={75} dataKey="value" strokeWidth={0} isAnimationActive={animated}>
        {data.map((item, i) => <Cell key={item.name} fill={`url(#${id}-${i})`} aria-label={`${item.name}: ${item.value}`} />)}
      </Pie>
    </PieChart></ResponsiveContainer>
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span className="text-2xl font-extrabold text-foreground">{label}</span><span className="text-[10px] text-muted-foreground">{sub}</span></div>
  </div>;
}
export default function DailySummaryCharts({ summary, selectedUnit, entries = [], evolutionData = [], attainmentLabel = 'Hoje' }) {
  const motion = useChartMotion();
  const trendId = `daily-trend-${useId().replace(/:/g, '')}`;
  const row = summary?.totalsByUnit?.find(r => r.metric_unit === selectedUnit) || (summary?.totalsByUnit?.length === 1 ? summary.totalsByUnit[0] : null);
  const pct = row?.efficiencyTarget;
  const values = pct != null ? [
    { name: 'Produzido', value: Math.min(row.realized, row.target) },
    { name: 'Pendente', value: Math.max(0, row.target - row.realized) },
  ] : [{ name: 'Sem base comparável', value: 1, color: '#64748b' }];
  const stops = useMemo(() => {
    const totals = new Map();
    for (const entry of entries) if (Number(entry.downtime) > 0) {
      const reason = entry.downtime_reason || entry.stop_reason || entry.reason || entry.notes || 'Outros';
      totals.set(reason, (totals.get(reason) || 0) + Number(entry.downtime));
    }
    return [...totals].map(([name, value]) => ({ name, value }));
  }, [entries]);
  return <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
    <Card className="rounded-2xl border-border/60 bg-card"><CardHeader><CardTitle className="text-sm">Atingimento · {row?.unitLabel || 'por unidade'}</CardTitle></CardHeader><CardContent>
      <Ring data={values} label={pct == null ? '—' : `${fmt(pct)}%`} sub={pct == null ? 'sem base comparável' : 'da meta vigente'} animated={motion} />
      {[['Produzido', row?.realized], ['Meta vigente', row?.target], ['Diferença da meta', row?.differenceTarget]].map(([label, value]) => <div key={label} className="mt-2 flex justify-between gap-2 text-xs"><span className="text-muted-foreground">{label}</span><span className="font-bold text-foreground">{fmt(value)}</span></div>)}
    </CardContent></Card>
    <Card className="rounded-2xl border-border/60 bg-card"><CardHeader><CardTitle className="text-sm">Evolução do atingimento · {row?.unitLabel || 'por unidade'}</CardTitle></CardHeader><CardContent>
      <div className="h-48"><ResponsiveContainer width="100%" height="100%"><AreaChart data={evolutionData} margin={{ top: 15, right: 15, left: -20, bottom: 0 }}>
        <defs>
          <ChartGradientStops id={trendId} color="#3b82f6" viewport />
          <ChartGradientStops id={`${trendId}-area`} color="#3b82f6" direction="vertical" fade />
        </defs>
        <XAxis dataKey="date" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }} />
        <YAxis tickFormatter={v => `${v}%`} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }} />
        <Tooltip formatter={value => [`${fmt(value)}%`, 'Atingimento']} itemStyle={{ color: 'hsl(var(--foreground))' }}
          contentStyle={{ background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', borderColor: 'hsl(var(--border))', borderRadius: 12 }} />
        <Area type="monotone" dataKey="rate" dot={{ r: 3, fill: '#3b82f6', stroke: '#3b82f6' }} activeDot={{ r: 4, fill: '#3b82f6' }} connectNulls={false}
          stroke={`url(#${trendId})`} fill={`url(#${trendId}-area)`} fillOpacity={1} isAnimationActive={motion} />
      </AreaChart></ResponsiveContainer></div>
      <p className="mt-2 text-right text-xs text-muted-foreground">{attainmentLabel}: {pct == null ? '—' : `${fmt(pct)}%`}</p>
    </CardContent></Card>
    <Card className="rounded-2xl border-border/60 bg-card"><CardHeader><CardTitle className="text-sm">Paradas por motivo (min)</CardTitle></CardHeader><CardContent><Ring data={stops.length ? stops : [{ name: 'Sem paradas', value: 1, color: '#64748b' }]} label={fmt(stops.reduce((s, r) => s + r.value, 0))} sub="minutos" animated={motion} />{stops.length ? stops.map(stop => <div key={stop.name} className="mt-2 flex justify-between gap-2 text-xs"><span className="truncate text-muted-foreground">{stop.name}</span><span className="font-bold">{fmt(stop.value)} min</span></div>) : <p className="text-xs text-muted-foreground">Nenhuma parada registrada no período.</p>}</CardContent></Card>
  </div>;
}
