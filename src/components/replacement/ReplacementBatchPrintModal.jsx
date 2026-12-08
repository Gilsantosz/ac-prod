import { useState } from 'react';
import {
  Printer, Download, AlertTriangle, Loader2
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { exportReplacementLabels, printReplacementLabelsDirect } from '@/lib/exportReplacementLabels';
import { useStationPrinter } from '@/hooks/useStationPrinter';
import { directPrintErrorMessage } from '@/lib/labelPrinting/directPrint';
import { stationPrinterName } from '@/lib/labelPrinting/stationPrinter';
import { Input } from '@/components/ui/input';
import { generateReplacementPdfReport } from '@/lib/reports/replacementPdfReportService';

export default function ReplacementBatchPrintModal({
  open,
  onOpenChange,
  selectedOrders = [],
  userPermissions = {},
  onBatchComplete = () => {}
}) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [reprintReason, setReprintReason] = useState('');
  const choice = useStationPrinter();

  const totalCount = selectedOrders.length;
  const validOrders = selectedOrders.filter(o => o.status !== 'cancelled');
  const blockedOrders = selectedOrders.filter(o => o.status === 'cancelled');

  const handleBatchPrint = async () => {
    if (validOrders.length === 0) {
      toast.error('Nenhuma das reposições selecionadas está válida para impressão.');
      return;
    }

    setIsProcessing(true);
    setProgress({ current: 0, total: validOrders.length });

    try {
      const result = await exportReplacementLabels(validOrders, { reprintReason: reprintReason.trim() || null });
      setProgress({ current: result.records, total: result.records });
      toast.success(`PDF aberto com ${result.records} etiquetas de 105 × 90 mm. Escolha a impressora no visualizador.`);
      if (result.warnings.length) toast.warning(result.warnings.join(' '));
      onBatchComplete(); onOpenChange(false);
    } catch (error) { toast.error(error.message); }
    finally { setIsProcessing(false); }
  };

  const handleDirectPrint = async () => {
    if (validOrders.length === 0) {
      toast.error('Nenhuma das reposições selecionadas está válida para impressão.');
      return;
    }
    setIsProcessing(true);
    setProgress({ current: 0, total: validOrders.length });
    try {
      const result = await printReplacementLabelsDirect(validOrders, { choice, reprintReason: reprintReason.trim() || null });
      setProgress({ current: result.records, total: result.records });
      toast.success(`${result.records} etiqueta(s) enviada(s) para ${stationPrinterName(choice)}.`);
      if (result.warnings.length) toast.warning(result.warnings.join(' '));
      onBatchComplete(); onOpenChange(false);
    } catch (error) { toast.error(directPrintErrorMessage(error), { duration: 12000 }); }
    finally { setIsProcessing(false); }
  };

  const handleExportPdf = async () => {
    try {
      await generateReplacementPdfReport({
        orders: selectedOrders,
        reportType: 'selected'
      });
      toast.success('Relatório PDF das reposições selecionadas gerado com sucesso.');
      onOpenChange(false);
    } catch (err) {
      console.error('Erro ao gerar relatório PDF em lote:', err);
      toast.error('Falha ao exportar relatório PDF.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl rounded-3xl p-6 border-border bg-card shadow-2xl">
        <DialogHeader>
          <DialogTitle className="text-lg font-black text-foreground flex items-center gap-2">
            <Printer className="w-5 h-5 text-amber-500" />
            Impressão e Exportação em Lote
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-1">
            Etiquetas no mesmo formato de 105 × 90 mm da Consulta. Uma peça por página do PDF, para impressão sequencial.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-3 text-xs">
          <label className="block text-sm">Motivo, caso haja reimpressões na seleção<Input aria-label="Motivo das reimpressões em lote" value={reprintReason} onChange={event => setReprintReason(event.target.value)} className="mt-2" placeholder="Informe o motivo real das vias adicionais" /></label>
          {choice && <p className="rounded-xl bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">Impressão direta neste computador: {stationPrinterName(choice)}. As etiquetas saem uma após a outra, sem PDF.</p>}
          <p className="text-xs text-muted-foreground">As vias são registradas individualmente. Se alguma etiqueta já tiver sido emitida, o servidor exige justificativa. O PDF será aberto sem baixar antes e sem confirmar impressão física.</p>
          {/* Quadro de Resumo */}
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="bg-secondary/40 p-3 rounded-2xl border border-border/40">
              <span className="text-[10px] font-bold text-muted-foreground uppercase">Selecionadas</span>
              <p className="text-xl font-black text-foreground">{totalCount}</p>
            </div>
            <div className="bg-emerald-500/10 p-3 rounded-2xl border border-emerald-500/20">
              <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Prontas p/ Impressão</span>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400">{validOrders.length}</p>
            </div>
            <div className="bg-rose-500/10 p-3 rounded-2xl border border-rose-500/20">
              <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 uppercase">Canceladas (Bloqueadas)</span>
              <p className="text-xl font-black text-rose-600 dark:text-rose-400">{blockedOrders.length}</p>
            </div>
          </div>

          {/* Progresso de Processamento */}
          {isProcessing && (
            <div className="bg-card border border-border/60 p-4 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-foreground">
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 text-amber-500 animate-spin" />
                  Processando etiquetas em lote...
                </span>
                <span>{progress.current} de {progress.total}</span>
              </div>
              <div className="w-full h-2 bg-secondary rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-200"
                  style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
                />
              </div>
            </div>
          )}

          {blockedOrders.length > 0 && (
            <div className="bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 p-3 rounded-2xl text-xs space-y-1">
              <div className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Aviso de Registros Cancelados ({blockedOrders.length})
              </div>
              <p className="text-[11px] text-muted-foreground">
                Reposições canceladas não terão etiquetas impressas. Elas podem ser exportadas apenas no relatório PDF para fins de auditoria.
              </p>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0 flex-col sm:flex-row justify-between">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportPdf}
            className="w-full sm:w-auto h-10 rounded-xl text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-4 h-4 text-blue-500" />
            Gerar Relatório PDF Selecionados
          </Button>

          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="w-1/2 sm:w-auto h-10 rounded-xl text-xs font-bold"
            >
              Cancelar
            </Button>
            <Button
              size="sm"
                disabled={validOrders.length === 0 || validOrders.length > 200 || isProcessing}
              onClick={handleBatchPrint}
              className="w-1/2 sm:w-auto h-10 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white flex items-center justify-center gap-1.5"
            >
              <Printer className="w-4 h-4" />
              {choice ? 'Abrir PDF' : `Imprimir ${validOrders.length} Etiquetas`}
            </Button>
          </div>
            {choice && <Button
              size="sm"
              disabled={validOrders.length === 0 || validOrders.length > 200 || isProcessing}
              onClick={handleDirectPrint}
              className="w-full sm:w-auto h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Printer className="w-4 h-4" />
              Enviar {validOrders.length} para {stationPrinterName(choice)}
            </Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
