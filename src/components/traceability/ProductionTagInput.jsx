import { forwardRef, useEffect, useId, useMemo, useState } from 'react';
import { Barcode, CheckCircle2, Keyboard, Loader2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { parseProductionScanCode, PRODUCTION_SCAN_LENGTH } from '@/lib/productionScanCode';

const ProductionTagInput = forwardRef(function ProductionTagInput({
  mode,
  value,
  onChange,
  onSubmit,
  onBlur,
  loading,
  ready = true,
  afterInput,
  scanError = null,
  capturedCount = 0,
  variant = 'default',
}, ref) {
  const [confirmed, setConfirmed] = useState(false);
  const id = useId();
  const styled = variant !== 'default';
  const compact = variant === 'compact';
  const manual = mode === 'manual';
  const parsed = parseProductionScanCode(value);
  // Código gerado (MARCENARIA-...) é lido inteiro; o contador de 8 dígitos
  // vale só para a numeração física.
  const generated = parsed.kind === 'generated';
  const digitCount = String(value || '').length;
  const complete = parsed.valid;

  useEffect(() => {
    if (!manual || !value) setConfirmed(false);
  }, [manual, value]);

  const submit = (event) => {
    event.preventDefault();
    if (!ready || !complete || (manual && !confirmed)) return;
    onSubmit?.({ confirmed: manual ? confirmed : true });
  };

  const helperText = useMemo(() => {
    if (manual) return `Digite os ${PRODUCTION_SCAN_LENGTH} dígitos ou o código MARCENARIA- da etiqueta e confirme a identificação.`;
    if (capturedCount > 0) return `${capturedCount} leitura(s) capturada(s) localmente e aguardando confirmação do servidor.`;
    if (compact) return 'Use o scanner físico para registrar a próxima peça.';
    return `A coleta é disparada automaticamente no ${PRODUCTION_SCAN_LENGTH}º dígito — não é necessário pressionar Enter.`;
  }, [capturedCount, compact, manual]);
  const placeholder = styled
    ? manual ? 'Digite o código da peça' : compact ? 'Aproxime a etiqueta do leitor' : 'Bipe a etiqueta da peça'
    : 'Leia os 8 dígitos da etiqueta — ex.: 09950001';

  return (
    <form onSubmit={submit} className={styled ? 'lf-tag-form' : 'space-y-3'}>
      {compact && <label htmlFor={`${id}-tag`} className="lf-tag-label">Código de rastreabilidade</label>}
      <div className={cn('relative', styled && 'lf-tag-field')}>
        {manual
          ? <Keyboard className="absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 text-muted-foreground" />
          : <Barcode className="absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 text-primary" />}
        <Input
          id={compact ? `${id}-tag` : undefined}
          ref={ref}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          autoComplete="off"
          inputMode={manual ? 'text' : 'numeric'}
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="done"
          disabled={!ready || (manual && loading)}
          className="lf-production-input h-16 rounded-lg border-2 border-primary/50 bg-background pl-14 pr-24 text-base font-semibold tracking-[0.12em] focus:border-primary sm:h-20 sm:text-xl"
          aria-label="Identificação produtiva"
          aria-describedby={scanError ? `${id}-help ${id}-error` : `${id}-help`}
        />
        <span className={`lf-tag-count absolute right-4 top-1/2 -translate-y-1/2 rounded-full border px-2.5 py-1 font-mono text-xs font-black tabular-nums ${
          complete
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-border bg-secondary/50 text-muted-foreground'
        }`}>
          {styled && !digitCount && !manual
            ? `${PRODUCTION_SCAN_LENGTH} dígitos`
            : generated
              ? 'Etiqueta'
              : <>{digitCount}/{PRODUCTION_SCAN_LENGTH}</>}
        </span>
      </div>

      <div id={`${id}-help`} className={styled && !compact && !manual && !capturedCount ? 'sr-only' : 'lf-tag-help flex items-center gap-2 text-xs font-medium text-muted-foreground'}>
        {!manual && !compact && <Zap className="h-4 w-4 shrink-0 text-amber-500" />}
        <span>{helperText}</span>
      </div>

      {scanError && (
        <div id={`${id}-error`} role="alert" className="rounded-xl border border-rose-500/25 bg-rose-500/8 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300">
          {scanError}
        </div>
      )}

      {afterInput}

      {manual && (
        <>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
            Confirmo que conferi o código informado.
          </label>
          <Button type="submit" disabled={!ready || loading || !complete || !confirmed} className="h-11 w-full gap-2 sm:w-auto">
            {loading ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
            {loading ? 'Processando...' : 'Confirmar baixa manual'}
          </Button>
        </>
      )}
    </form>
  );
});

export default ProductionTagInput;
