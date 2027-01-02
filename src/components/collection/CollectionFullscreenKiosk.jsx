import { cloneElement, isValidElement, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChartNoAxesColumnIncreasing, History, Minimize2, Pin, PinOff, Wifi, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import LeoLogo from '@/components/ui/LeoLogo';
import TraceabilityScannerPanel from '@/components/traceability/TraceabilityScannerPanel';
import CollectionRecentReadsPanel from '@/components/collection/CollectionRecentReadsPanel';
import CollectionFocusIdentity from '@/components/collection/CollectionFocusIdentity';
import CollectionFocusIndicators from '@/components/collection/CollectionFocusIndicators';
import { CollectionPieceSearchField } from '@/components/collection/CollectionPieceSearch';
import ActiveDowntimeBanner from '@/components/collection/ActiveDowntimeBanner';
import { projectScopedStorageKey } from '@/lib/runtimeEnvironment';
import '@/styles/collection-focus.css';
import '@/styles/operations-workspace.css';
import CollectionTeamBanner from '@/components/collection/CollectionTeamBanner';

const PINNED_KEY = projectScopedStorageKey('leoflow:collection-focus-pinned');
const PINNED_HISTORY_SIZE = 15;
const readPinned = () => { try { return localStorage.getItem(PINNED_KEY) === 'true'; } catch { return false; } };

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
  currentLoad,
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
  onOpenPieceSearch,
  onOpenPiece,
}) {
  const [activePanel, setActivePanel] = useState(null);
  const [readingOpen, setReadingOpen] = useState(false);
  // Preferência do aparelho: cada posto decide se quer os números ao lado da bipagem.
  const [pinned, setPinned] = useState(readPinned);
  const asideRef = useRef(null);
  const changePinned = value => {
    setPinned(value);
    try { localStorage.setItem(PINNED_KEY, String(value)); } catch { /* vale até fechar a página */ }
  };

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

  const focusScanner = () => document.querySelector('.lf-focus-workspace .lf-production-input:enabled')?.focus({ preventScroll: true });
  const returnToScanner = (event) => {
    if (mode !== 'scanner' || modalOpen || activeDowntime) return;
    event.preventDefault();
    requestAnimationFrame(() => {
      // The frame can fire after the page (or a test environment) is gone.
      if (typeof document === 'undefined') return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      focusScanner();
    });
  };
  // O painel fixo é só consulta: depois de usar um botão ou filtro dele, o leitor volta a receber.
  const releaseAside = () => requestAnimationFrame(() => {
    if (typeof document === 'undefined' || mode !== 'scanner') return;
    if (!asideRef.current?.contains(document.activeElement)) return;
    if (document.querySelector('[role="dialog"][data-state="open"], [data-ui-layer="popup"][data-state="open"]')) return;
    focusScanner();
  });
  // Bipagem com o foco ainda em um botão do painel: a primeira tecla já vai para o leitor.
  const redirectScan = event => {
    if (mode !== 'scanner' || event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.('button') && asideRef.current?.contains(event.target)) focusScanner();
  };

  const contextLabel = [cellName, machine?.name, shift].filter(Boolean).join(' · ');
  const historyProps = {
    cellId, cellName, workstationId: machine?.id, operatorId, shift, selectedPiece, onSelectPiece, onOpenPiece,
    onRejectPiece: handleOpenRejectModal && (read => { setActivePanel(null); handleOpenRejectModal(read); }),
    onCreateOccurrence: handleOpenReadingOccurrence && (read => { setActivePanel(null); handleOpenReadingOccurrence(read); }),
    onOpenTraceability: handleOpenTraceabilityDrawer && (read => { setActivePanel(null); handleOpenTraceabilityDrawer(read); }),
    refreshSignal: refreshReadsSignal, canReject, realtimeEnabled, periodicReconciliationEnabled, refetchOnMount: false, localResultGenerationRef,
  };
  const indicatorProps = {
    generalLot: currentGeneralLot, clientLotCode: currentClientLotCode, customerName: currentCustomerName, load: currentLoad,
    clientLotProgress: currentClientLotProgress, cellStats, shift,
  };
  const pinButton = <Button type="button" variant="outline" className="lf-focus-pin"
    onClick={() => { changePinned(!pinned); if (!pinned) setActivePanel(null); }}>
    {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}{pinned ? 'Tirar da tela' : 'Manter na tela'}
  </Button>;

  const kioskMarkup = (
    <div className="leoflow-workspace lf-operations lf-focus-workspace fixed inset-0 z-[9999] h-[100dvh] w-[100dvw] overflow-y-auto overscroll-contain"
      data-testid="collection-fullscreen-kiosk" data-pinned={pinned}>
      <header className="lf-focus-header">
        <div className="lf-focus-station">
          <LeoLogo size="sm" />
          <div><h1>Modo Foco</h1><p>{[cellName || 'Célula não selecionada', machine?.name, shift].filter(Boolean).join(' · ')}</p></div>
        </div>
        {onOpenPieceSearch && <CollectionPieceSearchField onOpen={onOpenPieceSearch} />}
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
          <CollectionFocusIdentity lotCode={currentGeneralLot?.general_lot_code} orderCode={currentClientLotCode}
            customerName={currentCustomerName} load={currentLoad} />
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
            modalOpen={modalOpen || Boolean(activePanel) || readingOpen}
            volumeEntry={isValidElement(volumeEntry) ? cloneElement(volumeEntry, { idPrefix: 'focus-volume' }) : volumeEntry}
            contextReady={contextReady}
            contextMessage={contextMessage}
            activeDowntime={activeDowntime}
          />
        </div>
        {pinned && <aside ref={asideRef} className="lf-station-surface lf-focus-aside" aria-label="Indicadores e últimas leituras"
          onClick={event => { if (event.target.closest('button')) releaseAside(); }} onChange={releaseAside} onKeyDown={redirectScan}>
          <CollectionFocusIndicators pinned {...indicatorProps} />
          <CollectionRecentReadsPanel compact pageSize={PINNED_HISTORY_SIZE} {...historyProps} onReadingDetailsOpenChange={setReadingOpen} />
        </aside>}
      </main>

      <footer className="lf-focus-footer">
        <nav aria-label="Consulta rápida">
          <Dialog open={activePanel === 'history'} onOpenChange={value => setActivePanel(value ? 'history' : null)}>
            <DialogTrigger asChild><Button variant="ghost" type="button"><History aria-hidden="true" />Histórico</Button></DialogTrigger>
            <DialogContent className="lf-station-surface lf-focus-drawer lf-focus-history" onCloseAutoFocus={returnToScanner}>
              <DialogHeader className="lf-focus-drawer-header">
                <div><DialogTitle>Histórico da coleta</DialogTitle><DialogDescription>{contextLabel || 'Leituras da célula'}</DialogDescription></div>{pinButton}
              </DialogHeader>
              <CollectionRecentReadsPanel detailed {...historyProps} />
            </DialogContent>
          </Dialog>
          <Dialog open={activePanel === 'indicators'} onOpenChange={value => setActivePanel(value ? 'indicators' : null)}>
            <DialogTrigger asChild><Button variant="ghost" type="button"><ChartNoAxesColumnIncreasing aria-hidden="true" />Indicadores</Button></DialogTrigger>
            <DialogContent className="lf-station-surface lf-focus-drawer" onCloseAutoFocus={returnToScanner}>
              <DialogHeader className="lf-focus-drawer-header">
                <div><DialogTitle>Indicadores da coleta</DialogTitle><DialogDescription>{contextLabel || 'Produção do lote e do turno da estação'}</DialogDescription></div>{pinButton}
              </DialogHeader>
              <CollectionTeamBanner team={team} operator={operator} cellName={cellName} machineName={machine?.name} />
              <CollectionFocusIndicators {...indicatorProps} />
            </DialogContent>
          </Dialog>
          <Button variant="ghost" type="button" data-active={pinned} title="Deixa os indicadores e as últimas leituras ao lado da bipagem"
            onClick={event => { changePinned(!pinned); returnToScanner(event); }}>
            {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}{pinned ? 'Tirar da tela' : 'Manter na tela'}
          </Button>
        </nav>
      </footer>
    </div>
  );

  return createPortal(kioskMarkup, document.body);
}
