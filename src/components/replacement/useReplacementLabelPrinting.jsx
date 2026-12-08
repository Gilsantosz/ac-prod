import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useStationPrinter } from '@/hooks/useStationPrinter';
import { printReplacementLabelsDirect } from '@/lib/exportReplacementLabels';
import { getReplacementLabelPrintHistory } from '@/lib/replacementLabelService';
import { directPrintErrorMessage, isPrinterUnavailable, isReprintReasonError } from '@/lib/labelPrinting/directPrint';
import { DIRECT_PRINT_FAILURE_REASON, stationPrinterName } from '@/lib/labelPrinting/stationPrinter';
import ReplacementLabelPreviewModal from './ReplacementLabelPreviewModal';
import ReplacementReprintReasonDialog from './ReplacementReprintReasonDialog';

/**
 * "Imprimir etiqueta da peça": com impressora padrão neste computador, envia
 * direto para a Zebra (pedindo o motivo se já houver via); sem ela, abre a
 * prévia e o PDF como antes.
 */
export function useReplacementLabelPrinting() {
  const choice = useStationPrinter();
  const [previewOrder, setPreviewOrder] = useState(null);
  const [reason, setReason] = useState(null);
  const busy = useRef(false);
  const failed = useRef(new Set());

  const send = async (order, reprintReason = null, reprintReasonDetails = null) => {
    const id = `replacement-direct-print-${order.id}`;
    busy.current = true;
    toast.loading(`Enviando etiqueta para ${stationPrinterName(choice)}…`, { id });
    try {
      const result = await printReplacementLabelsDirect([order], { choice, reprintReason, reprintReasonDetails });
      failed.current.delete(order.id);
      toast.success(`Etiqueta enviada para ${stationPrinterName(choice)}.`, { id, description: result.warnings.join(' ') || undefined });
    } catch (error) {
      if (isReprintReasonError(error)) { toast.dismiss(id); setReason({ order }); return; }
      if (error?.registeredBeforeFailure) failed.current.add(order.id);
      toast.error(directPrintErrorMessage(error), {
        id, duration: 12000,
        action: isPrinterUnavailable(error) && !error.registeredBeforeFailure ? { label: 'Abrir PDF', onClick: () => setPreviewOrder(order) } : undefined,
      });
    } finally { busy.current = false; }
  };

  const requestPrint = async order => {
    if (!order || order.status === 'cancelled') return;
    if (!choice) { setPreviewOrder(order); return; }
    if (busy.current) { toast.info('Aguarde a etiqueta anterior terminar de sair.'); return; }
    busy.current = true;
    let history = [];
    try { history = await getReplacementLabelPrintHistory(order.id); } catch { /* o servidor ainda exige o motivo se houver via */ }
    busy.current = false;
    if (history.length) { setReason({ order }); return; }
    await send(order);
  };

  const element = <>
    {previewOrder && <ReplacementLabelPreviewModal open order={previewOrder} onOpenChange={open => { if (!open) setPreviewOrder(null); }} />}
    {reason && <ReplacementReprintReasonDialog order={reason.order} printerName={stationPrinterName(choice)}
      suggested={failed.current.has(reason.order.id) ? DIRECT_PRINT_FAILURE_REASON : ''}
      onCancel={() => setReason(null)}
      onUsePdf={() => { setPreviewOrder(reason.order); setReason(null); }}
      onConfirm={(text, details) => { const { order } = reason; setReason(null); if (choice) send(order, text, details); else setPreviewOrder(order); }} />}
  </>;

  return { requestPrint, element, direct: Boolean(choice) };
}
