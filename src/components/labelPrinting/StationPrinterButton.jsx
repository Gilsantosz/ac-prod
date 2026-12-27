import { lazy, Suspense, useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useStationPrinter } from '@/hooks/useStationPrinter';
import { feedLabel, stationPrinterName } from '@/lib/labelPrinting/stationPrinter';

const StationPrinterDialog = lazy(() => import('./StationPrinterDialog'));

/** Mostra a impressora padrão deste computador e abre a configuração. */
export default function StationPrinterButton({ className = '' }) {
  const choice = useStationPrinter();
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}
      className={`h-9 gap-1.5 rounded-xl ${choice ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/40 text-amber-700 dark:text-amber-300'} ${className}`}>
      <Printer className="h-4 w-4" />
      {choice ? <>Impressora: {stationPrinterName(choice)} · {feedLabel(choice.feedOrientation)}</> : 'Impressora: usar PDF · configurar'}
    </Button>
    {open && <Suspense fallback={null}><StationPrinterDialog open onOpenChange={setOpen} /></Suspense>}
  </>;
}
