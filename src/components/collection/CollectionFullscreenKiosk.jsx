import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Minimize2, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  User, 
  Activity, 
  Wifi,
  WifiOff
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import TraceabilityScannerPanel from '@/components/traceability/TraceabilityScannerPanel';
import CollectionRecentReadsPanel from '@/components/collection/CollectionRecentReadsPanel';
import ActiveDowntimeBanner from '@/components/collection/ActiveDowntimeBanner';
import CollectionLotBanner from '@/components/collection/CollectionLotBanner';
import '@/styles/collection-focus.css';
import '@/styles/operations-workspace.css';
import CollectionTeamBanner from '@/components/collection/CollectionTeamBanner';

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
  useEffect(() => {
    if (!open) return undefined;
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

  const kioskMarkup = (
    <div 
      className="leoflow-workspace lf-operations lf-focus-workspace fixed left-0 top-0 right-0 bottom-0 z-[9999] flex h-[100dvh] w-[100dvw] max-h-[100dvh] max-w-[100dvw] flex-col overflow-y-auto overscroll-contain bg-background text-foreground"
      style={{ margin: 0 }}
      data-testid="collection-fullscreen-kiosk"
    >
      <header className="shrink-0 border-b border-border/70 bg-card px-4 py-4 sm:px-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3"><h1 className="text-xl font-black sm:text-2xl">Coleta em modo foco</h1><span className="rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-sm text-muted-foreground">{cellName || 'Célula não selecionada'}{machine?.name ? ` · ${machine.name}` : ''} · {shift}</span></div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 rounded-lg border border-border/70 bg-secondary/10 px-3 py-2 text-xs font-semibold"><User className="h-4 w-4" />{operator || 'Operador'}</span>
          <span className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${online ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>{online ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}{online ? 'Online' : 'Offline'}</span>
          <Button variant="outline" size="sm" type="button" onClick={onOpenDowntime} className="h-9 gap-2 rounded-lg border-amber-500/20 bg-amber-500/10 text-xs font-semibold text-amber-700 dark:text-amber-300"><AlertTriangle className="h-4 w-4" />Registrar Parada</Button>
          <Button variant="outline" size="sm" type="button" onClick={onClose} className="h-9 gap-2 rounded-lg text-xs font-semibold" title="Sair do Modo Foco (ESC)"><Minimize2 className="h-4 w-4" /><span>Sair Tela Cheia</span><kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">Esc</kbd></Button>
        </div>
      </header>
      {team && <div className="px-4 pt-3 sm:px-6"><CollectionTeamBanner team={team} operator={operator} cellName={cellName} machineName={machine?.name} /></div>}

      {/* ─── Banner de Parada Ativa se existir ────────────────────────────── */}
      {activeDowntime && (
        <div className="p-4 sm:px-6">
          <ActiveDowntimeBanner
            activeDowntime={activeDowntime}
            onDowntimeFinished={() => {
              refetchActiveDowntime?.();
              refreshData?.();
            }}
          />
        </div>
      )}

      {idlePrompt && <div className="px-4 pt-3 sm:px-6">{idlePrompt}</div>}

      {/* ─── Conteúdo Principal Kiosk ───────────────────────────────────────── */}
      <main className="flex-1 p-3 sm:p-5 space-y-4 max-w-[2000px] w-full mx-auto">

        {/* 1. Lotes em Andamento & Progresso Geral Banner */}
        <CollectionLotBanner
          generalLot={currentGeneralLot}
          clientLotCode={currentClientLotCode}
          customerName={currentCustomerName}
          clientLotProgress={currentClientLotProgress}
          cellStats={cellStats}
          focus
        />

        {/* 4. Área de Coleta Principal (Bipagem / Scanner Físico / Câmera / Manual) */}
        <section className="lf-focus-reader-grid grid items-start gap-4 xl:grid-cols-[1.25fr_1fr]">
          <div className="lf-focus-reader min-w-0">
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
              modalOpen={modalOpen}
              volumeEntry={React.isValidElement(volumeEntry) ? React.cloneElement(volumeEntry, { idPrefix: 'focus-volume' }) : volumeEntry}
              contextReady={contextReady}
              contextMessage={contextMessage}
              onOpenDowntime={onOpenDowntime}
              activeDowntime={activeDowntime}
            />
          </div>

          {/* 5. Painel de Leituras Recentes em Tempo Real */}
          <div className="lf-focus-history min-w-0 h-full flex flex-col">
            <div className="flex-1 min-h-[350px]">
              <CollectionRecentReadsPanel
                cellId={cellId}
                cellName={cellName}
                workstationId={machine?.id}
                operatorId={operatorId}
                shift={shift}
                selectedPiece={selectedPiece}
                onSelectPiece={onSelectPiece}
                onRejectPiece={handleOpenRejectModal}
                onCreateOccurrence={handleOpenReadingOccurrence}
                onOpenTraceability={handleOpenTraceabilityDrawer}
                refreshSignal={refreshReadsSignal}
                canReject={true}
                realtimeEnabled={realtimeEnabled}
                periodicReconciliationEnabled={periodicReconciliationEnabled}
                refetchOnMount={false}
                localResultGenerationRef={localResultGenerationRef}
              />
            </div>
          </div>
        </section>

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
            <KioskMetricCard label="Produção no turno" value={producedInShift} hint="Aprov. + reprov." icon={Activity} tone="sky" />
            <KioskMetricCard label="Aprovadas no turno" value={shiftApproved} hint="Nesta estação" icon={CheckCircle2} tone="lime" />
            <KioskMetricCard label="Reprovadas no turno" value={shiftRejected} hint="NC no turno" icon={XCircle} tone="red" />
            <KioskMetricCard label="Bloqueadas no turno" value={shiftBlocked} hint="Bloqueios do turno" icon={Clock} tone="violet" />
          </div>
        </section>

        </div>

      </main>
    </div>
  );

  return createPortal(kioskMarkup, document.body);
}
