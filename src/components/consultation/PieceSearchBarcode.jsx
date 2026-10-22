import { useMemo } from 'react';
import { generateCode128Svg } from '@/lib/barcodeGenerator';

/** Encode only the physical piece identifier, never the machining search term. */
export default function PieceSearchBarcode({ value }) {
  const code = typeof value === 'string' ? value.trim() : '';
  const svg = useMemo(() => {
    if (!code) return null;
    try { return generateCode128Svg(code, { height: 44, barWidth: 2, showText: false }); }
    catch { return null; }
  }, [code]);
  if (!svg) return null;
  return <span role="img" aria-label={`Código de barras da peça: ${code}`}
    className="mt-3 block max-w-full overflow-x-auto rounded-md bg-white p-2 [&_svg]:block [&_svg]:max-w-none"
    dangerouslySetInnerHTML={{ __html: svg }} />;
}
