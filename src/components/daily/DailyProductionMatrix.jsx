import { useId, useState } from 'react';
import { ArrowLeftRight, BarChart3, ChevronDown, ChevronUp, Factory, Settings, Target, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CellLabel, DailyTableTitle, ShiftHeading, UnitBadge } from './DailyTableElements';

const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const metrics = [
  { label: 'Cap.', name: 'Capacidade', Icon: Settings, tone: 'text-slate-500 dark:text-slate-400' },
  { label: 'Meta', name: 'Meta vigente', Icon: Target, tone: 'text-red-500 dark:text-red-400' },
  { label: 'Real.', name: 'Produzido', Icon: Factory, tone: 'text-slate-600 dark:text-slate-300' },
  { label: 'Dif. meta', name: 'Diferença da meta', Icon: ArrowLeftRight, tone: 'text-slate-500 dark:text-slate-400' },
  { label: 'Ating.', name: 'Atingimento', Icon: TrendingUp, tone: 'text-red-500 dark:text-red-400' },
];

function Values({ bucket = {}, total = false }) {
  const base = cn('whitespace-nowrap px-2 py-2.5 text-right tabular-nums', total && 'bg-blue-50/80 dark:bg-blue-950/40');
  return <>
    <TableCell className={cn(base, 'border-l border-border/50', total && 'border-blue-300 dark:border-blue-700')}>{fmt(bucket.capacity)}</TableCell>
    <TableCell className={cn(base, 'font-bold text-blue-600 dark:text-blue-400')}>{fmt(bucket.target)}</TableCell>
    <TableCell className={cn(base, 'font-bold text-foreground')}>{fmt(bucket.realized)}</TableCell>
    <TableCell className={cn(base, bucket.differenceTarget == null ? 'text-muted-foreground' : bucket.differenceTarget < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400')}>{fmt(bucket.differenceTarget)}</TableCell>
    <TableCell className={cn(base, bucket.efficiencyTarget == null ? 'text-muted-foreground' : bucket.efficiencyTarget >= 100 ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'text-foreground')}>{bucket.efficiencyTarget == null ? '—' : `${fmt(bucket.efficiencyTarget)}%`}</TableCell>
  </>;
}

export default function DailyProductionMatrix({ rows = [], shifts = ['1º Turno', '2º Turno', '3º Turno'] }) {
  const [expanded, setExpanded] = useState(true);
  const id = useId();
  const visible = expanded ? rows : rows.slice(0, 3);
  return <Card role="region" aria-labelledby={`${id}-title`} className="min-w-0 overflow-hidden rounded-2xl border-border/60 bg-card shadow-sm backdrop-blur-none transition-none hover:translate-y-0 hover:shadow-sm">
    <CardHeader className="border-b border-border/40 px-4 py-4 sm:px-5"><DailyTableTitle id={`${id}-title`}>Produção por célula, turno e unidade</DailyTableTitle></CardHeader>
    <CardContent className="p-0">
      <Table tabIndex={0} id={`${id}-table`} aria-label="Produção por célula, turno e unidade" className="text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
        <TableHeader><TableRow className="border-border/50 hover:bg-transparent">
          <TableHead scope="col" rowSpan={2} className="sticky left-0 z-20 w-40 min-w-40 max-w-40 bg-slate-50 px-3 font-bold text-slate-600 dark:bg-zinc-900 dark:text-slate-300">Área / célula</TableHead>
          <TableHead scope="col" rowSpan={2} className="w-20 min-w-20 bg-slate-50 text-center font-bold text-slate-600 dark:bg-zinc-900 dark:text-slate-300">Unid.</TableHead>
          {shifts.map(shift => <ShiftHeading key={shift} scope="colgroup" shift={shift} colSpan={5} />)}
          <TableHead scope="colgroup" colSpan={5} className="border-l border-blue-300 bg-blue-900 text-center font-bold text-white dark:border-blue-700 dark:bg-blue-900"><span className="inline-flex items-center gap-2 text-sm"><BarChart3 aria-hidden="true" className="size-5" />Total</span></TableHead>
        </TableRow><TableRow className="border-border/50 hover:bg-transparent">
          {[...shifts, 'Total'].flatMap(shift => metrics.map(({ label, name, Icon, tone }, index) => <TableHead scope="col" key={`${shift}-${label}`} className={cn('h-14 min-w-12 px-1 text-center text-xs font-semibold text-slate-600 dark:text-slate-300', index === 0 && 'border-l border-border/50', shift === 'Total' ? 'bg-blue-50 dark:bg-blue-950/50' : 'bg-slate-50/70 dark:bg-zinc-900/70')}>
            <span className="flex flex-col items-center gap-1" title={name}><Icon aria-hidden="true" className={cn('size-4', tone)} /><span aria-hidden="true" className="whitespace-nowrap">{label}</span><span className="sr-only">{`${shift} · ${name}`}</span></span>
          </TableHead>))}
        </TableRow></TableHeader>
        <TableBody>{visible.length ? visible.map((row, index) => <TableRow key={`${row.cell}-${row.metric_unit}`} className="group border-border/30 odd:bg-card even:bg-slate-50/70 hover:bg-blue-50/50 dark:even:bg-zinc-900/50 dark:hover:bg-blue-950/20">
          <TableHead scope="row" className={cn('sticky left-0 z-10 w-40 min-w-40 max-w-40 px-3 py-2 text-xs', index % 2 ? 'bg-slate-50 dark:bg-zinc-900' : 'bg-card')}><CellLabel cell={row.cell} /></TableHead>
          <TableCell className="text-center"><UnitBadge>{row.unitLabel}</UnitBadge></TableCell>
          {shifts.map(shift => <Values key={shift} bucket={row.shifts?.[shift]} />)}<Values bucket={row.total} total />
        </TableRow>) : <TableRow><TableCell colSpan={shifts.length * 5 + 7} className="px-4 py-8 text-center text-pretty text-muted-foreground">Nenhum lançamento ou meta registrado para o período. Selecione outra data ou ajuste os filtros do resumo.</TableCell></TableRow>}</TableBody>
      </Table>
    </CardContent>
    {rows.length > 3 && <div className="border-t border-border/40 px-4 py-3 text-center"><Button size="sm" variant="outline" aria-controls={`${id}-table`} aria-expanded={expanded} className="gap-2 rounded-lg border-blue-200 text-blue-900 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-200 dark:hover:bg-blue-950" onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronUp aria-hidden="true" className="size-4" /> : <ChevronDown aria-hidden="true" className="size-4" />}{expanded ? 'Recolher detalhes por célula' : 'Ver detalhes por célula'}</Button></div>}
  </Card>;
}
