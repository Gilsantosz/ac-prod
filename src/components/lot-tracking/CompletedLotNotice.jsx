import { Link } from 'react-router-dom';
import { Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function CompletedLotNotice({ code }) {
  const query = new URLSearchParams({ tab: 'history', ...(code ? { historySearch: code } : {}) });
  return <section role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-5 flex flex-wrap items-center justify-between gap-4">
    <div className="flex items-start gap-3"><Archive className="h-5 w-5 shrink-0 text-emerald-600" /><div>
      <h2 className="font-semibold">Produção {code ? `do lote ${code} ` : ''}concluída</h2>
      <p className="mt-1 text-sm text-muted-foreground">O lote saiu da rastreabilidade ativa. O registro e seus detalhes permanecem no histórico do PCP.</p>
    </div></div>
    <Button asChild variant="outline"><Link to={`/pcp?${query}`}>Abrir histórico do PCP</Link></Button>
  </section>;
}
