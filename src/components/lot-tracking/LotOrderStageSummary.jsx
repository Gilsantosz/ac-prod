import { useMemo } from 'react';
import { ArrowRight, CheckCircle2, PackageCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { stageVisual } from './stageVisuals';
import { orderStageSummary, pendingStagesText, stageDistribution } from '@/lib/lotOrderStage';
import './lotIntegrityOrders.css';

const number = value => Number(value || 0).toLocaleString('pt-BR');
const percent = value => `${Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

function StageBadge({ summary }) {
  if (!summary.current) {
    const Icon = summary.state === 'completed' ? CheckCircle2 : PackageCheck;
    return <span className="lot-stage-badge" data-state={summary.state}><Icon aria-hidden="true" />{summary.label}</span>;
  }
  const [Icon, , text] = stageVisual(summary.current.code);
  return (
    <span className="lot-stage-badge" data-state={summary.state}>
      <Icon aria-hidden="true" className={text} />{summary.label}
      <small>faltam {number(summary.current.remaining)}</small>
    </span>
  );
}

/**
 * Resumo do lote: em que etapa produtiva cada pedido está (a primeira etapa do
 * roteiro que ainda tem peças faltando), com a carga e o que falta por etapa.
 */
export default function LotOrderStageSummary({ clientLots = [], loadsByLot = null, loadsLoading = false, onOpenOrder }) {
  const rows = useMemo(() => clientLots.map(lot => ({ lot, summary: orderStageSummary(lot) })), [clientLots]);
  const distribution = useMemo(() => stageDistribution(clientLots), [clientLots]);
  const loadOf = lot => (loadsByLot ? loadsByLot[lot.lot_id] || '—' : loadsLoading ? '…' : '—');
  return (
    <section className="lot-stage-summary" aria-label="Resumo por etapa">
      <ul className="lot-stage-strip" aria-label="Pedidos por etapa">
        {distribution.map(group => {
          const [Icon, , text] = group.code in { ready: 1, completed: 1, not_started: 1, in_progress: 1 }
            ? [group.code === 'completed' ? CheckCircle2 : PackageCheck, '', 'text-emerald-600 dark:text-emerald-400']
            : stageVisual(group.code);
          return (
            <li key={group.key} className="lot-stage-strip-item">
              <Icon aria-hidden="true" className={text} />
              <span>{group.label}</span>
              <strong>{number(group.orders)}</strong>
            </li>
          );
        })}
      </ul>
      <div className="lot-stage-table-wrap">
        <table className="lot-stage-table">
          <caption className="sr-only">Etapa atual de cada pedido</caption>
          <thead>
            <tr>
              <th scope="col">Pedido</th>
              <th scope="col">Cliente</th>
              <th scope="col">Carga</th>
              <th scope="col">Etapa atual</th>
              <th scope="col">Faltam por etapa</th>
              <th scope="col" className="lot-stage-num">Prontas p/ separação</th>
              <th scope="col" className="lot-stage-num">Produção</th>
              {onOpenOrder && <th scope="col"><span className="sr-only">Ações</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ lot, summary }) => (
              <tr key={lot.lot_id} data-state={summary.state}>
                <th scope="row">{lot.lot_code || lot.order_number || '—'}</th>
                <td className="lot-stage-customer" title={lot.customer_name || ''}>{lot.customer_name || '—'}</td>
                <td className="lot-stage-load">{loadOf(lot)}</td>
                <td><StageBadge summary={summary} /></td>
                <td className="lot-stage-pending">{pendingStagesText(summary)}</td>
                <td className="lot-stage-num">{number(lot.ready_for_separation_pieces)}/{number(lot.total_pieces)}</td>
                <td className="lot-stage-num">{percent(lot.progress_percent)}</td>
                {onOpenOrder && (
                  <td className="lot-stage-action">
                    <Button variant="ghost" size="sm" aria-label={`Abrir o pedido ${lot.lot_code || ''}`} onClick={() => onOpenOrder(lot)}>
                      Abrir<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
