import { Card } from '@/components/ui/card';
import { specialCategoryItems } from '@/lib/lotSeparationForecast';

/** Quantidades de peças especiais do pedido na Integridade do Lote. */
export default function LotSpecialPiecesCard({ special, loading = false, error = null }) {
  if (error) return <Card className="border-border/60 p-4 text-xs text-muted-foreground">🧩 Peças especiais indisponíveis agora.</Card>;
  if (loading && !special) return <Card className="border-border/60 p-4 text-xs text-muted-foreground">🧩 Carregando peças especiais…</Card>;
  const total = Number(special?.special_quantity || 0);
  if (!total) return <Card className="border-border/60 p-4 text-xs text-muted-foreground">🧩 Este pedido não tem peças especiais.</Card>;
  const pending = Number(special.special_pending_quantity || 0);
  const replacementPending = Number(special.replacement_special_pending_quantity || 0);
  const normalPending = Number(special.normal_pending_quantity || 0);
  const categories = specialCategoryItems(special.categories);
  return (
    <Card className="border-amber-500/30 bg-amber-500/[0.04] p-4" aria-label="Peças especiais do pedido">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-bold uppercase tracking-wider text-amber-700">🧩 Peças especiais</h4>
        <p className="text-xs text-muted-foreground">
          <strong className="text-lg font-extrabold text-amber-800">{total}</strong> no pedido ·{' '}
          <strong className={pending ? 'text-amber-700' : 'text-emerald-700'}>{pending ? `${pending} pendentes` : 'todas prontas'}</strong>
          {replacementPending > 0 && <> · {replacementPending} em reposição</>}
        </p>
      </div>
      {categories.length > 0 && (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {categories.map(item => (
            <li key={item.code} className="rounded-lg border border-border/60 bg-card px-3 py-2 text-xs">
              <span className="block text-muted-foreground">{item.label}</span>
              <strong className="text-foreground">{item.quantity}</strong>
              <span className={item.pending ? 'text-amber-700' : 'text-emerald-700'}>{item.pending ? ` · ${item.pending} pend.` : ' · ok'}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[11px] text-muted-foreground">
        {normalPending === 0 && pending > 0
          ? '✅ As peças normais já estão prontas: o pedido pode ser separado e completado com as especiais depois.'
          : `Peças normais pendentes: ${normalPending}. Classificação igual à da Consulta de Lotes e Pedidos.`}
      </p>
    </Card>
  );
}
