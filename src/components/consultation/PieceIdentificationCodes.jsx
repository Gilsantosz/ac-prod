import { useMemo } from 'react';
import { generateCode128Svg } from '@/lib/barcodeGenerator';

function IdentificationCode({ label, barcodeLabel, value }) {
  const code = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  const svg = useMemo(() => {
    if (!code) return null;
    try { return generateCode128Svg(code, { height: 44, barWidth: 2, showText: false }); }
    catch { return null; }
  }, [code]);

  return <div role="group" aria-label={label} className="min-w-0 rounded-lg border border-border/60 p-2.5">
    <h5 className="text-xs text-muted-foreground">{label}</h5>
    <p className="mt-1 break-all font-mono text-lg font-bold leading-tight tabular-nums">{code || 'Indisponível'}</p>
    {svg && <div role="img" aria-label={`${barcodeLabel}: ${code}`} className="mt-2 overflow-x-auto rounded bg-white p-1 [&_svg]:block [&_svg]:max-w-none" dangerouslySetInnerHTML={{ __html: svg }} />}
    {code && !svg && <p className="mt-1 text-xs text-muted-foreground">Código de barras indisponível para este identificador.</p>}
  </div>;
}

export default function PieceIdentificationCodes({ piece }) {
  return <section aria-label="Códigos da peça" className="rounded-xl border border-border/60 p-3">
    <h4 className="text-sm font-semibold">Códigos da peça</h4>
    <div className="mt-2 grid gap-2">
      <IdentificationCode label="Código de rastreabilidade" barcodeLabel="Código de barras de rastreabilidade" value={piece.traceability_code} />
      <IdentificationCode label="Código de usinagem" barcodeLabel="Código de barras de usinagem" value={piece.machining_code} />
    </div>
  </section>;
}
