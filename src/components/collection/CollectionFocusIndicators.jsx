import { BellRing, CheckCircle2, ClipboardList, Clock3, RotateCcw, XCircle } from 'lucide-react';
import CollectionLotBanner from '@/components/collection/CollectionLotBanner';
import CollectionMetric from '@/components/collection/CollectionMetric';
import TraceabilityKpiCards, { stationShiftProduction } from '@/components/traceability/TraceabilityKpiCards';
import '@/styles/collection-workstation.css';

const number = (value, maximumFractionDigits = 0) => Number(value).toLocaleString('pt-BR', { maximumFractionDigits });
const isNumber = value => typeof value === 'number' && Number.isFinite(value);

function Progress({ label, detail, percent, tone = 'green' }) {
  return <div className="lf-focus-progress" data-tone={tone}>
    <p><span>{label}</span><strong>{number(percent, 1)}%</strong></p>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, Math.max(0, percent)))}>
      <i style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </div>
    {detail && <small>{detail}</small>}
  </div>;
}

/**
 * Indicadores do Modo Foco. `pinned` é a versão que fica ao lado da bipagem; o lote
 * e o pedido já aparecem acima do leitor, então ela mostra só o andamento.
 */
export default function CollectionFocusIndicators({
  generalLot, clientLotCode, customerName, load, clientLotProgress, cellStats = {}, shift, pinned = false,
}) {
  const scoped = cellStats?.metrics_scope === 'cell_recorded_volume_v1';
  const metric = key => cellStats?.[key] ?? '—';
  const expected = metric('expected');
  const approved = metric('approved');
  const pending = metric('pending');
  const lotPercent = isNumber(expected) && expected > 0 && isNumber(approved) ? (approved / expected) * 100 : null;
  const orderPercent = !scoped && clientLotProgress != null && Number.isFinite(Number(clientLotProgress)) ? Number(clientLotProgress) : null;

  const shiftReady = cellStats?.shiftApproved != null && cellStats.shiftApproved !== '—';
  const shiftKpis = {
    approved: cellStats?.shiftApproved,
    rejected: cellStats?.shiftRejected,
    blocked: cellStats?.shiftBlocked,
    produced_this_shift: cellStats?.shiftProduced ?? (Number(cellStats?.shiftApproved) || 0) + (Number(cellStats?.shiftRejected) || 0),
    approved_quantity: cellStats?.shiftQuantity,
    metric_unit_label: cellStats?.shiftUnitLabel,
    off_shift: cellStats?.shiftOffShift,
  };
  const production = stationShiftProduction({ ...shiftKpis, shift_goal: cellStats?.shiftGoal });
  const lotCode = generalLot?.general_lot_code;

  return (
    <div className="lf-focus-indicators" data-pinned={pinned}>
      {!pinned && <CollectionLotBanner compact generalLot={generalLot} clientLotCode={clientLotCode} customerName={customerName} load={load}
        clientLotProgress={clientLotProgress} cellStats={cellStats} />}
      <section className="lf-focus-block" aria-label="Lote em coleta">
        <header><h3>Lote em coleta</h3>{lotCode && <span>Lote {lotCode}</span>}</header>
        <div className="lf-focus-progress-group">
          {pinned && orderPercent != null && <Progress label={clientLotCode ? `Pedido ${clientLotCode}` : 'Pedido em coleta'} percent={orderPercent} detail="Atendimento na célula" />}
          {lotPercent != null && <Progress label="Lote nesta célula" percent={lotPercent}
            detail={`${number(approved)} de ${number(expected)} ${pinned ? 'aprovadas' : 'peças aprovadas'}${isNumber(pending) ? pending > 0 ? ` · faltam ${number(pending)}` : ' · nada pendente' : ''}`} />}
        </div>
        <div className="lf-lot-kpis">
          <CollectionMetric icon={ClipboardList} label="Previsto" value={expected} caption="Peças no lote" tone="text-primary" />
          <CollectionMetric icon={CheckCircle2} label={scoped ? 'Volume aprovado' : 'Aprovado'} value={approved} caption="Peças aprovadas" tone="text-emerald-600 dark:text-emerald-400" />
          <CollectionMetric icon={XCircle} label={scoped ? 'Volume reprovado' : 'Reprovado'} value={metric('rejected')} caption="Não conformes" tone="text-rose-600 dark:text-rose-400" />
          <CollectionMetric icon={Clock3} label="Pendente" value={pending} caption="Aguardando bipagem" tone="text-amber-600 dark:text-amber-400" />
          <CollectionMetric icon={RotateCcw} label="Retrabalho" value={metric('rework')} caption="Na célula" tone="text-primary" />
          <CollectionMetric icon={BellRing} label="Reposição" value={metric('replacement')} caption="Na célula" tone="text-amber-600 dark:text-amber-400" />
        </div>
        {scoped && <p className="lf-focus-note">Volumes deste posto e célula. Previsto e pendente aguardam programação por célula.</p>}
      </section>
      <section className="lf-focus-block" aria-label="Turno da estação">
        <header><h3>Turno da estação</h3>{shift && <span>{shift}</span>}</header>
        {shiftReady ? <>
          {production.goal != null && <Progress label="Meta do turno" percent={(production.value / production.goal) * 100} tone="blue"
            detail={`${number(production.value, 1)} de ${number(production.goal, 1)} ${production.unit}`} />}
          <TraceabilityKpiCards compact narrow={pinned} kpis={shiftKpis} />
        </> : <p className="lf-focus-note">Indicadores do turno aguardando confirmação do servidor.</p>}
      </section>
    </div>
  );
}
