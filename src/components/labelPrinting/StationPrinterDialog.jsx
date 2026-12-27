import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Printer, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useStationPrinter } from '@/hooks/useStationPrinter';
import { createPrinterTestBitmap, createPrinterTestPage } from '@/lib/exportPieceLabels';
import { directPrintErrorMessage, isPrinterUnavailable, stationPrintClient } from '@/lib/labelPrinting/directPrint';
import { CHROME_SHORTCUT_NAME, chromeShortcutTarget, printLabelsSilently, stationPageUrl } from '@/lib/labelPrinting/chromePrint';
import {
  BROWSER_PRINT_METHOD, CHROME_DEFAULT_PRINTER_NAME, CHROME_PRINT_METHOD, feedLabel, forgetStationPrinter, labelsToZpl,
  printDirect, saveStationPrinter, stationPrinterConnection, stationPrinterName,
} from '@/lib/labelPrinting/stationPrinter';

const radio = 'h-5 w-5 shrink-0 accent-primary';
const option = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border/60 px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5';
const field = 'mt-1 h-11 w-full rounded-lg border border-input bg-background px-3 text-base';

const METHODS = [
  [BROWSER_PRINT_METHOD, 'Zebra Browser Print', 'Recomendado. Confere papel e tampa antes de registrar a via. Precisa do programa gratuito da Zebra neste computador.'],
  [CHROME_PRINT_METHOD, 'Impressão automática do Chrome', 'Sem instalar nada. Usa a impressora padrão do Windows e um atalho próprio do Chrome para o posto.'],
];

