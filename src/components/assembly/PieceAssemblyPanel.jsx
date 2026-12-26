import { Fragment, lazy, Suspense, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { usePageAccess } from '@/hooks/usePageAccess';
import { assemblyWorkspace } from '@/lib/pieceAssemblyService';
import { pieceBoxDimensions } from '@/lib/pieceAssemblyModel.mjs';
import { normalizeTechnicalDocument } from '@/lib/pieceTechnicalModel.mjs';
import { withWoodworkingLibrary } from '@/lib/woodworkingLibrary.mjs';
import { describePiece, identityFacts } from '@/lib/pieceIdentity.mjs';
import { pieceShape } from '@/lib/pieceShape.mjs';
import { technicalWorkspace, loadPieceDrawingReferences } from '@/lib/pieceTechnicalService';
import { loadPieceLabelSources, loadPieceModule } from '@/lib/orderConsultationService';
import { estimateModuleAssembly, moduleKeyFromRow } from '@/lib/moduleAssemblyEstimate.mjs';
import { cutPlanAttributes, exactCutPlanRow, grainLabel } from '@/lib/pieceCutPlanSource.mjs';
import { loadReplacementPieceDrawing } from '@/lib/replacementPieceDrawingService';
import { CONSULTATION_DRAWING_CACHE, consultationDrawingKey, loadConsultationPieceDrawing } from '@/lib/consultationDrawingService';
import { drawingEdgeFaces, DRAWING_HOLES_VERSION } from '@/lib/pieceDrawingHoles.mjs';
import { reconstructPieceDrawing, analyzeDrawingReferences } from '@/lib/pieceReconstructionClient';
import { readDrawingDimensions } from '@/lib/pieceDrawingDimensions';
import AssemblyEditor from './AssemblyEditor';
import { physicalTraceabilityCode } from '@/lib/pieceTraceability.mjs';
const PieceScene = lazy(() => import('./PieceScene'));
const PieceTechnicalEditor = lazy(() => import('./PieceTechnicalEditor'));
const PieceReferenceLibrary = lazy(() => import('./PieceReferenceLibrary'));
const PieceSourceEvidence = lazy(() => import('./PieceSourceEvidence'));

function Segmented({ label, options, value, onChange }) {
  return <div role="group" aria-label={label} className="flex max-w-full overflow-x-auto rounded-lg border border-border bg-secondary/40 p-0.5 sm:inline-flex sm:flex-wrap">
    {options.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
      className={`min-h-11 shrink-0 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors sm:min-h-0 sm:py-1.5 ${value === key ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground hover:bg-background'}`}>{text}</button>)}
  </div>;
}

