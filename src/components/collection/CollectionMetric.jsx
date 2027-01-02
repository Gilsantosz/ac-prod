/** Cartão de indicador do lote: o mesmo na tela de Coleta e no Modo Foco. */
export default function CollectionMetric({ icon: Icon, label, value, caption, tone }) {
  return <div className="lf-operation-kpi flex items-start gap-3 rounded-lg border border-border/60 bg-card p-3">
    <span className={`lf-kpi-icon ${tone}`}><Icon className="h-5 w-5" /></span>
    <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-black tabular-nums">{typeof value === 'number' ? value.toLocaleString('pt-BR') : value}</p><p className="mt-1 text-[10px] text-muted-foreground">{caption}</p></div>
  </div>;
}