export default function StationPrinterDialog({ open, onOpenChange, client = stationPrintClient(), printPages = printLabelsSilently, location = globalThis.location }) {
  const saved = useStationPrinter();
  const [method, setMethod] = useState(saved?.method || BROWSER_PRINT_METHOD);
  const [state, setState] = useState({ status: 'idle', printers: [], error: '' });
  const [uid, setUid] = useState(saved?.device?.uid || '');
  const [chromeName, setChromeName] = useState(saved?.method === CHROME_PRINT_METHOD ? saved.name : '');
  const [feed, setFeed] = useState(saved?.feedOrientation || 'wide');
  const [offsetX, setOffsetX] = useState(String(saved?.offsetXmm || 0));
  const [offsetY, setOffsetY] = useState(String(saved?.offsetYmm || 0));
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const shortcutRef = useRef(null);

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
    const initial = saved?.method || BROWSER_PRINT_METHOD;
    setMessage(''); setCopied(false); setMethod(initial);
    setUid(saved?.device?.uid || ''); setChromeName(saved?.method === CHROME_PRINT_METHOD ? saved.name : '');
    setFeed(saved?.feedOrientation || 'wide'); setOffsetX(String(saved?.offsetXmm || 0)); setOffsetY(String(saved?.offsetYmm || 0));
    // Só procura a Zebra (e pede acesso ao dispositivo) quando o Browser Print é a opção escolhida.
    if (initial === BROWSER_PRINT_METHOD) search(); else setState({ status: 'idle', printers: [], error: '' });
    // Só ao abrir: a escolha salva não deve reiniciar a busca enquanto o diálogo está aberto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chooseMethod = value => {
    setMethod(value); setMessage('');
    if (value === BROWSER_PRINT_METHOD && state.status === 'idle') search();
  };

  const common = { feedOrientation: feed, offsetXmm: Number(offsetX) || 0, offsetYmm: Number(offsetY) || 0 };
  const device = state.printers.find(p => p.uid === uid) || null;
  const pending = method === CHROME_PRINT_METHOD
    ? { method: CHROME_PRINT_METHOD, name: chromeName.trim() || CHROME_DEFAULT_PRINTER_NAME, ...common }
    : device ? { method: BROWSER_PRINT_METHOD, device, ...common } : null;
  const shortcut = chromeShortcutTarget(stationPageUrl(location));

  const test = async () => {
    if (!pending) return;
    setTesting(true); setMessage('Enviando etiqueta de teste…');
    const measure = `Meça com régua (${feedLabel(feed)}), confira a moldura inteira e leia o código de barras.`;
    try {
      if (method === CHROME_PRINT_METHOD) {
        const page = await createPrinterTestPage({ feedOrientation: feed, printerName: pending.name });
        await printPages([page], pending);
        setMessage(`Teste enviado para ${pending.name}. Se a janela de impressão abriu, este Chrome não está no modo automático: feche todas as janelas do Chrome e abra pelo atalho “${CHROME_SHORTCUT_NAME}”. ${measure}`);
      } else {
        const bitmap = await createPrinterTestBitmap({ feedOrientation: feed, printerName: device.name });
        await printDirect({ client, choice: pending, zpl: labelsToZpl([bitmap], pending), register: async () => null });
        setMessage(`Teste enviado para ${device.name}. ${measure}`);
      }
    } catch (error) {
      // O teste não grava histórico: na falha de envio basta a mensagem da impressora.
      setMessage(error?.registeredBeforeFailure ? error.message : directPrintErrorMessage(error));
    } finally { setTesting(false); }
  };
  const save = () => {
    if (!pending) return;
    const value = saveStationPrinter(pending);
    toast.success(`${stationPrinterName(value)} é a impressora padrão deste computador. “Imprimir etiqueta da peça” passa a imprimir direto.`);
    onOpenChange(false);
  };
  const usePdf = () => {
    forgetStationPrinter();
    toast.info('Este computador volta a abrir o PDF para imprimir as etiquetas.');
    onOpenChange(false);
  };
  const copyShortcut = async () => {
    try {
      await globalThis.navigator.clipboard.writeText(shortcut);
      setCopied(true);
    } catch {
      shortcutRef.current?.focus(); shortcutRef.current?.select();
      setMessage('Não foi possível copiar sozinho: o texto do atalho está selecionado, copie com Ctrl+C.');
    }
  };

  return <Dialog open={open} onOpenChange={value => { if (!testing) onOpenChange(value); }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col overflow-hidden rounded-2xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Printer className="h-5 w-5 text-primary" />Impressora desta estação</DialogTitle>
        <DialogDescription>A etiqueta da peça vai direto para a Zebra, sem abrir PDF. A escolha fica salva só neste computador.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">Como este computador imprime</legend>
          {METHODS.map(([value, title, hint]) => <label key={value} className={option}>
            <input type="radio" name="station-method" className={radio} value={value} checked={method === value} disabled={testing} onChange={() => chooseMethod(value)} />
            <span className="min-w-0"><span className="block font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
          </label>)}
        </fieldset>

        {method === BROWSER_PRINT_METHOD ? <fieldset className="space-y-2">
          <legend className="mb-1 flex w-full items-center justify-between gap-2 text-sm font-semibold">Zebras encontradas
            <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" disabled={state.status === 'searching' || testing} onClick={search}><RefreshCw className={`h-4 w-4 ${state.status === 'searching' ? 'animate-spin' : ''}`} />Procurar de novo</Button>
          </legend>
          {state.status === 'searching' && <p role="status" className="text-sm text-muted-foreground">Procurando impressoras neste computador…</p>}
          {state.status === 'unavailable' && <div role="alert" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-semibold">{state.error}</p>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
              <li>Instale neste computador o programa gratuito <strong>Zebra Browser Print</strong> (site da Zebra, zebra.com) e deixe-o aberto.</li>
              <li>Na primeira vez, aceite o aviso do Chrome para acessar este dispositivo e o aviso do Browser Print para aceitar o leoflow.net.</li>
              <li>Toque em “Procurar de novo”. Sem poder instalar, escolha acima a impressão automática do Chrome.</li>
            </ol>
          </div>}
          {state.status === 'empty' && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">O Browser Print respondeu, mas não encontrou nenhuma Zebra. Confira o cabo ou a rede e o driver ZDesigner da impressora.</p>}
          {state.printers.map(p => <label key={p.uid} className={option}>
            <input type="radio" name="station-printer" className={radio} value={p.uid} checked={uid === p.uid} onChange={() => setUid(p.uid)} />
            <span className="min-w-0"><span className="block break-words font-semibold">{p.name}</span><span className="block text-xs text-muted-foreground">{stationPrinterConnection(p)}</span></span>
          </label>)}
        </fieldset> : <section aria-labelledby="chrome-setup-title" className="space-y-3 rounded-lg border border-border/60 p-3 text-sm">
          <h3 id="chrome-setup-title" className="font-semibold">Preparar este computador (uma vez)</h3>
          <ol className="list-decimal space-y-3 pl-5">
            <li>No Windows, deixe a Zebra como <strong>impressora padrão</strong> (Configurações → Impressoras e scanners; desmarque “Permitir que o Windows gerencie minha impressora padrão”). Nas <strong>Preferências de impressão</strong> da Zebra, o papel deve ser o do rolo: <strong>{feedLabel(feed)}</strong>.</li>
            <li className="space-y-2">
              <span className="block">Na Área de Trabalho, clique com o botão direito em <strong>Novo → Atalho</strong>, cole o texto abaixo, avance e dê o nome <strong>{CHROME_SHORTCUT_NAME}</strong>.</span>
              <textarea ref={shortcutRef} readOnly rows={4} value={shortcut} aria-label="Texto do atalho do Chrome" onFocus={event => event.target.select()}
                className="block w-full resize-none break-all rounded-lg border border-input bg-muted/40 p-2 font-mono text-xs" />
              <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" onClick={copyShortcut}><Copy className="h-4 w-4" />{copied ? 'Texto copiado' : 'Copiar texto do atalho'}</Button>
              <span className="block text-xs text-muted-foreground">Se o Windows não encontrar o Chrome, troque “Program Files” por “Program Files (x86)”.</span>
            </li>
            <li>Feche todas as janelas do Chrome e abra o LeoFlow pelo atalho <strong>{CHROME_SHORTCUT_NAME}</strong>. Na primeira vez, entre com o usuário do posto.</li>
            <li>Nessa janela, abra de novo esta tela, toque em <strong>Imprimir teste</strong> (a etiqueta deve sair sem abrir a janela de impressão) e depois em <strong>Salvar como padrão</strong>.</li>
          </ol>
          <label className="block text-xs">Nome da impressora no histórico (opcional)
            <input type="text" maxLength={60} value={chromeName} onChange={event => setChromeName(event.target.value)} placeholder={`Ex.: Zebra ZD230 da reposição (padrão: ${CHROME_DEFAULT_PRINTER_NAME})`} className={field} />
          </label>
        </section>}

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">Rolo cadastrado na Zebra</legend>
          {[['wide', '105 × 90 mm', 'Rolo deitado: 105 mm de largura'], ['tall', '90 × 105 mm', 'Rolo em pé: 90 mm de largura, arte girada']].map(([value, title, hint]) => <label key={value} className={option}>
            <input type="radio" name="station-feed" className={radio} value={value} checked={feed === value} onChange={() => setFeed(value)} />
            <span><span className="block font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
          </label>)}
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="mb-1 text-sm font-semibold">Ajuste fino (só se a arte sair deslocada)</legend>
          <label className="text-xs">Mover à direita (mm)<input type="number" min="0" max="5" step="0.5" value={offsetX} onChange={e => setOffsetX(e.target.value)} className={field} /></label>
          <label className="text-xs">Mover para baixo (mm)<input type="number" min="0" max="5" step="0.5" value={offsetY} onChange={e => setOffsetY(e.target.value)} className={field} /></label>
        </fieldset>
        {message && <p role="status" className="rounded-lg bg-secondary/40 p-3 text-sm">{message}</p>}
      </div>
      <DialogFooter className="shrink-0 flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:space-x-0">
        {saved ? <Button type="button" variant="ghost" disabled={testing} onClick={usePdf}>Usar PDF neste computador</Button> : <span />}
        <div className="flex flex-col gap-2 sm:flex-1 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" disabled={!pending || testing} onClick={test}>{testing ? 'Enviando teste…' : 'Imprimir teste'}</Button>
          <Button type="button" disabled={!pending || testing} onClick={save}>Salvar como padrão</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
