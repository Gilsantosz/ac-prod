import { useState } from 'react';
import LeoLogo from '@/components/ui/LeoLogo';

const fmt = value => value == null ? '—' : Number(value).toLocaleString('pt-BR', {maximumFractionDigits:3});
const pct = value => value == null ? '—' : `${Number(value).toLocaleString('pt-BR', {maximumFractionDigits:1})}%`;
const measured = row => row?.entries > 0 && !row.measurementPending;

export default function ReportProductionDashboard({summary, sectorName, periodLabel, saved = false, selectedUnit, onUnitChange, updatedAt, isFetching}) {
  const [localUnit, setLocalUnit] = useState('');
  const [cell, setCell] = useState('');
  const [status, setStatus] = useState('all');
  const [detail, setDetail] = useState('');
  const rows = summary?.byCell || [];
  const units = summary?.totalsByUnit || [];
  const requestedUnit = selectedUnit || localUnit;
  const unit = units.find(row=>row.metric_unit===requestedUnit) || units.find(measured) || units[0];
  const unitRows = rows.filter(row=>row.metric_unit===unit?.metric_unit);
  const selectedCell = unitRows.some(row=>row.cell===cell) ? cell : '';
  const scoped = selectedCell ? unitRows.filter(row=>row.cell===selectedCell) : unitRows;
  const current = selectedCell ? scoped[0] : unit;
  const attainment = measured(current) ? current?.efficiencyTarget : null;
  const visible = scoped.filter(row=>status==='all' || (status==='measured' ? measured(row) : measured(row)&&row.efficiencyTarget!=null&&(status==='met'?row.efficiencyTarget>=100:row.efficiencyTarget<100)));
  const scale = Math.min(200,Math.max(125,...visible.map(row=>measured(row)&&Number.isFinite(row.efficiencyTarget)?row.efficiencyTarget:0)));
  const ringValue = Math.max(0,Math.min(100,attainment || 0));
  const green = attainment>=100;
  const currentDetail = visible.find(row=>row.id===detail || `${row.cell}:${row.metric_unit}`===detail);
  const selectClass = 'h-10 min-w-0 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground';
  return <section aria-label="Painel interativo de produção e metas" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-4 bg-[#00522d] p-5 text-white">
      <div className="flex min-w-0 items-center gap-3"><LeoLogo size="lg"/><div><p className="text-sm font-semibold text-[#ffed00]">Leo Flow · Leo Madeiras</p><h2 className="text-xl font-bold">Painel de produção e metas</h2><p className="mt-1 text-xs text-white/80">{sectorName} · {periodLabel}</p></div></div>
      <p role="status" className="text-xs text-white/80">{saved?'Relatório enviado · dados preservados':isFetching?'Atualizando indicadores…':updatedAt?`Dados atualizados às ${new Date(updatedAt).toLocaleTimeString('pt-BR')}`:'Dados do período selecionado'}</p>
    </div>
    <div className="space-y-5 p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="min-w-0 space-y-1 text-xs font-medium">Unidade do painel<select aria-label="Unidade do painel" className={selectClass} value={unit?.metric_unit || ''} onChange={e=>{(onUnitChange || setLocalUnit)(e.target.value);setCell('');setDetail('');}}>{units.map(row=><option key={row.metric_unit} value={row.metric_unit}>{row.unitLabel}</option>)}</select></label>
        <label className="min-w-0 space-y-1 text-xs font-medium">Célula do painel<select aria-label="Célula do painel" className={selectClass} value={selectedCell} onChange={e=>{setCell(e.target.value);setDetail('');}}><option value="">Todas as células da unidade</option>{unitRows.map(row=><option key={row.id || row.cell} value={row.cell}>{row.cell}</option>)}</select></label>
        <label className="min-w-0 space-y-1 text-xs font-medium">Exibir comparativos<select aria-label="Exibir comparativos" className={selectClass} value={status} onChange={e=>{setStatus(e.target.value);setDetail('');}}><option value="all">Todas as células</option><option value="measured">Com medição</option><option value="below">Abaixo da meta</option><option value="met">Meta atingida</option></select></label>
      </div>
      <div aria-live="polite" className="grid gap-3 sm:grid-cols-3">
        <Metric label="Produzido no painel" value={measured(current)?fmt(current.realized):'—'} note={measured(current)?unit?.unitLabel:current?.measurementPending?'Medição física pendente':'Sem apontamentos'}/>
        <Metric label="Meta no painel" value={fmt(current?.target)} note={unit?.unitLabel}/>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background p-4"><div><p className="text-xs text-muted-foreground">Atingimento no painel</p><p data-dashboard-metric="Atingimento no painel" className="mt-1 text-2xl font-bold">{pct(attainment)}</p><p className="text-xs text-muted-foreground">{selectedCell || 'Total da unidade'}</p></div><svg role="img" aria-label={`Atingimento ${pct(attainment)}`} viewBox="0 0 100 100" className="h-20 w-20 shrink-0 -rotate-90"><circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" strokeWidth="9" className="text-muted"/><circle cx="50" cy="50" r="40" fill="none" strokeWidth="9" strokeDasharray={`${ringValue*2.51327} 251.327`} className={`${green?'stroke-emerald-500':'stroke-amber-500'} transition-all duration-500 motion-reduce:transition-none`}/></svg></div>
      </div>
      <div><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Comparativos por célula · {unit?.unitLabel}</h3><p className="text-xs text-muted-foreground">Traço azul: 100% · Toque na célula para detalhes</p></div>
        <div className="space-y-2">{visible.map(row=>{
          const known=measured(row),rate=known?row.efficiencyTarget:null,key=row.id || `${row.cell}:${row.metric_unit}`;
          return <button type="button" key={key} aria-label={`Detalhes de ${row.cell} em ${row.unitLabel}`} aria-expanded={detail===key} onClick={()=>setDetail(detail===key?'':key)} className="w-full rounded-xl border border-border bg-background p-4 text-left transition-colors hover:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            <div className="flex items-center justify-between gap-3"><span className="min-w-0 break-words text-sm font-semibold">{row.cell}</span><strong className={`shrink-0 text-lg ${rate==null?'text-muted-foreground':rate>=100?'text-emerald-600 dark:text-emerald-400':'text-amber-600 dark:text-amber-400'}`}>{pct(rate)}</strong></div>
            <p className="mt-1 text-xs text-muted-foreground">Produzido {known?fmt(row.realized):row.measurementPending?'medição pendente':'sem apontamentos'} · Meta {fmt(row.target)} {row.unitLabel}</p>
            {rate!=null&&Number.isFinite(rate)?<div role="img" aria-label={`Barra de ${row.cell}: ${pct(rate)}, meta 100%`} className="relative mt-3 h-2 rounded-full bg-muted"><div className={`h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${rate>=100?'bg-emerald-500':'bg-amber-500'}`} style={{width:`${Math.max(0,Math.min(scale,rate))/scale*100}%`}}/><span className="absolute -top-1 h-4 w-0.5 bg-blue-500" style={{left:`${100/scale*100}%`}}/></div>:<p className="mt-2 text-xs text-muted-foreground">{row.measurementPending?'Medição física pendente':!known?'Sem apontamentos':'Sem meta comparável completa'}</p>}
            {rate>200&&<p className="mt-2 text-xs text-muted-foreground">Barra limitada a 200%; percentual real exibido.</p>}
          </button>;
        })}{!visible.length&&<p role="status" className="rounded-xl bg-muted p-4 text-sm">Nenhuma célula corresponde a este filtro.</p>}</div>
      </div>
      {currentDetail&&<div role="region" aria-label={`Detalhamento de ${currentDetail.cell}`} className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm"><h3 className="font-semibold">{currentDetail.cell} · {currentDetail.unitLabel}</h3><p className="mt-2">Produzido: {measured(currentDetail)?fmt(currentDetail.realized):'sem medição'} · Meta: {fmt(currentDetail.target)} · Saldo: {measured(currentDetail)?fmt(currentDetail.differenceTarget):'—'}</p><p className="mt-1 text-xs text-muted-foreground">{currentDetail.entries || 0} apontamentos · {currentDetail.measurementPending?'medição física pendente':'medição confirmada quando há apontamentos'}</p></div>}
      <p className="text-xs text-muted-foreground">Os indicadores seguem a unidade e a célula selecionadas. O filtro de comparativos altera apenas a lista. Unidades diferentes permanecem separadas; ausência de apontamentos não representa produção zero.</p>
    </div>
  </section>;
}
function Metric({label,value,note}) {return <div className="rounded-xl border border-border bg-background p-4"><p className="text-xs text-muted-foreground">{label}</p><p data-dashboard-metric={label} className="mt-1 text-2xl font-bold">{value}</p><p className="text-xs text-muted-foreground">{note}</p></div>;}
