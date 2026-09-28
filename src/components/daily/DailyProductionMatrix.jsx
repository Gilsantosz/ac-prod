import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
function Values({ bucket = {}, total = false }) {
  const style = total ? 'bg-primary/5' : '';
  return <>
    <TableCell className={`border-l border-border/40 text-right ${style}`}>{fmt(bucket.capacity)}</TableCell>
    <TableCell className={`text-right font-bold text-blue-600 dark:text-blue-400 ${style}`}>{fmt(bucket.target)}</TableCell>
    <TableCell className={`text-right font-bold ${style}`}>{fmt(bucket.realized)}</TableCell>
    <TableCell className={`text-right ${style} ${bucket.differenceTarget == null ? 'text-muted-foreground' : bucket.differenceTarget < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{fmt(bucket.differenceTarget)}</TableCell>
    <TableCell className={`text-right ${style}`}>{bucket.efficiencyTarget == null ? '—' : `${fmt(bucket.efficiencyTarget)}%`}</TableCell>
  </>;
}
export default function DailyProductionMatrix({ rows = [], shifts = ['1º Turno', '2º Turno', '3º Turno'] }) {
  const [expanded, setExpanded] = useState(true);
  const visible = expanded ? rows : rows.slice(0, 3);
  return <Card className="overflow-hidden rounded-2xl border-border/60 bg-card"><CardHeader className="border-b border-border/40 pb-3"><CardTitle className="text-base font-bold">Produção por célula, turno e unidade</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><Table aria-label="Produção por célula, turno e unidade" className="text-xs"><TableHeader className="bg-secondary/40"><TableRow>
    <TableHead rowSpan={2} className="min-w-[150px]">Área / célula</TableHead><TableHead rowSpan={2}>Unid.</TableHead>{shifts.map(shift => <TableHead key={shift} colSpan={5} className="border-l border-border/40 text-center font-bold">{shift}</TableHead>)}<TableHead colSpan={5} className="border-l border-border/40 bg-primary/5 text-center font-bold">Total</TableHead>
  </TableRow><TableRow>{[...shifts, 'Total'].flatMap(shift => ['Cap.', 'Meta', 'Real.', 'Dif. meta', 'Ating.'].map((label, i) => <TableHead key={`${shift}-${label}`} className={`text-right ${i === 0 ? 'border-l border-border/40' : ''}`}>{label}</TableHead>))}</TableRow></TableHeader><TableBody>{visible.length ? visible.map(row => <TableRow key={`${row.cell}-${row.metric_unit}`}><TableCell className="font-bold">{row.cell}</TableCell><TableCell className="text-muted-foreground">{row.unitLabel}</TableCell>{shifts.map(shift => <Values key={shift} bucket={row.shifts?.[shift]} />)}<Values bucket={row.total} total /></TableRow>) : <TableRow><TableCell colSpan={shifts.length * 5 + 7} className="py-8 text-center text-muted-foreground">Nenhum lançamento ou meta registrado para o período.</TableCell></TableRow>}</TableBody></Table></CardContent>
    {rows.length > 3 && <div className="border-t border-border/40 p-2 text-center"><Button size="sm" variant="ghost" onClick={() => setExpanded(!expanded)}>{expanded ? 'Recolher detalhes por célula' : 'Ver detalhes por célula'}</Button></div>}
  </Card>;
}
