import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Lock, MapPin, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { STAGE_ACCENTS } from './kanbanModel';
import { STEP_COLORS } from './LotCard';

const QUICK_REASONS = ['Falta de material', 'Peça com defeito', 'Aguardando cliente', 'Máquina parada'];

export function lotDetailsHref(lot) {
  const batchId = lot?.pcp_import_batch_id || lot?.pcp_import_batch?.id;
  if (!batchId || !lot?.lot_code) return null;
  const params = { batchId, clientLot: lot.lot_code };
  if (lot.pcp_import_batch?.general_lot_code) params.generalLot = lot.pcp_import_batch.general_lot_code;
  return `/integridade-lote?${new URLSearchParams(params)}`;
}

/** Painel lateral do lote: progresso real, rota e ações (mover, bloquear, detalhes). */
export default function LotDetailsSheet({ lot, summary, open, onOpenChange, canReadOrderDetails = false, onRequestMove, onBlock, onUnblock, busy = false }) {
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState('');
  useEffect(() => { setBlocking(false); setReason(''); }, [lot?.id, open]);

  if (!lot || !summary) return null;
  const detailsHref = canReadOrderDetails ? lotDetailsHref(lot) : null;
  const accent = STAGE_ACCENTS[summary.stage] || '#64748b';
  const submitBlock = () => {
    if (!reason.trim()) return;
    onBlock?.(reason.trim());
    setBlocking(false);
    setReason('');
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" overlayClassName="bg-slate-950/40" className="flex w-full flex-col gap-5 overflow-y-auto sm:max-w-md">
        <SheetHeader className="space-y-1 pr-8 text-left">
          <span className="text-xs font-semibold" style={{ color: accent }}>
            {summary.stageLabel} · {summary.hasReading ? `última leitura há ${summary.idleLabel}` : 'sem leitura de coleta no quadro'}
          </span>
          <SheetTitle className="text-2xl font-extrabold tracking-tight">Lote {summary.code}</SheetTitle>
          <SheetDescription>
            {summary.customer}
            {summary.loadCode ? ` · Carga ${summary.loadCode}` : ''}
            {` · ${summary.pieces.toLocaleString('pt-BR')} peças`}
            {summary.dueDate ? ` · entrega ${new Date(summary.dueDate).toLocaleDateString('pt-BR')}` : ''}
          </SheetDescription>
        </SheetHeader>

        {summary.isBlocked && (
          <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm dark:border-red-900/60 dark:bg-red-950/30">
            <strong className="block text-red-700 dark:text-red-300">Lote bloqueado</strong>
            <span className="text-red-800 dark:text-red-200">{summary.blockedReason || 'Motivo não informado'}</span>
          </div>
        )}

        <section className="space-y-2" aria-label="Progresso real">
          <div className="flex items-baseline justify-between">
            <strong className="text-sm">Progresso real</strong>
            <strong className="text-2xl tabular-nums">{summary.percent}%</strong>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
            <div className="h-full rounded-full bg-[#2d9c4a]" style={{ width: `${summary.percent}%` }} />
          </div>
          {summary.operationsTotal > 0 && (
            <p className="text-xs text-muted-foreground">
              Base: {summary.operationsDone}/{summary.operationsTotal} operações confirmadas
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Etapa atual real: {summary.currentStep}
            {' · '}{summary.completedPieces.toLocaleString('pt-BR')} peças finalizadas · {summary.pendingPieces.toLocaleString('pt-BR')} pendentes
          </p>
          {summary.currentCell && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3 w-3" aria-hidden="true" /> {summary.currentCell}</p>
          )}
        </section>

        {summary.steps.length > 0 && (
          <section className="space-y-2" aria-label="Conclusões por etapa">
            <div className="flex justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              <span>Conclusões por etapa</span><span>Real / previsto</span>
            </div>
            {summary.steps.map((step) => (
              <div key={step.key} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
                <span className="truncate">{step.label}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                  <span className={cn('block h-full rounded-full', STEP_COLORS[step.state])} style={{ width: `${step.total ? Math.round((step.done * 100) / step.total) : 0}%` }} />
                </span>
                <strong className="text-right tabular-nums">{step.done}/{step.total}</strong>
              </div>
            ))}
          </section>
        )}

        <section className="space-y-2 border-t border-border/60 pt-4" aria-label="Ações do lote">
          {!blocking && (
            <>
              {summary.nextStage && !summary.isBlocked && (
                <Button className="h-11 w-full gap-2 bg-[#2d9c4a] text-white hover:bg-[#25813d]" disabled={busy} onClick={() => onRequestMove?.(lot, summary.nextStage)}>
                  Mover para {summary.nextLabel} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
              <div className="flex flex-wrap gap-2">
                {summary.isBlocked ? (
                  <Button variant="outline" className="h-11 flex-1 gap-2 border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300" disabled={busy} onClick={() => onUnblock?.('Desbloqueado manualmente')}>
                    <Unlock className="h-4 w-4" aria-hidden="true" /> Desbloquear lote
                  </Button>
                ) : (
                  <Button variant="outline" className="h-11 flex-1 gap-2 border-red-300 text-red-700 dark:border-red-900 dark:text-red-300" disabled={busy} onClick={() => setBlocking(true)}>
                    <Lock className="h-4 w-4" aria-hidden="true" /> Bloquear lote
                  </Button>
                )}
                {detailsHref && (
                  <Button asChild variant="outline" className="h-11 flex-1"><Link to={detailsHref}>Detalhes do pedido</Link></Button>
                )}
              </div>
            </>
          )}
          {blocking && (
            <div className="space-y-3 rounded-xl border border-red-200 bg-red-50/60 p-3 dark:border-red-900/60 dark:bg-red-950/20">
              <strong className="block text-sm text-red-700 dark:text-red-300">Por que o lote vai parar?</strong>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REASONS.map((item) => (
                  <button key={item} type="button" onClick={() => setReason(item)} className="h-8 rounded-full border border-red-300 bg-background px-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:text-red-300">
                    {item}
                  </button>
                ))}
              </div>
              <label className="block space-y-1 text-xs font-semibold">
                <span>Motivo do bloqueio</span>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Ex.: falta de chapa MDF 18 mm branco"
                  className="h-20 w-full resize-none rounded-lg border border-border/70 bg-background p-2 text-sm font-normal"
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => { setBlocking(false); setReason(''); }}>Cancelar</Button>
                <Button className="bg-red-600 text-white hover:bg-red-700" disabled={!reason.trim() || busy} onClick={submitBlock}>Bloquear</Button>
              </div>
            </div>
          )}
        </section>
      </SheetContent>
    </Sheet>
  );
}