export function AssemblyView({ piece, document, onDetails, external = false, technicalByPiece, sector, moduleOption, onReview }) {
  const [selected, setSelected] = useState(piece.id);
  const [mode, setMode] = useState(document?.validated ? 'assembled' : 'isolated');
  const [separation, setSeparation] = useState(200);
  const [transparent, setTransparent] = useState(false);
  // Optional internal view: the piece inside its module, positions estimated from the CSV.
  const estimate = !external && !document?.validated && moduleOption?.enabled ? moduleOption.estimate : null;
  const moduleParts = estimate?.parts?.length ? estimate.parts : null;
  const [, setOperation] = useState(null);
  const single = useMemo(() => [{ piece, position: [0, 0, 0], rotation: [0, 0, 0], location: '' }], [piece]);
  const parts = useMemo(() => (document?.validated ? document.parts : moduleParts || single).map(part => part.piece.id === piece.id ? { ...part, piece } : part), [document, moduleParts, single, piece]);
  const showModule = Boolean(moduleParts) && mode !== 'isolated';
  const current = parts.find(part => part.piece.id === selected) || parts[0];
  const documents = technicalByPiece || document?.technical_by_piece || {};
  const technical = current ? normalizeTechnicalDocument(current.piece, documents[current.piece.id] || current.piece.technical) : null;
  if (!current || !pieceBoxDimensions(current.piece)) return <p role="status" className="p-4 text-sm">Medidas válidas não disponíveis para gerar o 3D desta ocorrência. Consulte o detalhamento e confira o cadastro.</p>;
  const dimensionsText = pieceBoxDimensions(current.piece).join(' × ');
  const marks = current.piece.drawing_reconstruction?.annotations?.length || 0;
  // Furos que a biblioteca da marcenaria explicou pela descrição da peça (só na tela, a conferir).
  const libraryDocument = withWoodworkingLibrary(current.piece, documents[current.piece.id] || current.piece.technical || current.technical), library = libraryDocument?.library;
  const libraryHoles = library?.models?.reduce((sum, model) => sum + model.count, 0) || 0;
  // Canal, rebaixo e recorte também são modelos da biblioteca, mas não contam como furo.
  const libraryDrills = libraryHoles && (libraryDocument.operations || []).filter(op => op.type === 'hole').length;
  const described = describePiece(current.piece, pieceBoxDimensions(current.piece), libraryDocument?.operations || technical.operations);
  const facts = identityFacts(described, pieceShape(described, pieceBoxDimensions(current.piece)));
  const chips = [grainLabel(technical.grain), marks > 0 && `${marks} marca(s) de furo no desenho`, libraryDrills > 0 && `${libraryDrills} furo(s) pela biblioteca`, libraryHoles > libraryDrills && `${libraryHoles - libraryDrills} rasgo(s) ou recorte(s) pela biblioteca`, technical.pendingOperations.length > 0 && `${technical.pendingOperations.length} pendente(s) de conferência`].filter(Boolean);
  // Ficha da peça: primeira seção do painel lateral do 3D (mesmo desenho do protótipo aprovado).
  const sidebarTop = <section>
    <h2>Peça</h2>
    <p className="pv-name">{current.piece.piece_name || 'Peça'}</p>
    <p className="pv-code">{physicalTraceabilityCode(current.piece) || 'Sem código físico'}</p>
    <dl className="pv-facts">
      {facts.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}
      <dt>Medidas</dt><dd>{dimensionsText} mm</dd>
      <dt>Material</dt><dd>{current.piece.material || 'Material não informado'}</dd>
      <dt>Origem</dt><dd>{libraryHoles > 0 ? `Contorno calibrado pelo desenho; ${libraryHoles} usinagem(ns) pela biblioteca da marcenaria (${library.models.map(model => model.label).join(', ')}), a conferir.` : technical.geometryState === 'validated' ? `${technical.operations.length} operação(ões) conferida(s) na geometria.` : current.piece.drawing_reconstruction?.profile ? 'Contorno calibrado pelo desenho · aproximação visual.' : 'Geometria simplificada pelas medidas.'}{technical.pendingOperations.length > 0 && ` ${technical.pendingOperations.length} operação(ões) pendente(s) de conferência.`}</dd>
    </dl>
    {chips.length > 0 && <div className="pv-chips">{chips.map(chip => <span key={chip} className="pv-chip">{chip}</span>)}</div>}
    {showModule && <p className="pv-say">{current.location}</p>}
    {document?.validated ? <><p className="pv-say"><b>{document.name} · {document.environment}</b></p><p className="pv-say">{current.location}</p><p className="pv-say">Montagem validada · versão {document.version}{document.validated_at && ` · ${new Date(document.validated_at).toLocaleDateString('pt-BR')}`}</p></> : <p role="status" className="pv-say">Posição no móvel ainda não cadastrada{document ? ' ou com validação pendente' : ''}.</p>}
    {document?.validated && <label className="pv-say">Selecionar ocorrência<select aria-label="Selecionar ocorrência" className="mt-1 block w-full rounded-md border border-border bg-background p-2 text-sm text-foreground" value={current.piece.id} onChange={e => setSelected(e.target.value)}>{parts.map(part => <option key={part.piece.id} value={part.piece.id}>{part.piece.traceability_code || part.piece.id} · {part.piece.piece_name}</option>)}</select></label>}
    {onDetails && <Button size="sm" variant="outline" onClick={() => onDetails(current.piece)}>Detalhes da peça</Button>}
    {external && <p className="pv-say">As instruções correspondem à versão autorizada deste módulo.</p>}
  </section>;
  return <section className="min-w-0 space-y-3" aria-label="Visualização 3D da peça">
    {(() => {
      const moduleChoice = !external && !document?.validated && moduleOption?.available;
      const options = document?.validated ? [['isolated', 'Peça isolada'], ['assembled', 'Montada'], ['exploded', 'Explodida']]
        : moduleChoice ? [['isolated', 'Peça isolada'], ['module', 'Módulo montado'], ['exploded', 'Módulo explodido']] : null;
      if (!options) return null;
      return <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Montagem" options={options} value={mode} onChange={next => {
          if (moduleChoice && next !== 'isolated' && !moduleOption.enabled) moduleOption.onToggle(true);
          setMode(next); if (next === 'isolated') setTransparent(false);
        }} />
        {moduleChoice && <span className="text-xs text-muted-foreground">Módulo: montagem estimada pelo CSV (opcional)</span>}
      </div>;
    })()}
    {moduleOption?.enabled && moduleOption.loading && <p role="status" className="text-sm">Reunindo as peças do módulo…</p>}
    {moduleOption?.enabled && moduleOption.error && <p role="alert" className="text-sm">{moduleOption.error}</p>}
    {moduleOption?.enabled && estimate && !moduleParts && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">{estimate.reason}</p>}
    {showModule && <p role="status" className="rounded-lg border border-amber-500/30 p-2 text-xs text-amber-800 dark:text-amber-200">Montagem estimada · pedido {moduleOption.key.order} · item Promob {moduleOption.key.item}: {estimate.placed} peça(s) posicionada(s) pela função e pelas medidas{estimate.unplaced ? `; ${estimate.unplaced} sem posição estimada, exibida(s) ao lado` : ''}. Não substitui a montagem validada nem orienta o cliente.</p>}
    {mode === 'exploded' && (document?.validated || moduleParts) && <label className="block text-sm">Separação da vista explodida · {separation} mm<input aria-label="Separação da vista explodida" type="range" min="0" max="1500" step="10" value={separation} onChange={e => setSeparation(Number(e.target.value))} className="block w-full" /></label>}
    {(document?.validated || showModule) && mode !== 'isolated' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={transparent} onChange={e => setTransparent(e.target.checked)} />Outras peças transparentes</label>}
    <Suspense fallback={<p role="status">Preparando visualização 3D…</p>}><PieceScene parts={parts} selectedId={current.piece.id} onSelect={setSelected} technicalByPiece={documents} sidebarTop={sidebarTop} onReview={onReview} onOperationSelect={value => setOperation(typeof value === 'string' ? value : value?.id)} isolated={mode === 'isolated'} transparent={transparent} separation={mode === 'exploded' ? separation : 0} /></Suspense>
    {!external && sector && <Suspense fallback={<p role="status">Conferindo fonte original…</p>}><PieceSourceEvidence key={current.piece.id} piece={current.piece} sector={sector} document={documents[current.piece.id]} onOperationSelect={value => setOperation(typeof value === 'string' ? value : value?.id)} /></Suspense>}
  </section>;
}

