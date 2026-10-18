import { useEffect, useState } from 'react';
import { Printer, RefreshCw } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { prepareReplacementLabels, exportReplacementLabels } from '@/lib/exportReplacementLabels';
import { createPieceLabelPrintPages } from '@/lib/exportPieceLabels';
import { getReplacementLabelPrintHistory } from '@/lib/replacementLabelService';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';

export default function ReplacementLabelPreviewModal({ open, onOpenChange, order, onPrinted = () => {} }) {
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [history, setHistory] = useState([]);
  const [reason, setReason] = useState('');
  const [orientation, setOrientation] = useState('wide');
  useEffect(() => {
    if (!open || !order?.id) return;
    let active = true;
    setLoading(true); setError(''); setPreview(''); setReason(''); setHistory([]);
    Promise.all([prepareReplacementLabels([order]), getReplacementLabelPrintHistory(order.id)])
      .then(async ([prepared,prints]) => {
        const pages = await createPieceLabelPrintPages(prepared.labels, document);
        if (active) { setPreview(pages[0].outerHTML); setHistory(prints); }
      }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open,order?.id]);
  const print = async () => {
    setPrinting(true);
    try {
      const result = await exportReplacementLabels([order], { feedOrientation: orientation, reprintReason: reason.trim() || null });
      toast.success('PDF de etiqueta aberto. Escolha a impressora e use Tamanho real / 100%.');
      if (result.warnings.length) toast.warning(result.warnings.join(' '));
      onPrinted(); onOpenChange(false);
    } catch (e) { setError(e.message); toast.error(e.message); }
    finally { setPrinting(false); }
  };
  return <Dialog open={open} onOpenChange={value => { if (!printing) onOpenChange(value); }}><DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-3xl flex-col overflow-hidden rounded-2xl">
    <DialogHeader><DialogTitle>Etiqueta de reposição · {PIECE_LABEL_FORMAT.label}</DialogTitle><DialogDescription>Mesmo formato da Consulta: lote e pedido destacados, desenho, dados reais e códigos vetoriais de usinagem e rastreabilidade. Uma etiqueta por página.</DialogDescription></DialogHeader>
    <div className="min-h-0 space-y-4 overflow-y-auto">
      {loading ? <p role="status" className="flex items-center gap-2 p-6"><RefreshCw className="h-4 w-4 animate-spin" />Preparando prévia…</p> : preview && <div aria-label="Prévia da etiqueta de reposição" className="mx-auto max-w-lg overflow-hidden rounded-xl border border-border bg-white [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: preview }} />}
      {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      <label className="block text-sm">Papel cadastrado na Zebra<select aria-label="Posição do papel da etiqueta" className="mt-1 h-10 w-full rounded-xl border border-input bg-background px-3" value={orientation} onChange={e => setOrientation(e.target.value)}><option value="wide">105 mm de largura × 90 mm de avanço — horizontal</option><option value="tall">90 mm de largura × 105 mm de avanço — conteúdo girado no PDF</option></select></label>
      <label className="block text-sm">{history.length ? 'Motivo obrigatório da reimpressão' : 'Motivo de reimpressão, se esta etiqueta já tiver outra via'}<Input aria-label="Motivo da reimpressão" className="mt-1" value={reason} onChange={e => setReason(e.target.value)} placeholder="Informe o motivo real, quando houver reimpressão" /></label>
      <p className="text-xs text-muted-foreground">O PDF abre em uma nova aba para escolher a impressora, com tamanho físico da etiqueta. Use Tamanho real / 100%, sem ajustar à página. Cada emissão fica registrada; abrir o PDF não confirma saída física na impressora.</p>
    </div>
    <DialogFooter className="shrink-0 gap-2 border-t border-border pt-3"><Button variant="outline" disabled={printing} onClick={() => onOpenChange(false)}>Voltar</Button><Button disabled={loading || !preview || printing || order?.status === 'cancelled' || (history.length > 0 && !reason.trim())} onClick={print} className="gap-2"><Printer className="h-4 w-4" />{printing ? 'Preparando PDF…' : history.length ? 'Reimprimir etiqueta' : 'Imprimir etiqueta'}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
