import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { assemblyGuide, assemblyWorkspace } from '@/lib/pieceAssemblyService';
import { searchMobilePieces } from '@/lib/mobilePieceSearchService';
import { AssemblyView } from '@/components/assembly/PieceAssemblyPanel';
import { pieceBoxDimensions } from '@/lib/pieceAssemblyModel.mjs';
import { technicalWorkspace } from '@/lib/pieceTechnicalService';
const MobilePieceCapture = lazy(() => import('@/components/consultation/MobilePieceCapture'));
import PieceDetailDialog from '@/components/consultation/PieceDetailDialog';

export default function PieceAssemblyGuide({ external = false }) {
  const workspace = useSectorWorkspace();
  const [params] = useSearchParams();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('acesso') || '');
  const [code, setCode] = useState(params.get('codigo') || '');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const [details, setDetails] = useState(null);
  const request = useRef(null);
  const sector = workspace?.context;
  const lookup = useCallback(async value => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setResult(null); setCamera(false); setDetails(null);
    try {
      if (value && !/^\d{8}$/.test(value)) throw new Error('Digite os oito dígitos da etiqueta física.');
      let document, piece, technicalByPiece, technicalWarning;
      if (external) {
        document = await assemblyGuide(token, value, controller.signal);
        const selected = document.selected_piece_id;
        piece = document.parts.find(part => part.piece.id === selected)?.piece || document.parts[0]?.piece;
        technicalByPiece = document.technical_by_piece;
      } else {
        if (!value) throw new Error('Leia ou digite a etiqueta para localizar a ocorrência.');
        const rows = await searchMobilePieces({ query: value, sectorId: sector?.id }, controller.signal);
        const exact = rows.rows.filter(row => row.traceability_code === value);
        if (exact.length !== 1) throw new Error(exact.length ? 'Etiqueta ambígua. Solicite a conferência no PCP.' : 'Etiqueta não encontrada no setor autorizado. Confira o código.');
        piece = exact[0]; document = await assemblyWorkspace('piece', { piece_id: piece.id }, sector, controller.signal);
        try { technicalByPiece = await technicalWorkspace('documents', { piece_ids: document?.validated ? document.parts.map(part => part.piece.id) : [piece.id] }, sector, controller.signal); }
        catch (cause) { if (controller.signal.aborted) throw cause; technicalWarning = cause.message; }
      }
      if (!controller.signal.aborted) setResult({ piece, document, technicalByPiece, technicalWarning });
    } catch (cause) { if (!controller.signal.aborted) setError(cause.message); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }, [external, token, sector]);
  useEffect(() => {
    if (external || params.get('codigo')) void lookup(params.get('codigo') || '');
    return () => request.current?.abort();
  }, [lookup, params, external]);
  useEffect(() => {
    if (!external || !result) return undefined;
    const timer = setInterval(() => { if (!document.hidden) void lookup(code); }, 30000);
    return () => clearInterval(timer);
  }, [external, result, lookup, code]);
  const onReference = useCallback(value => { setCode(value.query); void lookup(value.query); }, [lookup]);
  return <main className="mx-auto min-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] w-full max-w-6xl space-y-4 bg-background p-4 text-foreground sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs text-muted-foreground">LeoFlow · Montagem</p><h1 className="text-2xl font-bold">Guia da peça</h1></div>{!external && <Button variant="outline" asChild><Link to="/consulta-mobile">Voltar à consulta</Link></Button>}</header>
    <form className="flex flex-wrap items-end gap-2 rounded-xl border border-border p-3" onSubmit={e => { e.preventDefault(); void lookup(code); }}>
      <label className="min-w-0 grow text-sm">Etiqueta de rastreabilidade<Input value={code} inputMode="numeric" maxLength={8} autoComplete="off" onChange={e => setCode(e.target.value.replace(/\D/g, ''))} placeholder="Oito dígitos da etiqueta" /></label>
      <Button disabled={busy || code.length !== 8} type="submit">Consultar etiqueta</Button><Button type="button" variant="outline" onClick={() => setCamera(value => !value)}>Ler pela câmera</Button>
    </form>
    {camera && <Suspense fallback={<p role="status">Abrindo leitor…</p>}><MobilePieceCapture onReference={onReference} onClose={() => setCamera(false)} /></Suspense>}
    {busy && <p role="status">Conferindo acesso e montagem…</p>}
    {error && <p role="alert" className="rounded-xl border border-amber-500/30 p-4 text-sm">{error} {external && 'Solicite ao responsável um acesso atualizado ao guia.'}</p>}
    {result?.piece && <>
      {result.technicalWarning && <p role="alert" className="text-sm">Referência técnica indisponível. {result.technicalWarning}</p>}
      <AssemblyView key={`${result.piece.id}:${result.document?.version}`} piece={result.piece} document={result.document} technicalByPiece={result.technicalByPiece} sector={external ? undefined : sector} external={external} onDetails={selected => setDetails(value => value?.id === selected.id ? null : selected)} />
      {details && !external && <PieceDetailDialog pieceId={details.id} onClose={() => setDetails(null)} />}
      {details && external && <section className="rounded-xl border border-border p-4 space-y-2" aria-label="Detalhes da peça no guia"><h2 className="font-bold">{details.piece_name}</h2><p>{details.traceability_code || 'Sem código físico'}</p><p>Medidas · {pieceBoxDimensions(details)?.join(' × ') || 'Não informadas'} mm</p><p>Material · {details.material || 'Não informado'}</p><p>Ambiente · {result.document?.environment || details.environment || 'Não informado'}</p></section>}
      <Button variant="outline" onClick={() => { setResult(null); setCode(''); setCamera(true); }}>Ler outra etiqueta</Button>
    </>}
  </main>;
}
