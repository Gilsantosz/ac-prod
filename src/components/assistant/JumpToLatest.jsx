import { ArrowDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import ThinkingDots from './ThinkingDots';

/** Botão que leva à última resposta e avisa quando o Copilot está trabalhando fora da vista. */
export default function JumpToLatest({ away, loading, unseen, onClick, className }) {
  if (!away) return null;
  const label = loading ? 'Copilot trabalhando' : unseen ? 'Nova resposta' : '';
  return (
    <button type="button" onClick={onClick} aria-label={label ? `${label} · ir para a última mensagem` : 'Ir para a última mensagem'}
      className={cn('pointer-events-auto inline-flex h-9 items-center justify-center gap-2 rounded-full border border-border bg-card text-xs font-semibold text-foreground shadow-lg transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', label ? 'px-3.5' : 'w-9', className)}>
      {loading && <ThinkingDots />}
      {label}
      <ArrowDown aria-hidden="true" className="h-4 w-4" />
    </button>
  );
}
