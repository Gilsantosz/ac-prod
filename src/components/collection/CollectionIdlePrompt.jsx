import { useEffect, useState } from 'react';
import { Clock3, PauseCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { collectionIdleState, IDLE_PROMPT_MINUTES, IDLE_SNOOZE_MINUTES } from '@/lib/collectionIdle';

/**
 * Aviso não bloqueante: o posto está sem bipagem há alguns minutos. Não abre
 * modal nem rouba o foco do leitor; o operador escolhe registrar a parada.
 */
export default function CollectionIdlePrompt({ lastActivityAt, blocked = false, thresholdMinutes = IDLE_PROMPT_MINUTES, onRegister }) {
  const [now, setNow] = useState(() => Date.now());
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  // Uma nova leitura encerra o adiamento: a próxima pausa é outra parada.
  useEffect(() => { setSnoozedUntil(0); setNow(Date.now()); }, [lastActivityAt]);
  const { visible, minutes } = collectionIdleState({ now, lastActivityAt, snoozedUntil, blocked, thresholdMinutes });
  if (!visible) return null;
  return (
    <div role="status" aria-live="polite" aria-label="Posto sem bipagem"
      className="flex flex-col gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 md:flex-row md:items-center md:justify-between">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300"><Clock3 className="h-5 w-5" aria-hidden="true" /></span>
        <div>
          <p className="text-sm font-bold text-foreground">Sem bipagem há {minutes} min. Foi uma parada?</p>
          <p className="text-xs text-muted-foreground">Registrar o motivo mostra a perda real no OEE e na Central do Turno. Se foi só uma pausa no fluxo, ignore.</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button type="button" size="sm" className="gap-2 bg-amber-600 text-white hover:bg-amber-700"
          onMouseDown={event => event.preventDefault()}
          onClick={() => onRegister?.(new Date(Number(lastActivityAt)).toISOString())}>
          <PauseCircle className="h-4 w-4" aria-hidden="true" />Registrar parada
        </Button>
        <Button type="button" size="sm" variant="outline" onMouseDown={event => event.preventDefault()}
          onClick={() => setSnoozedUntil(Date.now() + IDLE_SNOOZE_MINUTES * 60_000)}>
          Não foi parada
        </Button>
      </div>
    </div>
  );
}