export default function PieceAssemblyPanel({ piece: basePiece, drawingPiece, sector, onDetails, replacementOrderId = null }) {
  // A product documented by the CSV reads its drawing and CSV row from its physical occurrence.
  const sourcePiece = drawingPiece?.pcp_import_batch_id && drawingPiece?.traceability_code ? drawingPiece : basePiece;
  const { canEdit } = usePageAccess('/pcp');
  const client = useQueryClient();
  // The occurrence's own CSV row supplies grain lock (column S) and the board pattern.
  // Missing or ambiguous rows keep the 3D available with the stored measures only.
  const scoped = !!(sector?.id && sourcePiece.pcp_import_batch_id && sourcePiece.traceability_code);
  // Replacement screens read the original piece's drawing through the replacement order
  // (same authorization and query as their drawing preview), not the order consultation.
  const replacement = Boolean(replacementOrderId);
  const drawingEnabled = replacement ? Boolean(sector?.id && sourcePiece.id) : scoped;
  // One authorized PCP-row read feeds both the cut plan and the drawing.
  const sourcesQuery = {
    queryKey: ['piece-label-sources', sector?.accountId, sector?.id, sector?.generation, sourcePiece.id, sourcePiece.pcp_import_batch_id, sourcePiece.traceability_code],
    queryFn: ({ signal }) => loadPieceLabelSources([sourcePiece], sector.id, signal),
    retry: false, staleTime: 30000,
  };
  const drawingQuery = {
    queryKey: replacement ? [...consultationDrawingKey(sourcePiece, sector).slice(0, -1), replacementOrderId] : consultationDrawingKey(sourcePiece, sector),
    queryFn: ({ signal }) => replacement ? loadReplacementPieceDrawing(sourcePiece, sector, signal, replacementOrderId)
      : loadConsultationPieceDrawing(sourcePiece, sector, signal, { getSources: () => client.fetchQuery(sourcesQuery) }),
    retry: false, ...CONSULTATION_DRAWING_CACHE,
  };
  const cutPlan = useQuery({
    queryKey: ['piece-cut-plan', sector?.accountId, sector?.id, sector?.generation, sourcePiece.id, sourcePiece.pcp_import_batch_id, sourcePiece.traceability_code, replacementOrderId],
    enabled: replacement ? drawingEnabled : scoped,
    queryFn: async () => {
      const rows = replacement ? [(await client.fetchQuery(drawingQuery)).source].filter(Boolean) : await client.fetchQuery(sourcesQuery);
      const row = exactCutPlanRow(sourcePiece, rows);
      return { plan: cutPlanAttributes(basePiece, row), moduleKey: moduleKeyFromRow(basePiece, row) };
    },
    retry: false, staleTime: 300000,
  });
  // The original supplies a calibrated contour and pending marks. P/Q references
  // supplement the evidence only after the scoped reader resolves the exact files.
  // Reuses the detail view's drawing query instead of downloading and vectorizing the image again.
  const drawing = useQuery({ ...drawingQuery, enabled: drawingEnabled, refetchInterval: 30000 });
  const referenceSources = useQuery({
    queryKey: ['piece-drawing-sources', sector?.accountId, sector?.id, sector?.generation, sourcePiece.id],
    enabled: scoped && !replacement,
    queryFn: ({ signal }) => loadPieceDrawingReferences(sourcePiece, sector, signal), retry: false, staleTime: 15000,
  });
  const sourceRevision = drawing.data?.label?.DESENHO_REVISAO;
  const reconstruction = useQuery({
    queryKey: ['piece-drawing-reconstruction', sector?.accountId, sector?.id, sector?.generation, sourcePiece.id,
      sourceRevision?.hash || sourceRevision?.storage_path, drawing.data?.source?.row_hash, pieceBoxDimensions(basePiece), DRAWING_HOLES_VERSION],
    enabled: drawingEnabled && !!drawing.data?.label?.DESENHO_VETOR,
    queryFn: ({ signal }) => reconstructPieceDrawing({ vector: drawing.data.label.DESENHO_VETOR,
      rawCells: drawing.data.label.ORIGEM_DESENHO?.raw_cells, dimensions: pieceBoxDimensions(basePiece),
      options: { source: { ...sourceRevision, row_id: drawing.data.source?.id, row_number: drawing.data.source?.row_number,
        row_hash: drawing.data.source?.row_hash, traceability_code: sourcePiece.traceability_code } } }, { signal }),
    retry: false, staleTime: Infinity, gcTime: 10 * 60_000,
  });
  const referenceEvidence = useQuery({
    queryKey: ['piece-drawing-reference-evidence', sector?.accountId, sector?.id, sector?.generation, sourcePiece.id,
      sourceRevision?.hash || sourceRevision?.storage_path, drawing.data?.source?.row_hash, pieceBoxDimensions(basePiece),
      referenceSources.data?.references?.map(r => [r.id, r.hash, r.revision]), DRAWING_HOLES_VERSION],
    enabled: !!(reconstruction.data && referenceSources.data?.references?.length),
    queryFn: ({ signal }) => analyzeDrawingReferences(reconstruction.data, referenceSources.data.references, { signal }),
    retry: false, staleTime: Infinity, gcTime: 10 * 60_000,
  });
  const drawingDimensions = useQuery({
    queryKey: ['piece-drawing-dimensions', sector?.accountId, sector?.id, sector?.generation, sourcePiece.id,
      sourceRevision?.hash || sourceRevision?.storage_path, drawing.data?.source?.row_hash, pieceBoxDimensions(basePiece), DRAWING_HOLES_VERSION],
    enabled: !!reconstruction.data?.dimension_crops?.length,
    queryFn: ({ signal }) => readDrawingDimensions(reconstruction.data.dimension_crops, pieceBoxDimensions(basePiece), { signal }),
    retry: false, staleTime: Infinity, gcTime: 10 * 60_000,
  });
  const piece = useMemo(() => {
    let next = cutPlan.data?.plan ? { ...basePiece, cut_plan: cutPlan.data.plan } : basePiece;
    if (reconstruction.data) {
      const result = reconstruction.data, stored = drawing.data?.label?.BORDO_DESENHO;
      const edgeFaces = drawingEdgeFaces(stored?.status === 'detected' ? stored.sides : result.edge_sides, result.axis, result.calibration?.rotation_degrees);
      next = { ...next, drawing_holes: result, drawing_reconstruction: result, drawing_edges: edgeFaces,
        drawing_vector: drawing.data?.label?.DESENHO_VETOR, drawing_references: referenceSources.data?.references, drawing_reference_evidence: referenceEvidence.data, drawing_dimensions: drawingDimensions.data, drawing_dimensions_pending: drawingDimensions.isFetching, drawing_programs: drawing.data?.label?.ORIGEM_DESENHO?.raw_cells?.slice(15, 17) };
    }
    return next;
  }, [basePiece, cutPlan.data, drawing.data, reconstruction.data, referenceSources.data, referenceEvidence.data, drawingDimensions.data, drawingDimensions.isFetching]);
  const [moduleEnabled, setModuleEnabled] = useState(false);
  const moduleKey = cutPlan.data?.moduleKey || null;
  const moduleQuery = useQuery({
    queryKey: ['piece-module-estimate', sector?.accountId, sector?.id, sector?.generation, moduleKey?.batch_id, moduleKey?.order, moduleKey?.item],
    enabled: !!(moduleEnabled && moduleKey && sector?.id),
    queryFn: async ({ signal }) => {
      const data = await loadPieceModule(moduleKey, sector.id, signal);
      if (!data) return null;
      const rowByCode = new Map(data.rows.map(row => [row.barcode_normalized, row]));
      const pieces = data.pieces.map(item => item.id === piece.id ? piece : { ...item, cut_plan: cutPlanAttributes(item, rowByCode.get(physicalTraceabilityCode(item))) });
      return estimateModuleAssembly(pieces.some(item => item.id === piece.id) ? pieces : [...pieces, piece]);
    },
    retry: false, staleTime: 300000,
  });
  const moduleOption = useMemo(() => ({ available: !!moduleKey, enabled: moduleEnabled, onToggle: setModuleEnabled, key: moduleKey,
    loading: moduleQuery.isFetching, error: moduleQuery.error?.message || '', estimate: moduleQuery.data || null }),
  [moduleKey, moduleEnabled, moduleQuery.isFetching, moduleQuery.error, moduleQuery.data]);
  const [editor, setEditor] = useState(false);
  const [technicalEditor, setTechnicalEditor] = useState(false);
  const [library, setLibrary] = useState(false);
  const queryKey = ['piece-assembly', sector?.accountId, sector?.id, sector?.generation, piece.id];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => assemblyWorkspace('piece', { piece_id: piece.id }, sector, signal), retry: false, staleTime: 30000 });
  const technicalKey = ['piece-technical', sector?.accountId, sector?.id, sector?.generation, piece.id];
  const technical = useQuery({ queryKey: technicalKey, queryFn: ({ signal }) => technicalWorkspace('piece', { piece_id: piece.id }, sector, signal), retry: false, staleTime: 15000, refetchInterval: 30000 });
  const moduleTechnical = useQuery({ queryKey: ['module-technical', sector?.accountId, sector?.id, sector?.generation, query.data?.id, query.data?.version], enabled: !!query.data?.validated,
    queryFn: ({ signal }) => technicalWorkspace('documents', { piece_ids: query.data.parts.map(part => part.piece.id) }, sector, signal), retry: false, staleTime: 15000, refetchInterval: 30000 });
  const documents = useMemo(() => ({ ...(moduleTechnical.error ? {} : moduleTechnical.data), [piece.id]: technical.error ? null : technical.data }), [moduleTechnical.data, moduleTechnical.error, technical.data, technical.error, piece.id]);
  const changed = data => {
    if (data?.schema_version) client.setQueryData(technicalKey, data);
    for (const key of ['piece-technical', 'module-technical', 'piece-assembly', 'piece-drawing-sources']) void client.invalidateQueries({ queryKey: [key, sector?.accountId, sector?.id, sector?.generation] });
  };
  return <div className="space-y-3 min-w-0">
    {reconstruction.isFetching && <p role="status" className="text-sm">Reconstruindo contorno e marcas do desenho…</p>}
    {referenceSources.error && <p role="status" className="text-xs">{referenceSources.error.message}</p>}
    {reconstruction.error && <p role="alert" className="text-sm">{reconstruction.error.message}</p>}
    {query.isPending && <p role="status" className="text-sm">Conferindo vínculo de montagem…</p>}
    {query.error && <p role="alert" className="text-sm">{query.error.message} <Button variant="link" onClick={() => query.refetch()}>Tentar novamente</Button></p>}
    {technical.error && <p role="alert" className="text-sm">Referência técnica indisponível. {technical.error.message} As medidas e o detalhamento permanecem disponíveis.</p>}
    {technicalEditor ? <Suspense fallback={<p role="status">Abrindo conferência técnica…</p>}><PieceTechnicalEditor piece={piece} document={technical.data} sector={sector} onSaved={changed} onClose={() => setTechnicalEditor(false)} /></Suspense> : library ? <Suspense fallback={<p role="status">Abrindo biblioteca…</p>}><PieceReferenceLibrary piece={piece} sector={sector} onChanged={changed} onClose={() => setLibrary(false)} /></Suspense> : editor ? <AssemblyEditor piece={piece} document={query.data} sector={sector} onSaved={data => {
      client.setQueryData(queryKey, data);
      // Every occurrence can resolve to the same module. Refresh them together after a revision.
      void client.invalidateQueries({ queryKey: ['piece-assembly', sector?.accountId, sector?.id, sector?.generation] });
    }} onClose={() => setEditor(false)} /> : <>
      <AssemblyView key={`${piece.id}:${query.data?.id}:${query.data?.version}`} piece={piece} document={query.error ? null : query.data} technicalByPiece={documents} sector={sector} onDetails={onDetails} moduleOption={moduleOption} onReview={canEdit ? () => setTechnicalEditor(true) : undefined} />
      {canEdit && <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setTechnicalEditor(true)}>Conferir operações, material e veio</Button><Button variant="outline" onClick={() => setLibrary(true)}>Biblioteca de referências</Button></div>}
      {canEdit && !query.isPending && !query.error && <Button variant="outline" onClick={() => setEditor(true)}>Cadastrar / importar e validar montagem</Button>}
    </>}
  </div>;
}
