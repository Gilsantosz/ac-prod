import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, Lock } from 'lucide-react';
import ProductionTagInput from './ProductionTagInput';
import ScannerModeSelector from './ScannerModeSelector';
import MobileCameraScanner from './MobileCameraScanner';
import CollectionScanFeedback from '@/components/collection/CollectionScanFeedback';
import '@/styles/collection-scan.css';
import { collectionFeedbackMessage } from '@/lib/collectionFeedback';
import {
  getProductionScanCodeError,
  parseProductionScanCode,
  PRODUCTION_SCAN_LENGTH,
} from '@/lib/productionScanCode';
import {
  COLLECTION_STATES,
  collectionStateFromResult,
  getCollectionStatePresentation,
} from '@/lib/collectionStateMachine';
import { stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';

const DUPLICATE_TRIGGER_GUARD_MS = 0;
const SCANNER_STICKY_FRAME_GUARD_MS = 900;
// O código gerado (MARCENARIA-...) não tem tamanho fixo: sem Enter do leitor,
// ele é registrado quando a rajada do scanner termina. Digitação humana no
// modo scanner (teclas espaçadas) não dispara sozinha; pede Enter.
const GENERATED_SCAN_SETTLE_MS = 180;
const GENERATED_SCAN_MAX_KEY_INTERVAL_MS = 60;
const EMPTY_GENERATED_BURST = Object.freeze({ startedAt: 0, lastAt: 0, length: 0, edited: false });

export default function TraceabilityScannerPanel({
  mode,
  onModeChange,
  onRead,
  loading,
  feedback,
  cellName,
  shift,
  operator,
  machine,
  readerContext,
  onOpenDowntime,
  onToggleKiosk,
  onOpenFeedbackDetails,
  activeDowntime,
  volumeEntry,
  modalOpen = false,
  contextReady: contextReadyOverride,
  contextMessage = '',
  focus = false,
  compact = false,
}) {
  const [value, setValue] = useState('');
  const [scanError, setScanError] = useState(null);
  const [capturedCount, setCapturedCount] = useState(0);
  const inputRef = useRef(null);
  const lastCaptureRef = useRef({ code: null, at: 0 });
  const generatedBurstRef = useRef(EMPTY_GENERATED_BURST);
  const mountedRef = useRef(true);
  const refocusTimerRef = useRef(null);
  const lastApprovalSoundRef = useRef(null);
  const isSuspended = activeDowntime || modalOpen;
  const localContextReady = Boolean(cellName && shift && operator);
  const contextReady = Boolean(contextReadyOverride ?? localContextReady) && !isSuspended;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (refocusTimerRef.current) clearTimeout(refocusTimerRef.current);
    };
  }, []);

  const refocus = useCallback(() => {
    if (mode !== 'scanner' || !contextReady || isSuspended) return;
    if (refocusTimerRef.current) clearTimeout(refocusTimerRef.current);
    refocusTimerRef.current = setTimeout(() => {
      refocusTimerRef.current = null;
      if (!mountedRef.current || typeof document === 'undefined') return;
      const activeElement = document.activeElement;
      const hasOpenDialog = Boolean(document.querySelector(
        ':is([role="dialog"], [role="alertdialog"]):not([data-state="closed"]), [data-ui-layer="popup"][data-state="open"]',
      ));
      const panelId = inputRef.current?.closest('[role="tabpanel"]')?.id;
      const activatingScannerTab = Boolean(panelId
        && activeElement?.getAttribute('role') === 'tab'
        && activeElement.getAttribute('aria-selected') === 'true'
        && activeElement.getAttribute('aria-controls') === panelId);
      const returningFromFocus = compact && activeElement?.matches('.lf-open-focus')
        && inputRef.current?.closest('.lf-collection-workstation')?.contains(activeElement);
      const userIsUsingAnotherControl = (activeElement
        && activeElement !== document.body
        && activeElement !== inputRef.current
        && !activatingScannerTab
        && !returningFromFocus
        && !activeElement.matches?.('.lf-focus-reading-mode, .lf-focus-stop')
        && (!focus || inputRef.current?.closest('.lf-focus-workspace')?.contains(activeElement))
        && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(activeElement.tagName)) || hasOpenDialog;
      if (!userIsUsingAnotherControl) inputRef.current?.focus();
    }, 20);
  }, [mode, contextReady, isSuspended, focus, compact]);

  const resumeScanner = (event) => {
    if (mode !== 'scanner' || !contextReady) return;
    event.preventDefault();
    requestAnimationFrame(() => {
      if (inputRef.current && !inputRef.current.disabled) inputRef.current.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    refocus();
  }, [mode, refocus]);

  useEffect(() => {
    if (feedback) setScanError(null);
  }, [feedback]);

  const dispatchCapturedReading = useCallback((code, options = {}) => {
    if (!contextReady || activeDowntime) {
      setScanError(contextMessage || 'A coleta está bloqueada até que o contexto do operador seja confirmado.');
      return false;
    }

    const parsed = parseProductionScanCode(code);
    if (!parsed.valid) {
      setScanError(getProductionScanCodeError(code));
      return false;
    }

    const now = performance.now();
    if (
      DUPLICATE_TRIGGER_GUARD_MS > 0
      && lastCaptureRef.current.code === parsed.value
      && now - lastCaptureRef.current.at < DUPLICATE_TRIGGER_GUARD_MS
    ) {
      return false;
    }
    lastCaptureRef.current = { code: parsed.value, at: now };

    // Libera o campo antes de qualquer acesso ao IndexedDB ou à rede. Assim o
    // próximo código já pode ser recebido enquanto o anterior sincroniza.
    generatedBurstRef.current = EMPTY_GENERATED_BURST;
    setValue('');
    setScanError(null);
    setCapturedCount((current) => current + 1);

    const readerType = options.readerType
      || (mode === 'manual' ? 'manual' : 'keyboard_barcode');
    const readerName = options.readerName
      || (mode === 'manual' ? 'Digitação Manual' : 'Scanner Teclado');
    const capturedAtClient = new Date().toISOString();

    Promise.resolve(onRead({
      ...(options.extraPayload || {}),
      rawValue: parsed.value,
      readerType,
      readerName,
      mode: options.mode || mode,
      confirmed: options.confirmed ?? (mode !== 'manual'),
      cellName,
      stationName: options.stationName ?? cellName,
      operator,
      shift,
      machineId: machine?.id || null,
      machineName: machine?.name || null,
      fastPath: true,
      exactDigitCapture: parsed.kind === 'digits',
      expectedCodeLength: parsed.kind === 'digits' ? PRODUCTION_SCAN_LENGTH : null,
      capturedAtClient,
    }))
      .catch((error) => {
        console.error('Falha ao encaminhar leitura capturada:', error);
        if (mountedRef.current) {
          setScanError(error?.message || 'A leitura foi capturada, mas houve falha ao iniciar a sincronização.');
        }
      })
      .finally(() => {
        if (!mountedRef.current) return;
        setCapturedCount((current) => Math.max(0, current - 1));
        refocus();
      });

    refocus();
    return true;
  }, [activeDowntime, cellName, contextMessage, contextReady, machine, mode, onRead, operator, refocus, shift]);

  const handleValueChange = useCallback((rawValue) => {
    const parsed = parseProductionScanCode(rawValue);

    if (parsed.kind === 'generated') {
      if (parsed.overflow) {
        generatedBurstRef.current = EMPTY_GENERATED_BURST;
        setValue('');
        setScanError(getProductionScanCodeError(rawValue));
        refocus();
        return;
      }
      const now = performance.now();
      const burst = generatedBurstRef.current;
      // O leitor só acrescenta caracteres. Apagar ou trocar parte do código é
      // correção humana: daí em diante só o Enter registra. Voltar a um único
      // caractere é começar outra leitura.
      const fresh = !burst.length || parsed.compact.length === 1;
      generatedBurstRef.current = {
        startedAt: fresh ? now : burst.startedAt,
        lastAt: now,
        length: parsed.compact.length,
        edited: !fresh && (burst.edited || parsed.compact.length <= burst.length),
      };
      setValue(parsed.compact);
      setScanError(null);
      return;
    }
    generatedBurstRef.current = EMPTY_GENERATED_BURST;

    if (parsed.overflow) {
      const lastCapture = lastCaptureRef.current;
      const withinStickyFrameGuard = mode === 'scanner'
        && lastCapture.code
        && performance.now() - lastCapture.at < SCANNER_STICKY_FRAME_GUARD_MS;
      const stickyRemainder = withinStickyFrameGuard && parsed.compact.startsWith(lastCapture.code)
        ? parsed.compact.slice(lastCapture.code.length)
        : '';
      const remainder = parseProductionScanCode(stickyRemainder);

      if (stickyRemainder && !remainder.overflow) {
        setValue(remainder.value);
        setScanError(null);
        if (remainder.valid) {
          dispatchCapturedReading(remainder.value, {
            readerType: 'keyboard_barcode',
            readerName: 'Scanner Teclado',
            mode: 'scanner',
            confirmed: true,
          });
        }
        return;
      }

      setValue('');
      setScanError(getProductionScanCodeError(rawValue));
      refocus();
      return;
    }

    setValue(parsed.value);
    setScanError(null);

    if (mode === 'scanner' && parsed.valid) {
      dispatchCapturedReading(parsed.value, {
        readerType: 'keyboard_barcode',
        readerName: 'Scanner Teclado',
        mode: 'scanner',
        confirmed: true,
      });
    }
  }, [dispatchCapturedReading, mode, refocus]);

  useEffect(() => {
    if (mode !== 'scanner') return undefined;
    const parsed = parseProductionScanCode(value);
    if (parsed.kind !== 'generated' || !parsed.valid) return undefined;
    const settle = setTimeout(() => {
      const burst = generatedBurstRef.current;
      const keyInterval = (burst.lastAt - burst.startedAt) / Math.max(1, burst.length - 1);
      if (burst.edited || keyInterval > GENERATED_SCAN_MAX_KEY_INTERVAL_MS) {
        setScanError('Confira o código e pressione Enter para registrar.');
        return;
      }
      dispatchCapturedReading(parsed.value, {
        readerType: 'keyboard_barcode',
        readerName: 'Scanner Teclado',
        mode: 'scanner',
        confirmed: true,
      });
    }, GENERATED_SCAN_SETTLE_MS);
    return () => clearTimeout(settle);
  }, [dispatchCapturedReading, mode, value]);

  const submitInput = useCallback(({ confirmed = mode !== 'manual' } = {}) => {
    const parsed = parseProductionScanCode(value);
    if (!parsed.valid) {
      setScanError(getProductionScanCodeError(value));
      return;
    }
    if (mode === 'manual' && !confirmed) {
      setScanError('Confirme que o código foi conferido antes da baixa manual.');
      return;
    }

    dispatchCapturedReading(parsed.value, {
      readerType: mode === 'manual' ? 'manual' : 'keyboard_barcode',
      readerName: mode === 'manual' ? 'Digitação Manual' : 'Scanner Teclado',
      mode,
      confirmed,
    });
  }, [dispatchCapturedReading, mode, value]);

  const submitCamera = useCallback((cameraReading) => {
    if (activeDowntime) return;
    const rawValue = cameraReading?.rawValue
      ?? cameraReading?.raw_value
      ?? cameraReading?.tagValue
      ?? '';
    const parsed = parseProductionScanCode(rawValue);
    if (!parsed.valid) {
      setScanError(getProductionScanCodeError(rawValue));
      return;
    }

    dispatchCapturedReading(parsed.value, {
      readerType: cameraReading?.readerType || 'camera_barcode',
      readerName: cameraReading?.readerName || 'Câmera do celular',
      mode: 'camera',
      confirmed: true,
      stationName: '',
      extraPayload: cameraReading,
    });
  }, [activeDowntime, dispatchCapturedReading]);

  useEffect(() => {
    if (!feedback) return;
    const state = collectionStateFromResult(feedback);
    if (state !== COLLECTION_STATES.APPROVED) return;
    const soundKey = `${feedback.client_event_id || feedback.reading?.id || 'approved'}:${state}`;
    if (lastApprovalSoundRef.current === soundKey) return;
    lastApprovalSoundRef.current = soundKey;

    const playApprovalSound = () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
        osc.onended = () => ctx.close?.();
        osc.start();
        osc.stop(ctx.currentTime + 0.12);
      } catch (error) {
        console.error('Falha na execução do áudio de bip:', error);
      }
    };

    playApprovalSound();
  }, [feedback]);

  const feedbackPresentation = feedback
    ? getCollectionStatePresentation(collectionStateFromResult(feedback))
    : null;
  const feedbackTone = feedbackPresentation?.tone || 'neutral';
  const styled = focus || compact;

  return (
    <div className={focus ? 'lf-focus-scanner' : compact
      ? 'lf-scanner-panel lf-panel lf-scanner-panel-compact'
      : 'lf-scanner-panel lf-panel space-y-4 border border-border/70 bg-card p-4 shadow-sm sm:p-5'}>
      {focus && <CollectionScanFeedback feedback={feedback} focus ready={contextReadyOverride ?? localContextReady} stopped={Boolean(activeDowntime)} />}
      {focus ? (
        <div className="lf-focus-reader-heading">
          <h3>{mode === 'scanner' ? 'Próxima peça' : 'Leitura de etiquetas'}</h3>
          <ScannerModeSelector value={mode} onChange={onModeChange} focus onCloseAutoFocus={resumeScanner} />
        </div>
      ) : <ScannerModeSelector value={mode} onChange={onModeChange} onOpenDowntime={onOpenDowntime} onToggleKiosk={onToggleKiosk} compact={compact} ready={contextReady && mode === 'scanner'} />}

      {activeDowntime ? (
        <div className="space-y-2 rounded-2xl border-2 border-amber-600/60 bg-amber-500/10 p-5 text-amber-900 shadow-md animate-in fade-in duration-200 dark:text-amber-200">
          <div className="flex items-center gap-2.5 text-sm font-black uppercase tracking-wider text-amber-700 dark:text-amber-300">
            <Lock className="h-5 w-5 shrink-0 animate-pulse text-amber-600" />
            <span>SISTEMA DE COLETA BLOQUEADO POR PARADA EM ANDAMENTO</span>
          </div>
          <p className="text-xs font-medium leading-relaxed">
            Parada ativa: <strong className="font-bold text-foreground">{activeDowntime.reason || 'Parada Operacional'}</strong>. A baixa e leitura de peças ficam travadas até que o cronômetro da parada seja encerrado no painel acima.
          </p>
        </div>
      ) : (
        <>
          {!contextReady && (!styled || !modalOpen) && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" role="status">
              {contextMessage || 'Selecione a célula e confirme o turno para liberar a coleta.'}
            </div>
          )}

          {mode === 'volume' ? (
            volumeEntry
          ) : mode === 'camera' ? (
            contextReady
              ? <MobileCameraScanner active onDetected={submitCamera} onManual={() => onModeChange('manual')} feedback={feedback} />
              : null
          ) : (
            <ProductionTagInput
              ref={inputRef}
              mode={mode}
              value={value}
              onChange={handleValueChange}
              onSubmit={submitInput}
              onBlur={refocus}
              loading={loading}
              ready={contextReady}
              afterInput={readerContext}
              scanError={scanError}
              capturedCount={capturedCount}
              variant={focus ? 'focus' : compact ? 'compact' : 'default'}
            />
          )}

          {mode === 'camera' && readerContext}
        </>
      )}

      {!focus && compact && <CollectionScanFeedback feedback={feedback} ready={contextReady} stopped={Boolean(activeDowntime)} onOpenDetails={onOpenFeedbackDetails} />}
      {!styled && feedback && (
        <div
          role="status"
          data-status={feedback.status}
          data-collection-state={feedbackPresentation.state}
          className={`lf-scan-feedback flex flex-col gap-1.5 rounded-lg border p-3 transition-all ${
            feedbackTone === 'danger'
              ? 'border-red-300 border-red-500/30 bg-red-500/5 text-red-600 dark:bg-red-950/10 dark:text-red-400'
              : feedbackTone === 'warning'
                ? 'border-amber-300 border-amber-500/30 bg-amber-500/5 text-amber-600 dark:bg-amber-950/10 dark:text-amber-400'
                : feedbackTone === 'neutral'
                  ? 'border-blue-500/30 bg-blue-500/5 text-blue-600 dark:bg-blue-950/10 dark:text-blue-400'
                  : 'border-emerald-300 border-emerald-500/30 bg-emerald-500/5 text-emerald-600 dark:bg-emerald-950/10 dark:text-emerald-400'
          }`}
        >
          <div className="flex items-center gap-2 text-base font-bold uppercase tracking-wide">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              feedbackTone === 'approved'
                ? 'bg-emerald-500'
                : feedbackTone === 'danger'
                  ? 'bg-red-500'
                  : feedbackTone === 'warning'
                    ? 'bg-amber-500'
                    : 'bg-blue-500'
            }`} />
            {feedbackPresentation.label}
          </div>
          <p className="text-sm font-medium leading-relaxed">
            {collectionFeedbackMessage(feedback, feedbackPresentation.state)}
          </p>
          {(feedback.item || feedback.lot || feedback.order) && (
            <div className="mt-1 grid grid-cols-2 gap-2 border-t border-current/15 pt-2 text-xs lg:grid-cols-5">
              <div><span className="block opacity-70">Peça</span><strong className="break-all font-mono">{stripReplacementSuffix(feedback.item?.traceability_code || feedback.item?.piece_uid || feedback.reading?.tag_value) || '—'}</strong></div>
              <div><span className="block opacity-70">Pedido</span><strong>{feedback.lot?.lot_code || '—'}</strong></div>
              <div><span className="block opacity-70">Pedido / OP</span><strong>{feedback.order?.order_number || feedback.order?.order_code || '—'}</strong></div>
              <div><span className="block opacity-70">Cliente</span><strong>{feedback.order?.customer_name || '—'}</strong></div>
              <div><span className="block opacity-70">Andamento do Pedido</span><strong>{(feedback.lot_progress_percent ?? feedback.lot?.progress_percent) != null ? `${Number(feedback.lot_progress_percent ?? feedback.lot?.progress_percent).toFixed(1)}%` : '—'}</strong></div>
            </div>
          )}
        </div>
      )}

      {!styled && <div className="flex items-start gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <Info className="h-4 w-4 shrink-0" />
        <span>Célula: <strong className="text-foreground">{cellName || 'não selecionada'}</strong>{machine && <> · Máquina: <strong className="text-foreground">{machine.name}</strong></>} · Turno: <strong className="text-foreground">{shift || 'não informado'}</strong> · Operador: <strong className="text-foreground">{operator || 'não informado'}</strong></span>
      </div>}
    </div>
  );
}
