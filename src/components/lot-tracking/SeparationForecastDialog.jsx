import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, Hammer, Layers3, Loader2, PackageCheck, Trophy, Truck, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDuration } from '@/lib/lotTrackingService';
import { forecastSeparationOrder, groupForecastByCover, groupForecastByLoad, specialCategoryItems } from '@/lib/lotSeparationForecast';
import './lotIntegrityOrders.css';

const plural = (value, one, many) => `${Number(value).toLocaleString('pt-BR')} ${value === 1 ? one : many}`;

function etaText(item) {
  if (item.ready) return 'Pronto para separar';
  if (!item.etaMinutes) return 'Sem estimativa';
  return `≈ ${formatDuration(item.etaMinutes)} de produção`;
}

function StatusChip({ ready, children }) {
  return (
    <span className="sf-chip" data-tone={ready ? 'ready' : 'eta'}>
      {ready ? <CheckCircle2 aria-hidden="true" /> : <Clock3 aria-hidden="true" />}{children}
    </span>
  );
}

function Position({ value }) {
  return <span className="sf-pos" aria-label={`${value}º`}>{value}</span>;
}

function SpecialLine({ item }) {
  if (item.specialQuantity == null) return <span className="sf-meta-item"><Hammer aria-hidden="true" />Especiais: carregando…</span>;
  if (!item.specialQuantity) return <span className="sf-meta-item" data-tone="muted"><Hammer aria-hidden="true" />Sem peças especiais</span>;
  const categories = specialCategoryItems(item.specialCategories).slice(0, 4);
  return (
    <span className="sf-meta-item" data-tone="amber">
      <Hammer aria-hidden="true" />
      <span>
        {item.specialQuantity} especiais{item.specialPending ? ` · ${item.specialPending} pendentes` : ' · prontas'}
        {categories.length > 0 && <span className="sf-muted"> ({categories.map(cat => `${cat.label} ${cat.quantity}`).join(', ')})</span>}
      </span>
    </span>
  );
}

