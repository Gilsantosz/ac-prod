import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Maximize2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { loadConsultationPieceDrawing } from '@/lib/consultationDrawingService';
import { pieceDrawingSchematic, pieceDrawingVector, positiveDrawingMeasure } from '@/lib/consultationDrawingModel.mjs';
import { loadReplacementPieceDrawing } from '@/lib/replacementPieceDrawingService';
import { pieceProjectSpecification } from '@/lib/pieceProjectSpecification.mjs';

const measure = value => {
  const number = positiveDrawingMeasure(value);
  return number === null ? 'Não informada' : `${number.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} mm`;
};

export default function PieceDrawingPreview({ piece, sector, replacementOrderId, compact = false }) {
  const [expanded, setExpanded] = useState(false);
  const identity = [sector?.accountId, sector?.id, sector?.generation, piece.id, piece.pcp_import_batch_id, piece.traceability_code, replacementOrderId ?? null];
  const enabled = Boolean(sector?.id && piece.id && (replacementOrderId || piece.pcp_import_batch_id && piece.traceability_code));
  const drawing = useQuery({
    queryKey: ['consultation-piece-drawing', ...identity],
    queryFn: ({ signal }) => replacementOrderId ? loadReplacementPieceDrawing(piece, sector, signal, replacementOrderId) : loadConsultationPieceDrawing(piece, sector, signal),
    // Same key and cache as the 3D view, so opening both downloads/vectorizes once.
    enabled, retry: false, staleTime: 10 * 60_000, gcTime: 30 * 60_000,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000 },
  });
  const identityKey = JSON.stringify(identity);
  useEffect(() => { setExpanded(false); }, [identityKey]);
  const state = { result: drawing.data, error: drawing.error?.message || '', loading: enabled && drawing.isPending };
  const vector = useMemo(() => pieceDrawingVector(state.result?.label?.DESENHO_VETOR), [state.result]);
  const specification = pieceProjectSpecification(piece, state.result?.source);
  const reference = piece.is_documented_label_reference === true;
  const schematic = pieceDrawingSchematic(specification);
  const box = schematic || (reference ? { x: 85, y: 50, width: 280, height: 150 } : null);
  const title = vector ? 'Desenho da peça' : reference ? 'Esquema ilustrativo do produto do CSV' : 'Esquema dimensional';
  return <section aria-label="Desenho e medidas da peça" data-compact={compact || undefined} className={compact ? "piece-drawing-compact rounded-xl border border-border/60" : "rounded-xl border border-border/60 p-3"}>
    <div className={compact ? "piece-drawing-tools" : "flex flex-wrap items-center justify-between gap-2"}>
      <h4 className={compact ? "sr-only" : "text-sm font-semibold"}>{title}</h4>
      {!compact && <span className="text-[11px] text-muted-foreground">{vector ? 'Origem: desenho importado no PCP' : reference ? 'Base: descrição do produto no CSV · conferir medidas' : specification.dimensionSource === 'description' ? 'Base: descrição do item · coluna L do PCP' : 'Base: medidas cadastradas da peça'} · Sem escala</span>}
      {vector && <Button type="button" aria-label="Ampliar desenho" variant="outline" size="sm" className="gap-2" onClick={() => setExpanded(true)}><Maximize2 className="h-3.5 w-3.5" />{compact ? 'Ampliar' : 'Ampliar desenho'}</Button>}
    </div>
    <figure className={compact ? "piece-drawing-compact-figure" : "mt-3"}>
      {!vector && <div role="note" className="mb-2 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200"><AlertTriangle className="h-4 w-4 shrink-0" /><p><strong className={compact ? "" : "block"}>DESENHO NÃO OFICIAL</strong>{!compact && <>Esquema gerado pelas medidas da peça. Não substitui o desenho de fabricação.</>}</p></div>}
      <div className="bg-white text-black">
        {vector ? <svg role="img" aria-label="Desenho real da peça importado no PCP" viewBox={`0 0 ${vector.width} ${vector.height}`} preserveAspectRatio="xMidYMid meet" className="block h-auto max-h-[28rem] w-full p-2">
          <path d={vector.path} fill="black" />
        </svg> : box ? <svg role="img" aria-label="Esquema proporcional com comprimento e largura" viewBox="0 0 450 270" className="h-56 w-full">
          <rect x={box.x} y={box.y} width={box.width} height={box.height} fill="none" stroke="currentColor" strokeWidth="1.5" />
          {(schematic || !reference) && <><g fill="none" stroke="currentColor" strokeWidth="1">
            <path d={`M${box.x} ${box.y-8}V${box.y-21}M${box.x+box.width} ${box.y-8}V${box.y-21}M${box.x} ${box.y-15}H${box.x+box.width}`} />
            <path d={`M${box.x-8} ${box.y}H${box.x-21}M${box.x-8} ${box.y+box.height}H${box.x-21}M${box.x-15} ${box.y}V${box.y+box.height}`} />
          </g>
          <text x={box.x+box.width/2} y={box.y-24} textAnchor="middle" fontSize="12">{measure(specification.length)}</text>
          <text transform={`translate(${box.x-24} ${box.y+box.height/2}) rotate(-90)`} textAnchor="middle" fontSize="12">{measure(specification.width)}</text></>}
          {!compact && <text x="225" y="256" textAnchor="middle" fontSize="11">{reference ? 'Ilustrativo · conferir medidas e projeto' : 'Esquema dimensional · não representa furos ou usinagens'}</text>}
        </svg> : <p className="p-6 text-center text-sm">Medidas insuficientes para apresentar um esquema proporcional.</p>}
      </div>
      {!compact && specification.description && <p className="mt-2 whitespace-normal break-words text-sm font-semibold leading-relaxed">{specification.description}</p>}
      {!compact && <figcaption className="mt-2 grid grid-cols-3 gap-2 text-xs">
        {[['Comprimento',specification.length],['Largura',specification.width],['Espessura',specification.thickness]].map(([label,value]) => <div key={label}><span className="text-muted-foreground">{label}</span><strong className="mt-1 block">{measure(value)}</strong></div>)}
      </figcaption>}
      {!compact && specification.ambiguousDescription && <p role="note" className="mt-2 text-xs text-amber-800 dark:text-amber-200">{reference ? 'A descrição apresenta mais de uma sequência de medidas. Confira os eixos na revisão da etiqueta; o esquema é ilustrativo.' : 'A descrição contém medidas ambíguas ou inválidas. Exibindo as medidas individuais cadastradas da peça; confira o projeto.'}</p>}
      {!compact && (specification.machiningSideA || specification.machiningSideB) && <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">{[['Usinagem lado A · coluna P',specification.machiningSideA],['Usinagem lado B · coluna Q',specification.machiningSideB]].map(([label,code]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 break-all font-mono font-bold">{code || 'Não informado'}</dd></div>)}</dl>}
    </figure>
    {state.loading ? <p role="status" className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><RefreshCw className="h-3.5 w-3.5 animate-spin" />Carregando desenho vinculado à peça…</p>
      : !compact && !vector && <p className="mt-2 text-xs text-muted-foreground">{reference ? 'Produto do CSV sem desenho físico individual vinculado. Você pode gerar sua etiqueta de identificação após conferir os dados; o esquema não substitui o projeto.' : 'Desenho técnico indisponível. O esquema usa as medidas da peça, com prioridade para sua descrição; não substitui o desenho de fabricação.'}</p>}
    {!compact && (state.error || state.result?.warnings?.length > 0) && <div className="mt-2 space-y-2 text-xs text-muted-foreground">
      <p role="status">{state.error || 'Não foi possível carregar o desenho original. As informações da peça e a impressão continuam disponíveis.'}</p>
      <Button variant="outline" size="sm" disabled={state.loading || drawing.isFetching} onClick={() => drawing.refetch()}>Tentar carregar desenho novamente</Button>
    </div>}
    {compact && <details className="piece-drawing-notes">
      <summary>Notas e origem do desenho{specification.ambiguousDescription ? ' · conferir medidas' : state.error ? ' · indisponível' : ''}</summary>
      <div>
        <p>{vector ? 'Origem: desenho importado no PCP' : reference ? 'Base: descrição do produto no CSV · conferir medidas' : specification.dimensionSource === 'description' ? 'Base: descrição do item · coluna L do PCP' : 'Base: medidas cadastradas da peça'} · Sem escala</p>
        {!vector && <p>{reference ? 'Produto do CSV sem desenho físico individual vinculado.' : 'Desenho técnico indisponível.'} O esquema usa as medidas da peça, não representa furos ou usinagens e não substitui o desenho de fabricação.</p>}
        {specification.description && <p>{specification.description}</p>}
        <dl>{[['Comprimento',specification.length],['Largura',specification.width],['Espessura',specification.thickness]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{measure(value)}</dd></div>)}</dl>
        {specification.ambiguousDescription && <p role="note">A descrição contém medidas ambíguas ou inválidas. Exibindo as medidas individuais cadastradas da peça; confira o projeto.</p>}
        {(specification.machiningSideA || specification.machiningSideB) && <dl>{[['Usinagem lado A · coluna P',specification.machiningSideA],['Usinagem lado B · coluna Q',specification.machiningSideB]].map(([label,code]) => <div key={label}><dt>{label}</dt><dd>{code || 'Não informado'}</dd></div>)}</dl>}
        {(state.error || state.result?.warnings?.length > 0) && <><p role="status">{state.error || 'Não foi possível carregar o desenho original. As informações da peça e a impressão continuam disponíveis.'}</p><Button variant="outline" size="sm" disabled={state.loading || drawing.isFetching} onClick={() => drawing.refetch()}>Tentar carregar desenho novamente</Button></>}
      </div>
    </details>}
    <Dialog open={expanded && Boolean(vector)} onOpenChange={setExpanded}>
      <DialogContent className="flex max-h-[94dvh] w-[calc(100vw_-_1rem)] max-w-5xl flex-col gap-3 overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left"><DialogTitle>Desenho completo da peça</DialogTitle><DialogDescription className="whitespace-normal break-words">{specification.description || 'Desenho importado no PCP'} · Sem escala</DialogDescription></DialogHeader>
        {vector && <svg role="img" aria-label="Desenho ampliado com todas as legendas do PCP" viewBox={`0 0 ${vector.width} ${vector.height}`} preserveAspectRatio="xMidYMid meet" className="min-h-0 w-full flex-1 bg-white p-3" style={{ height: '70dvh' }}><path d={vector.path} fill="black" /></svg>}
      </DialogContent>
    </Dialog>
  </section>;
}

