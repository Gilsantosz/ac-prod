import { useEffect, useState } from 'react';
import { Lightbulb, ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';

export default function PageInsightsButton({ title, contextLabel, revision, generate, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [error, setError] = useState(false);
  useEffect(() => { setOpen(false); setItems([]); setError(false); }, [revision]);
  const onOpenChange = (next) => {
    if (next) {
      try { setItems(generate()); setError(false); }
      catch { setItems([]); setError(true); }
    } else setItems([]);
    setOpen(next);
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled} className="gap-2 shrink-0"><Lightbulb className="h-4 w-4" />Gerar insights</Button></DialogTrigger>
    <DialogContent className="sm:max-w-3xl">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{contextLabel}. Análise dos dados disponíveis no momento da geração.</DialogDescription></DialogHeader>
      {error ? <p role="alert" className="text-sm text-destructive">Não foi possível gerar os insights. Feche a janela e tente novamente.</p> : <div className="grid gap-3 sm:grid-cols-2">
        {items.map(item => <article key={item.id} className="rounded-xl border border-border/60 bg-secondary/10 p-4">
          <h3 className="font-semibold text-sm">{item.title}</h3>
          <p className="text-sm leading-relaxed mt-2">{item.evidence}</p>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground"><ArrowUpRight className="inline h-3.5 w-3.5 mr-1" /><strong>Próxima verificação: </strong>{item.action}</p>
        </article>)}
      </div>}
    </DialogContent>
  </Dialog>;
}
