import { cloneElement, isValidElement, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { 
  Minimize2, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  Activity,
  ChartNoAxesColumnIncreasing,
  History,
  Wifi,
  WifiOff
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import LeoLogo from '@/components/ui/LeoLogo';
import TraceabilityScannerPanel from '@/components/traceability/TraceabilityScannerPanel';
import CollectionRecentReadsPanel from '@/components/collection/CollectionRecentReadsPanel';
import ActiveDowntimeBanner from '@/components/collection/ActiveDowntimeBanner';
import CollectionLotBanner from '@/components/collection/CollectionLotBanner';
import '@/styles/collection-focus.css';
import '@/styles/operations-workspace.css';
import CollectionTeamBanner from '@/components/collection/CollectionTeamBanner';
import { stationShiftProduction } from '@/components/traceability/TraceabilityKpiCards';

const METRIC_TONES = {
  slate: 'text-primary', emerald: 'text-emerald-600 dark:text-emerald-400',
  rose: 'text-rose-600 dark:text-rose-400', amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-primary', lime: 'text-emerald-600 dark:text-emerald-400',
  red: 'text-rose-600 dark:text-rose-400', violet: 'text-amber-600 dark:text-amber-400',
};

function KioskMetricCard({ label, value, hint, icon: Icon, tone }) {
  return <div className="lf-focus-metric flex min-w-0 items-start justify-between gap-3 px-3 py-2">
    <div className="min-w-0"><p className="text-xs font-semibold text-muted-foreground">{label}</p><p className="mt-2 text-3xl font-black tabular-nums">{typeof value === 'number' ? value.toLocaleString('pt-BR') : value}</p>{hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}</div>
    <span className={`lf-kpi-icon ${METRIC_TONES[tone] || METRIC_TONES.slate}`}><Icon className="h-5 w-5" /></span>
  </div>;
}

export default function CollectionFullscreenKiosk({
  open,
  onClose,
  cellId,
  cellName,
  machine,
  shift,
  operator,
  operatorId,
  team,
  mode,
  setMode,
  handleRead,
  feedback,
  online = navigator.onLine,
  cellStats,
  currentGeneralLot,
  currentClientLotCode,
  currentCustomerName,
  currentClientLotProgress,
  activeDowntime,
  refetchActiveDowntime,
  refreshData,
  onOpenDowntime,
  idlePrompt = null,
  selectedPiece,
  onSelectPiece,
  canReject = false,
  handleOpenRejectModal,
  handleOpenReadingOccurrence,
  handleOpenTraceabilityDrawer,
  refreshReadsSignal,
  contextReady,
  contextMessage,
  realtimeEnabled = true,
  periodicReconciliationEnabled = true,
  localResultGenerationRef,
  modalOpen = false,
  volumeEntry,
}) {
  const [activePanel, setActivePanel] = useState(null);

  useEffect(() => {
    if (!open) {
      setActivePanel(null);
      return undefined;
    }
    const previousFocusLayer = document.documentElement.getAttribute('data-collection-focus');
    document.documentElement.setAttribute('data-collection-focus', 'true');
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      if (previousFocusLayer === null) document.documentElement.removeAttribute('data-collection-focus');
      else document.documentElement.setAttribute('data-collection-focus', previousFocusLayer);
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [open]);

  // Ativar fullscreen nativo quando o modo kiosk for aberto
  useEffect(() => {
    if (open) {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, [open]);

  // Tecla ESC para sair do modo tela cheia
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== 'Escape' || !open || e.defaultPrevented || modalOpen) return;
      // Let the topmost dialog/menu consume Escape without also leaving focus mode.
      const hasOpenOverlay = document.querySelector(
        '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"][data-state="open"], [role="menu"][data-state="open"]',
      );
      if (!hasOpenOverlay) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, modalOpen]);

  if (!open) return null;

  const lotExpected = cellStats?.expected ?? '—';
  const lotApproved = cellStats?.approved ?? '—';
  const lotRejected = cellStats?.rejected ?? '—';
  const lotPending = cellStats?.pending ?? '—';
  const producedInShift = cellStats?.shiftProduced ?? (cellStats?.shiftApproved != null && cellStats?.shiftRejected != null
    && Number.isFinite(Number(cellStats.shiftApproved)) && Number.isFinite(Number(cellStats.shiftRejected))
    ? Number(cellStats.shiftApproved) + Number(cellStats.shiftRejected) : '—');
  const shiftApproved = cellStats?.shiftApproved ?? '—';
  const shiftRejected = cellStats?.shiftRejected ?? '—';
  const shiftBlocked = cellStats?.shiftBlocked ?? '—';
  const shiftProduction = stationShiftProduction({
    metric_unit_label: cellStats?.shiftUnitLabel,
    approved_quantity: cellStats?.shiftQuantity,
    produced_this_shift: Number.isFinite(Number(producedInShift)) ? Number(producedInShift) : 0,
    shift_goal: cellStats?.shiftGoal,
  });
  const shiftInUnit = shiftProduction.inUnit || shiftProduction.goal != null;
  const shiftProductionLabel = shiftProduction.inUnit ? `Produzido no turno (${shiftProduction.unit})` : 'Produção no turno';
  const shiftProductionValue = shiftInUnit
    ? shiftProduction.value.toLocaleString('pt-BR', { maximumFractionDigits: shiftProduction.inUnit ? 1 : 0 })
    : producedInShift;
  const shiftProductionHint = shiftProduction.goal != null
    ? `Meta ${shiftProduction.goal.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${shiftProduction.unit} · ${shiftProduction.percent}%`
    : cellStats?.shiftOffShift ? 'Fora do turno cadastrado'
      : shiftProduction.inUnit ? 'Aprovado na unidade da célula' : 'Aprov. + reprov.';

  const returnToScanner = (event) => {
    if (mode !== 'scanner' || modalOpen || activeDowntime) return;
    event.preventDefault();
    requestAnimationFrame(() => {
      // The frame can fire after the page (or a test environment) is gone.
      if (typeof document === 'undefined') return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      document.querySelector('.lf-focus-workspace .lf-production-input:enabled')?.focus({ preventScroll: true });
    });
  };

  const kioskMarkup = (
    <div className="leoflow-workspace lf-operations lf-focus-workspace fixed inset-0 z-[9999] h-[100dvh] w-[100dvw] overflow-y-auto overscroll-contain"
      data-testid="collection-fullscreen-kiosk">
      <header className="lf-focus-header">
        <div className="lf-focus-station">
          <LeoLogo size="sm" />
          <div><h1>Modo Foco</h1><p>{[cellName || 'Célula não selecionada', machine?.name, shift].filter(Boolean).join(' · ')}</p></div>
        </div>
        <div className="lf-focus-actions">
          <span className={online ? 'lf-focus-online' : 'lf-focus-offline'}>{online ? <Wifi size={15} /> : <WifiOff size={15} />}{online ? 'Online' : 'Offline'}</span>
          <Button variant="outline" type="button" onClick={onOpenDowntime} className="lf-focus-stop"><AlertTriangle aria-hidden="true" />Registrar parada</Button>
          <Button variant="outline" type="button" onClick={onClose} title="Sair do Modo Foco (ESC)" aria-label="Sair do foco">
            <Minimize2 aria-hidden="true" /><span>Sair do foco</span><kbd>Esc</kbd>
          </Button>
        </div>
      </header>

      <main className="lf-focus-main">
        <div className="lf-focus-console">
          <dl className="lf-focus-lot" aria-label="Lote em coleta">
            <div><dt>Lote geral</dt><dd>{currentGeneralLot?.general_lot_code || '—'}</dd></div>
            <div><dt>Pedido</dt><dd>{currentClientLotCode || '—'}</dd></div>
          </dl>
          {activeDowntime && <ActiveDowntimeBanner activeDowntime={activeDowntime} onDowntimeFinished={() => {
            refetchActiveDowntime?.();
            refreshData?.();
          }} />}
          {idlePrompt}
          <TraceabilityScannerPanel
            focus
            mode={mode}
            onModeChange={setMode}
            onRead={handleRead}
            loading={false}
            feedback={feedback}
            cellName={cellName}
            shift={shift}
            operator={operator}
            machine={machine}
            modalOpen={modalOpen || Boolean(activePanel)}
            volumeEntry={isValidElement(volumeEntry) ? cloneElement(volumeEntry, { idPrefix: 'focus-volume' }) : volumeEntry}
            contextReady={contextReady}
            contextMessage={contextMessage}
            activeDowntime={activeDowntime}
          />
        </div>
      </main>

      <footer className="lf-focus-footer">
        <nav aria-label="Consulta rápida">
          <Dialog open={activePanel === 'history'} onOpenChange={value => setActivePanel(value ? 'history' : null)}>
            <DialogTrigger asChild><Button variant="ghost" type="button"><History aria-hidden="true" />Histórico</Button></DialogTrigger>
            <DialogContent className="lf-focus-drawer" onCloseAutoFocus={returnToScanner}>
              <DialogHeader><DialogTitle>Histórico da coleta</DialogTitle><DialogDescription>Leituras da célula e detalhes das peças.</DialogDescription></DialogHeader>
              <CollectionRecentReadsPanel
                cellId={cellId}
                cellName={cellName}
                workstationId={machine?.id}
                operatorId={operatorId}
                shift={shift}
                selectedPiece={selectedPiece}
                onSelectPiece={onSelectPiece}
                onRejectPiece={handleOpenRejectModal && (read => { setActivePanel(null); handleOpenRejectModal(read); })}
                onCreateOccurrence={handleOpenReadingOccurrence && (read => { setActivePanel(null); handleOpenReadingOccurrence(read); })}
                onOpenTraceability={handleOpenTraceabilityDrawer && (read => { setActivePanel(null); handleOpenTraceabilityDrawer(read); })}
                refreshSignal={refreshReadsSignal}
                canReject={canReject}
                realtimeEnabled={realtimeEnabled}
                periodicReconciliationEnabled={periodicReconciliationEnabled}
                refetchOnMount={false}
                localResultGenerationRef={localResultGenerationRef}
              />
            </DialogContent>
          </Dialog>
          <Dialog open={activePanel === 'indicators'} onOpenChange={value => setActivePanel(value ? 'indicators' : null)}>
            <DialogTrigger asChild><Button variant="ghost" type="button"><ChartNoAxesColumnIncreasing aria-hidden="true" />Indicadores</Button></DialogTrigger>
            <DialogContent className="lf-focus-drawer" onCloseAutoFocus={returnToScanner}>
              <DialogHeader><DialogTitle>Indicadores da coleta</DialogTitle><DialogDescription>Produção do lote e do turno da estação.</DialogDescription></DialogHeader>
              <CollectionTeamBanner team={team} operator={operator} cellName={cellName} machineName={machine?.name} />
        <CollectionLotBanner
          generalLot={currentGeneralLot}
          clientLotCode={currentClientLotCode}
          customerName={currentCustomerName}
          clientLotProgress={currentClientLotProgress}
          cellStats={cellStats}
        />
        <div className="grid gap-4 2xl:grid-cols-2">
        {/* 2. Indicadores do lote geral em coleta */}
        <section className="lf-panel space-y-3 border border-border/60 bg-card p-4">
          <h3 className="border-b border-border/60 pb-3 text-sm font-bold">
            Lote em coleta
          </h3>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KioskMetricCard label="Previsto" value={lotExpected} hint="Total da célula" icon={Activity} tone="slate" />
            <KioskMetricCard label="Aprovado" value={lotApproved} hint={cellStats?.metrics_scope === 'cell_recorded_volume_v1' ? 'Volume nesta célula' : 'Sucesso no lote'} icon={CheckCircle2} tone="emerald" />
            <KioskMetricCard label="Reprovado" value={lotRejected} hint={cellStats?.metrics_scope === 'cell_recorded_volume_v1' ? 'Volume nesta célula' : 'NC do lote'} icon={XCircle} tone="rose" />
            <KioskMetricCard label="Pendente" value={lotPending} hint="Aguardando bipagem" icon={Clock} tone="amber" />
          </div>
          {cellStats?.metrics_scope === 'cell_recorded_volume_v1' && <p className="text-xs text-muted-foreground">Volumes deste posto e célula. Previsto e pendente aguardam programação por célula.</p>}
        </section>

        {/* 3. Indicadores do turno da estação */}
        <section className="lf-panel space-y-3 border border-border/60 bg-card p-4">
          <h3 className="border-b border-border/60 pb-3 text-sm font-bold">
            Turno da estação
          </h3>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KioskMetricCard label={shiftProductionLabel} value={shiftProductionValue} hint={shiftProductionHint} icon={Activity} tone="sky" />
            <KioskMetricCard label="Aprovadas no turno" value={shiftApproved} hint="Nesta estação" icon={CheckCircle2} tone="lime" />
            <KioskMetricCard label="Reprovadas no turno" value={shiftRejected} hint="NC no turno" icon={XCircle} tone="red" />
            <KioskMetricCard label="Bloqueadas no turno" value={shiftBlocked} hint="Bloqueios do turno" icon={Clock} tone="violet" />
          </div>
        </section>

        </div>
            </DialogContent>
          </Dialog>
        </nav>
      </footer>
    </div>
  );

  return createPortal(kioskMarkup, document.body);
}
