import {
  AlertTriangle, Boxes, CalendarClock, ChevronRight, Disc, Drill,
  Factory, Hammer, Layers3, Package, UsersRound, Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  formatDuration,
  formatForecastDate,
  getConfidenceMeta,
  getForecastStatusMeta,
  groupClientLotsByCustomer,
  calculateLotBalance,
} from '@/lib/lotTrackingService';

const stageVisuals = {
  cut: [Disc, 'bg-emerald-500', 'text-emerald-600 dark:text-emerald-400'],
  edge: [Layers3, 'bg-sky-500', 'text-sky-600 dark:text-sky-400'],
  drill: [Drill, 'bg-cyan-500', 'text-cyan-600 dark:text-cyan-400'],
  cnc: [Factory, 'bg-violet-500', 'text-violet-600 dark:text-violet-400'],
  joinery: [Hammer, 'bg-amber-500', 'text-amber-600 dark:text-amber-400'],
  separation: [Boxes, 'bg-orange-500', 'text-orange-600 dark:text-orange-400'],
  packaging: [Package, 'bg-fuchsia-500', 'text-fuchsia-600 dark:text-fuchsia-400'],
};
const fallbackVisual = [Wrench, 'bg-primary', 'text-primary'];
const quantity = (n) => n == null ? '—' : Number(n).toLocaleString('pt-BR');
const percent = (n) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';

function ProgressBar({ value, tone = 'bg-primary', label }) {
  const progress = Math.min(100, Math.max(0, Number(value) || 0));
  return (
    <div role="progressbar" aria-label={label || 'Andamento'} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={value == null ? undefined : progress}
      className="h-2 w-full overflow-hidden rounded-full bg-muted dark:bg-slate-700">
      <div className={`h-full rounded-full transition-[width] motion-reduce:transition-none ${tone}`} style={{ width: `${progress}%` }} />
    </div>
  );
}

