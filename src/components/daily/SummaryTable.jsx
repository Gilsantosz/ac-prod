import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export default function SummaryTable({ title, rows = [], keyField = 'cell', keyLabel = 'Célula' }) {
  const [expanded, setExpanded] = useState(false);
  const active = rows.filter(r => r.entries > 0 || r.target != null || r.capacity > 0);
  const visible = expanded ? active : active.slice(0, 7);
  const allMet = active.length > 0 && active.every(r => r.comparable && r.entries > 0 && r.realized >= r.target);
  return <Card className="overflow-hidden rounded-2xl border-border/60 bg-card"><CardHeader className="border-b border-border/40 pb-3"><CardTitle className="text-sm font-bold">{title}</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><Table className="text-xs"><TableHeader className="bg-secondary/40"><TableRow>{[keyLabel, 'Unidade', 'Meta vigente', 'Produzido', 'Atingimento', 'Paradas (min)'].map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{visible.length ? visible.map(r => <TableRow key={r.id}>
    <TableCell className="font-bold">{r[keyField]}</TableCell><TableCell>{r.unitLabel}</TableCell><TableCell>{fmt(r.target)}</TableCell><TableCell>{fmt(r.realized ?? r.produced)}</TableCell><TableCell>{r.efficiencyTarget == null ? '—' : `${fmt(r.efficiencyTarget)}%`}</TableCell><TableCell>{fmt(r.downtime)}</TableCell>
  </TableRow>) : <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Nenhum registro de produção ou meta para os filtros selecionados.</TableCell></TableRow>}</TableBody></Table></CardContent>
    {allMet && <p className="m-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">Todas as células/turnos comparáveis deste quadro atingiram a meta.</p>}
    {active.length > 7 && <div className="p-2 text-center"><Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>{expanded ? 'Ver menos' : 'Ver mais'}</Button></div>}
  </Card>;
}
