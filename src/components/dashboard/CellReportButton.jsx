import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { createProductionAnalysisReport } from '@/lib/reports/productionAnalysisReport';
import { exportCellReport } from '@/lib/exportCellReport';

export default function CellReportButton({ cells, allEntries, date, periodLabel, goalContext, primary = false }) {
  const [open, setOpen] = useState(false);
  const [cell, setCell] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGenerate = async () => {
    if (!cell) {
      toast.error('Selecione uma célula');
      return;
    }
    const cellEntries = allEntries.filter((e) => e.cell === cell && (!date || e.date === date));
    if (!cellEntries.length && !goalContext) {
      toast.error('Nenhum registro para esta célula no período selecionado');
      return;
    }
    setBusy(true);
    try {
      if (goalContext) {
        if (goalContext.status !== 'ready') throw new Error('Atualize a produção e as metas antes de exportar.');
        const report = createProductionAnalysisReport({ entries: allEntries, period: goalContext.period,
          filters: { ...goalContext.filters, cell }, goalContext, generatedAt: new Date().toISOString(), fetchedRowCount: cellEntries.length });
        const { exportReport } = await import('@/lib/reports/reportEngine');
        await exportReport(report, 'pdf');
      } else await exportCellReport(cell, date, allEntries, undefined, periodLabel);
      toast.success('Relatório PDF gerado');
      setOpen(false);
    } catch (error) {
      toast.error(error?.message || 'Falha ao gerar relatório');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant={primary ? 'default' : 'outline'} className={primary ? 'productivity-primary-action gap-2 rounded-full' : 'gap-2 bg-card border-border/80 text-foreground hover:bg-secondary/60 rounded-full shadow-sm'} onClick={() => setOpen(true)}>
        <FileText className="w-4 h-4" /> Gerar Relatório
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl gap-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <FileText className="w-4 h-4" />
              </span>
              <span>Gerar Relatório da Célula</span>
            </DialogTitle>
            <DialogDescription>
              Escolha a célula para gerar um PDF com cabeçalho Leo Madeiras, KPIs e observações do turno.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid gap-2 min-w-0">
              <Label className="flex min-h-5 items-center text-sm leading-none">Célula</Label>
              <Select value={cell} onValueChange={setCell}>
                <SelectTrigger className="h-11 rounded-xl">
                  <SelectValue placeholder="Selecione a célula" />
                </SelectTrigger>
                <SelectContent>
                  {cells.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-sm text-muted-foreground">
              Período: {periodLabel || date || 'Todas as datas'} — o PDF inclui resumo de eficiência, metas atingidas e observações por turno.
            </p>
          </div>
          <DialogFooter className="border-t border-border/60 pt-4">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={handleGenerate} disabled={busy} className="gap-2">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              Gerar PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
