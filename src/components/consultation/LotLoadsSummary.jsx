import { useState } from 'react';
import { ArrowUpRight, Check, Info, Truck, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { defaultLoadsTab, loadDetail, lotLoadsLabel, lotLoadsSentence } from '@/lib/consultationLotLoads.mjs';
import './lotLoads.css';

const number = value => value.toLocaleString('pt-BR');
// No celular o detalhe abre como folha de baixo; no computador, painel flutuante.
const compactScreen = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)')?.matches === true;
const MAX_PIPS = 40;

/**
 * Linha "12/14 cargas fechadas" no card do lote. O detalhe (cargas fechadas e
 * em aberto) só abre quando a pessoa clica; cada carga abre a consulta da carga.
 */
export default function LotLoadsSummary({ lotCode, summary, onOpenLoad }) {
  const [open, setOpen] = useState(null);
  // O painel abre abaixo do card inteiro, sem cobrir as ações do próprio lote.
  const [offset, setOffset] = useState(8);
  if (!summary?.total) return null;
  const state = summary.allClosed ? 'all' : summary.closed > 0 ? 'some' : 'none';
  const close = () => setOpen(null);
  const openLoad = code => { close(); onOpenLoad?.(code); };
  const panel = mode => <LotLoadsPanel lotCode={lotCode} summary={summary} onOpenLoad={openLoad} onClose={close}
    Title={mode === 'sheet' ? SheetTitle : 'h3'} Description={mode === 'sheet' ? SheetDescription : 'p'} closable={mode === 'popover'} />;
  return <div className="block1-lot-loads-slot">
    <Popover open={open === 'popover'} onOpenChange={value => setOpen(value ? 'popover' : null)}>
      <PopoverTrigger asChild>
        <button type="button" className="block1-lot-loads" data-state={state} aria-expanded={Boolean(open)}
          aria-label={`Cargas do lote ${lotCode}: ${lotLoadsSentence(summary)}. Ver cargas`}
          onClick={event => {
            if (compactScreen()) { event.preventDefault(); setOpen('sheet'); return; }
            const card = event.currentTarget.closest('.block1-lot-card')?.getBoundingClientRect();
            const row = event.currentTarget.getBoundingClientRect();
            setOffset(card ? Math.max(8, Math.round(card.bottom - row.bottom) + 8) : 8);
          }}>
          {summary.allClosed ? <Check aria-hidden="true" /> : <Truck aria-hidden="true" />}
          <span className="block1-lot-loads-text" title={lotLoadsLabel(summary)}>
            <strong>{number(summary.closed)}</strong>/{number(summary.total)} {summary.total === 1 ? 'carga fechada' : 'cargas fechadas'}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={offset} collisionPadding={16} className="leoflow-design-dialog lot-loads-popover">
        {open === 'popover' && panel('popover')}
      </PopoverContent>
    </Popover>
    <Sheet open={open === 'sheet'} onOpenChange={value => setOpen(value ? 'sheet' : null)}>
      <SheetContent side="bottom" className="leoflow-design-dialog lot-loads-sheet">{open === 'sheet' && panel('sheet')}</SheetContent>
    </Sheet>
  </div>;
}

export function LotLoadsPanel({ lotCode, summary, onOpenLoad, onClose, Title = 'h3', Description = 'p', closable = true }) {
  const [tab, setTab] = useState(() => defaultLoadsTab(summary));
  const loads = summary.loads.filter(load => (tab === 'closed' ? load.closed : !load.closed));
  const tabs = [['closed', 'Fechadas', summary.closed], ['open', 'Em aberto', summary.open]];
  return <div className="lot-loads-panel">
    <div className="lot-loads-head">
      <div className="lot-loads-title-row">
        <Title className="lot-loads-title"><Truck aria-hidden="true" />Cargas do lote <span className="lot-loads-mono">{lotCode}</span></Title>
        {closable && <button type="button" className="lot-loads-close" aria-label="Fechar cargas do lote" onClick={onClose}><X aria-hidden="true" /></button>}
      </div>
      <Description className="lot-loads-sub">
        <strong data-state={summary.closed ? 'some' : 'none'}>{lotLoadsSentence(summary)}</strong>
        {summary.open > 0 && summary.pendingPieces > 0 && <> · {number(summary.pendingPieces)} {summary.pendingPieces === 1 ? 'peça faltante' : 'peças faltantes'} {summary.open === 1 ? 'na carga em aberto' : `nas ${number(summary.open)} em aberto`}</>}
      </Description>
      {summary.total <= MAX_PIPS && <div className="lot-loads-pips" aria-hidden="true">
        {/* Fechadas primeiro: a faixa lê como uma barra de progresso das cargas. */}
        {Array.from({ length: summary.total }, (_, index) => <i key={index} data-closed={index < summary.closed ? 'true' : undefined} />)}
      </div>}
      <div className="lot-loads-tabs" role="tablist" aria-label="Situação das cargas">
        {tabs.map(([value, label, total]) => <button key={value} type="button" role="tab" aria-selected={tab === value}
          data-kind={value} onClick={() => setTab(value)}>{label} <em>{number(total)}</em></button>)}
      </div>
    </div>
    <ul className="lot-loads-list" role="tabpanel" aria-label={tab === 'closed' ? 'Cargas fechadas' : 'Cargas em aberto'}>
      {loads.length ? loads.map(load => <li key={load.code}>
        <button type="button" className="lot-loads-item" onClick={() => onOpenLoad(load.code)}
          aria-label={`Abrir carga ${load.code}: ${loadDetail(load)}`}>
          <span className="lot-loads-status" data-closed={load.closed ? 'true' : undefined} aria-hidden="true">{load.closed && <Check />}</span>
          <span className="lot-loads-code">{load.code}</span>
          <span className="lot-loads-detail">{loadDetail(load)}</span>
          <ArrowUpRight aria-hidden="true" className="lot-loads-go" />
        </button>
      </li>) : <li className="lot-loads-empty">{tab === 'closed' ? 'Nenhuma carga fechada ainda.' : 'Todas as cargas estão fechadas.'}</li>}
    </ul>
    <p className="lot-loads-foot"><Info aria-hidden="true" />Carga fechada = todos os pedidos dela concluíram o roteiro de produção do CSV (Separação e Embalagem não contam).</p>
  </div>;
}
