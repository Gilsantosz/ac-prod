import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { matchPcpLoadRows } from '@/lib/pcpLoadWorkbook';
import { applyPcpLoadWorkbook, getPcpLoadOrderNumbers } from '@/lib/pcpOrderLoadService';
import PcpLoadWorkbookField from './PcpLoadWorkbookField';

export default function PcpHistoryLoadUploadDialog({ batch, scopeKey, onClose }) {
  const [workbook, setWorkbook] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const orders = useQuery({
    queryKey: ['pcp-load-orders', scopeKey, batch.id],
    queryFn: () => getPcpLoadOrderNumbers(batch.id),
    retry: false,
  });
  const preview = workbook && orders.data ? matchPcpLoadRows(workbook.rows, batch.general_lot_code, orders.data) : null;

  async function apply() {
    if (busy || !preview?.matched.length) return;
    setBusy(true);
    setError('');
    try {
      const count = await applyPcpLoadWorkbook(batch.id, batch.general_lot_code, preview.matched);
      setSuccess(count ? `${count} pedido(s) com carga atualizada.` : 'As cargas correspondentes já estavam vinculadas.');
    } catch (failure) {
      setError(failure.message || 'Não foi possível vincular as cargas.');
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Vincular cargas ao lote {batch.general_lot_code}</DialogTitle>
        <DialogDescription>Selecione uma planilha XLSX ou XLSM com as colunas Pedido, Lote e Carga.</DialogDescription>
      </DialogHeader>
      <PcpLoadWorkbookField value={workbook} disabled={busy} onChange={value => { setWorkbook(value); setSuccess(''); setError(''); }}>
        {orders.isPending && <p role="status">Consultando os pedidos do lote…</p>}
        {orders.isError && <p role="alert">Não foi possível conferir os pedidos. <Button variant="link" onClick={() => orders.refetch()}>Tentar novamente</Button></p>}
        {preview && <p role="status" className="text-sm">{preview.matched.length} pedido(s) do lote · {preview.unmatched} sem correspondência.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {success && <p role="status" className="text-sm text-emerald-700">{success}</p>}
      </PcpLoadWorkbookField>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>Fechar</Button>
        <Button disabled={busy || !preview?.matched.length || Boolean(success)} onClick={apply}>{busy ? 'Vinculando…' : 'Vincular cargas'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