export function StageProgressGrid({ stages = [], compact = false }) {
  return (
    <div className={`grid min-w-0 gap-2 ${compact ? 'grid-cols-2 md:grid-cols-4 xl:grid-cols-7' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7'}`}>
      {stages.map((stage) => {
        const [Icon, fill, ink] = stageVisuals[stage.stage_code] || fallbackVisual;
        const required = stage.required_pieces;
        const completed = stage.completed_pieces;
        const noWork = required != null && Number(required) === 0;
        const progress = stage.progress_percent ?? (required > 0 && completed != null ? 100 * completed / required : null);
        return (
          <div key={stage.stage_code} className="min-w-0 space-y-2 rounded-xl border border-border/70 bg-background/70 p-2.5 sm:p-3">
            <div className="flex items-center gap-2">
              <Icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${ink}`} />
              <span className="min-w-0 break-words text-xs font-bold leading-tight">{stage.stage_label || stage.stage_code}</span>
            </div>
            <strong className="block text-sm tabular-nums">{quantity(completed)}/{quantity(required)}</strong>
            {noWork ? <span className="block text-xs text-muted-foreground">Não se aplica</span>
              : <ProgressBar label={stage.stage_label} value={progress} tone={fill} />}
            {stage.traceable_collection_required === false && (
              <div className="flex flex-wrap gap-1">
                <Badge variant="outline" className="text-[10px] text-blue-700 dark:text-blue-300">Coleta opcional</Badge>
                {Number(stage.manual_quantity || 0) > 0 && <Badge variant="outline" className="text-[10px]">{quantity(stage.manual_quantity)} manual</Badge>}
              </div>
            )}
            {!compact && !noWork && (
              <div className="flex flex-wrap justify-between gap-1 text-[10px] text-muted-foreground">
                <span>{progress == null ? '—' : Number(progress).toFixed(1) + '%'}</span>
                <span>{stage.remaining_pieces > 0 ? `${formatDuration(stage.estimated_remaining_minutes)} restantes` : stage.remaining_pieces === 0 ? 'Concluído' : 'A confirmar'}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ProductionRouteFlow({ stages = [] }) {
  const orderedStages = [...stages].sort((a, b) =>
    Number(a.stage_order || 0) - Number(b.stage_order || 0)
  );

  if (!orderedStages.length) return null;

  return (
    <div className="rounded-2xl border border-border/60 bg-secondary/15 p-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">Fluxo da rota</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            As conclusões incluem coletas registradas, baixas externas confirmadas e volumes manuais permitidos. A rota permanece visível nas etapas com coleta opcional.
          </p>
        </div>
        <Badge variant="outline" className="text-[9px] shrink-0">
          {orderedStages.filter((stage) => Number(stage.required_pieces || 0) > 0).length} etapas do lote
        </Badge>
      </div>

      <div className="flex flex-wrap items-center gap-y-2">
        {orderedStages.map((stage, index) => {
          const required = Number(stage.required_pieces || 0);
          const completed = Number(stage.completed_pieces || 0);
          const isComplete = required > 0 && completed >= required;
          const isOptional = stage.traceable_collection_required === false;
          const manualQuantity = Number(stage.manual_quantity || 0);

          return (
            <div key={stage.stage_code} className="flex items-center">
              <div className={`rounded-xl border px-3 py-2 min-w-[108px] ${
                isComplete
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : isOptional
                    ? 'border-blue-500/30 bg-blue-500/[0.07] text-blue-800 dark:text-blue-300'
                    : required > 0
                      ? 'border-border bg-card text-foreground'
                      : 'border-border/40 bg-secondary/20 text-muted-foreground'
              }`}>
                <p className="text-xs font-extrabold whitespace-nowrap">{stage.stage_label}</p>
                <p className="text-[9px] mt-0.5 whitespace-nowrap">
                  {isOptional
                    ? manualQuantity > 0
                      ? `${manualQuantity.toLocaleString('pt-BR')} pçs informadas`
                      : 'coleta opcional'
                    : required > 0
                      ? `${completed}/${required} concluídas`
                      : 'não exigida'}
                </p>
              </div>
              {index < orderedStages.length - 1 && (
                <ChevronRight className="w-4 h-4 mx-1 text-muted-foreground/60 shrink-0" />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function GeneralLotSummaryCard({ lot, selected = false, onSelect, summaryOnly = false }) {
  const confidence = getConfidenceMeta(lot.forecast_confidence);
  const status = getForecastStatusMeta(lot.forecast_status);

  if (summaryOnly) return (
    <Card className="min-w-0 space-y-3 p-4 sm:px-5">
      <div className="grid grid-cols-2 items-center gap-3 sm:grid-cols-[auto_auto_auto_minmax(130px,1fr)] sm:gap-6">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <span className="text-xs font-bold text-muted-foreground">Lote</span>
          <p className="break-words text-2xl font-black">{lot.general_lot_code}</p>
        </div>
        <div><strong className="text-lg">{quantity(lot.client_lots_count ?? lot.client_lots?.length)}</strong> pedidos</div>
        <div><strong className="text-lg">{quantity(lot.total_pieces)}</strong> peças previstas</div>
        <div className="col-span-2 space-y-1.5 sm:col-span-1">
          <div className="flex justify-between gap-2 text-sm font-bold"><span>Produção do lote</span><span>{percent(lot.progress_percent)}</span></div>
          <ProgressBar label="Produção do lote" value={lot.progress_percent} />
        </div>
      </div>
      <details className="border-t border-border/60 text-sm">
        <summary className="w-fit cursor-pointer py-2 font-semibold text-primary">Roteiro e previsão do lote</summary>
        <div className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
          <span>{status.label}</span><span>Prontas para separação: {quantity(lot.ready_for_separation_pieces)}</span>
          <span>Gargalo previsto: {lot.bottleneck_stage || 'Sem dados'}</span>
          <span>Previsão: {formatForecastDate(lot.predicted_ready_at)} · {confidence.label}</span>
          <span>{formatDuration(lot.estimated_remaining_minutes)} até a separação</span>
          <span>Células concluídas: {(lot.stages || []).filter(s => s.required_pieces > 0 && Number(s.completed_pieces) >= Number(s.required_pieces)).length}</span>
        </div>
        <ProductionRouteFlow stages={lot.stages || []} />
      </details>
    </Card>
  );

  if (lot.catalogOnly) return (
    <button type="button" onClick={() => onSelect?.(lot)} className="w-full text-left">
      <Card className={`p-5 flex items-center justify-between gap-4 hover:border-primary/50 ${selected ? 'border-primary ring-2 ring-primary/10' : 'border-border/60'}`}>
        <div><p className="text-[11px] font-bold uppercase text-muted-foreground">Lote</p>
          <p className="mt-1 text-2xl font-black">{lot.general_lot_code || 'Sem código'}</p></div>
        <span className="text-xs text-muted-foreground">Consultar andamento e previsão</span>
        <ChevronRight className="w-5 h-5 shrink-0 text-primary" />
      </Card>
    </button>
  );

  return (
    <button type="button" onClick={() => onSelect?.(lot)} className="w-full text-left">
      <Card className={`p-5 border transition-all hover:border-primary/50 hover:shadow-md ${selected ? 'border-primary ring-2 ring-primary/10 bg-primary/[0.025]' : 'border-border/60'}`}>
        <div className="flex flex-col lg:flex-row lg:items-center gap-5">
          <div className="lg:w-52 shrink-0">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
              <Layers3 className="w-4 h-4 text-primary" /> Lote
            </div>
            <p className="mt-1 text-3xl font-black tracking-tight text-foreground">{lot.general_lot_code || 'Sem código'}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge variant="outline" className={`text-[10px] ${status.className}`}>{status.label}</Badge>
              <Badge variant="outline" className={`text-[10px] ${confidence.className}`}>{confidence.label}</Badge>
            </div>
          </div>

          <div className="flex-1 space-y-3">
            <div className="flex items-center justify-between gap-4 text-xs">
              <span className="font-semibold text-muted-foreground">Andamento dos pedidos por célula produtiva</span>
              <strong className="text-foreground">{Number(lot.progress_percent || 0).toFixed(1)}%</strong>
            </div>
            <ProgressBar value={lot.progress_percent} />
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div><span className="block text-muted-foreground">Peças</span><strong>{lot.total_pieces || 0}</strong></div>
              <div><span className="block text-muted-foreground">Pedidos</span><strong>{lot.client_lots_count || 0}</strong></div>
              <div><span className="block text-muted-foreground">Prontas p/ separação</span><strong>{lot.ready_for_separation_pieces || 0}</strong></div>
              <div><span className="block text-muted-foreground">Gargalo previsto</span><strong>{lot.bottleneck_stage || 'Sem dados'}</strong></div>
            </div>
          </div>

          <div className="lg:w-56 rounded-2xl border border-border/60 bg-secondary/25 p-4 shrink-0">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase text-muted-foreground">
              <CalendarClock className="w-4 h-4 text-primary" /> Previsão média
            </div>
            <p className="mt-2 text-lg font-extrabold text-foreground">{formatForecastDate(lot.predicted_ready_at)}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">{formatDuration(lot.estimated_remaining_minutes)} até a separação</p>
          </div>

          <ChevronRight className={`hidden lg:block w-5 h-5 ${selected ? 'text-primary' : 'text-muted-foreground'}`} />
        </div>
      </Card>
    </button>
  );
}

export function ClientLotHierarchy({
  clientLots = [],
  generalLotCode,
  selectedLotId,
  selectedLotIds = [],
  onSelect,
  renderDetailPanel,
  specialsByLot = null,
}) {
  const grouped = groupClientLotsByCustomer(clientLots);
  const expandedIds = new Set(
    selectedLotIds.length > 0
      ? selectedLotIds
      : selectedLotId
        ? [selectedLotId]
        : []
  );

  if (!clientLots.length) {
    return (
      <Card className="p-8 border-dashed text-center text-sm text-muted-foreground">
        Nenhum pedido foi vinculado a este lote.
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {Object.entries(grouped).map(([customerName, lots]) => (
        <section key={customerName} aria-label={customerName} className="space-y-3">
          {lots.map((lot) => {
            const selected = expandedIds.has(lot.lot_id);
            const specials = specialsByLot?.[lot.lot_id];
            const lotCode = generalLotCode || lot.general_lot_code;
            const problems = Number(lot.blocked_pieces || 0) + Number(lot.rework_pieces || 0) + Number(lot.replacement_pieces || 0);
            return (
              <Card key={lot.lot_id} id={`client-lot-card-${lot.lot_id}`} className="min-w-0 border-border/70">
                <div className="relative space-y-3 p-3 sm:p-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold text-violet-700 dark:text-violet-300">
                    <UsersRound aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 break-words">{customerName}</span>
                    {lots.length > 1 && <span className="text-muted-foreground">· {lots.length} pedidos na mesma capa</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <button type="button" aria-expanded={selected}
                      aria-controls={selected ? `client-lot-detail-${lot.lot_id}` : undefined}
                      aria-label={`${selected ? 'Recolher' : 'Ver'} detalhes do pedido ${lot.lot_code}`}
                      onClick={() => onSelect?.(lot)}
                      className="min-w-0 break-words text-left text-lg font-black after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary">
                      Pedido <span>{lot.lot_code}</span>
                    </button>
                    {lotCode && <Badge variant="secondary">Lote {lotCode}</Badge>}
                    {specials?.special_quantity > 0 && (
                      <span className="rounded-md bg-amber-500/15 px-2 py-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                        {quantity(specials.special_quantity)} peças especiais · {specials.special_pending_quantity > 0 ? `${quantity(specials.special_pending_quantity)} pendentes` : 'prontas'}
                      </span>
                    )}
                    <div className="w-full min-w-0 sm:ml-auto sm:w-1/3">
                      <div className="mb-1 flex justify-between gap-2 text-xs font-bold"><span>Produção do pedido</span>{percent(lot.progress_percent)}</div>
                      <ProgressBar label={`Produção do pedido ${lot.lot_code}`} value={lot.progress_percent} />
                    </div>
                    <span aria-hidden="true" className="hidden items-center gap-1 text-sm font-semibold text-primary sm:inline-flex">
                      {selected ? 'Recolher' : 'Ver detalhes'} <ChevronRight className={`h-4 w-4 ${selected ? 'rotate-90' : ''}`} />
                    </span>
                  </div>
                  <StageProgressGrid stages={lot.stages} compact />
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>{getForecastStatusMeta(lot.forecast_status).label}</span>
                    <span>Prontas para separação: {quantity(lot.ready_for_separation_pieces)}/{quantity(lot.total_pieces)}</span>
                    <span>Previsão: {formatForecastDate(lot.predicted_ready_at)}</span>
                    <span>Equilíbrio: {calculateLotBalance(lot)}%</span>
                    {problems > 0 && <span className="flex items-center gap-1 text-rose-700 dark:text-rose-300"><AlertTriangle className="h-3.5 w-3.5" />{quantity(problems)} ocorrências</span>}
                    <span aria-hidden="true" className="ml-auto font-bold text-primary sm:hidden">{selected ? 'Recolher' : 'Ver detalhes'} ›</span>
                  </div>
                </div>
                {selected && renderDetailPanel && (
                  <div id={`client-lot-detail-${lot.lot_id}`} className="min-w-0 space-y-6 rounded-b-xl border-t border-primary/20 bg-secondary/15 p-3 sm:p-6">
                    {renderDetailPanel(lot)}
                  </div>
                )}
              </Card>
            );
          })}
        </section>
      ))}
    </div>
  );
}
