import { useMemo } from 'react';
import { generateCode128Svg } from '@/lib/barcodeGenerator';
import { pieceMachining } from '@/lib/pieceMachining.mjs';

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
    {svg && <div role="img" aria-label={`${barcodeLabel}: ${code}`} className="mt-2 rounded bg-white p-1 [&_svg]:mx-auto [&_svg]:block [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />}
    {code && !svg && <p className="mt-1 text-xs text-muted-foreground">Código de barras indisponível para este identificador.</p>}
  </div>;
}

export default function PieceIdentificationCodes({ piece, embedded = false }) {
  const { machiningSideA: a, machiningSideB: b, machiningCode } = pieceMachining(piece);
  return <section aria-label="Códigos da peça" className={embedded ? 'piece-reference-barcodes' : 'rounded-xl border border-border/60 p-3'}>
    {!embedded && <h4 className="mb-2 text-sm font-semibold">Códigos da peça</h4>}
    <div className="grid gap-2">
      <IdentificationCode label="Código de rastreabilidade" barcodeLabel="Código de barras de rastreabilidade" value={piece.traceability_code} />
      {a || b ? <>
        <IdentificationCode label="Usinagem lado A" barcodeLabel="Código de barras de usinagem A" value={a} />
        <IdentificationCode label="Usinagem lado B" barcodeLabel="Código de barras de usinagem B" value={b} />
      </> : <IdentificationCode label="Código de usinagem" barcodeLabel="Código de barras de usinagem" value={machiningCode} />}
    </div>
  </section>;
}
