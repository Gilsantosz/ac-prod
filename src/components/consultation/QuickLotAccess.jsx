import { ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import LotProgress from '@/components/lots/LotProgress';
import LotLoadsSummary from '@/components/consultation/LotLoadsSummary';

export default function QuickLotAccess({ options = [], current, expanded = true, onToggle, loading, error, onChoose, onRetry, renderActions, progressById = null, loadsById = null, onOpenLoad }) {
  const lots = current && !options.some(lot => lot.id === current.id)
    ? [current, ...options] : options.map(lot => lot.id === current?.id ? { ...lot, ...current } : lot);
  return <section aria-label="Acesso rápido aos lotes" className="mt-4 space-y-2 border-t border-border/60 pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs font-semibold text-muted-foreground">Acesso rápido aos lotes</p>
      {onToggle && <button type="button" aria-expanded={expanded} onClick={onToggle}
        className="min-h-9 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {expanded ? 'Ocultar outros lotes' : 'Mostrar outros lotes'}
      </button>}
    </div>
    <div className="block1-lot-cards">{lots.map(lot => {
      const selected = lot.id === current?.id;
      const progress = progressById?.[lot.id] || null;
      return <article key={lot.id} className={cn('block1-lot-card', selected && 'block1-lot-card-current')}><button type="button" aria-pressed={selected}
        aria-label={`Lote ${lot.code || 'atual'}${selected ? ' · em visualização' : lots.filter(item => item.code === lot.code).length > 1 && lot.context ? ` ${lot.context}` : ''}`}
        title={lot.context || lot.description || `Lote ${lot.code || 'atual'}`}
        onClick={() => !selected && onChoose(lot)}
        className={cn('min-w-24 rounded-xl border px-3 py-2 text-left text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          selected ? 'border-blue-600 bg-blue-50 text-blue-950 ring-1 ring-blue-500 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-100' : 'border-border bg-background hover:border-primary/60 hover:bg-muted/50')}>
        <span className="flex items-center justify-between gap-3 font-mono text-sm font-bold tabular-nums">{lot.code || 'Lote atual'}{selected ? <CheckCircle2 aria-hidden="true" className="size-3.5"/> : <ArrowUpRight aria-hidden="true" className="size-3.5"/>}</span>
        {progress ? <span className="block1-lot-progress"><LotProgress lot={progress} /></span> : <>
        <span className="block1-lot-client">{lot.client || lot.context || lot.description || 'Informações disponíveis ao consultar'}</span>
        <span className="block1-lot-state">{selected ? lot.status || 'Em visualização' : 'Disponível para consulta'}</span></>}
        <span className={cn('mt-0.5 block text-[10px]',selected ? 'font-semibold' : 'text-muted-foreground')}>{selected ? 'Em visualização' : 'Abrir lote'}</span>
      </button>{loadsById?.[lot.id] && <LotLoadsSummary lotCode={lot.code || 'atual'} summary={loadsById[lot.id]} onOpenLoad={onOpenLoad} />}
      {renderActions && <div className="block1-lot-actions">{renderActions(lot)}</div>}</article>;
    })}</div>
    {loading && !options.length && <p role="status" className="text-xs text-muted-foreground">Carregando atalhos de lotes…</p>}
    {error && <p className="text-xs text-muted-foreground">Não foi possível carregar os atalhos. <button type="button" className="font-semibold underline" onClick={onRetry}>Tentar carregar atalhos</button></p>}
  </section>;
}
