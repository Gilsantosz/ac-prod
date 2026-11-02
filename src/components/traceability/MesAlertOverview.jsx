import { BellRing, Layers3, ArrowRight, AlertCircle, CheckCircle2 } from 'lucide-react';
import { countAlerts, retentionLotSummary } from '@/lib/mesAlertsDashboard';

const number = value => value.toLocaleString('pt-BR');

export default function MesAlertOverview({ summary, ready, onRetentions, onLot, variant }) {
  const lots = ready ? retentionLotSummary(summary) : [];
  const pieces = lots.reduce((sum, lot) => sum + lot.pieces, 0);
  const groups = lots.reduce((sum, lot) => sum + lot.groups, 0);
  return <section aria-label="Resumo das peças e alertas" className={variant === 'reference' ? 'mes-operational-overview space-y-3' : 'space-y-3'}>
    {variant === 'reference' ? <div className="mes-kpi-grid">
      <div className="mes-kpi" data-tone="rose"><span className="mes-kpi-icon"><BellRing /></span><span className="mes-kpi-content"><span className="mes-kpi-label">Alertas no recorte</span><strong>{ready ? number(countAlerts(summary)) : '—'}</strong></span><span className="mes-kpi-caption">Ocorrências de todas as páginas</span></div>
      <div className="mes-kpi" data-tone="rose"><span className="mes-kpi-icon"><AlertCircle /></span><span className="mes-kpi-content"><span className="mes-kpi-label">Críticos</span><strong>{ready ? number(countAlerts(summary.filter(alert => alert.severity === 'critical'))) : '—'}</strong></span><span className="mes-kpi-caption">No recorte selecionado</span></div>
      <button type="button" disabled={!ready} onClick={onRetentions} className="mes-kpi" data-tone="violet"><span className="mes-kpi-icon"><Layers3 /></span><span className="mes-kpi-content"><span className="mes-kpi-label">Peças retidas<span className="sr-only"> em alertas ativos</span></span><strong>{ready ? number(pieces) : '—'}</strong></span><span className="mes-kpi-caption">{ready ? `${number(groups)} grupos de retenção` : 'Consultando resumo…'} · Ver retenções</span></button>
      <div className="mes-kpi" data-tone="green"><span className="mes-kpi-icon"><CheckCircle2 /></span><span className="mes-kpi-content"><span className="mes-kpi-label">Resolvidos</span><strong>{ready ? number(countAlerts(summary.filter(alert => alert.resolved === true))) : '—'}</strong></span><span className="mes-kpi-caption">No recorte selecionado</span></div>
    </div> : <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex items-start gap-3 rounded-2xl border border-border/60 bg-card p-4">
        <BellRing className="h-5 w-5 shrink-0 text-rose-600" />
        <div><p className="text-xs font-semibold text-muted-foreground">Alertas no recorte</p><p className="mt-1 text-2xl font-bold text-foreground">{ready ? number(countAlerts(summary)) : '—'}</p><p className="mt-1 text-xs text-muted-foreground">Ocorrências registradas, incluindo grupos de peças.</p></div>
      </div>
      <button type="button" disabled={!ready} onClick={onRetentions} className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-left hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary dark:border-amber-900 dark:bg-amber-950/20 dark:hover:bg-amber-950/40">
        <Layers3 className="h-5 w-5 shrink-0 text-amber-600" />
        <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-muted-foreground">Peças retidas em alertas ativos</p><p className="mt-1 text-2xl font-bold text-foreground">{ready ? number(pieces) : '—'}</p><p className="mt-1 text-xs text-muted-foreground">{ready ? `${number(groups)} grupos de retenção` : 'Consultando o resumo completo…'} · Ver retenções</p></div><ArrowRight className="h-4 w-4 shrink-0 text-amber-700" />
      </button>
    </div>}
    <p className="text-xs text-muted-foreground">Os totais respeitam os filtros e suas células autorizadas e incluem todas as páginas. A quantidade informada nas retenções pode conter a mesma peça em mais de um grupo.</p>
    {ready && lots.length > 0 && <div className="rounded-2xl border border-border/60 bg-card p-3">
      <p className="mb-2 text-xs font-semibold text-foreground">Retenções por lote geral · clique para ver os pedidos e as etapas</p>
      <div className="flex flex-wrap gap-2">
        {lots.map(lot => <button key={lot.code} type="button" onClick={() => onLot(lot.code)} className="min-w-0 rounded-xl border border-border bg-muted/30 px-3 py-2 text-left text-xs hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><span className="block font-semibold text-foreground">{lot.code && lot.code !== 'Avulso' && lot.code !== 'N/A' ? `Lote ${lot.code}` : 'Peças avulsas'}</span><span className="text-muted-foreground">{number(lot.pieces)} peças · {number(lot.groups)} grupos</span></button>)}
      </div>
    </div>}
  </section>;
}