function OrderRow({ item, onOpen, showSpecials }) {
  const issues = [item.blocked && `${item.blocked} bloqueada(s)`, item.rework && `${item.rework} em retrabalho`,
    item.replacement && `${item.replacement} em reposição`].filter(Boolean);
  return (
    <li className="sf-item" data-first={item.position === 1 || undefined}>
      <Position value={item.position} />
      <div className="sf-body">
        <div className="sf-head">
          <div className="min-w-0">
            <p className="sf-title">Pedido {item.lotCode}</p>
            {item.customer && <p className="sf-sub" title={item.customer}>{item.customer}</p>}
          </div>
          <div className="sf-side">
            <StatusChip ready={item.ready}>{etaText(item)}</StatusChip>
            <span className="sf-numbers">{item.progress.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% · {plural(item.totalPieces, 'peça', 'peças')}</span>
          </div>
        </div>
        <div className="sf-meta">
          {!item.ready && item.remainingByStage.length > 0 && (
            <span className="sf-meta-item"><Layers3 aria-hidden="true" />
              <span>Faltam: {item.remainingByStage.map(stage => `${stage.label} ${stage.pieces}`).join(' · ')}
                {item.waitingAt ? <> · fila em <strong>{item.waitingAt}</strong></> : null}</span>
            </span>
          )}
          {showSpecials && <SpecialLine item={item} />}
          {item.normalPending === 0 && item.specialPending > 0 && (
            <span className="sf-meta-item" data-tone="green"><CheckCircle2 aria-hidden="true" />Peças normais prontas: dá para separar e completar com as especiais depois.</span>
          )}
          {issues.length > 0 && <span className="sf-meta-item" data-tone="rose"><AlertTriangle aria-hidden="true" />{issues.join(' · ')}</span>}
        </div>
        {onOpen && (
          <Button variant="ghost" size="sm" className="sf-open" onClick={() => onOpen(item.lotId)}>
            Abrir integridade do pedido<ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
    </li>
  );
}

function GroupRow({ group, index, kind }) {
  const Icon = kind === 'loads' ? Truck : UsersRound;
  const readyLabel = kind === 'loads' ? 'Carga completa' : 'Capa pronta';
  return (
    <li className="sf-item" data-first={index === 0 || undefined}>
      <Position value={index + 1} />
      <div className="sf-body">
        <div className="sf-head">
          <div className="min-w-0">
            <p className="sf-title"><Icon aria-hidden="true" className="sf-title-icon" />{group.label}</p>
            <p className="sf-sub">{plural(group.orders.length, 'pedido', 'pedidos')}: {group.orders.map(order => order.lotCode).join(', ')}</p>
          </div>
          <div className="sf-side">
            <StatusChip ready={group.ready}>{group.ready ? readyLabel : `≈ ${formatDuration(group.etaMinutes)} de produção`}</StatusChip>
            <span className="sf-numbers">{group.orders.filter(order => order.ready).length} de {group.orders.length} pronto(s)</span>
          </div>
        </div>
        <div className="sf-meta">
          {!group.ready && group.slowest && (
            <span className="sf-meta-item"><Clock3 aria-hidden="true" />
              <span>Depende do pedido <strong>{group.slowest.lotCode}</strong>
                {group.slowest.remainingByStage.length > 0 && <> · faltam {group.slowest.remainingByStage.map(stage => `${stage.label} ${stage.pieces}`).join(' · ')}</>}</span>
            </span>
          )}
          {group.specialKnown && group.specialPending > 0 && (
            <span className="sf-meta-item" data-tone="amber"><Hammer aria-hidden="true" />{group.specialPending} especiais pendentes</span>
          )}
        </div>
      </div>
    </li>
  );
}

const VIEWS = [['orders', 'Por pedido'], ['covers', 'Por capa (cliente)'], ['loads', 'Por carga']];

/** Botão + janela: qual pedido, capa ou carga fica pronto primeiro para a separação. */
export default function SeparationForecastDialog({
  clientLots = [], specials = null, specialsError = null, generalLotCode = '', onOpenLot, disabled = false,
  defaultOpen = false, onClose, loadsByLot = null, loadsLoading = false, loadsError = null, onRequestLoads, onRetryLoads,
}) {
  const [open, setOpenState] = useState(defaultOpen);
  const setOpen = next => { setOpenState(next); if (!next) onClose?.(); };
  const [includeSpecial, setIncludeSpecial] = useState(true);
  const [view, setViewState] = useState('orders');
  const setView = next => { setViewState(next); if (next === 'loads') onRequestLoads?.(); };
  const ranked = useMemo(() => (open ? forecastSeparationOrder(clientLots, specials, { includeSpecial }) : []), [open, clientLots, specials, includeSpecial]);
  const covers = useMemo(() => (view === 'covers' ? groupForecastByCover(ranked) : []), [view, ranked]);
  const loads = useMemo(() => (view === 'loads' && loadsByLot ? groupForecastByLoad(ranked, loadsByLot) : []), [view, ranked, loadsByLot]);
  const hasLoads = loads.some(group => group.key);
  const first = ranked[0];
  const firstLoad = hasLoads ? loads[0] : null;

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={disabled || !clientLots.length} className="rounded-xl gap-2 shrink-0">
        <Trophy className="h-4 w-4" aria-hidden="true" /> Qual pedido sai primeiro?
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="leoflow-design-dialog separation-forecast max-h-[90dvh] max-w-3xl overflow-y-auto">
          <DialogHeader className="sf-header">
            <span className="sf-header-icon" aria-hidden="true"><PackageCheck /></span>
            <div className="min-w-0">
              <DialogTitle>Qual pedido sai primeiro?</DialogTitle>
              <DialogDescription>
                Ordem prevista para a separação{generalLotCode ? ` do lote ${generalLotCode}` : ''}. Simula a fila de cada célula com as peças que faltam;
                é estimativa de tempo de produção, não de relógio.
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="sf-controls">
            <div className="sf-control">
              <span className="sf-control-label" id="sf-count-label">Contar</span>
              <div className="sf-segment" role="group" aria-labelledby="sf-count-label">
                <button type="button" aria-pressed={includeSpecial} onClick={() => setIncludeSpecial(true)}>Pedido completo (com especiais)</button>
                <button type="button" aria-pressed={!includeSpecial} onClick={() => setIncludeSpecial(false)}>Só peças normais</button>
              </div>
            </div>
            <div className="sf-control">
              <span className="sf-control-label" id="sf-view-label">Mostrar</span>
              <div className="sf-segment" role="group" aria-labelledby="sf-view-label">
                {VIEWS.map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>
                ))}
              </div>
            </div>
          </div>
          {!includeSpecial && <p className="sf-note">Sem a marcenaria na conta: mostra quando as peças normais ficam prontas; as especiais seguem depois.</p>}
          {specialsError && <p role="alert" className="sf-note" data-tone="rose">Não foi possível carregar as peças especiais agora; a ordem usa só as etapas.</p>}

          {view === 'loads' ? (
            loadsError ? (
              <div role="alert" className="sf-empty" data-tone="rose">
                Não foi possível carregar as cargas do lote agora.
                {onRetryLoads && <Button size="sm" variant="outline" onClick={onRetryLoads}>Tentar de novo</Button>}
              </div>
            ) : loadsLoading || !loadsByLot ? (
              <p className="sf-empty" role="status"><Loader2 aria-hidden="true" className="sf-spin" />Carregando as cargas do lote…</p>
            ) : !hasLoads ? (
              <p className="sf-empty">Este lote não tem planilha de cargas no PCP. Use a visão por pedido ou por capa.</p>
            ) : (
              <>
                {firstLoad && (
                  <div className="sf-next" data-ready={firstLoad.ready || undefined}>
                    <Truck aria-hidden="true" />
                    <p><span className="sf-next-label">Primeira carga completa</span>
                      <strong>{firstLoad.label}</strong> · {firstLoad.ready ? 'pronta para separar' : `≈ ${formatDuration(firstLoad.etaMinutes)} de produção`}</p>
                  </div>
                )}
                <ol className="sf-list" aria-label="Cargas na ordem prevista">
                  {loads.map((group, index) => <GroupRow key={group.key || 'sem-carga'} group={group} index={index} kind="loads" />)}
                </ol>
              </>
            )
          ) : (
            <>
              {first && (
                <div className="sf-next" data-ready={first.ready || undefined}>
                  {first.ready ? <CheckCircle2 aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
                  <p><span className="sf-next-label">Próximo a separar</span>
                    <strong>Pedido {first.lotCode}</strong>{first.customer ? ` · ${first.customer}` : ''} · {etaText(first).toLowerCase()}
                    {first.specialPending > 0 && ` · ${first.specialPending} especial(is) pendente(s)`}</p>
                </div>
              )}
              {view === 'orders' ? (
                <ol className="sf-list" aria-label="Pedidos na ordem prevista">
                  {ranked.map(item => <OrderRow key={item.lotId} item={item} showSpecials={!specialsError} onOpen={onOpenLot ? lotId => { setOpen(false); onOpenLot(lotId); } : null} />)}
                </ol>
              ) : (
                <ol className="sf-list" aria-label="Capas na ordem prevista">
                  {covers.map((group, index) => <GroupRow key={group.key} group={group} index={index} kind="covers" />)}
                </ol>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
