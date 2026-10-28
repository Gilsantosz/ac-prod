import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import VisualIcon from '@/components/ui/VisualIcon';
import { DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { CATEGORY_LABELS, STATE_LABELS, STAGE_LABELS } from '@/lib/orderConsultationModel.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { formatConsultationMeasures } from '@/lib/consultationMeasures.mjs';
import PieceDrawingPreview from './PieceDrawingPreview';
import PieceIdentificationCodes from './PieceIdentificationCodes';

// One validated detail view shared by consultation and in-page MES dialogs.
// Loading, authorization and actions remain with each host.
export default function ConsultationPieceDetailContent({ piece, sector, drawingPiece = piece, detailPhysicalRows = [], sourceOrderPiece = null, feedback = null, children }) {
  if (!piece) return null;
  const selectedAppearance = pieceMaterialAppearance(piece);
  return <>
    <DialogHeader className="shrink-0 pr-8 text-left"><DialogTitle>Detalhes da peça</DialogTitle><DialogDescription>Identificação, origem dos destaques e roteiro produtivo.</DialogDescription></DialogHeader>
    <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain pr-1" data-testid="piece-details-content">
      <div className="space-y-3 rounded-xl border border-border/60 bg-secondary/20 p-3">
        <PieceIdentity piece={piece} horizontal showLot />
        <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="min-w-0 flex-1 basis-72 break-words text-sm font-semibold">{piece.piece_name}</h3><PieceTags piece={piece} /></div>
        {piece.is_documented_missing && <p className="text-xs">Arquivo: <strong>{piece.source_file_name}</strong> · Linha {piece.source_row} · Item: <strong>{piece.source_item_code || 'Não informado'}</strong> · Cliente: <strong>{piece.source_customer || 'Não informado'}</strong></p>}
        {sourceOrderPiece && <Link className="text-sm font-medium text-primary underline" to={`/consulta-pedidos?kind=order&id=${encodeURIComponent(sourceOrderPiece.production_order_id)}&source=pcp`}>Consultar componentes do pedido {piece.order_number} no PCP</Link>}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          {drawingPiece ? <PieceDrawingPreview key={`${sector?.id}:${sector?.generation}:${drawingPiece.id}:${drawingPiece.pcp_import_batch_id}:${drawingPiece.traceability_code}`} piece={drawingPiece} sector={sector} />
            : <section className="rounded-xl border border-border/60 p-3 text-sm"><h4 className="font-semibold">Produto informado no CSV</h4><p className="mt-2 text-muted-foreground">O arquivo documenta este produto como faltante. Não há desenho de uma peça física única vinculado a este registro.</p>{detailPhysicalRows.length > 0 && <ul className="mt-2 space-y-2">{detailPhysicalRows.map(component => <li key={component.id}><Link className="text-primary underline" to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(component.id)}&source=pcp`}>{component.traceability_code || component.piece_name} · conferir componente do PCP</Link></li>)}</ul>}</section>}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border/60 p-3 text-sm sm:grid-cols-3">{[
            ['Quantidade',piece.quantity],['Tipo',piece.is_documented_missing ? 'Produto informado no CSV' : piece.is_replacement ? 'Reposição' : 'Original'],
            ['Medidas',formatConsultationMeasures(piece)],
            ['Ambiente',piece.environment],
          ].map(([label,value]) => <div key={label} className={['Ambiente','Medidas'].includes(label) ? 'col-span-2 sm:col-span-3' : 'min-w-0'}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words font-medium">{value ?? '—'}</dd></div>)}</dl>
          <section className="rounded-xl border border-border/60 p-3"><h4 className="text-sm font-semibold">Material informado</h4><p className="mt-1 break-words text-sm">{piece.material || 'Não informado'}</p><p className="mt-2 text-sm"><span className="text-muted-foreground">Cor / padrão: </span><strong>{selectedAppearance?.color || 'Não informada'}</strong></p><p className="mt-1 text-xs text-muted-foreground">Medidas no texto do material não são usadas como dimensões da peça.</p></section>
          {piece.classification.packaging && <section aria-label="Orientação de embalagem" className="rounded-xl border border-border/60 bg-secondary/20 p-3"><div className="flex items-center gap-2"><VisualIcon kind={piece.classification.packaging.code} category="product" className="size-7 rounded-lg" /><h4 className="text-sm font-semibold">{piece.classification.packaging.label}</h4></div><p className="mt-1 text-sm text-muted-foreground">{piece.classification.packaging.detail}</p></section>}
        </div>
        <div className="min-w-0 space-y-3">
          <section className="rounded-xl border border-border/60 bg-secondary/20 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">Roteiro e situação</h4><Badge variant="outline">{piece.is_documented_missing ? 'Faltante informado no CSV' : STATE_LABELS[piece.progress.state]}</Badge></div><div className="mt-2 flex flex-wrap gap-2">{piece.progress.required_steps.map(step => <Badge key={step} variant="outline" className={cn(!piece.progress.pending_steps.includes(step) && 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300')}>{STAGE_LABELS[step] || step} · {piece.progress.pending_steps.includes(step) ? 'Pendente' : 'Concluída'}</Badge>)}</div>{piece.is_blocked && <p className="mt-2 text-sm text-destructive">{piece.block_reason || 'Peça bloqueada'}</p>}</section>
          {piece.is_documented_missing && !piece.physical_identity_available ? <section className="rounded-xl border border-border/60 p-3 text-sm"><h4 className="font-semibold">Item informado no CSV</h4><p className="mt-2 break-all font-mono">{piece.source_item_code || 'Não informado'}</p><p className="mt-2 text-xs text-muted-foreground">Sem código de rastreabilidade ou programa de usinagem de uma peça física comprovada.</p></section> : <PieceIdentificationCodes piece={piece} />}
          <section className="rounded-xl border border-border/60 p-3"><h4 className="text-sm font-semibold">Por que esta peça foi destacada?</h4><div className="mt-2 space-y-2">{piece.classification.reasons.map((reason,index) => <div key={index} className="rounded-lg bg-secondary/30 p-2 text-xs"><p className="font-semibold">{CATEGORY_LABELS[reason.category]}</p><p className="mt-1 text-muted-foreground">{reason.detail}</p><p className="mt-1 text-muted-foreground">Origem: {reason.source} · Regra v{piece.classification.version}</p></div>)}
            {!piece.classification.reasons.length && <p className="text-sm text-muted-foreground">Nenhuma regra especial identificada no nome, descrição ou dimensões disponíveis.</p>}</div></section>
          {piece.needs_review && <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3"><h4 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4" />Dados a revisar</h4>{piece.classification.review_reasons.map(reason => <p key={reason} className="mt-1 text-xs">{reason}</p>)}{piece.progress.state==='unknown' && <p className="mt-1 text-xs">Roteiro não definido: conclusão não presumida.</p>}{!(piece.quantity>0) && <p className="mt-1 text-xs">Quantidade ausente/inválida: não incluída nos totais em peças.</p>}<p className="mt-2 text-xs text-muted-foreground">Esta tela não altera o cadastro. Corrija a informação na origem/PCP e consulte novamente.</p></section>}
        </div>
      </div>
    </div>
    {feedback}
    {piece.is_replacement && <p className="shrink-0 text-xs text-muted-foreground">A etiqueta de reposição deve ser emitida no fluxo de Reposição, com registro da via e do motivo. O relatório PDF da peça está disponível.</p>}
    {children}
  </>;
}

export function PieceTags({piece}) {
  return <div className="flex flex-wrap gap-1.5">{piece.classification.categories.map(tag => <Badge key={tag} variant="outline" className="gap-1 border-primary/30 bg-primary/10 text-[10px] text-primary"><VisualIcon kind={tag} category="product" className="size-5 rounded-md" iconClassName="size-3" />{CATEGORY_LABELS[tag] || tag}</Badge>)}{piece.classification.packaging && <Badge variant="outline" className="max-w-full items-start gap-1 whitespace-normal text-[10px]"><VisualIcon kind={piece.classification.packaging.code} category="product" className="size-5 rounded-md" iconClassName="size-3" /><span className="min-w-0">{piece.classification.packaging.label}</span></Badge>}{piece.needs_review && <Badge variant="outline" className="border-amber-500/30 text-[10px] text-amber-700 dark:text-amber-300">A revisar</Badge>}{piece.is_rework && <Badge variant="outline" className="text-[10px]">Retrabalho</Badge>}{!piece.classification.categories.length && !piece.needs_review && <span className="text-xs text-muted-foreground">Sem destaque especial</span>}</div>;
}

export function PieceIdentity({ piece, horizontal=false, showLot=false }) {
  return <div className={horizontal ? cn('grid items-center gap-3', showLot ? 'sm:grid-cols-2 lg:grid-cols-[auto_auto_1fr_1fr]' : 'sm:grid-cols-[auto_1fr_1fr]') : 'space-y-2'}>
    {showLot && <div role="group" aria-label="Lote geral da peça" className="inline-flex max-w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-emerald-700/20 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-950 dark:border-emerald-400/25 dark:text-emerald-200">
      <span className="text-[10px] font-bold uppercase tracking-wide">Lote geral</span>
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
