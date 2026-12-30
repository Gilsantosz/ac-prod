import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export default function ReopenLoadDialog({ trip, title, busy, error, onCancel, onConfirm }) {
  const [reason, setReason] = useState('');
  const valid = reason.trim().length >= 5;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <DialogContent className="leoflow-design-dialog load-dialog">
      <DialogHeader><DialogTitle>Reabrir a {trip.trip}ª viagem?</DialogTitle>
        <DialogDescription>{title}. As {Number(trip.loaded).toLocaleString('pt-BR')} peças voltam a aguardar carregamento. O registro antigo fica no histórico como reaberto.</DialogDescription></DialogHeader>
      <form id="reopen-form" className="load-form" onSubmit={event => { event.preventDefault(); if (valid && !busy) onConfirm(reason.trim()); }}>
        <label><span>Motivo</span><textarea rows={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} autoFocus placeholder="Ex.: caminhão trocado antes da saída" /></label>
        {error && <p role="alert" className="load-form-error">{error}</p>}
      </form>
      <DialogFooter className="gap-2 sm:space-x-0"><Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancelar</Button>
        <Button type="submit" form="reopen-form" disabled={!valid || busy}>{busy && <Loader2 className="mr-2 size-4 animate-spin" />}Reabrir carregamento</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
