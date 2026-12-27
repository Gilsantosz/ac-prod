import { lazy, Suspense, useMemo, useState } from 'react';
import { AlertTriangle, Barcode, Box, Check, ClipboardList, FileText, Grid2X2, Link2, PenLine, Printer, Ruler, Settings2, ShieldAlert, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PieceDrawingPreview from '@/components/consultation/PieceDrawingPreview';
import PieceIdentificationCodes from '@/components/consultation/PieceIdentificationCodes';
import { PieceTags } from '@/components/consultation/ConsultationPieceDetailContent';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { canonicalStep, consultationProgress, STATE_LABELS, STAGE_LABELS } from '@/lib/orderConsultationModel.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { formatStructuredMeasures } from '@/lib/consultationMeasures.mjs';
import { replacementRouteState, withPhysicalIdentity } from '@/lib/pieceTraceability.mjs';
import { cn } from '@/lib/utils';
import { replacementConsultationPiece } from './ReplacementPieceDetailDialog';

const PieceAssemblyPanel = lazy(() => import('@/components/assembly/PieceAssemblyPanel'));

/**
 * Ficha da peça do Posto de Reposição, na própria página: os mesmos dados do
 * "Detalhes e 3D" da Consulta (identificação, desenho do PCP, medidas, roteiro e
 * códigos), arrumados para o desenho e as informações de corte caberem juntos.
 * "Ampliar" do desenho abre o desenho completo; nada mais é modal.
 */
export default function ReplacementStationDetail({ order, currentStep, completed = false, onPrint }) {
  const workspace = useSectorWorkspace();
  const sector = workspace?.context || getWorkspaceContext();
  const [view, setView] = useState('drawing');
  const piece = useMemo(() => replacementConsultationPiece(order, { completed, currentStep }), [order, completed, currentStep]);
  // The original piece owns the exact PCP drawing even when the replacement uses a new barcode.
  const drawingPiece = order.original_piece || null;
  const identity = withPhysicalIdentity(order.original_piece ? { ...piece, original_piece: order.original_piece } : piece);
  const appearance = pieceMaterialAppearance(piece);
  const classification = piece.classification;
  const route = consultationProgress(piece, { includeLogistics: true });
  const activeStep = canonicalStep(piece.current_stage);
  const replacement = replacementRouteState(piece);
  const machining = pieceMachiningText(piece);
  const originalTrace = order.original_piece?.traceability_code;
  // Same identification strip as the official piece detail; widths keep its proportions
  // (Lote 1 · Pedido 1.25 · Carga 0.9 · Rastreabilidade 1.1 · Usinagem 1.35). Each minimum fits a whole
  // code, so narrow screens wrap into Lote/Pedido/Carga and Rastreabilidade/Usinagem instead of splitting numbers.
  const identifiers = [
    [Grid2X2, 'Lote', piece.general_lot_code || 'Não informado', 'Produção', 'flex-[1_1_10rem]'],
    [FileText, 'Pedido', piece.order_number || 'Não informado', piece.customer_name || 'Cliente não informado', 'flex-[1.25_1_10.5rem]'],
    [Truck, 'Carga', piece.pcp_order_load_code || 'Não informada', 'Expedição', 'flex-[0.9_1_10rem]'],
    [Link2, 'Rastreabilidade', identity.traceability_code || 'Sem código', 'Identificação física', 'flex-[1.1_1_11.5rem]'],
    [Settings2, 'Usinagem', machining || 'Não informada', machining ? 'Programa cadastrado' : 'Sem programa informado', 'flex-[1.35_1_12.5rem]'],
  ];
  const cut = [
    ['Quantidade', `${piece.quantity ?? '—'} · Reposição`],
    ['Material informado', piece.material || 'Não informado'],
    ['Cor / padrão', appearance?.color || 'Não informada'],
    ['Cor da cava', appearance?.cavaColor || 'Não informada'],
    ['Ambiente', piece.environment || 'Não informado'],
    ['Embalagem', classification.packaging?.detail || 'Sem orientação especial cadastrada'],
  ];
  return <section aria-label="Detalhes da peça de reposição" className="lf-station-detail space-y-3">
    <header className="space-y-2.5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-0.5">
        <div className="min-w-0 flex-1 basis-80">
          <h3 className="break-words text-lg font-black leading-tight md:text-xl">{piece.piece_name || 'Peça sem descrição'}</h3>
          <p className="mt-1 text-xs text-muted-foreground">Código interno <strong className="font-mono text-foreground">{identity.piece_code || piece.source_item_code || 'Não informado'}</strong></p>
        </div>
        {onPrint && <Button className="h-10 gap-2 rounded-xl" disabled={order.status === 'cancelled'} onClick={() => onPrint(order)}><Printer className="h-4 w-4" />Imprimir etiqueta da peça</Button>}
      </div>
      {/* The negative margins hide the first divider of every wrapped row inside the rounded frame. */}
      <div className="overflow-hidden rounded-2xl border border-border/60 bg-secondary/15">
        <dl aria-label="Identificação da peça" className="-ml-px -mt-px flex flex-wrap">
          {identifiers.map(([Icon, label, value, note, width]) => <div key={label} className={cn('flex min-w-0 items-start gap-3 border-l border-t border-border/60 px-3 py-3', width)}>
            <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-card"><Icon className="h-5 w-5" /></span>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="m-0">
                <strong className={cn('block break-words font-black leading-tight tabular-nums', label === 'Usinagem' ? 'text-base' : 'text-lg md:text-xl')}>{value}</strong>
                <span className="mt-0.5 block break-words text-xs leading-snug text-muted-foreground">{note}</span>
              </dd>
            </div>
          </div>)}
        </dl>
      </div>
    </header>

    <div className="grid items-stretch gap-3 min-[900px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <section aria-labelledby="station-drawing-title" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/60 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h4 id="station-drawing-title" className="flex flex-1 items-center gap-2 text-sm font-black"><PenLine className="h-4 w-4 text-primary" aria-hidden="true" />Desenho da peça</h4>
          <div role="group" aria-label="Visualização da peça" className="flex rounded-full bg-secondary/60 p-0.5">
            {[['drawing', 'Desenho'], ['3d', '3D']].map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
              className={cn('flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors', view === key ? 'bg-foreground text-background' : 'text-foreground hover:bg-background/70')}>
              {key === '3d' && <Box className="h-3.5 w-3.5" aria-hidden="true" />}{label}
            </button>)}
          </div>
        </div>
        {view === 'drawing' ? drawingPiece
          ? <PieceDrawingPreview key={`${sector?.id}:${sector?.generation}:${drawingPiece.id}:${drawingPiece.pcp_import_batch_id}:${drawingPiece.traceability_code}`} piece={drawingPiece} sector={sector} replacementOrderId={order.id} compact />
          : <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Desenho indisponível para esta reposição.</p>
          : <Suspense fallback={<p role="status" className="p-6 text-sm">Carregando 3D…</p>}>
            <PieceAssemblyPanel key={`${sector?.accountId}:${sector?.id}:${sector?.generation}:${piece.id}`} piece={piece} drawingPiece={drawingPiece} sector={sector} replacementOrderId={order.id} onDetails={() => setView('drawing')} />
          </Suspense>}
      </section>

      <section aria-labelledby="station-cut-title" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/60 p-3">
        <h4 id="station-cut-title" className="flex items-center gap-2 text-sm font-black"><Ruler className="h-4 w-4 text-primary" aria-hidden="true" />Informações de corte</h4>
        <div className="rounded-xl bg-secondary/40 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">Medidas (C × L × E)</p>
          <p className="text-xl font-black tabular-nums">{formatStructuredMeasures(piece)}</p>
        </div>
        <table className="lf-station-cut w-full text-xs">
          <tbody>
            {cut.map(([label, value], index) => <tr key={label}>
              <th scope="row" className="font-medium text-muted-foreground" style={index === 0 ? { width: '42%' } : undefined}>{label}</th>
              <td className="font-bold" style={index === 0 ? { width: '58%' } : undefined}>{value}</td>
            </tr>)}
            <tr><th scope="row" className="font-medium text-muted-foreground">Destaques</th><td><PieceTags piece={piece} /></td></tr>
          </tbody>
        </table>
        {piece.needs_review && <div role="note" className="flex gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div><p className="font-bold">Dados a revisar</p>{classification.review_reasons.map(reason => <p key={reason}>{reason}</p>)}<p className="mt-1 text-muted-foreground">Esta tela não altera o cadastro. Corrija na origem/PCP.</p></div>
        </div>}
      </section>
    </div>

    <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <section aria-label="Roteiro e situação" className="min-w-0 rounded-2xl border border-border/60 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="flex items-center gap-2 text-sm font-black"><ClipboardList className="h-4 w-4 text-primary" aria-hidden="true" />Roteiro e situação</h4>
          {replacement && <span role="status" aria-label="Situação da reposição" title={replacement.detail}
            className={cn('rounded-full border px-2.5 py-0.5 text-[11px] font-bold', replacement.done ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200')}>{replacement.label}</span>}
          <span className="text-[11px] text-muted-foreground">{STATE_LABELS[piece.progress.state]}</span>
        </div>
        <ol aria-label="Roteiro da reposição" className="mt-2 flex flex-wrap items-center gap-1.5">
          {route.required_steps.map((step, index) => {
            const pending = route.pending_steps.includes(step), active = pending && step === activeStep;
            return <li key={step} className="flex items-center gap-1.5">
              <span className={cn('inline-flex items-center gap-2 rounded-full border py-1 pl-1 pr-3', !pending ? 'border-emerald-500/30 bg-emerald-500/5' : active ? 'border-primary/40 bg-primary/5' : 'border-border/70')}>
                <span aria-hidden="true" className={cn('flex h-6 w-6 items-center justify-center rounded-full', !pending ? 'bg-emerald-600 text-white' : active ? 'border-[3px] border-primary bg-background' : 'border-[3px] border-border bg-background')}>
                  {!pending ? <Check className="h-3.5 w-3.5" /> : active && <span className="h-2.5 w-2.5 rounded-full bg-primary" />}
                </span>
                <span className="flex flex-col leading-tight"><strong className="text-xs">{STAGE_LABELS[step] || step}</strong>
                  <span className={cn('text-[11px] font-semibold', !pending ? 'text-emerald-700 dark:text-emerald-300' : active ? 'text-primary' : 'text-muted-foreground')}>{!pending ? 'Concluída' : active ? piece.status === 'in_progress' ? 'Em produção' : 'Etapa atual' : 'Aguardando'}</span></span>
              </span>
              {index < route.required_steps.length - 1 && <span aria-hidden="true" className="h-0.5 w-3 bg-border" />}
            </li>;
          })}
        </ol>
        {!route.required_steps.length && <p className="mt-2 text-xs text-muted-foreground">Roteiro não definido: conclusão não presumida.</p>}
        {piece.is_blocked && <p className="mt-2 text-xs text-destructive">{piece.block_reason || 'Peça bloqueada'}</p>}
      </section>

      <section aria-label="Motivo da reposição" className="min-w-0 rounded-2xl border border-rose-500/20 bg-rose-500/5 p-3">
        <h4 className="flex items-center gap-2 text-sm font-black"><ShieldAlert className="h-4 w-4 text-rose-500" aria-hidden="true" />Motivo da reposição</h4>
        <p className="mt-1.5 break-words text-sm font-semibold">{order.reason || order.rejection_reason || 'Não informado'}</p>
        {originalTrace && originalTrace !== identity.traceability_code && <p className="mt-1.5 break-all text-[11px] text-muted-foreground">Rastreabilidade da peça original: <strong className="font-mono">{originalTrace}</strong></p>}
      </section>

      <section aria-label="Códigos de identificação" className="min-w-0 rounded-2xl border border-border/60 p-3">
        <h4 className="flex items-center gap-2 text-sm font-black"><Barcode className="h-4 w-4 text-primary" aria-hidden="true" />Códigos de identificação</h4>
        <dl className="mt-1.5 space-y-0.5 text-xs">
          {[['Código da peça', identity.piece_code || piece.source_item_code], ['Código de barras', identity.traceability_code], ['Código do cliente', piece.customer_code]].map(([label, value]) => <div key={label} className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{label}</dt><dd className="break-all text-right font-mono font-bold">{value || 'Não informado'}</dd>
          </div>)}
        </dl>
        <details className="lf-station-codes mt-1.5 text-xs">
          <summary className="cursor-pointer font-semibold text-primary">Ver códigos de barras</summary>
          <div className="mt-2"><PieceIdentificationCodes piece={identity} embedded /></div>
        </details>
      </section>
    </div>
  </section>;
}
