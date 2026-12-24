import { useId, useState } from 'react';
import { ChevronDown, ChevronUp, Factory, Pause, Target, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CellLabel, DailyTableTitle, ShiftLabel, UnitBadge } from './DailyTableElements';

const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const metrics = [
  { label: 'Meta vigente', Icon: Target, tone: 'text-red-500 dark:text-red-400' },
  { label: 'Produzido', Icon: Factory, tone: 'text-slate-600 dark:text-slate-300' },
  { label: 'Atingimento', Icon: TrendingUp, tone: 'text-red-500 dark:text-red-400' },
  { label: 'Paradas (min)', Icon: Pause, tone: 'text-orange-600 dark:text-orange-400' },
];

export default function SummaryTable({ title, rows = [], keyField = 'cell', keyLabel = 'Célula', note = '' }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const byShift = keyField === 'shift';
  const active = rows.filter(r => r.entries > 0 || r.target != null || r.capacity > 0);
  const visible = expanded ? active : active.slice(0, 7);
  const allMet = active.length > 0 && active.every(r => r.comparable && r.entries > 0 && r.realized >= r.target);
  return <Card role="region" aria-labelledby={`${id}-title`} className="min-w-0 overflow-hidden rounded-2xl border-border/60 bg-card shadow-sm backdrop-blur-none transition-none hover:translate-y-0 hover:shadow-sm">
    <CardHeader className="border-b border-border/40 px-4 py-4 sm:px-5"><DailyTableTitle id={`${id}-title`} type={byShift ? 'shift' : 'cell'}>{title}</DailyTableTitle>{note && <p className="mt-2 text-pretty text-xs text-muted-foreground">{note}</p>}</CardHeader>
    <CardContent className="p-0"><Table tabIndex={0} id={`${id}-table`} aria-label={title} className="text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
      <TableHeader className="bg-slate-50 dark:bg-zinc-900"><TableRow className="border-border/40 hover:bg-transparent">
        <TableHead scope="col" className="min-w-32 px-3 font-bold text-slate-600 dark:text-slate-300">{keyLabel}</TableHead><TableHead scope="col" className="text-center font-bold text-slate-600 dark:text-slate-300">Unidade</TableHead>
        {metrics.map(({ label, Icon, tone }) => <TableHead scope="col" key={label} className="h-12 text-right text-xs font-semibold text-slate-600 dark:text-slate-300"><span className="inline-flex items-center justify-end gap-1.5"><Icon aria-hidden="true" className={cn('size-4 shrink-0', tone)} />{label}</span></TableHead>)}
      </TableRow></TableHeader>
      <TableBody>{visible.length ? visible.map(r => <TableRow key={r.id} className="border-border/30 odd:bg-card even:bg-slate-50/70 hover:bg-blue-50/50 dark:even:bg-zinc-900/50 dark:hover:bg-blue-950/20">
        <TableHead scope="row" className="px-3 py-2 text-xs">{byShift ? <ShiftLabel shift={r[keyField]} /> : <CellLabel cell={r[keyField]} />}</TableHead>
        <TableCell className="text-center"><UnitBadge>{r.unitLabel}</UnitBadge></TableCell>
        <TableCell className="text-right font-semibold tabular-nums text-blue-600 dark:text-blue-400">{fmt(r.target)}</TableCell>
        <TableCell className="text-right font-bold tabular-nums text-foreground">{fmt(r.realized ?? r.produced)}</TableCell>
        <TableCell className={cn('text-right tabular-nums', r.efficiencyTarget == null ? 'text-muted-foreground' : r.efficiencyTarget >= 100 ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'text-foreground')}>{r.efficiencyTarget == null ? '—' : `${fmt(r.efficiencyTarget)}%`}</TableCell>
        <TableCell className="text-right tabular-nums">{fmt(r.downtime)}</TableCell>
      </TableRow>) : <TableRow><TableCell colSpan={6} className="px-4 py-8 text-center text-pretty text-muted-foreground">Nenhum registro de produção ou meta para os filtros selecionados. Selecione outra data ou ajuste os filtros do resumo.</TableCell></TableRow>}</TableBody>
    </Table></CardContent>
    {allMet && <p className="m-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-pretty text-xs text-emerald-700 dark:text-emerald-300">Todas as células/turnos comparáveis deste quadro atingiram a meta.</p>}
    {active.length > 7 && <div className="border-t border-border/40 px-4 py-2 text-center"><Button variant="ghost" size="sm" aria-controls={`${id}-table`} aria-expanded={expanded} className="gap-2 font-semibold text-blue-600 dark:text-blue-400" onClick={() => setExpanded(!expanded)}>{expanded ? 'Ver menos' : 'Ver mais'}{expanded ? <ChevronUp aria-hidden="true" className="size-4" /> : <ChevronDown aria-hidden="true" className="size-4" />}</Button></div>}
  </Card>;
}
