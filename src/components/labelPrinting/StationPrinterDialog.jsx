import { useCallback, useEffect, useState } from 'react';
import { Printer, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useStationPrinter } from '@/hooks/useStationPrinter';
import { createPrinterTestBitmap } from '@/lib/exportPieceLabels';
import { directPrintErrorMessage, isPrinterUnavailable, stationPrintClient } from '@/lib/labelPrinting/directPrint';
import {
  feedLabel, forgetStationPrinter, labelsToZpl, printDirect, saveStationPrinter, stationPrinterConnection,
} from '@/lib/labelPrinting/stationPrinter';

const radio = 'h-5 w-5 shrink-0 accent-primary';
const option = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border/60 px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5';

export default function StationPrinterDialog({ open, onOpenChange, client = stationPrintClient() }) {
  const saved = useStationPrinter();
  const [state, setState] = useState({ status: 'idle', printers: [], error: '' });
  const [uid, setUid] = useState(saved?.device.uid || '');
  const [feed, setFeed] = useState(saved?.feedOrientation || 'wide');
  const [offsetX, setOffsetX] = useState(String(saved?.offsetXmm || 0));
  const [offsetY, setOffsetY] = useState(String(saved?.offsetYmm || 0));
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState('');

  const search = useCallback(async () => {
    setState(current => ({ ...current, status: 'searching', error: '' }));
    try {
      const [printers, preferred] = await Promise.all([client.listPrinters(), client.defaultPrinter().catch(() => null)]);
      setState({ status: printers.length ? 'found' : 'empty', printers, error: '' });
      setUid(current => printers.some(p => p.uid === current) ? current : (printers.find(p => p.uid === preferred?.uid) || printers[0])?.uid || '');
    } catch (error) {
      setState({ status: 'unavailable', printers: [], error: isPrinterUnavailable(error) ? error.message : directPrintErrorMessage(error) });
    }
  }, [client]);

  useEffect(() => {
    if (!open) return;
    setMessage('');
    setUid(saved?.device.uid || ''); setFeed(saved?.feedOrientation || 'wide');
    setOffsetX(String(saved?.offsetXmm || 0)); setOffsetY(String(saved?.offsetYmm || 0));
    search();
    // Só ao abrir: a escolha salva não deve reiniciar a busca enquanto o diálogo está aberto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const device = state.printers.find(p => p.uid === uid) || null;
  const pending = device ? { device, feedOrientation: feed, offsetXmm: Number(offsetX) || 0, offsetYmm: Number(offsetY) || 0 } : null;

  const test = async () => {
    if (!pending) return;
    setTesting(true); setMessage('Enviando etiqueta de teste…');
    try {
      const bitmap = await createPrinterTestBitmap({ feedOrientation: feed, printerName: device.name });
      await printDirect({ client, choice: pending, zpl: labelsToZpl([bitmap], pending), register: async () => null });
      setMessage(`Teste enviado para ${device.name}. Meça com régua (${feedLabel(feed)}), confira a moldura inteira e leia o código de barras.`);
    } catch (error) {
      // O teste não grava histórico: na falha de envio basta a mensagem da impressora.
      setMessage(error?.registeredBeforeFailure ? error.message : directPrintErrorMessage(error));
    } finally { setTesting(false); }
  };
  const save = () => {
    if (!pending) return;
    const value = saveStationPrinter(pending);
    toast.success(`${value.device.name} é a impressora padrão deste computador. “Imprimir etiqueta da peça” passa a enviar direto.`);
    onOpenChange(false);
  };
  const usePdf = () => {
    forgetStationPrinter();
    toast.info('Este computador volta a abrir o PDF para imprimir as etiquetas.');
    onOpenChange(false);
  };

  return <Dialog open={open} onOpenChange={value => { if (!testing) onOpenChange(value); }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-lg flex-col overflow-hidden rounded-2xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Printer className="h-5 w-5 text-primary" />Impressora desta estação</DialogTitle>
        <DialogDescription>A etiqueta da peça vai direto para a Zebra escolhida, sem abrir PDF. A escolha fica salva só neste computador.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
        <fieldset className="space-y-2">
          <legend className="mb-1 flex w-full items-center justify-between gap-2 text-sm font-semibold">Zebras encontradas
            <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" disabled={state.status === 'searching' || testing} onClick={search}><RefreshCw className={`h-4 w-4 ${state.status === 'searching' ? 'animate-spin' : ''}`} />Procurar de novo</Button>
          </legend>
          {state.status === 'searching' && <p role="status" className="text-sm text-muted-foreground">Procurando impressoras neste computador…</p>}
          {state.status === 'unavailable' && <div role="alert" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-semibold">{state.error}</p>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
              <li>Instale neste computador o programa gratuito <strong>Zebra Browser Print</strong> (site da Zebra, zebra.com) e deixe-o aberto.</li>
              <li>Na primeira vez, aceite o aviso do Chrome para acessar este dispositivo e o aviso do Browser Print para aceitar o leoflow.net.</li>
              <li>Toque em “Procurar de novo”.</li>
            </ol>
          </div>}
          {state.status === 'empty' && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">O Browser Print respondeu, mas não encontrou nenhuma Zebra. Confira o cabo ou a rede e o driver ZDesigner da impressora.</p>}
          {state.printers.map(p => <label key={p.uid} className={option}>
            <input type="radio" name="station-printer" className={radio} value={p.uid} checked={uid === p.uid} onChange={() => setUid(p.uid)} />
            <span className="min-w-0"><span className="block break-words font-semibold">{p.name}</span><span className="block text-xs text-muted-foreground">{stationPrinterConnection(p)}</span></span>
          </label>)}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">Rolo cadastrado na Zebra</legend>
          {[['wide', '105 × 90 mm', 'Rolo deitado: 105 mm de largura'], ['tall', '90 × 105 mm', 'Rolo em pé: 90 mm de largura, arte girada']].map(([value, title, hint]) => <label key={value} className={option}>
            <input type="radio" name="station-feed" className={radio} value={value} checked={feed === value} onChange={() => setFeed(value)} />
            <span><span className="block font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
          </label>)}
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="mb-1 text-sm font-semibold">Ajuste fino (só se a arte sair deslocada)</legend>
          <label className="text-xs">Mover à direita (mm)<input type="number" min="0" max="5" step="0.5" value={offsetX} onChange={e => setOffsetX(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3 text-base" /></label>
          <label className="text-xs">Mover para baixo (mm)<input type="number" min="0" max="5" step="0.5" value={offsetY} onChange={e => setOffsetY(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3 text-base" /></label>
        </fieldset>
        {message && <p role="status" className="rounded-lg bg-secondary/40 p-3 text-sm">{message}</p>}
      </div>
      <DialogFooter className="shrink-0 flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:justify-between">
        {saved ? <Button type="button" variant="ghost" disabled={testing} onClick={usePdf}>Usar PDF neste computador</Button> : <span />}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" variant="outline" disabled={!pending || testing} onClick={test}>{testing ? 'Enviando teste…' : 'Imprimir teste'}</Button>
          <Button type="button" disabled={!pending || testing} onClick={save}>Salvar como padrão</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
