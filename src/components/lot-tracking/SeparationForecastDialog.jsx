import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, PackageOpen, Trophy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDuration } from '@/lib/lotTrackingService';
import { forecastSeparationOrder, specialCategoryItems } from '@/lib/lotSeparationForecast';

const MEDALS = ['🥇', '🥈', '🥉'];

function etaText(item) {
  if (item.ready) return 'Pronto para separar';
  if (!item.etaMinutes) return 'Sem estimativa';
  return `≈ ${formatDuration(item.etaMinutes)} de produção`;
}

function SpecialLine({ item }) {
  if (item.specialQuantity == null) return <span className="text-muted-foreground">Especiais: carregando…</span>;
  if (!item.specialQuantity) return <span className="text-muted-foreground">Sem peças especiais</span>;
  const categories = specialCategoryItems(item.specialCategories).slice(0, 4);
  return (
    <span className="text-amber-700">
      🧩 {item.specialQuantity} especiais{item.specialPending ? ` · ${item.specialPending} pendentes` : ' · prontas'}
      {categories.length > 0 && <span className="text-muted-foreground"> ({categories.map(cat => `${cat.label} ${cat.quantity}`).join(', ')})</span>}
    </span>
  );
}

function OrderRow({ item, onOpen }) {
  const issues = item.blocked + item.rework;
  return (
    <li className={`rounded-xl border p-3 ${item.position === 1 ? 'border-emerald-500/40 bg-emerald-500/[0.06]' : 'border-border/60 bg-card'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-extrabold text-foreground">
            <span className="mr-1">{MEDALS[item.position - 1] || `${item.position}º`}</span>
            Pedido {item.lotCode}
          </p>
          {item.customer && <p className="truncate text-xs text-muted-foreground" title={item.customer}>{item.customer}</p>}
        </div>
        <div className="shrink-0 text-right">
          <Badge variant="outline" className={item.ready ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700' : 'border-sky-500/30 bg-sky-500/10 text-sky-700'}>
            {item.ready ? <CheckCircle2 className="mr-1 h-3 w-3" /> : <Clock3 className="mr-1 h-3 w-3" />}{etaText(item)}
          </Badge>
          <p className="mt-1 text-[11px] text-muted-foreground">{item.progress.toFixed(1)}% · {item.totalPieces} peças</p>
        </div>
      </div>
      <div className="mt-2 space-y-1 text-[11px]">
        {!item.ready && item.remainingByStage.length > 0 && (
          <p className="text-muted-foreground">Faltam: {item.remainingByStage.map(stage => `${stage.label} ${stage.pieces}`).join(' · ')}
            {item.waitingAt ? <> · fila em <strong className="text-foreground">{item.waitingAt}</strong></> : null}</p>
        )}
        <p><SpecialLine item={item} /></p>
        {item.normalPending === 0 && item.specialPending > 0 && (
          <p className="font-semibold text-emerald-700">✅ Peças normais prontas — dá para separar e completar com as especiais depois.</p>
        )}
        {(issues > 0 || item.replacement > 0) && (
          <p className="flex items-center gap-1 font-semibold text-rose-600"><AlertTriangle className="h-3 w-3" />
            {[item.blocked && `${item.blocked} bloqueada(s)`, item.rework && `${item.rework} em retrabalho`, item.replacement && `${item.replacement} em reposição`].filter(Boolean).join(' · ')}</p>
        )}
      </div>
      {onOpen && <Button variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => onOpen(item.lotId)}>Abrir integridade do pedido</Button>}
    </li>
  );
}

function groupByCover(ranked) {
  const covers = new Map();
  for (const item of ranked) {
    const key = item.customer || `Pedido ${item.lotCode}`;
    const cover = covers.get(key) || { customer: key, orders: [], etaMinutes: 0, ready: true, specialPending: 0, specialKnown: true };
    cover.orders.push(item);
    cover.etaMinutes = Math.max(cover.etaMinutes, item.etaMinutes);
    cover.ready = cover.ready && item.ready;
    if (item.specialPending == null) cover.specialKnown = false; else cover.specialPending += item.specialPending;
    covers.set(key, cover);
  }
  return [...covers.values()].sort((a, b) => Number(b.ready) - Number(a.ready) || a.etaMinutes - b.etaMinutes);
}

/** Botão + janela: qual pedido (e qual capa) fica pronto primeiro para a separação. */
export default function SeparationForecastDialog({ clientLots = [], specials = null, specialsError = null, generalLotCode = '', onOpenLot, disabled = false, defaultOpen = false, onClose }) {
  const [open, setOpenState] = useState(defaultOpen);
  const setOpen = next => { setOpenState(next); if (!next) onClose?.(); };
  const [includeSpecial, setIncludeSpecial] = useState(true);
  const [view, setView] = useState('orders');
  const ranked = useMemo(() => (open ? forecastSeparationOrder(clientLots, specials, { includeSpecial }) : []), [open, clientLots, specials, includeSpecial]);
  const covers = useMemo(() => (view === 'covers' ? groupByCover(ranked) : []), [view, ranked]);
  const first = ranked[0];

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={disabled || !clientLots.length} className="rounded-xl gap-2 shrink-0 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10">
        <Trophy className="h-4 w-4" /> Qual pedido sai primeiro?
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><PackageOpen className="h-5 w-5 text-emerald-600" /> Ordem prevista para a separação{generalLotCode ? ` · lote ${generalLotCode}` : ''}</DialogTitle>
            <DialogDescription>
              Simula a fila de cada célula com as peças restantes de todos os pedidos e o tempo por peça do acompanhamento.
              É uma estimativa de tempo de produção, não de relógio: pausas, turnos e prioridades manuais mudam a ordem.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Opções da previsão">
            <Button size="sm" variant={includeSpecial ? 'default' : 'outline'} onClick={() => setIncludeSpecial(true)}>Pedido completo (com especiais)</Button>
            <Button size="sm" variant={!includeSpecial ? 'default' : 'outline'} onClick={() => setIncludeSpecial(false)}>Só peças normais</Button>
            <span className="mx-1 hidden w-px bg-border sm:block" />
            <Button size="sm" variant={view === 'orders' ? 'secondary' : 'ghost'} onClick={() => setView('orders')}>Por pedido</Button>
            <Button size="sm" variant={view === 'covers' ? 'secondary' : 'ghost'} onClick={() => setView('covers')}>Por capa (cliente)</Button>
          </div>
          {!includeSpecial && <p className="text-xs text-muted-foreground">Sem a marcenaria na conta: mostra quando as peças normais de cada pedido ficam prontas; as especiais seguem depois.</p>}
          {specialsError && <p role="alert" className="text-xs text-rose-600">Não foi possível carregar as peças especiais agora; a ordem usa só as etapas.</p>}

          {first && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
              🏁 <strong>Próximo a separar: pedido {first.lotCode}</strong>{first.customer ? ` (${first.customer})` : ''} — {etaText(first).toLowerCase()}.
              {first.specialPending > 0 && ` Tem ${first.specialPending} peça(s) especial(is) pendente(s).`}
            </div>
          )}

          {view === 'orders' ? (
            <ol className="space-y-2" aria-label="Pedidos na ordem prevista">
              {ranked.map(item => <OrderRow key={item.lotId} item={item} onOpen={onOpenLot ? lotId => { setOpen(false); onOpenLot(lotId); } : null} />)}
            </ol>
          ) : (
            <ol className="space-y-2" aria-label="Capas na ordem prevista">
              {covers.map((cover, index) => (
                <li key={cover.customer} className={`rounded-xl border p-3 ${index === 0 ? 'border-emerald-500/40 bg-emerald-500/[0.06]' : 'border-border/60 bg-card'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 truncate text-sm font-extrabold">{MEDALS[index] || `${index + 1}º`} {cover.customer}</p>
                    <Badge variant="outline" className={cover.ready ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700' : 'border-sky-500/30 bg-sky-500/10 text-sky-700'}>
                      {cover.ready ? 'Capa pronta' : `≈ ${formatDuration(cover.etaMinutes)} de produção`}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {cover.orders.length} pedido(s): {cover.orders.map(order => order.lotCode).join(', ')}
                    {cover.specialKnown && cover.specialPending > 0 ? <span className="text-amber-700"> · 🧩 {cover.specialPending} especiais pendentes</span> : null}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
