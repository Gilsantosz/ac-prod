import { AlertTriangle, Ban, ChevronRight, Clock, RefreshCw, Repeat2, RotateCcw, XCircle } from 'lucide-react';
import { stageLabel } from '@/lib/lotIntegrityLabels';

const STAGE_ORDER = ['cut', 'edge', 'drill', 'cnc', 'maranello', 'joinery', 'separation', 'packaging', 'shipping'];
const plural = (count, one, many) => `${count.toLocaleString('pt-BR')} ${count === 1 ? one : many}`;

// Motivos objetivos que impedem o fechamento, a partir das peças do pedido e do resumo do servidor.
export function buildClosingBlockers({ integrity, items = [], labels = {}, replacementsKnown = true }) {
  if (!integrity || integrity.can_close) return [];
  const name = step => labels[step] || stageLabel(step);
  const blockers = [];
  if (!integrity.summary_confirmed) {
    blockers.push({ id: 'unconfirmed', tone: 'slate', icon: RefreshCw, text: 'Resumo de integridade ainda não confirmado pelo servidor; atualize a página.' });
  }
  const pendingByStage = new Map();
  for (const item of items) if (item.kind === 'pending' && item.nextStep) pendingByStage.set(item.nextStep, (pendingByStage.get(item.nextStep) || 0) + 1);
  [...pendingByStage.entries()].sort(([a], [b]) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b)).forEach(([step, count]) => {
    blockers.push({ id: `pending-${step}`, tone: 'amber', icon: AlertTriangle, text: `${plural(count, 'peça ainda não passou', 'peças ainda não passaram')} por ${name(step)}`,
      filter: { situation: 'pending', stage: step } });
  });
  const count = kind => items.filter(item => item.kind === kind).length;
  const rejected = items.filter(item => item.kind === 'rejected');
  // Sem a leitura das reposições, não se afirma que a peça está sem reposição.
  const rejectedWithoutOrder = replacementsKnown ? rejected.filter(item => !item.replacementOrder).length : 0;
  if (rejected.length) blockers.push({ id: 'rejected', tone: 'rose', icon: XCircle,
    text: `${plural(rejected.length, 'peça reprovada', 'peças reprovadas')}${rejectedWithoutOrder ? ` (${plural(rejectedWithoutOrder, 'sem', 'sem')} reposição aberta)` : ''}`,
    filter: { situation: 'rejected' } });
  if (count('blocked')) blockers.push({ id: 'blocked', tone: 'rose', icon: Ban, text: plural(count('blocked'), 'peça bloqueada', 'peças bloqueadas'), filter: { situation: 'blocked' } });
  if (count('rework')) blockers.push({ id: 'rework', tone: 'violet', icon: RotateCcw, text: `${plural(count('rework'), 'peça', 'peças')} em retrabalho`, filter: { situation: 'rework' } });
  if (count('replacement')) blockers.push({ id: 'replacement', tone: 'cyan', icon: Repeat2, text: `${plural(count('replacement'), 'peça', 'peças')} aguardando reposição`, filter: { situation: 'replacement' } });
  if (!count('rework') && integrity.has_open_reworks) blockers.push({ id: 'server-rework', tone: 'violet', icon: RotateCcw, text: 'Há retrabalho aberto registrado para este pedido' });
  if (!count('replacement') && integrity.has_open_replacements) blockers.push({ id: 'server-replacement', tone: 'cyan', icon: Repeat2, text: 'Há reposição aberta registrada para este pedido' });
  if (count('unknown')) blockers.push({ id: 'unknown', tone: 'slate', icon: AlertTriangle, text: `${plural(count('unknown'), 'peça', 'peças')} sem roteiro definido`, filter: { situation: 'unknown' } });
  const stalled = items.filter(item => item.aging === 'critical').length;
  if (stalled) blockers.push({ id: 'stalled', tone: 'rose', icon: Clock, text: `${plural(stalled, 'peça parada', 'peças paradas')} há mais de 24 h`, filter: { stalledOnly: true } });
  return blockers;
}

export default function LotClosingBlockers({ integrity, items, labels, onFilter, replacementsKnown = true }) {
  const blockers = buildClosingBlockers({ integrity, items, labels, replacementsKnown });
  if (!blockers.length) return null;
  return <section className="lot-closing-blockers" aria-labelledby="lot-closing-blockers-title">
    <h5 id="lot-closing-blockers-title">O que impede o fechamento</h5>
    <ul>
      {blockers.map(blocker => {
        const content = <><blocker.icon aria-hidden="true" /><span>{blocker.text}</span>{blocker.filter && onFilter && <ChevronRight aria-hidden="true" className="lot-closing-blockers-go" />}</>;
        return <li key={blocker.id} data-tone={blocker.tone}>
          {blocker.filter && onFilter
            ? <button type="button" onClick={() => onFilter({ ...blocker.filter, nonce: Date.now() })} title="Mostrar estas peças na lista de faltantes">{content}</button>
            : <span className="lot-closing-blockers-static">{content}</span>}
        </li>;
      })}
    </ul>
  </section>;
}
