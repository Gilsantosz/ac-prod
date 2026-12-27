import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DIRECT_PRINT_FAILURE_REASON } from '@/lib/labelPrinting/stationPrinter';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';

export const REPRINT_REASONS = ['Etiqueta danificada ou ilegível', 'Etiqueta não saiu na impressora', DIRECT_PRINT_FAILURE_REASON, 'Etiqueta extraviada'];
const OTHER = 'Outro motivo';

/** Motivo obrigatório da 2ª via em diante, antes de enviar direto para a Zebra. */
export default function ReplacementReprintReasonDialog({ order, printerName, suggested = '', onConfirm, onUsePdf, onCancel }) {
  const [reason, setReason] = useState(REPRINT_REASONS.includes(suggested) ? suggested : '');
  const [details, setDetails] = useState('');
  const piece = replacementDisplayPiece(order);
  const ready = reason && (reason !== OTHER || details.trim());
  const confirm = event => {
    event.preventDefault();
    if (!ready) return;
    onConfirm(reason === OTHER ? details.trim() : reason, reason === OTHER ? null : details.trim() || null);
  };
  return <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
    <DialogContent className="max-w-md rounded-2xl">
      <form onSubmit={confirm} className="space-y-4">
        <DialogHeader>
          <DialogTitle>Reimprimir etiqueta</DialogTitle>
          <DialogDescription>Esta peça já tem etiqueta emitida. Informe o motivo da nova via; ela vai direto para {printerName}.</DialogDescription>
        </DialogHeader>
        <p className="break-words rounded-lg bg-secondary/40 p-3 text-sm"><span className="font-semibold">{piece.piece_name || 'Peça'}</span><span className="block font-mono text-xs text-muted-foreground">{order.replacement_code} · {piece.traceability_code || piece.machining_code}</span></p>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">Motivo da reimpressão</legend>
          {[...REPRINT_REASONS, OTHER].map(value => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border/60 px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name="reprint-reason" value={value} checked={reason === value} onChange={() => setReason(value)} className="h-5 w-5 shrink-0 accent-primary" />{value}
          </label>)}
        </fieldset>
        <label className="block text-sm">{reason === OTHER ? 'Descreva o motivo' : 'Detalhe (opcional)'}
          <Input aria-label="Detalhe do motivo da reimpressão" className="mt-1" value={details} maxLength={240} onChange={e => setDetails(e.target.value)} />
        </label>
        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
          <Button type="button" variant="ghost" onClick={onUsePdf}>Abrir PDF</Button>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
            <Button type="submit" disabled={!ready} className="gap-2"><Printer className="h-4 w-4" />Reimprimir</Button>
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
