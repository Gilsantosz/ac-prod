import { lazy, Suspense, useRef, useState } from 'react';
import { Box } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, Barcode, Check, ClipboardList, FileText, Grid2X2, Link2, Settings2, Truck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import VisualIcon from '@/components/ui/VisualIcon';
import { DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { canonicalStep, CATEGORY_LABELS, consultationProgress, STATE_LABELS, STAGE_LABELS } from '@/lib/orderConsultationModel.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { formatStructuredMeasures } from '@/lib/consultationMeasures.mjs';
import { getPcpOrderLoadCode } from '@/lib/pcpOrderLoadService';
import { consultationSearchHref } from '../../../shared/consultationSearchIntent.mjs';
import { replacementRouteState, withPhysicalIdentity } from '@/lib/pieceTraceability.mjs';
import { supabase } from '@/lib/supabaseClient';
import PieceDrawingPreview from './PieceDrawingPreview';
import PieceIdentificationCodes from './PieceIdentificationCodes';
import PieceConstructionDetails from './PieceConstructionDetails';
import './consultation-reference-modals.css';

const PieceAssemblyPanel = lazy(() => import('@/components/assembly/PieceAssemblyPanel'));

export const CONSULTATION_PIECE_DIALOG_CLASS = 'consultation-piece-dialog flex max-h-[calc(100dvh-2rem)] max-w-[1020px] flex-col gap-3 overflow-hidden p-4 sm:p-5';

// Both hosts retain their authorized reads, current-workspace barriers and actions.
export default function ConsultationPieceDetailContent({ piece, sector, drawingPiece = piece, detailPhysicalRows = [], sourceOrderPiece = null, feedback = null, children, replacementOrderId = null, extraPanels = null, routeMode }) {
  const [view, setView] = useState('details');
  const scroll = useRef(null);
  const scrollTop = useRef(0);
  function changeView(next) {
    if (view === 'details') scrollTop.current = scroll.current?.scrollTop || 0;
    setView(next);
    if (next === 'details') requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = scrollTop.current; });
  }
  const orderNumber = piece?.order_number || piece?.source_order_number;
  const batchId = piece?.pcp_import_batch_id;
  const load = useQuery({
    queryKey: ['pcp-order-load', sector?.accountId, sector?.id, sector?.generation, batchId, orderNumber],
    queryFn: ({ signal }) => getPcpOrderLoadCode(batchId, orderNumber, sector.id, signal),
    // Replacement hosts already carry the load code from the replacement order.
    enabled: Boolean(sector?.id && batchId && orderNumber && !(replacementOrderId && piece?.pcp_order_load_code)),
    retry: false,
  });
  // Código interno da peça original, para a reposição mostrar a mesma identificação.
  // Leitura opcional: sem ela o código físico continua vindo do próprio registro.
  const originalId = piece?.is_replacement && !piece?.original_piece ? piece.original_piece_id : null;
  const original = useQuery({
    queryKey: ['piece-original-identity', sector?.accountId, sector?.id, sector?.generation, originalId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('production_pieces').select('piece_code,traceability_code').eq('id', originalId).abortSignal(signal).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: Boolean(originalId),
    retry: false,
    staleTime: 300_000,
  });
  if (!piece) return null;
  const loadCode = load.data || piece.pcp_order_load_code;
  const loadValue = loadCode ? <Link to={consultationSearchHref({ searchMode: 'load', searchText: loadCode })} className="text-primary underline underline-offset-2">{loadCode}</Link>
    : load.isFetching ? 'Consultando…' : load.isError ? 'Indisponível' : 'Não informada';
  const appearance = pieceMaterialAppearance(piece);
  const classification = piece.classification;
  const progress = piece.progress;
  const hasPhysicalIdentity = !piece.is_documented_missing || piece.physical_identity_available === true;
  const route = hasPhysicalIdentity ? consultationProgress(piece, routeMode ? { routeMode } : { includeLogistics: true }) : progress;
  const activeStep = canonicalStep(piece.current_stage);
  const machining = pieceMachiningText(piece);
  // A reposição mantém o código físico original; ela aparece só no roteiro e na situação.
  const identity = withPhysicalIdentity(original.data ? { ...piece, original_piece: original.data } : piece);
  const replacement = replacementRouteState(piece);
  return <>
    <DialogHeader className="piece-reference-header shrink-0 pr-8 text-left"><DialogTitle>Detalhes da peça</DialogTitle><DialogDescription className="sr-only">Identificação, origem dos destaques e roteiro produtivo.</DialogDescription><div role="group" aria-label="Visualização da peça" className="flex gap-2 pt-2"><Button size="sm" variant={view === 'details' ? 'default' : 'outline'} aria-pressed={view === 'details'} onClick={() => changeView('details')}>Detalhes</Button><Button size="sm" variant={view === '3d' ? 'default' : 'outline'} aria-pressed={view === '3d'} onClick={() => changeView('3d')}><Box className="size-4" />3D</Button></div></DialogHeader>
    <div ref={scroll} hidden={view !== 'details'} style={view !== 'details' ? { display: 'none' } : undefined} className="piece-reference-content min-h-0 overflow-y-auto overscroll-contain" data-testid="piece-details-content">
      <div className="piece-reference-identifiers">
        {[[Grid2X2, 'Lote', piece.general_lot_code || 'Não informado', 'Produção'],
          [FileText, 'Pedido', orderNumber || 'Não informado', piece.customer_name || piece.source_customer || 'Cliente não informado'],
          [Truck, 'Carga', loadValue, 'Expedição'],
          [Link2, 'Rastreabilidade', identity.traceability_code || 'Sem código', piece.is_documented_missing ? 'Produto informado no CSV' : 'Identificação física'],
          [Settings2, 'Usinagem', machining || 'Não informada', machining ? 'Programa cadastrado' : 'Sem programa informado']].map(([Icon, label, value, note]) => <div key={label} role="group" aria-label={`${label} da peça`} className="piece-reference-identifier"><span className="piece-reference-identity-icon"><Icon aria-hidden="true" /></span><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></div>)}
      </div>
      <div className="piece-reference-columns">
        <section className="piece-reference-identification piece-reference-panel" aria-label="Identificação da peça">
          <h4><Grid2X2 aria-hidden="true" />Identificação da peça</h4>
          <h3>{piece.piece_name || 'Peça sem nome'}</h3>
          <div className="piece-reference-tags"><span>Código interno: <strong>{identity.piece_code || piece.source_item_code || 'Não informado'}</strong></span><PieceTags piece={piece} /></div>
          {piece.is_documented_missing && <p className="piece-reference-source">Arquivo: <strong>{piece.source_file_name}</strong> · Linha {piece.source_row} · Item: <strong>{piece.source_item_code || 'Não informado'}</strong> · Cliente: <strong>{piece.source_customer || 'Não informado'}</strong></p>}
          {sourceOrderPiece && <Link className="piece-reference-source text-primary underline" to={`/consulta-pedidos?kind=order&id=${encodeURIComponent(sourceOrderPiece.production_order_id)}&source=pcp`}>Consultar componentes do pedido {piece.order_number} no PCP</Link>}
          <div className="piece-reference-specification">
            <div className="piece-reference-drawing">{drawingPiece ? <PieceDrawingPreview key={`${sector?.id}:${sector?.generation}:${drawingPiece.id}:${drawingPiece.pcp_import_batch_id}:${drawingPiece.traceability_code}`} piece={drawingPiece} sector={sector} replacementOrderId={replacementOrderId} compact />
              : <section className="rounded-xl border border-border/60 p-3 text-sm"><h4 className="font-semibold">Produto informado no CSV</h4><p className="mt-2 text-muted-foreground">O arquivo documenta este produto como faltante. Não há desenho de uma peça física única vinculado a este registro.</p>{detailPhysicalRows.length > 0 && <ul className="mt-2 space-y-2">{detailPhysicalRows.map(component => <li key={component.id}><Link className="text-primary underline" to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(component.id)}&source=pcp`}>{component.traceability_code || component.piece_name} · conferir componente do PCP</Link></li>)}</ul>}</section>}</div>
            <dl className="piece-reference-facts">{[
              ['Quantidade', piece.quantity ?? '—'],
              ['Tipo', piece.is_documented_missing ? 'Produto informado no CSV' : piece.is_replacement ? 'Reposição' : 'Original'],
              ['Medidas (C × L × E)', formatStructuredMeasures(piece)],
              ['Ambiente', piece.environment || 'Não informado'],
              ['Material', piece.material || 'Não informado'],
              ['Cor / padrão', appearance?.color || 'Não informada'],
              // Mesma regra da etiqueta: "COR CAVA X" no cadastro da peça é a cor da cava.
              ['Cor da cava', appearance?.cavaColor || 'Não informada'],
              ['Embalagem', classification.packaging?.detail || 'Sem orientação especial cadastrada'],
            ].map(([label, value]) => <div key={label}><dt>{label === 'Material' ? <h5>Material informado</h5> : label}</dt><dd>{value}</dd></div>)}</dl>
          </div>
          {classification.packaging && <section className="piece-reference-source" aria-label="Orientação de embalagem"><strong>{classification.packaging.label}</strong> · <span>{classification.packaging.detail}</span></section>}
        </section>
        <div className="piece-reference-route-column">
          <section className="piece-reference-panel piece-reference-route" aria-label="Roteiro e situação"><h4><ClipboardList aria-hidden="true" />Roteiro e situação</h4>
            {replacement && <div role="status" aria-label="Situação da reposição" data-replacement-state={replacement.done ? 'done' : 'open'} className={cn('mb-2 rounded-lg border px-3 py-2 text-xs', replacement.done ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200')}><strong className="block text-sm">{replacement.label}</strong><span>{replacement.detail}</span></div>}
            {piece.is_replacement && <p className="piece-reference-source mb-1 text-xs font-semibold uppercase tracking-wide">Roteiro da reposição</p>}
            <ol>{route.required_steps.map(step => {
              const pending = route.pending_steps.includes(step), active = pending && step === activeStep;
              return <li key={step} className={cn(!pending && 'is-complete', active && 'is-current')}><span className="piece-reference-route-marker" aria-hidden="true">{!pending ? <Check /> : <span />}</span><strong>{STAGE_LABELS[step] || step}{routeMode === 'extended' && ['separation', 'packaging'].includes(step) ? ' · complementar' : ''}</strong><span>{pending ? active ? piece.status === 'in_progress' ? 'Em produção' : 'Etapa atual' : 'Aguardando' : 'Concluída'}</span></li>;
            })}</ol>
            {!route.required_steps.length && <p className="piece-reference-source">Roteiro não definido: conclusão não presumida.</p>}
            <p className="piece-reference-route-state">{piece.is_documented_missing ? 'Faltante informado no CSV' : replacement ? `${replacement.label} · ${STATE_LABELS[progress.state]}` : STATE_LABELS[progress.state]}</p>
            {piece.is_blocked && <p className="text-sm text-destructive">{piece.block_reason || 'Peça bloqueada'}</p>}
          </section>
          <section className="piece-reference-panel piece-reference-codes"><h4><Barcode aria-hidden="true" />Códigos de identificação</h4>
            <div className="piece-reference-code-values">{[['Código da peça', identity.piece_code || piece.source_item_code], ['Código de barras', identity.traceability_code], ['Código do cliente', piece.customer_code]].map(([label, value]) => <div key={label} role="group" aria-label={label}><span>{label}</span><strong>{value || 'Não informado'}</strong></div>)}</div>
            {hasPhysicalIdentity ? <PieceIdentificationCodes piece={identity} embedded /> : <div><h5 className="piece-reference-source font-semibold">Item informado no CSV</h5><p className="piece-reference-source">Sem código de rastreabilidade ou programa de usinagem de uma peça física comprovada.</p></div>}
          </section>
        </div>
      </div>
      <PieceConstructionDetails key={`${sector?.id}:${sector?.generation}:${piece.id}`} piece={piece} sector={sector} fallbackPiece={sourceOrderPiece} replacementOrderId={replacementOrderId} />
      <div className="piece-reference-review-grid">
        <section className="piece-reference-panel piece-reference-highlights"><h4><AlertTriangle aria-hidden="true" />Motivos dos destaques</h4>
          <div>{classification.reasons.map((reason, index) => <details key={index} className="piece-reference-reason"><summary><span>{CATEGORY_LABELS[reason.category] || reason.category}</span><strong>{reason.detail}</strong></summary><p>Origem: {reason.source} · Regra v{classification.version}</p></details>)}
            {!classification.reasons.length && <p className="piece-reference-source">Nenhuma regra especial identificada no nome, descrição ou dimensões disponíveis.</p>}</div>
        </section>
        <section className="piece-reference-panel piece-reference-review"><h4><ClipboardList aria-hidden="true" />Dados a revisar</h4>
          {piece.needs_review ? <>{classification.review_reasons.map(reason => <p key={reason} className="piece-reference-review-reason">{reason}</p>)}{progress.state === 'unknown' && <p className="piece-reference-review-reason">Roteiro não definido: conclusão não presumida.</p>}{!(piece.quantity > 0) && <p className="piece-reference-review-reason">Quantidade ausente/inválida: não incluída nos totais em peças.</p>}<p className="piece-reference-source">Esta tela não altera o cadastro. Corrija a informação na origem/PCP e consulte novamente.</p></> : <p className="piece-reference-source">Nenhuma pendência de revisão identificada nos dados disponíveis.</p>}
        </section>
      </div>
      {extraPanels}
    </div>
    {view === '3d' && <div className="min-h-0 overflow-y-auto overscroll-contain"><Suspense fallback={<p role="status">Carregando 3D…</p>}><PieceAssemblyPanel key={`${sector?.accountId}:${sector?.id}:${sector?.generation}:${piece.id}`} piece={piece} drawingPiece={drawingPiece} sector={sector} replacementOrderId={replacementOrderId} onDetails={() => changeView('details')} /></Suspense></div>}
    {feedback}
    {piece.is_replacement && !replacementOrderId && <p className="shrink-0 text-xs text-muted-foreground">A etiqueta de reposição deve ser emitida no fluxo de Reposição, com registro da via e do motivo. O relatório PDF da peça está disponível.</p>}
    {children}
  </>;
}

export function PieceTags({piece}) {
  return <div className="flex flex-wrap gap-1.5">{piece.classification.categories.map(tag => <Badge key={tag} data-category={tag} variant="outline" className="piece-reference-tag gap-1 border-primary/30 bg-primary/10 text-[10px] text-primary"><VisualIcon kind={tag} category="product" className="size-5 rounded-md" iconClassName="size-3" />{CATEGORY_LABELS[tag] || tag}</Badge>)}{piece.classification.packaging && <Badge data-category="packaging" variant="outline" className="piece-reference-tag max-w-full items-start gap-1 whitespace-normal text-[10px]"><VisualIcon kind={piece.classification.packaging.code} category="product" className="size-5 rounded-md" iconClassName="size-3" /><span className="min-w-0">{piece.classification.packaging.label}</span></Badge>}{piece.needs_review && <Badge data-category="review" variant="outline" className="piece-reference-tag border-amber-500/30 text-[10px] text-amber-700 dark:text-amber-300">A revisar</Badge>}{piece.is_rework && <Badge data-category="rework" variant="outline" className="piece-reference-tag text-[10px]">Retrabalho</Badge>}{!piece.classification.categories.length && !piece.needs_review && <span className="text-xs text-muted-foreground">Sem destaque especial</span>}</div>;
}

export function PieceIdentity({ piece, horizontal=false, showLot=false }) {
  return <div className={horizontal ? cn('grid items-center gap-3', showLot ? 'sm:grid-cols-2 lg:grid-cols-[auto_auto_1fr_1fr]' : 'sm:grid-cols-[auto_1fr_1fr]') : 'space-y-2'}>
    {showLot && <div role="group" aria-label="Lote da peça" className="inline-flex max-w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-emerald-700/20 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-950 dark:border-emerald-400/25 dark:text-emerald-200">
      <span className="text-[10px] font-bold uppercase tracking-wide">Lote</span>
      <strong className="max-w-full break-all font-mono text-xl font-extrabold leading-tight tabular-nums sm:text-2xl">{piece.general_lot_code || 'Não informado'}</strong>
    </div>}
    <div className="inline-flex max-w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-emerald-700/20 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-950 dark:border-emerald-400/25 dark:text-emerald-200">
      <span className="text-[10px] font-bold uppercase tracking-wide">Pedido</span>
      <strong className="max-w-full break-all font-mono text-xl font-extrabold leading-tight tabular-nums sm:text-2xl">{piece.order_number || 'Não informado'}</strong>
    </div>
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Rastreabilidade</p>
      <p className="break-all font-mono text-sm font-semibold tabular-nums sm:text-base">{piece.traceability_code || 'Sem código'}</p>
    </div>
    {pieceMachiningText(piece) && <div><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Usinagem</p><p className="break-all font-mono text-xs font-semibold">{pieceMachiningText(piece)}</p></div>}
  </div>;
}
